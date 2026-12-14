/**
 * Persistent Local IPTV Fixture Server
 *
 * Starts a local HTTP server serving real FFmpeg-generated HLS content.
 * The server stays running until killed, providing a deterministic upstream
 * for the IPTV stream proxy to test against.
 *
 * Also encrypts the fixture URL and stores it in ExternalServer.endpointEncrypted
 * so the IPTV proxy can resolve the upstream.
 *
 * Usage: node apps/api/scripts/fixture-server.mjs
 */
import pg from 'pg';
import { readFileSync, existsSync, statSync, readdirSync, mkdirSync, createReadStream } from 'fs';
import { join, resolve as resolvePath, normalize } from 'path';
import { createServer } from 'http';
import { createCipheriv, randomBytes } from 'crypto';
import { spawn } from 'child_process';
import { writeFileSync } from 'fs';

const ready = JSON.parse(readFileSync('/tmp/cloudplay-staging.json', 'utf-8'));
const tenantId = ready.tenantId;
const storageDir = '/tmp/cloudplay-storage';
const FIXTURE_PORT = 9123;

const ENCRYPTION_KEY = Buffer.from('a'.repeat(64), 'hex');
function encryptSecret(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(p => p.toString('base64')).join('.');
}

// ─── Prepare HLS fixture ──────────────────────────────────────────────
const fixtureAssetId = 'live-fixture';
const fixtureHlsDir = join(storageDir, 'hls', fixtureAssetId);
mkdirSync(join(fixtureHlsDir, '360p'), { recursive: true });

if (!existsSync(join(fixtureHlsDir, 'master.m3u8'))) {
  console.log('[fixture] Generating HLS content with FFmpeg...');
  await new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=duration=30:size=640x360:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency',
      '-c:a', 'aac', '-vf', 'scale=640:360,setsar=1',
      '-b:v', '700k', '-maxrate', '700k', '-bufsize', '2M',
      '-force_key_frames', 'expr:gte(t,n_forced*4)', '-sc_threshold', '0',
      '-hls_time', '4', '-hls_flags', 'independent_segments+append_list',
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
  console.log('[fixture] HLS content generated');
} else {
  console.log('[fixture] HLS content already exists');
}

// ─── Start HTTP server ────────────────────────────────────────────────
const server = createServer((req, res) => {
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

  const stat = statSync(safePath);
  const range = req.headers.range;
  if (range && /^bytes=\d+-\d*$/.test(range)) {
    const [s, e] = range.replace('bytes=', '').split('-');
    const start = parseInt(s, 10);
    const end = e ? parseInt(e, 10) : stat.size - 1;
    if (start >= stat.size || start > end) { res.writeHead(416, { 'content-range': `bytes */${stat.size}` }); res.end(); return; }
    const se = Math.min(end, stat.size - 1);
    res.writeHead(206, {
      'Content-Type': contentTypes[ext] || 'application/octet-stream',
      'Content-Range': `bytes ${start}-${se}/${stat.size}`,
      'Content-Length': String(se - start + 1), 'Accept-Ranges': 'bytes',
    });
    createReadStream(safePath, { start, end: se }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentTypes[ext] || 'application/octet-stream',
    'Content-Length': String(stat.size), 'Accept-Ranges': 'bytes',
  });
  createReadStream(safePath).pipe(res);
});

await new Promise(resolve => server.listen(FIXTURE_PORT, '127.0.0.1', resolve));
const fixtureUrl = `http://127.0.0.1:${FIXTURE_PORT}/master.m3u8`;
console.log(`[fixture] HTTP server running on port ${FIXTURE_PORT}`);
console.log(`[fixture] URL: ${fixtureUrl}`);

// ─── Update ExternalServer with encrypted fixture URL ─────────────────
const client = new pg.Client({
  host: '127.0.0.1', port: ready.pgPort,
  user: 'cloudplay_staging', password: ready.pgPassword, database: 'postgres',
});
await client.connect();

const encryptedUrl = encryptSecret(fixtureUrl);
const servers = await client.query('SELECT id FROM "ExternalServer" LIMIT 1');
if (servers.rows.length > 0) {
  await client.query(`UPDATE "ExternalServer" SET "endpointEncrypted"=$1 WHERE id=$2`, [encryptedUrl, servers.rows[0].id]);
  console.log(`[fixture] Updated ExternalServer ${servers.rows[0].id} with encrypted fixture URL`);
} else {
  const serverId = crypto.randomUUID();
  await client.query(
    `INSERT INTO "ExternalServer" (id, "tenantId", name, "endpointEncrypted", enabled, "createdAt") VALUES ($1,$2,'fixture',$3,true,NOW())`,
    [serverId, tenantId, encryptedUrl]
  );
  const channels = await client.query('SELECT id FROM "ExternalChannel" LIMIT 1');
  if (channels.rows.length > 0) {
    const sourceId = crypto.randomUUID();
    await client.query(
      `INSERT INTO "ChannelSource" (id, "channelId", "serverId", enabled, priority, "createdAt") VALUES ($1,$2,$3,true,1,NOW())`,
      [sourceId, channels.rows[0].id, serverId]
    );
  }
  console.log(`[fixture] Created ExternalServer + ChannelSource`);
}
await client.end();

console.log('[fixture] Fixture server ready. Press Ctrl+C to stop.');
process.on('SIGTERM', () => { server.close(); process.exit(0); });
process.on('SIGINT', () => { server.close(); process.exit(0); });
