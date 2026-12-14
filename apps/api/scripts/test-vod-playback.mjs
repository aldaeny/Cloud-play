import pg from 'pg';
import argon2 from 'argon2';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';

const ready = JSON.parse(readFileSync('/tmp/cloudplay-staging.json', 'utf-8'));
const baseUrl = 'http://localhost:3000';
const tenantId = ready.tenantId;
const storageDir = process.env.STORAGE_LOCAL_DIR || '/tmp/cloudplay-storage';

const client = new pg.Client({ host: '127.0.0.1', port: ready.pgPort, user: 'cloudplay_staging', password: ready.pgPassword, database: 'postgres' });
await client.connect();

// 1. Create a published movie Title
const titleId = crypto.randomUUID();
await client.query(
  `INSERT INTO "Title" (id, "tenantId", kind, state, "titleAr", "titleEn", "synopsisAr", "synopsisEn", "releaseYear", "runtimeSec", "maturityRating", "originalLanguage", "genres", "createdAt") VALUES ($1,$2,'MOVIE','PUBLISHED',$3,$4,$5,$6,2024,3600,'PG','ar',ARRAY['Action','Drama'],NOW())`,
  [titleId, tenantId, 'فيلم تجريبي', 'Test Movie', 'فيلم تجريبي للعرض', 'Test movie for VOD playback pipeline']
);
console.log(`✅ Created Title: ${titleId}`);

// 2. Create a MediaAsset with HLS manifest key pointing to local storage
const assetId = crypto.randomUUID();
const hlsKey = `hls/${assetId}/master.m3u8`;
await client.query(
  `INSERT INTO "MediaAsset" (id, "ownerType", "ownerId", "sourceKey", "sourceBucket", "mediaType", "hlsManifestKey", "durationSec", "status", "createdAt", "titleId") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),$10)`,
  [assetId, 'title', titleId, `source/${assetId}/source.mp4`, 'cloudplay-video', 'video', hlsKey, 3600, 'ready', titleId]
);
console.log(`✅ Created MediaAsset: ${assetId}, hlsManifestKey=${hlsKey}`);

// 3. Upload HLS manifest + segments to local storage
const hlsDir = join(storageDir, 'hls', assetId);
mkdirSync(hlsDir, { recursive: true });

// Master playlist with one variant
const masterManifest = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720
playlist.m3u8`;

// Media playlist with two segments
const mediaManifest = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:10
#EXTINF:10.0,
segment_0.ts
#EXTINF:10.0,
segment_1.ts
#EXT-X-ENDLIST`;

// Fake TS segments (just bytes)
const seg0 = Buffer.alloc(1024, 0x47); // TS sync byte pattern
const seg1 = Buffer.alloc(2048, 0x47);

writeFileSync(join(hlsDir, 'master.m3u8'), masterManifest);
writeFileSync(join(hlsDir, 'playlist.m3u8'), mediaManifest);
writeFileSync(join(hlsDir, 'segment_0.ts'), seg0);
writeFileSync(join(hlsDir, 'segment_1.ts'), seg1);
console.log(`✅ Uploaded HLS files to local storage: ${hlsDir}`);

await client.end();

// 4. Test get.php → stream token
const getRes = await fetch(`${baseUrl}/get.php?username=staging&password=staging-viewer&type=vod&id=${titleId}&output=hls`, { redirect: "manual" });
console.log(`✅ get.php: status=${getRes.status}, location=${getRes.headers.get('location') || '(none)'}`);
if (getRes.status !== 302) {
  console.error('get.php FAILED:', await getRes.text());
  process.exit(1);
}
const location = getRes.headers.get('location');
const tokenMatch = location?.match(/\/iptv\/stream\/(.+)\.m3u8/);
if (!tokenMatch) { console.error('No token in location:', location); process.exit(1); }
const streamToken = tokenMatch[1];
console.log(`✅ Stream token: ${streamToken.slice(0, 40)}...`);

// 5. Fetch the master manifest via the proxy
const masterRes = await fetch(`${baseUrl}${location}`);
const masterText = await masterRes.text();
console.log(`✅ Master manifest: status=${masterRes.status}, content-type=${masterRes.headers.get('content-type')}`);
console.log(`   Body (first 300 chars):\n   ${masterText.slice(0, 300).replace(/\n/g, '\n   ')}`);

// Verify the master manifest rewrites the variant URI to a segment route
if (!masterText.includes('/iptv/segment/')) {
  console.error('❌ Master manifest did not rewrite variant URI!');
  process.exit(1);
}
console.log('✅ Master manifest rewrote variant URI to /iptv/segment/');

// 6. Fetch the variant playlist via the rewritten segment route
const variantMatch = masterText.match(/\/iptv\/segment\/[^/\s]+\/[^\s]+/);
if (!variantMatch) { console.error('No segment URL found in master manifest'); process.exit(1); }
const variantUrl = `${baseUrl}${variantMatch[0]}`;
const variantRes = await fetch(variantUrl);
const variantText = await variantRes.text();
console.log(`✅ Variant playlist: status=${variantRes.status}, body length=${variantText.length}`);

// Verify the variant playlist rewrites segment URIs
if (!variantText.includes('/iptv/segment/')) {
  console.error('❌ Variant playlist did not rewrite segment URIs!');
  process.exit(1);
}
console.log('✅ Variant playlist rewrote segment URIs to /iptv/segment/');

// 7. Fetch an actual media segment via the rewritten segment route
const segMatch = variantText.match(/\/iptv\/segment\/[^/\s]+\/[^\s]+/);
if (!segMatch) { console.error('No segment URL found in variant playlist'); process.exit(1); }
const segUrl = `${baseUrl}${segMatch[0]}`;
const segRes = await fetch(segUrl);
const segBuffer = Buffer.from(await segRes.arrayBuffer());
console.log(`✅ Media segment: status=${segRes.status}, content-length=${segRes.headers.get('content-length')}, actual=${segBuffer.length}`);
if (segBuffer.length === 0) {
  console.error('❌ Media segment returned empty body!');
  process.exit(1);
}
console.log('✅ Media segment returned non-empty bytes');

// 8. Test Range request on media segment (VOD seeking)
const rangeRes = await fetch(segUrl, { headers: { Range: 'bytes=0-99' } });
const rangeBuffer = Buffer.from(await rangeRes.arrayBuffer());
console.log(`✅ Range request: status=${rangeRes.status}, content-range=${rangeRes.headers.get('content-range')}, length=${rangeBuffer.length}`);
if (rangeRes.status !== 206) {
  console.error('❌ Range request did not return 206 Partial Content!');
  process.exit(1);
}

console.log('\n🎉 Full VOD playback pipeline PASSED: get.php → master.m3u8 → variant.m3u8 → segment.ts (with Range)');
