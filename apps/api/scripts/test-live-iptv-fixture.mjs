/**
 * Local IPTV Fixture Provider — Live Streaming Verification
 *
 * Tests the FULL live streaming path with a deterministic local fixture:
 * 1. Starts a local HTTP server serving real HLS content (FFmpeg-generated)
 * 2. Encrypts the fixture URL using AES-256-GCM (same as XtreamServersService)
 * 3. Updates ExternalServer.endpointEncrypted in the database
 * 4. Tests: Channel selection → get.php → token → IPTV proxy →
 *    fetch from fixture → rewrite HLS → stream segments → client gets real bytes
 */
import pg from 'pg';
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, mkdirSync, createReadStream } from 'fs';
import { join, resolve as resolvePath, normalize } from 'path';
import { createServer } from 'http';
import { createCipheriv, randomBytes } from 'crypto';
import { spawn } from 'child_process';

const ready = JSON.parse(readFileSync('/tmp/cloudplay-staging.json', 'utf-8'));
const baseUrl = 'http://localhost:3000';
const tenantId = ready.tenantId;
const storageDir = '/tmp/cloudplay-storage';

const client = new pg.Client({
  host: '127.0.0.1', port: ready.pgPort,
  user: 'cloudplay_staging', password: ready.pgPassword, database: 'postgres',
});
await client.connect();

// ─── Encryption helper (replicates XtreamServersService.encryptSecret) ────
const ENCRYPTION_KEY = Buffer.from('a'.repeat(64), 'hex'); // matches staging-deploy.mjs

function encryptSecret(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(p => p.toString('base64')).join('.');
}

// ─── Step 1: Prepare HLS fixture content ──────────────────────────────────
console.log('\n=== Step 1: Prepare live HLS fixture ===');

const fixtureAssetId = 'live-fixture';
const fixtureHlsDir = join(storageDir, 'hls', fixtureAssetId);
mkdirSync(join(fixtureHlsDir, '360p'), { recursive: true });

