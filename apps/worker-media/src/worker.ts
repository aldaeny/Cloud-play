import { localMediaInput } from './local-media-input';
/**
 * Media transcoding worker for Aether/Cloud Play
 *
 * Processes media assets through the transcoding pipeline:
 * 1. Download source video from S3/MinIO or local filesystem
 * 2. FFmpeg transcode to HLS segments (multiple resolutions) + thumbnails
 * 3. Upload output to S3/MinIO or local filesystem
 * 4. Update MediaAsset + TranscodeJob in database
 *
 * Supports two storage modes (controlled by STORAGE_MODE env var):
 * - 's3' (default): Uses S3/MinIO via the AWS SDK
 * - 'local': Uses the local filesystem (for development/testing without MinIO)
 */

import { NestFactory } from '@nestjs/core';
import { Module, Logger, Injectable, OnModuleInit, OnModuleDestroy, Inject } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma.service';
import { Queue, Worker, WorkerOptions } from 'bullmq';
import IORedis from 'ioredis';
import { spawn, ChildProcess } from 'child_process';
import { mkdirSync, createWriteStream, existsSync, rmSync, writeFileSync, copyFileSync } from 'fs';
import { join, relative, dirname, normalize, resolve as resolvePath } from 'path';
import { createReadStream, readdirSync, statSync } from 'fs';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { tmpdir } from 'os';

