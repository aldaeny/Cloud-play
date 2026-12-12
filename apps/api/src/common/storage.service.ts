import { Injectable } from '@nestjs/common';
import { Readable } from 'stream';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createWriteStream, createReadStream, existsSync, mkdirSync, statSync, unlinkSync, rmSync } from 'fs';
import { join, dirname, normalize, resolve as resolvePath } from 'path';
import { randomUUID } from 'crypto';

export interface PresignedUpload { uploadUrl: string; objectKey: string; contentType: string }
export interface PresignedDownload { downloadUrl: string; objectKey: string; expiresIn: number }

/** Result of a ranged object-storage fetch for VOD streaming. */
export interface StorageStreamResult {
  status: number;
  headers: Record<string, string | number | undefined>;
  body: Readable;
}

/**
 * Storage abstraction that supports two backends:
 *
 * - `s3` (default): MinIO/S3-compatible object storage via presigned URLs.
 *   Used in production and when STORAGE_MODE=s3 (or unset with credentials).
 *
 * - `local`: Local filesystem storage. Used when STORAGE_MODE=local or when
 *   S3 credentials are not configured. Enables the full upload→transcode→
 *   playback pipeline without external object storage. Files are stored under
 *   STORAGE_LOCAL_DIR (default: /tmp/cloudplay-storage).
 *
 * Both modes implement the same interface so the rest of the application
 * (MediaService, VodDeliveryService, worker) works unchanged.
 */
@Injectable()
export class StorageService {
  /** Whether to use local filesystem instead of S3. */
  private get useLocal(): boolean {
    return process.env.STORAGE_MODE === 'local' || !process.env.STORAGE_ACCESS_KEY || !process.env.STORAGE_SECRET_KEY;
  }

  /** Root directory for local storage. */
  private get localDir(): string {
    return process.env.STORAGE_LOCAL_DIR || '/tmp/cloudplay-storage';
  }

  /** Resolve a safe local filesystem path for an object key (prevents traversal). */
  private localPath(objectKey: string): string {
    const base = resolvePath(this.localDir);
    const full = normalize(join(base, objectKey));
    // Path traversal prevention: resolved path must be under base
    if (!full.startsWith(base + '/') && full !== base) {
      throw new Error('PATH_TRAVERSAL_BLOCKED');
    }
    return full;
  }

  // ═══════════════════════════════════════════════════════════════
  // S3 backend (unchanged from original)
  // ═══════════════════════════════════════════════════════════════

  private client(endpoint: string): S3Client {
    const accessKeyId = process.env.STORAGE_ACCESS_KEY;
    const secretAccessKey = process.env.STORAGE_SECRET_KEY;
    if (!accessKeyId || !secretAccessKey) throw new Error('Storage credentials are not configured');
    return new S3Client({ endpoint, region: process.env.STORAGE_REGION || 'us-east-1', forcePathStyle: true, maxAttempts: 3, requestHandler: { connectionTimeout: 5000, requestTimeout: 120000 },
      credentials: { accessKeyId, secretAccessKey } });
  }
  private get bucket(): string { return process.env.STORAGE_BUCKET || 'cloudplay-video'; }
  private get internalEndpoint(): string { return process.env.STORAGE_ENDPOINT || 'http://localhost:9000'; }
  private get publicEndpoint(): string { return process.env.STORAGE_PUBLIC_ENDPOINT || this.internalEndpoint; }

  // ═══════════════════════════════════════════════════════════════
  // Unified interface (dispatches to S3 or local)
  // ═══════════════════════════════════════════════════════════════

  /**
   * Get a presigned upload URL (S3) or a local upload token (local mode).
   *
   * In local mode, the returned `uploadUrl` is a relative API path that the
   * frontend POSTs the file to directly (multipart). The `objectKey` is the
   * filesystem path under the local storage directory.
   */
  async getPresignedUploadUrl(objectKey: string, contentType: string, expiresIn = 3600): Promise<PresignedUpload> {
    if (this.useLocal) {
      // In local mode, return a relative upload URL that the frontend posts to.
      // The actual file write happens via the local upload endpoint.
      return {
        uploadUrl: `/api/media/local-upload/${encodeURIComponent(objectKey)}`,
        objectKey,
        contentType,
      };
    }
    const uploadUrl = await getSignedUrl(this.client(this.publicEndpoint), new PutObjectCommand({ Bucket: this.bucket, Key: objectKey, ContentType: contentType }), { expiresIn });
    return { uploadUrl, objectKey, contentType };
  }