// Generate HLS content using FFmpeg (if not already present)
if (!existsSync(join(fixtureHlsDir, 'master.m3u8'))) {
  console.log('  Generating HLS fixture with FFmpeg...');
  await new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=duration=10:size=640x360:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency',
      '-c:a', 'aac', '-vf', 'scale=640:360,setsar=1',
      '-b:v', '700k', '-maxrate', '700k', '-bufsize', '2M',
      '-force_key_frames', 'expr:gte(t,n_forced*4)', '-sc_threshold', '0',
      '-hls_time', '4', '-hls_flags', 'independent_segments',
      '-hls_playlist_type', 'event',
      '-hls_segment_filename', join(fixtureHlsDir, '360p', 'segment_%05d.ts'),
      join(fixtureHlsDir, '360p', 'playlist.m3u8'),
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exited ${code}`)));
    child.on('error', reject);
  });

  writeFileSync(join(fixtureHlsDir, 'master.m3u8'), [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-STREAM-INF:BANDWIDTH=828000,RESOLUTION=640x360',
    '360p/playlist.m3u8',
  ].join('\n') + '\n');
}

const segments = readdirSync(join(fixtureHlsDir, '360p')).filter(f => f.endsWith('.ts'));
console.log(`  ✅ HLS fixture ready: ${segments.length} segments at hls/${fixtureAssetId}/`);

// ─── Step 2: Start local HTTP fixture server ──────────────────────────────
console.log('\n=== Step 2: Start local HTTP fixture server ===');

const FIXTURE_PORT = 9123;
const fixtureServer = createServer((req, res) => {
  const urlPath = req.url.split('?')[0];
  const filePath = join(fixtureHlsDir, urlPath);
  const safePath = normalize(resolvePath(filePath));
  const basePath = resolvePath(fixtureHlsDir);

  if (!safePath.startsWith(basePath + '/') && safePath !== basePath) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  if (!existsSync(safePath) || statSync(safePath).isDirectory()) {
    res.writeHead(404); res.end('Not found'); return;
  }

  const ext = safePath.split('.').pop()?.toLowerCase();
  const contentTypes = {
    m3u8: 'application/vnd.apple.mpegurl',
    ts: 'video/mp2t', mp4: 'video/mp4', jpg: 'image/jpeg',
  };

  // Support Range requests for VOD seeking (check BEFORE writing headers)
  const range = req.headers.range;
  if (range && /^bytes=\d+-\d*$/.test(range)) {
    const stat = statSync(safePath);
    const [s, e] = range.replace('bytes=', '').split('-');
    const start = parseInt(s, 10);
    const end = e ? parseInt(e, 10) : stat.size - 1;
    if (start >= stat.size || start > end) {
      res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
      res.end(); return;
    }
    const se = Math.min(end, stat.size - 1);
    res.writeHead(206, {
      'Content-Type': contentTypes[ext] || 'application/octet-stream',
      'Content-Range': `bytes ${start}-${se}/${stat.size}`,
      'Content-Length': String(se - start + 1),
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
    });
    createReadStream(safePath, { start, end: se }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentTypes[ext] || 'application/octet-stream',
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
  });

  createReadStream(safePath).pipe(res);
});

await new Promise(resolve => fixtureServer.listen(FIXTURE_PORT, '127.0.0.1', resolve));
const fixtureUrl = `http://127.0.0.1:${FIXTURE_PORT}/master.m3u8`;
console.log(`  ✅ Fixture server running on port ${FIXTURE_PORT}`);
console.log(`  ✅ Fixture URL: ${fixtureUrl}`);

// Verify fixture server works
const fixtureCheck = await fetch(fixtureUrl);
const fixtureText = await fixtureCheck.text();
console.log(`  ✅ Fixture self-check: status=${fixtureCheck.status}, starts with #EXTM3U=${fixtureText.startsWith('#EXTM3U')}`);

// ─── Step 3: Update ExternalServer with encrypted fixture URL ────────────
console.log('\n=== Step 3: Update ExternalServer with encrypted fixture URL ===');

const encryptedUrl = encryptSecret(fixtureUrl);
console.log(`  ✅ Encrypted URL (first 60 chars): ${encryptedUrl.slice(0, 60)}...`);

// Get the existing ExternalServer
const servers = await client.query('SELECT id FROM "ExternalServer" LIMIT 1');
if (servers.rows.length > 0) {
  const serverId = servers.rows[0].id;
  await client.query(`UPDATE "ExternalServer" SET "endpointEncrypted"=$1 WHERE id=$2`, [encryptedUrl, serverId]);
  console.log(`  ✅ Updated ExternalServer ${serverId} with encrypted fixture URL`);
} else {
  console.log('  ⚠️ No ExternalServer found — creating one...');
  const serverId = crypto.randomUUID();
  await client.query(
    `INSERT INTO "ExternalServer" (id, "tenantId", name, "endpointEncrypted", enabled, "createdAt") VALUES ($1,$2,'fixture',$3,true,NOW())`,
    [serverId, tenantId, encryptedUrl]
  );

  // Link the first channel to this server via a ChannelSource
  const channels = await client.query('SELECT id FROM "ExternalChannel" LIMIT 1');
  if (channels.rows.length > 0) {
    const channelId = channels.rows[0].id;
    const sourceId = crypto.randomUUID();
    await client.query(
      `INSERT INTO "ChannelSource" (id, "channelId", "serverId", enabled, priority, "createdAt") VALUES ($1,$2,$3,true,1,NOW())`,
      [sourceId, channelId, serverId]
    );
    console.log(`  ✅ Created ChannelSource linking channel to fixture server`);
  }
}

// ─── Step 4: Test the full live streaming path ───────────────────────────
console.log('\n=== Step 4: Test full live streaming path ===');

// 4a. Get live streams
const streamsRes = await fetch(`${baseUrl}/player_api.php?username=staging&password=staging-viewer&action=get_live_streams`);
const streams = await streamsRes.json();
console.log(`✅ Live streams available: ${streams.length}`);
if (streams.length === 0) throw new Error('No live streams');

const testStream = streams[0];
console.log(`✅ Test channel: id=${testStream.stream_id}, name=${testStream.name}`);

// 4b. Request stream via get.php
const getRes = await fetch(`${baseUrl}/get.php?username=staging&password=staging-viewer&type=live&id=${testStream.stream_id}&output=hls`, { redirect: 'manual' });
console.log(`✅ get.php: status=${getRes.status}`);
if (getRes.status !== 302) {
  const body = await getRes.text();
  throw new Error(`get.php returned ${getRes.status}: ${body}`);
}
const streamLocation = getRes.headers.get('location');
console.log(`✅ Stream location: ${streamLocation?.slice(0, 70)}...`);

// 4c. Fetch the HLS manifest through the IPTV proxy
const manifestRes = await fetch(`${baseUrl}${streamLocation}`);
const manifestText = await manifestRes.text();
console.log(`✅ Manifest via proxy: status=${manifestRes.status}, content-type=${manifestRes.headers.get('content-type')}`);
if (manifestRes.status !== 200) throw new Error(`Proxy returned ${manifestRes.status}: ${manifestText.slice(0, 200)}`);
if (!manifestText.includes('#EXTM3U')) throw new Error('Proxy did not return valid HLS manifest');
if (!manifestText.includes('/iptv/segment/')) throw new Error('Proxy did not rewrite variant URIs to /iptv/segment/');
console.log(`✅ Manifest contains rewritten segment URLs`);

// 4d. Fetch the variant playlist through the proxy
const variantMatch = manifestText.match(/\/iptv\/segment\/[^\s]+/);
const variantRes = await fetch(`${baseUrl}${variantMatch[0]}`);
const variantText = await variantRes.text();
console.log(`✅ Variant playlist via proxy: status=${variantRes.status}`);
if (!variantText.includes('#EXTINF')) throw new Error('Variant playlist missing #EXTINF segments');

// 4e. Fetch an actual media segment through the proxy
const segMatch = variantText.match(/\/iptv\/segment\/[^\s]+/);
const segRes = await fetch(`${baseUrl}${segMatch[0]}`);
const segBuffer = Buffer.from(await segRes.arrayBuffer());
console.log(`✅ Media segment via proxy: status=${segRes.status}, bytes=${segBuffer.length}`);
if (segBuffer.length < 100) throw new Error('Segment too small — no real media bytes');
console.log(`✅ Client received actual media bytes (${segBuffer.length} bytes)`);

// 4f. Verify the segment is valid MPEG-TS by probing
const tmpSegPath = '/tmp/live-fixture-segment.ts';
writeFileSync(tmpSegPath, segBuffer);
const segProbe = await new Promise((resolve, reject) => {
  const child = spawn('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,codec_type', '-of', 'default=noprint_wrappers=1', tmpSegPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => out += d.toString());
  child.on('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(`ffprobe exited ${code}`)));
});
console.log(`✅ Segment probe: ${segProbe}`);

// 4g. Test Range request on the segment
const rangeRes = await fetch(`${baseUrl}${segMatch[0]}`, { headers: { Range: 'bytes=0-99' } });
const rangeBuffer = Buffer.from(await rangeRes.arrayBuffer());
console.log(`✅ Range request: status=${rangeRes.status}, content-range=${rangeRes.headers.get('content-range')}, bytes=${rangeBuffer.length}`);
if (rangeRes.status !== 206) throw new Error('Range request did not return 206');

// ─── Cleanup ─────────────────────────────────────────────────────────────
fixtureServer.close();
await client.end();

console.log('\n══════════════════════════════════════════════════════════════');
console.log('🎉 LIVE IPTV STREAMING FULLY VERIFIED with local fixture provider:');
console.log('   Fixture server → encrypted URL → IPTV proxy → HLS rewrite →');
console.log('   segment proxy → client receives real media bytes → Range seeking');
console.log('══════════════════════════════════════════════════════════════');