@Injectable()
class MediaProcessor {
  private readonly logger = new Logger(MediaProcessor.name);
  /** Active FFmpeg child processes — killed on graceful shutdown. */
  private readonly activeProcesses = new Set<ChildProcess>();
  /** Maximum concurrent transcodes (env-configurable, default 2). */
  private readonly maxConcurrency: number;
  /** Currently in-flight transcodes. */
  private inflight = 0;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.maxConcurrency = Number(this.config.get('MEDIA_WORKER_CONCURRENCY')) || 2;
  }

  /** Kill all active FFmpeg processes (called on graceful shutdown). */
  killActiveProcesses(): void {
    for (const child of this.activeProcesses) {
      try { child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 2000); } catch { /* already dead */ }
    }
    this.activeProcesses.clear();
  }

  async processTranscode(mediaAssetId: string, transcodeJobId?: string): Promise<void> {
    // Concurrency gate — reject if too many in-flight transcodes.
    if (this.inflight >= this.maxConcurrency) {
      throw new Error('TRANSCODE_CONCURRENCY_LIMIT');
    }
    this.inflight++;

    const asset = await this.prisma.mediaAsset.findUnique({
      where: { id: mediaAssetId },
      include: { title: { select: { tenantId: true } } },
    });

    if (!asset) {
      this.inflight--;
      throw new Error(`MediaAsset ${mediaAssetId} not found`);
    }

    // Use the durable database job when dispatched from the API; manual jobs
    // receive their own record for diagnostics.
    const job = transcodeJobId
      ? await this.prisma.transcodeJob.update({where: {id: transcodeJobId, mediaAssetId: asset.id}, data: {status: 'PROCESSING', error: null}})
      : await this.prisma.transcodeJob.create({data: {mediaAssetId: asset.id, status: 'PROCESSING', progress: 0}});
    if (job.mediaAssetId !== asset.id) throw new Error('Transcode job asset mismatch');

    this.logger.log(`Starting transcode job ${job.id} for asset ${asset.id}`);

    const outputDir = join(tmpdir(), `aether-transcode-${asset.id}`);
    try {
      // Update asset status
      await this.prisma.mediaAsset.update({
        where: { id: asset.id },
        data: { status: 'PROCESSING' },
      });

      // Determine output directory
      mkdirSync(outputDir, { recursive: true });

      const sourcePath = join(outputDir, 'source.mp4');
      const useLocalStorage = this.config.get<string>('STORAGE_MODE') === 'local' ||
        (!this.config.get<string>('STORAGE_ACCESS_KEY') || !this.config.get<string>('STORAGE_SECRET_KEY'));

      if (useLocalStorage) {
        // Local filesystem mode: copy source from local storage directory
        const localDir = this.config.get<string>('STORAGE_LOCAL_DIR') || '/tmp/cloudplay-storage';
        const fullPath = normalize(resolvePath(localDir, asset.sourceKey));
        const base = resolvePath(localDir);
        if (!fullPath.startsWith(base + '/') && fullPath !== base) throw new Error('PATH_TRAVERSAL_BLOCKED');
        if (!existsSync(fullPath)) throw new Error(`Source object not found: ${asset.sourceKey}`);
        copyFileSync(fullPath, sourcePath);
      } else {
        // S3 mode: download from S3/MinIO
        const storage = this.storageClient();
        const bucket = this.config.get<string>('STORAGE_BUCKET') || 'cloudplay-video';
        const source = await storage.send(new GetObjectCommand({Bucket: bucket, Key: asset.sourceKey}));
        if (!source.Body) throw new Error('Source object has no body');
        await pipeline(source.Body as Readable, createWriteStream(sourcePath));
      }
      const sourceSize = await this.probeDimensions(sourcePath);

      // Run FFmpeg transcode for multiple resolutions (Adaptive Bitrate).
      // Quality ladder is configurable via TranscodingProfile (tenant-scoped);
      // falls back to the hardcoded ladder when no profiles are defined.
      const tenantId = asset.title?.tenantId;
      const usePassthrough = this.config.get('TRANSCODE_PASSTHROUGH') === 'true';
      const masterPlaylist = join(outputDir, 'master.m3u8');

      // Passthrough: copy codecs without re-encoding (fast, no quality loss)
      // when the source is already H.264/AAC and passthrough is enabled.
      if (usePassthrough) {
        const variantDir = join(outputDir, 'passthrough');
        mkdirSync(variantDir, { recursive: true });
        const playlistPath = join(variantDir, 'playlist.m3u8');
        await this.runFFmpeg(
          [
            ...localMediaInput(sourcePath),
            '-c', 'copy',
            '-hls_time', '6',
            '-hls_flags', 'independent_segments',
            '-hls_playlist_type', 'vod',
            '-hls_segment_filename', join(variantDir, 'segment_%05d.ts'),
            playlistPath,
          ],
          outputDir,
          'passthrough',
        );
        this.generateMasterPlaylist(
          [{ name: 'passthrough', width: sourceSize.width, height: sourceSize.height, bitrate: '2000k' }],
          masterPlaylist,
        );
      } else {
        // Build the resolution ladder: tenant profiles if defined, else default.
        const ladder = await this.buildResolutionLadder(tenantId, sourceSize);
        const resolutions = ladder;
        if (resolutions.length === 0) throw new Error('Source must be at least 360 pixels high');

      for (const res of resolutions) {
        const variantDir = join(outputDir, res.name);
        mkdirSync(variantDir, { recursive: true });

        const playlistPath = join(variantDir, 'playlist.m3u8');

        await this.runFFmpeg(
          [
            ...localMediaInput(sourcePath),
            '-c:v', 'libx264',
            '-preset', 'fast',
            '-crf', '23',
            '-vf', `scale=${res.width}:${res.height},setsar=1`,
            '-b:v', res.bitrate,
            '-maxrate', res.bitrate,
            '-bufsize', '2M',
            '-c:a', 'aac',
            '-b:a', '128k',
            '-ac', '2',
            '-force_key_frames', 'expr:gte(t,n_forced*6)',
            '-sc_threshold', '0',
            '-hls_time', '6',
            '-hls_flags', 'independent_segments',
            '-hls_playlist_type', 'vod',
            '-hls_segment_filename', join(variantDir, 'segment_%05d.ts'),
            playlistPath,
          ],
          outputDir,
          res.name,
        );

        // Update progress
        const progress = Math.floor((resolutions.indexOf(res) + 1) / resolutions.length * 90);
        await this.prisma.transcodeJob.update({
          where: { id: job.id },
          data: { progress },
        });
      }

      // Generate master playlist referencing all variants
      this.generateMasterPlaylist(resolutions, masterPlaylist);
      }

      // Generate thumbnails
      await this.generateThumbnails(sourcePath, join(outputDir, 'thumbnails'), outputDir);

      // Publish all outputs before marking the DB job complete.
      // (useLocalStorage was determined above for the source download)

      if (useLocalStorage) {
        // Local filesystem mode: copy output files to local storage directory
        const localDir = this.config.get<string>('STORAGE_LOCAL_DIR') || '/tmp/cloudplay-storage';
        const base = resolvePath(localDir);
        for (const file of this.filesIn(outputDir)) {
          if (file === sourcePath) continue;
          const relPath = relative(outputDir, file).split('\\').join('/');
          const key = `hls/${asset.id}/${relPath}`;
          const fullPath = normalize(resolvePath(localDir, key));
          if (!fullPath.startsWith(base + '/')) throw new Error('PATH_TRAVERSAL_BLOCKED');
          mkdirSync(dirname(fullPath), { recursive: true });
          copyFileSync(file, fullPath);
        }
      } else {
        // S3 mode: upload to S3/MinIO
        const storage = this.storageClient();
        const bucket = this.config.get<string>('STORAGE_BUCKET') || 'cloudplay-video';
        for (const file of this.filesIn(outputDir)) {
          if (file === sourcePath) continue;
          const key = `hls/${asset.id}/${relative(outputDir, file).split('\\').join('/')}`;
          const type = file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : file.endsWith('.ts') ? 'video/mp2t' : 'image/jpeg';
          await storage.send(new PutObjectCommand({Bucket: bucket, Key: key, Body: createReadStream(file), ContentType: type}));
        }
      }
      // Update media asset with HLS manifest key
      const hlsManifestKey = `hls/${asset.id}/master.m3u8`;
      await this.prisma.mediaAsset.update({
        where: { id: asset.id },
        data: {
          hlsManifestKey,
          status: 'ACTIVE',
        },
      });

      // Complete transcode job
      await this.prisma.transcodeJob.update({
        where: { id: job.id },
        data: { status: 'COMPLETED', progress: 100 },
      });

      this.logger.log(`Transcoding complete for ${asset.id}. HLS manifest: ${hlsManifestKey}`);

    } catch (err: any) {
      this.logger.error(`Transcoding failed for ${asset.id}: TRANSCODE_FAILED`);

      // Update job with error
      await this.prisma.transcodeJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', error: 'TRANSCODE_FAILED' },
      });

      // Update asset status
      await this.prisma.mediaAsset.update({
        where: { id: asset.id },
        data: { status: 'FAILED' },
      });
      throw new Error('TRANSCODE_FAILED');
    } finally {
      this.inflight--;
      rmSync(outputDir, { recursive: true, force: true });
    }
  }

  /**
   * Load tenant-scoped transcoding profiles from the DB.
   * Returns profiles sorted by height descending (highest quality first).
   */
  private async loadProfiles(tenantId: string): Promise<{ name: string; width: number; height: number; bitrate: string }[]> {
    try {
      const profiles = await this.prisma.transcodingProfile.findMany({
        where: { tenantId, enabled: true },
        orderBy: { heightPx: 'desc' },
      });
      return profiles.map(p => ({
        name: p.name,
        width: p.widthPx,
        height: p.heightPx,
        bitrate: `${p.bitrateKbps}k`,
      }));
    } catch {
      // TranscodingProfile table may not exist in older deployments — fall
      // back to the hardcoded ladder. Never crash the worker on schema drift.
      return [];
    }
  }

  /**
   * Build the resolution ladder for a source.
   * Uses tenant profiles if available, else the hardcoded default ladder.
   * Filters/clamps to the source dimensions (never upscale).
   */
  private async buildResolutionLadder(
    tenantId: string | undefined,
    sourceSize: { width: number; height: number },
  ): Promise<{ name: string; width: number; height: number; bitrate: string }[]> {
    const profiles = tenantId ? await this.loadProfiles(tenantId) : [];
    const base = profiles.length > 0 ? profiles : [
      { name: '1080p', width: 1920, height: 1080, bitrate: '5000k' },
      { name: '720p', width: 1280, height: 720, bitrate: '2500k' },
      { name: '480p', width: 854, height: 480, bitrate: '1000k' },
      { name: '360p', width: 640, height: 360, bitrate: '700k' },
    ];
    return base
      .filter(r => r.height <= sourceSize.height)
      .map(r => {
        const factor = Math.min(r.width / sourceSize.width, r.height / sourceSize.height, 1);
        return { ...r, width: Math.floor(sourceSize.width * factor / 2) * 2, height: Math.floor(sourceSize.height * factor / 2) * 2 };
      })
      .filter(r => r.width >= 2 && r.height >= 2);
  }

  private async runFFmpeg(
    args: string[],
    cwd: string,
    label: string,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const ffmpegPath = this.config.get('FFMPEG_PATH') || 'ffmpeg';
      const child: ChildProcess = spawn(ffmpegPath, args, { cwd, timeout: 30 * 60 * 1000, killSignal: 'SIGKILL' });
      this.activeProcesses.add(child);
      this.logger.debug(`FFmpeg[${label}] started`);
      // Consume pipes to avoid deadlocks, but never log arbitrary media metadata
      // or raw stderr (which may include paths, signed URLs or embedded secrets).
      child.stdout?.resume(); child.stderr?.resume();
      child.on('error', () => { this.activeProcesses.delete(child); reject(new Error('MEDIA_PROCESS_FAILED')); });
      child.on('close', code => { this.activeProcesses.delete(child); code === 0 ? resolve() : reject(new Error('MEDIA_PROCESS_FAILED')); });
    });
  }

  private storageClient(): S3Client {
    const accessKeyId = this.config.get<string>('STORAGE_ACCESS_KEY');
    const secretAccessKey = this.config.get<string>('STORAGE_SECRET_KEY');
    if (!accessKeyId || !secretAccessKey) throw new Error('Storage credentials not configured');
    return new S3Client({endpoint: this.config.get<string>('STORAGE_ENDPOINT') || 'http://localhost:9000', region: this.config.get<string>('STORAGE_REGION') || 'us-east-1', forcePathStyle: true, maxAttempts: 3, requestHandler: { connectionTimeout: 5000, requestTimeout: 120000 }, credentials: {accessKeyId, secretAccessKey}});
  }

  private filesIn(dir: string): string[] {
    return readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? this.filesIn(path) : [path]; });
  }

  private async probeDimensions(source: string): Promise<{width: number; height: number}> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.config.get<string>('FFPROBE_PATH') || 'ffprobe', ['-v', 'error', ...localMediaInput(source), '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json'], { timeout: 15000, killSignal: 'SIGKILL' });
      let output = ''; child.stdout.on('data', chunk => { output += chunk.toString(); if (output.length > 65536) child.kill('SIGKILL'); });
      child.stderr.resume();
      child.on('error', () => reject(new Error('MEDIA_PROBE_FAILED'))); child.on('close', code => {
        try {
          const data = JSON.parse(output) as {streams?: {width?: number; height?: number}[]};
          const width = data.streams?.[0]?.width, height = data.streams?.[0]?.height;
          if (code !== 0 || !width || !height || width < 2 || height < 2) throw new Error('invalid video dimensions');
          resolve({width, height});
        } catch { reject(new Error('ffprobe could not read source dimensions')); }
      });
    });
  }

  private generateMasterPlaylist(resolutions: {name: string; width: number; height: number; bitrate: string}[], masterPath: string): void {
    const lines = ['#EXTM3U'];
    for (const r of resolutions) {
      lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${(parseInt(r.bitrate, 10) + 128) * 1000},RESOLUTION=${r.width}x${r.height}`, `${r.name}/playlist.m3u8`);
    }
    writeFileSync(masterPath, lines.join('\n') + '\n');
  }

  private async generateThumbnails(sourcePath: string, thumbDir: string, cwd: string): Promise<void> {
    mkdirSync(thumbDir, { recursive: true });
    // Generate thumbnails at 5s intervals
    await this.runFFmpeg(
      [
        ...localMediaInput(sourcePath),
        '-vf', "select='isnan(prev_selected_t)+gte(t-prev_selected_t,5)',scale=320:-2,format=yuvj420p",
        '-fps_mode', 'vfr',
        '-vframes', '10',
        `${thumbDir}/thumb_%02d.jpg`,
      ],
      cwd,
      'thumbnails',
    );
    if (!readdirSync(thumbDir).some(name => name.endsWith('.jpg'))) throw new Error('FFmpeg produced no thumbnail');
  }
}

@Module({ imports: [ConfigModule.forRoot({ isGlobal: true })], providers: [PrismaService] })
export class WorkerMediaModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkerMediaModule.name);
  private worker: Worker | null = null;
  private ioRedis: IORedis | null = null;
  private processor: MediaProcessor;
  private queue: Queue | null = null;
  private dispatchTimer: NodeJS.Timeout | null = null;
  private dispatching = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.processor = new MediaProcessor(config, prisma);
  }

  async onModuleInit() {
    this.ioRedis = new IORedis(
      this.config.get('REDIS_URL') || 'redis://localhost:6379',
      { maxRetriesPerRequest: null },
    );

    this.queue = new Queue('media-transcode', { connection: this.ioRedis });

    const workerOptions: WorkerOptions = {
      connection: this.ioRedis,
      concurrency: Number(this.config.get('MEDIA_WORKER_CONCURRENCY')) || 2,
    };

    this.worker = new Worker(
      'media-transcode',
      async (job: any) => {
        this.logger.log(`Processing job ${job.id}: ${job.name}`);
        await this.processor.processTranscode(job.data.mediaAssetId, job.data.transcodeJobId);
      },
      workerOptions,
    );

    this.worker.on('completed', (job: any) => {
      this.logger.log(`Job ${job.id} completed`);
    });

    this.worker.on('failed', (job: any, err: Error) => {
      this.logger.error(`Job ${job?.id || 'unknown'} failed: TRANSCODE_FAILED`);
    });

    await this.dispatchQueued();
    this.dispatchTimer = setInterval(() => { void this.dispatchQueued(); }, 5000);
    this.logger.log('Media worker started — listening on queue "media-transcode"');
  }

  private async dispatchQueued(): Promise<void> {
    if (this.dispatching || !this.queue) return;
    this.dispatching = true;
    try {
      const jobs = await this.prisma.transcodeJob.findMany({where: {status: 'queued'}, take: 100, orderBy: {createdAt: 'asc'}});
      for (const job of jobs) {
        await this.queue.add('transcode', {mediaAssetId: job.mediaAssetId, transcodeJobId: job.id},
          {jobId: job.id, attempts: 3, backoff: {type: 'exponential', delay: 5000}, removeOnComplete: false, removeOnFail: false});
      }
    } catch (error) { this.logger.error('Queue dispatch failed: QUEUE_UNAVAILABLE'); }
    finally { this.dispatching = false; }
  }

  async onModuleDestroy() {
    if (this.dispatchTimer) clearInterval(this.dispatchTimer);
    // Kill any in-flight FFmpeg processes before closing the queue so they
    // don't become orphaned. Their jobs will be retried on next dispatch.
    this.processor.killActiveProcesses();
    if (this.worker) await this.worker.close();
    if (this.queue) await this.queue.close();
    if (this.ioRedis) await this.ioRedis.quit();
  }
}

async function bootstrap() {
  const app = await NestFactory.create(WorkerMediaModule, { bufferLogs: false });
  // Run onModuleDestroy on SIGTERM/SIGINT so the BullMQ worker, queue, Redis
  // connection and Prisma client close gracefully (matches the API bootstrap).
  app.enableShutdownHooks();
  await app.listen(3004, '0.0.0.0');
}

// Only auto-bootstrap when run as the main module (node dist/worker.js).
// When imported by the test/bootstrap harness, the module is initialized
// explicitly with a overridden PrismaService.
if (require.main === module) {
  bootstrap();
}