  async getPresignedDownloadUrl(objectKey: string, expiresIn = 600): Promise<PresignedDownload> {
    if (this.useLocal) {
      // In local mode, return a relative download URL
      return {
        downloadUrl: `/api/media/local-download/${encodeURIComponent(objectKey)}`,
        objectKey,
        expiresIn,
      };
    }
    const downloadUrl = await getSignedUrl(this.client(this.publicEndpoint), new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }), { expiresIn });
    return { downloadUrl, objectKey, expiresIn };
  }

  async uploadFile(objectKey: string, data: Buffer, contentType: string): Promise<void> {
    if (this.useLocal) {
      const fullPath = this.localPath(objectKey);
      mkdirSync(dirname(fullPath), { recursive: true });
      const stream = createWriteStream(fullPath);
      return new Promise((resolve, reject) => {
        stream.on('error', reject);
        stream.on('finish', () => resolve());
        stream.end(data);
      });
    }
    await this.client(this.internalEndpoint).send(new PutObjectCommand({ Bucket: this.bucket, Key: objectKey, Body: data, ContentType: contentType }));
  }

  async downloadFile(objectKey: string): Promise<Buffer> {
    if (this.useLocal) {
      const fullPath = this.localPath(objectKey);
      if (!existsSync(fullPath)) throw new Error('OBJECT_NOT_FOUND');
      const { readFile } = await import('fs/promises');
      return readFile(fullPath);
    }
    const result = await this.client(this.internalEndpoint).send(new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }));
    if (!result.Body) throw new Error('Empty S3 response body');
    return Buffer.from(await result.Body.transformToByteArray());
  }

  async downloadBounded(objectKey: string, maxBytes: number): Promise<Buffer> {
    if (this.useLocal) {
      const fullPath = this.localPath(objectKey);
      if (!existsSync(fullPath)) throw new Error('OBJECT_NOT_FOUND');
      const stat = statSync(fullPath);
      if (stat.size > maxBytes) throw new Error('OBJECT_TOO_LARGE');
      const { readFile } = await import('fs/promises');
      return readFile(fullPath);
    }
    const result = await this.client(this.internalEndpoint).send(new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }));
    if (!result.Body || (result.ContentLength !== undefined && result.ContentLength > maxBytes)) {
      if(result.Body){const stream=result.Body as unknown as {destroy?:()=>void};if(stream.destroy)stream.destroy();else await result.Body.transformToWebStream().cancel();}
      throw new Error('OBJECT_TOO_LARGE');
    }
    const parts: Buffer[] = []; let size = 0;
    for await (const chunk of result.Body as AsyncIterable<Uint8Array>) {
      size += chunk.length; if (size > maxBytes) throw new Error('OBJECT_TOO_LARGE');
      parts.push(Buffer.from(chunk));
    }
    return Buffer.concat(parts);
  }

  async objectExists(objectKey: string): Promise<boolean> {
    if (this.useLocal) {
      const fullPath = this.localPath(objectKey);
      return existsSync(fullPath);
    }
    try {
      await this.client(this.internalEndpoint).send(new HeadObjectCommand({ Bucket: this.bucket, Key: objectKey }));
      return true;
    } catch (error) {
      if (typeof error === 'object' && error !== null && '$metadata' in error) {
        const metadata = (error as { $metadata?: { httpStatusCode?: number } }).$metadata;
        if (metadata?.httpStatusCode === 404) return false;
      }
      throw error;
    }
  }

  async checkConnectivity(): Promise<boolean> {
    if (this.useLocal) {
      try {
        mkdirSync(this.localDir, { recursive: true });
        return existsSync(this.localDir);
      } catch {
        return false;
      }
    }
    try { await this.client(this.internalEndpoint).send(new HeadBucketCommand({ Bucket: this.bucket })); return true; } catch { return false; }
  }

  /**
   * Stream an object from storage without buffering — for VOD HLS manifests
   * and media segments. Supports Range requests for VOD seeking.
   */
  async streamObject(objectKey: string, range?: string): Promise<StorageStreamResult> {
    if (this.useLocal) {
      const fullPath = this.localPath(objectKey);
      if (!existsSync(fullPath)) throw new Error('OBJECT_NOT_FOUND');
      const stat = statSync(fullPath);
      const totalSize = stat.size;

      // Parse Range header
      let start = 0, end = totalSize - 1, status = 200;
      if (range) {
        const match = range.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          start = parseInt(match[1], 10);
          end = match[2] ? parseInt(match[2], 10) : totalSize - 1;
          status = 206;
        }
      }

      const stream = createReadStream(fullPath, { start, end });
      const contentLength = end - start + 1;
      const headers: Record<string, string | number | undefined> = {
        'content-length': contentLength,
        'content-type': this.guessContentType(objectKey),
        'accept-ranges': 'bytes',
      };
      if (status === 206) {
        headers['content-range'] = `bytes ${start}-${end}/${totalSize}`;
      }
      return { status, headers, body: stream };
    }

    // S3 mode (unchanged)
    const commandInput: ConstructorParameters<typeof GetObjectCommand>[0] = {
      Bucket: this.bucket, Key: objectKey,
    };
    if (range) commandInput.Range = range;
    const result = await this.client(this.internalEndpoint).send(new GetObjectCommand(commandInput));
    if (!result.Body) throw new Error('Empty S3 response body');
    const status = result.$metadata.httpStatusCode === 206 ? 206 : 200;
    const headers: Record<string, string | number | undefined> = {};
    if (result.ContentLength !== undefined) headers['content-length'] = result.ContentLength;
    if (result.ContentRange) headers['content-range'] = result.ContentRange;
    if (result.ContentType) headers['content-type'] = result.ContentType;
    if (result.ETag) headers['etag'] = result.ETag;
    if (status === 206) headers['accept-ranges'] = 'bytes';
    return { status, headers, body: result.Body as Readable };
  }

  /** Delete an object from storage. */
  async deleteObject(objectKey: string): Promise<void> {
    if (this.useLocal) {
      const fullPath = this.localPath(objectKey);
      if (existsSync(fullPath)) unlinkSync(fullPath);
      return;
    }
    const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    await this.client(this.internalEndpoint).send(new DeleteObjectCommand({ Bucket: this.bucket, Key: objectKey }));
  }

  /** Guess content type from file extension. */
  private guessContentType(objectKey: string): string {
    const ext = objectKey.split('.').pop()?.toLowerCase();
    const types: Record<string, string> = {
      '.m3u8': 'application/vnd.apple.mpegurl',
      '.mp4': 'video/mp4',
      '.mov': 'video/quicktime',
      '.ts': 'video/mp2t',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.mp3': 'audio/mpeg',
      '.json': 'application/json',
    };
    return types[`.${ext}`] || 'application/octet-stream';
  }

  /** Whether local mode is active (for diagnostics). */
  isLocalMode(): boolean {
    return this.useLocal;
  }
}
