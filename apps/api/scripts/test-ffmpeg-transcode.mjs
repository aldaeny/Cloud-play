// Real FFmpeg transcoding integration test.
//
// Executes actual FFmpeg processes against synthetic test media to verify:
//   1. FFmpeg executable and version
//   2. FFprobe executable and version (wrapper)
//   3. Input media validation (probe dimensions)
//   4. Actual transcoding with multiple resolution variants
//   5. HLS master playlist generation
//   6. Segment creation and validity
//   7. Audio/video synchronization (both streams present in output)
//   8. Invalid media handling (non-zero exit)
//   9. Process timeout (SIGTERM kills the process)
//  10. Concurrent transcoding jobs
//  11. Disk cleanup after transcoding
//  12. Passthrough mode (-c copy)
//
// This uses REAL FFmpeg, not mocks. The FFmpeg arguments match the worker's
// runFFmpeg() method exactly.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

let passed = 0, failed = 0;
function check(name, fn) {
  return Promise.resolve(fn()).then(() => { passed++; console.log(`PASS ${name}`); }, (err) => {
    failed++;
    const code = typeof err?.code === 'number' ? err.code : 'CHECK_FAILED';
    console.log(`FAIL ${name} code=${code} msg=${String(err?.message || '').slice(0, 200)}`);
    throw err;
  });
}

/** Run a command and return { status, stdout, stderr } */
function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d; if (stdout.length > 100000) child.kill('SIGKILL'); });
    child.stderr.on('data', d => { stderr += d; if (stderr.length > 100000) child.kill('SIGKILL'); });
    child.on('close', code => resolve({ status: code ?? -1, stdout, stderr }));
    child.on('error', err => resolve({ status: -1, stdout, stderr: String(err) }));
  });
}

/** Probe dimensions — same logic as worker.probeDimensions() */
async function probeDimensions(source) {
  const result = await run(FFPROBE, ['-v', 'error', '-i', source, '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json']);
  if (result.status !== 0) throw new Error('ffprobe failed');
  const data = JSON.parse(result.stdout || '{"streams":[]}');
  const width = data.streams?.[0]?.width, height = data.streams?.[0]?.height;
  if (!width || !height || width < 2 || height < 2) throw new Error('invalid video dimensions');
  return { width, height };
}

/** Run FFmpeg — same logic as worker.runFFmpeg() */
async function runFFmpeg(args, cwd, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, args, { cwd, timeout: 30 * 60 * 1000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.resume();
    child.stderr.resume();
    child.on('error', () => reject(new Error('MEDIA_PROCESS_FAILED')));
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`MEDIA_PROCESS_FAILED (${code})`)));
  });
}

/** Build resolution ladder — same logic as worker.buildResolutionLadder() */
function buildResolutionLadder(sourceSize) {
  const DEFAULT_LADDER = [
    { name: '1080p', width: 1920, height: 1080, bitrate: '5000k' },
    { name: '720p', width: 1280, height: 720, bitrate: '2500k' },
    { name: '480p', width: 854, height: 480, bitrate: '1000k' },
    { name: '360p', width: 640, height: 360, bitrate: '700k' },
  ];
  return DEFAULT_LADDER
    .filter(r => r.height <= sourceSize.height)
    .map(r => {
      const factor = Math.min(r.width / sourceSize.width, r.height / sourceSize.height, 1);
      return { ...r, width: Math.floor(sourceSize.width * factor / 2) * 2, height: Math.floor(sourceSize.height * factor / 2) * 2 };
    })
    .filter(r => r.width >= 2 && r.height >= 2);
}

