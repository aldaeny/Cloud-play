/**
 * Real BullMQ Worker Transcode Test
 *
 * Creates a real transcode job in the database, waits for the running worker
 * (connected to Redis + PostgreSQL) to pick it up via dispatchQueued(), and
 * verifies the complete pipeline:
 *
 * DB job (queued) → worker polls → BullMQ dispatch → FFmpeg transcode →
 * local storage upload → DB update (ACTIVE/COMPLETED) → API playback
 */
import pg from 'pg';
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, copyFileSync } from 'fs';
import { join } from 'path';
import { spawn } from 'child_process';
import { tmpdir } from 'os';

const ready = JSON.parse(readFileSync('/tmp/cloudplay-staging.json', 'utf-8'));
const baseUrl = 'http://localhost:3000';
const tenantId = ready.tenantId;
const storageDir = '/tmp/cloudplay-storage';

const client = new pg.Client({
  host: '127.0.0.1', port: ready.pgPort,
  user: 'cloudplay_staging', password: ready.pgPassword, database: 'postgres',
});
await client.connect();

// ─── Step 1: Create a real test video ─────────────────────────────────────
console.log('\n=== Step 1: Create real test video ===');
const testVideoPath = join(tmpdir(), 'worker-test-input.mp4');
await new Promise((resolve, reject) => {
  const child = spawn('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'testsrc=duration=8:size=640x360:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=330:duration=8',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', testVideoPath,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.on('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exited ${code}`)));
});
console.log(`✅ Test video: ${statSync(testVideoPath).size} bytes`);

// ─── Step 2: Create database records + upload source ──────────────────────
console.log('\n=== Step 2: Create DB records + upload source ===');
const titleId = crypto.randomUUID();
const assetId = crypto.randomUUID();
const jobId = crypto.randomUUID();
const sourceKey = `source/${assetId}/source.mp4`;

await client.query(
  `INSERT INTO "Title" (id, "tenantId", kind, state, "titleAr", "titleEn", "maturityRating", "originalLanguage", "genres", "createdAt") VALUES ($1,$2,'MOVIE','PUBLISHED','فيلم العامل','Worker Test Movie','G','ar',ARRAY['Test'],NOW())`,
  [titleId, tenantId]
);
await client.query(
  `INSERT INTO "MediaAsset" (id, "ownerType", "ownerId", "sourceKey", "sourceBucket", "mediaType", "status", "createdAt", "titleId") VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),$8)`,
  [assetId, 'title', titleId, sourceKey, 'cloudplay-video', 'video', 'uploaded', titleId]
);
await client.query(
  `INSERT INTO "TranscodeJob" (id, "mediaAssetId", status, progress, "createdAt", "updatedAt") VALUES ($1,$2,'queued',0,NOW(),NOW())`,
  [jobId, assetId]
);

// Copy source video to local storage
const sourceStoragePath = join(storageDir, sourceKey);
const { mkdirSync } = await import('fs');
mkdirSync(join(sourceStoragePath, '..'), { recursive: true });
copyFileSync(testVideoPath, sourceStoragePath);
console.log(`✅ Title: ${titleId}`);
console.log(`✅ MediaAsset: ${assetId}, sourceKey: ${sourceKey}`);
console.log(`✅ TranscodeJob: ${jobId} (status=queued)`);
console.log(`✅ Source uploaded to local storage: ${statSync(sourceStoragePath).size} bytes`);

// ─── Step 3: Wait for the worker to process the job ───────────────────────
console.log('\n=== Step 3: Wait for worker to process job ===');
console.log('  Worker polls every 5s for queued jobs. Waiting...');

let jobStatus = 'queued';
let attempts = 0;
const maxAttempts = 36; // 3 minutes max (36 × 5s)

while (attempts < maxAttempts) {
  await sleep(5000);
  const result = await client.query(`SELECT status, progress, error FROM "TranscodeJob" WHERE id=$1`, [jobId]);
  jobStatus = result.rows[0]?.status || 'unknown';
  const progress = result.rows[0]?.progress || 0;
  console.log(`  [${attempts + 1}/${maxAttempts}] Job status: ${jobStatus}, progress: ${progress}%`);

  if (jobStatus === 'COMPLETED') break;
  if (jobStatus === 'FAILED') {
    console.error(`  ❌ Job FAILED: ${result.rows[0]?.error}`);
    break;
  }
  attempts++;
}

if (jobStatus !== 'COMPLETED') {
  console.error(`❌ Worker did not complete the job in time. Final status: ${jobStatus}`);
  process.exit(1);
}

console.log(`✅ Worker completed the transcode job!`);

// ─── Step 4: Verify the output ────────────────────────────────────────────
console.log('\n=== Step 4: Verify output ===');

// Check MediaAsset
const assetResult = await client.query(`SELECT "hlsManifestKey", status FROM "MediaAsset" WHERE id=$1`, [assetId]);
console.log(`✅ MediaAsset: ${JSON.stringify(assetResult.rows[0])}`);
if (assetResult.rows[0]?.status !== 'ACTIVE') {
  console.error(`❌ MediaAsset status is not ACTIVE`);
  process.exit(1);
}

const hlsManifestKey = assetResult.rows[0].hlsManifestKey;
console.log(`✅ HLS manifest key: ${hlsManifestKey}`);

// Check HLS files in local storage
const hlsDir = join(storageDir, hlsManifestKey.replace('/master.m3u8', ''));
if (!existsSync(hlsDir)) {
  console.error(`❌ HLS output directory not found: ${hlsDir}`);
  process.exit(1);
}

const allFiles = listFiles(hlsDir);
console.log(`✅ HLS output files: ${allFiles.length}`);
for (const f of allFiles) {
  const relPath = f.slice(hlsDir.length + 1);
  console.log(`  ${relPath}: ${statSync(f).size} bytes`);
}

// Verify master playlist
const masterPath = join(hlsDir, 'master.m3u8');
if (!existsSync(masterPath)) {
  console.error(`❌ master.m3u8 not found`);
  process.exit(1);
}
const masterText = readFileSync(masterPath, 'utf8');
console.log(`✅ Master playlist:\n${masterText.split('\n').map(l => '  ' + l).join('\n')}`);

// Find and verify variant playlist
const variantDirs = readdirSync(hlsDir).filter(d => existsSync(join(hlsDir, d, 'playlist.m3u8')));
if (variantDirs.length === 0) {
  console.error(`❌ No variant playlist found`);
  process.exit(1);
}
const variantDir = join(hlsDir, variantDirs[0]);
const variantText = readFileSync(join(variantDir, 'playlist.m3u8'), 'utf8');
console.log(`✅ Variant playlist (${variantDirs[0]}/playlist.m3u8):\n${variantText.split('\n').map(l => '  ' + l).join('\n')}`);

// Verify segments exist and have real bytes
const segments = readdirSync(variantDir).filter(f => f.endsWith('.ts'));
console.log(`✅ Segments: ${segments.length}`);
let totalBytes = 0;
for (const seg of segments) {
  const size = statSync(join(variantDir, seg)).size;
  totalBytes += size;
  if (size < 100) {
    console.error(`❌ Segment ${seg} is only ${size} bytes`);
    process.exit(1);
  }
}
console.log(`✅ Total segment bytes: ${totalBytes}`);

// ─── Step 5: Test playback through the API ────────────────────────────────
console.log('\n=== Step 5: Test playback via API ===');
await client.end();

const getRes = await fetch(`${baseUrl}/get.php?username=staging&password=staging-viewer&type=vod&id=${titleId}&output=hls`, { redirect: 'manual' });
console.log(`✅ get.php: status=${getRes.status}`);
if (getRes.status !== 302) { console.error('get.php failed'); process.exit(1); }

const masterRes = await fetch(`${baseUrl}${getRes.headers.get('location')}`);
console.log(`✅ Master manifest: status=${masterRes.status}, content-type=${masterRes.headers.get('content-type')}`);

const masterProxyText = await masterRes.text();
const variantMatch = masterProxyText.match(/\/iptv\/segment\/[^\s]+/);
const variantRes = await fetch(`${baseUrl}${variantMatch[0]}`);
console.log(`✅ Variant playlist: status=${variantRes.status}`);

const variantProxyText = await variantRes.text();
const segMatch = variantProxyText.match(/\/iptv\/segment\/[^\s]+/);
const segRes = await fetch(`${baseUrl}${segMatch[0]}`);
const segBuffer = Buffer.from(await segRes.arrayBuffer());
console.log(`✅ Media segment: status=${segRes.status}, bytes=${segBuffer.length}`);
if (segBuffer.length < 100) { console.error('Segment too small'); process.exit(1); }

console.log('\n══════════════════════════════════════════════════════════════');
console.log('🎉 REAL BULLMQ WORKER TRANSCODE VERIFIED:');
console.log('   DB job → worker poll → BullMQ dispatch → FFmpeg → storage → API playback');
console.log('══════════════════════════════════════════════════════════════');

// ─── Helpers ─────────────────────────────────────────────────────────────
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function listFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) results.push(...listFiles(full));
    else results.push(full);
  }
  return results;
}