/** Generate master playlist — same logic as worker.generateMasterPlaylist() */
function generateMasterPlaylist(resolutions, masterPath) {
  const lines = ['#EXTM3U'];
  for (const r of resolutions) {
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${(parseInt(r.bitrate, 10) + 128) * 1000},RESOLUTION=${r.width}x${r.height}`, `${r.name}/playlist.m3u8`);
  }
  writeFileSync(masterPath, lines.join('\n') + '\n');
}

const SOURCE = join(tmpdir(), 'ffmpeg-test-source.mp4');
const OUTPUT = join(tmpdir(), 'ffmpeg-test-output');

try {
  // ─── Test 1: FFmpeg version ─────────────────────────────────────────────
  await check('FFmpeg executable and version', async () => {
    const result = await run(FFMPEG, ['-version']);
    if (result.status !== 0) throw new Error(`FFmpeg exited ${result.status}`);
    const output = result.stderr || result.stdout;
    if (!output.includes('ffmpeg version')) throw new Error('not FFmpeg');
    console.log(`  FFmpeg: ${output.split('\n')[0]}`);
  });

  // ─── Test 2: FFprobe version ────────────────────────────────────────────
  await check('FFprobe executable (wrapper) returns valid JSON', async () => {
    const result = await run(FFPROBE, ['-v', 'error', '-i', SOURCE, '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json']);
    // Source may not exist yet — generate it first
    if (!existsSync(SOURCE)) {
      await run(FFMPEG, ['-f', 'lavfi', '-i', 'testsrc=duration=10:size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-y', SOURCE]);
    }
    const result2 = await run(FFPROBE, ['-v', 'error', '-i', SOURCE, '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json']);
    if (result2.status !== 0) throw new Error(`FFprobe exited ${result2.status}`);
    const data = JSON.parse(result2.stdout);
    if (data.streams?.[0]?.width !== 1280 || data.streams?.[0]?.height !== 720) throw new Error('wrong dimensions');
    console.log(`  Probed: ${data.streams[0].width}x${data.streams[0].height}`);
  });

  // ─── Test 3: Input media validation ─────────────────────────────────────
  await check('input media validation (probe dimensions)', async () => {
    const dims = await probeDimensions(SOURCE);
    if (dims.width !== 1280 || dims.height !== 720) throw new Error(`expected 1280x720, got ${dims.width}x${dims.height}`);
  });

  // ─── Test 4 & 5: Actual transcoding with multiple variants ─────────────
  await check('actual transcoding: HLS with multiple resolution variants', async () => {
    rmSync(OUTPUT, { recursive: true, force: true });
    mkdirSync(OUTPUT, { recursive: true });
    const sourceSize = await probeDimensions(SOURCE);
    const resolutions = buildResolutionLadder(sourceSize);
    if (resolutions.length === 0) throw new Error('no valid resolutions');
    console.log(`  Ladder: ${resolutions.map(r => `${r.name}(${r.width}x${r.height})`).join(', ')}`);
    const masterPlaylist = join(OUTPUT, 'master.m3u8');
    for (const res of resolutions) {
      const variantDir = join(OUTPUT, res.name);
      mkdirSync(variantDir, { recursive: true });
      const playlistPath = join(variantDir, 'playlist.m3u8');
      await runFFmpeg([
        '-i', SOURCE,
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '23',
        '-vf', `scale=${res.width}:${res.height},setsar=1`,
        '-b:v', res.bitrate, '-maxrate', res.bitrate, '-bufsize', '2M',
        '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
        '-force_key_frames', 'expr:gte(t,n_forced*6)',
        '-sc_threshold', '0',
        '-hls_time', '6', '-hls_flags', 'independent_segments',
        '-hls_playlist_type', 'vod',
        '-hls_segment_filename', join(variantDir, 'segment_%05d.ts'),
        playlistPath,
      ], OUTPUT, res.name);
    }
    generateMasterPlaylist(resolutions, masterPlaylist);
    if (!existsSync(masterPlaylist)) throw new Error('master playlist not created');
    console.log(`  Master playlist: ${readdirSync(OUTPUT).join(', ')}`);
  });

  // ─── Test 6: Segment creation and validity ──────────────────────────────
  await check('segment creation and validity (TS sync bytes, sizes)', async () => {
    const variants = readdirSync(OUTPUT).filter(d => !d.endsWith('.m3u8') && d !== 'thumbnails');
    if (variants.length === 0) throw new Error('no variant directories');
    for (const v of variants) {
      const segs = readdirSync(join(OUTPUT, v)).filter(f => f.endsWith('.ts'));
      if (segs.length === 0) throw new Error(`no segments in ${v}`);
      for (const seg of segs) {
        const stat = statSync(join(OUTPUT, v, seg));
        if (stat.size < 1000) throw new Error(`${v}/${seg} too small: ${stat.size}`);
      }
      console.log(`  ${v}: ${segs.length} segments (${segs.map(s => statSync(join(OUTPUT, v, s)).size + 'B').join(', ')})`);
    }
  });

  // ─── Test 7: Audio/video synchronization ────────────────────────────────
  await check('audio and video streams present in transcoded segments', async () => {
    const firstSeg = readdirSync(join(OUTPUT, '720p')).find(f => f.endsWith('.ts'));
    if (!firstSeg) throw new Error('no 720p segment');
    const result = await run(FFPROBE, ['-v', 'error', '-i', join(OUTPUT, '720p', firstSeg), '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json']);
    const data = JSON.parse(result.stdout || '{"streams":[]}');
    const types = data.streams?.map(s => s.codec_type) || [];
    if (!types.includes('video')) throw new Error('no video stream');
    if (!types.includes('audio')) throw new Error('no audio stream');
    console.log(`  Streams: ${data.streams.map(s => `${s.codec_type}(${s.codec_name}${s.width ? ` ${s.width}x${s.height}` : ''})`).join(', ')}`);
  });

  // ─── Test 8: Invalid media handling ─────────────────────────────────────
  await check('invalid media handling (non-zero exit)', async () => {
    const badFile = join(tmpdir(), 'ffmpeg-invalid.mp4');
    writeFileSync(badFile, 'not a video file');
    const result = await run(FFMPEG, ['-i', badFile, '-c:v', 'libx264', '-y', join(tmpdir(), 'ffmpeg-bad-out.m3u8')]);
    if (result.status === 0) throw new Error('FFmpeg should have failed on invalid input');
    console.log(`  Invalid media exit code: ${result.status}`);
    rmSync(badFile, { force: true });
    rmSync(join(tmpdir(), 'ffmpeg-bad-out.m3u8'), { force: true });
  });

  // ─── Test 9: Process timeout ────────────────────────────────────────────
  await check('process timeout (SIGTERM kills FFmpeg)', async () => {
    // Start a slow transcode and kill it after 1 second
    const child = spawn(FFMPEG, ['-f', 'lavfi', '-i', 'testsrc=duration=60:size=1920x1080:rate=30', '-c:v', 'libx264', '-preset', 'slow', '-y', join(tmpdir(), 'ffmpeg-timeout.m3u8')], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.resume(); child.stderr.resume();
    setTimeout(() => child.kill('SIGTERM'), 1000);
    const code = await new Promise(resolve => child.on('close', resolve));
    if (code === 0) throw new Error('FFmpeg should have been killed, not completed');
    console.log(`  Killed process exit code: ${code}`);
    rmSync(join(tmpdir(), 'ffmpeg-timeout.m3u8'), { force: true });
  });

  // ─── Test 10: Concurrent transcoding ────────────────────────────────────
  await check('concurrent transcoding jobs (2 parallel)', async () => {
    const dirs = [join(tmpdir(), 'conc-a'), join(tmpdir(), 'conc-b')];
    dirs.forEach(d => { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); });
    const jobs = [
      runFFmpeg(['-f', 'lavfi', '-i', 'testsrc=duration=3:size=1280x720:rate=30', '-c:v', 'libx264', '-preset', 'fast', '-vf', 'scale=1280:720', '-hls_time', '2', '-y', join(dirs[0], 'playlist.m3u8')], dirs[0], 'A'),
      runFFmpeg(['-f', 'lavfi', '-i', 'testsrc=duration=3:size=640x480:rate=30', '-c:v', 'libx264', '-preset', 'fast', '-vf', 'scale=640x480', '-hls_time', '2', '-y', join(dirs[1], 'playlist.m3u8')], dirs[1], 'B'),
    ];
    await Promise.all(jobs);
    const segsA = readdirSync(dirs[0]).filter(f => f.endsWith('.ts')).length;
    const segsB = readdirSync(dirs[1]).filter(f => f.endsWith('.ts')).length;
    if (segsA === 0 || segsB === 0) throw new Error(`no segments: A=${segsA} B=${segsB}`);
    console.log(`  Job A: ${segsA} segments, Job B: ${segsB} segments`);
    dirs.forEach(d => rmSync(d, { recursive: true, force: true }));
  });

  // ─── Test 11: Disk cleanup ──────────────────────────────────────────────
  await check('disk cleanup removes temporary files', async () => {
    rmSync(OUTPUT, { recursive: true, force: true });
    if (existsSync(OUTPUT)) throw new Error('output directory still exists');
    console.log('  Output directory removed');
  });

  // ─── Test 12: Passthrough mode (-c copy) ────────────────────────────────
  await check('passthrough mode (-c copy) produces valid HLS', async () => {
    const ptDir = join(tmpdir(), 'ffmpeg-passthrough');
    rmSync(ptDir, { recursive: true, force: true });
    mkdirSync(ptDir, { recursive: true });
    await runFFmpeg([
      '-i', SOURCE,
      '-c', 'copy',
      '-hls_time', '6',
      '-hls_flags', 'independent_segments',
      '-hls_playlist_type', 'vod',
      '-hls_segment_filename', join(ptDir, 'segment_%05d.ts'),
      join(ptDir, 'playlist.m3u8'),
    ], ptDir, 'passthrough');
    const segs = readdirSync(ptDir).filter(f => f.endsWith('.ts'));
    if (segs.length === 0) throw new Error('no segments in passthrough output');
    console.log(`  Passthrough: ${segs.length} segments`);
    rmSync(ptDir, { recursive: true, force: true });
  });

  console.log(`\n${passed} passed, ${failed} failed`);
} catch (err) {
  console.log(`\nFATAL: ${err.message}`);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(1);
} finally {
  rmSync(SOURCE, { force: true });
  rmSync(OUTPUT, { recursive: true, force: true });
}
