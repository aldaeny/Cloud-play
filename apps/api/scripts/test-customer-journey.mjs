/**
 * Phase 15 — Real Customer Journey E2E Test
 *
 * Tests the complete customer journey through the frontend→backend bridge:
 * 1. Register a new customer via the frontend API
 * 2. Login with credentials
 * 3. Verify session persistence (cookies)
 * 4. Browse live TV channels from the backend
 * 5. Browse VOD movies from the backend
 * 6. Request playback for a channel — get real stream URL
 * 7. Request playback for a VOD title — get real stream URL
 * 8. Verify the stream URL serves actual HLS content
 * 9. Logout
 */
import { readFileSync, writeFileSync } from 'fs';

const WEB_URL = 'http://localhost:3001';
const API_URL = 'http://localhost:3000';
const cookies = new Map();

async function fetchWithCookies(url, options = {}) {
  const cookieStr = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  const headers = new Headers(options.headers);
  if (cookieStr) headers.set('Cookie', cookieStr);
  const res = await fetch(url, { ...options, headers });
  // Capture Set-Cookie headers
  const setCookie = res.headers.getSetCookie?.() || [];
  for (const cookie of setCookie) {
    const match = cookie.match(/^([^=]+)=([^;]+)/);
    if (match) cookies.set(match[1], match[2]);
  }
  return res;
}

let passCount = 0, failCount = 0;
function check(label, condition, detail = "") {
  if (condition) { passCount++; console.log(`  ✅ ${label}`); }
  else { failCount++; console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
}

console.log('\n═══════════════════════════════════════════════════════════════');
console.log('  PHASE 15 — REAL CUSTOMER JOURNEY E2E TEST');
console.log('═══════════════════════════════════════════════════════════════\n');

// ─── Journey 1: Registration and Authentication ─────────────────────
console.log('▶ Journey 1: Registration and Authentication');

const testEmail = `customer-${Date.now()}@test.com`;
const testPassword = 'Test123!';

// 1a. Register
const regRes = await fetchWithCookies(`${WEB_URL}/api/backend/auth/register`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: testEmail, password: testPassword, name: 'Journey Test' }),
});
const regData = await regRes.json();
check('Register returns 200/201', regRes.status === 200 || regRes.status === 201, `got ${regRes.status}`);
check('Register returns user object', !!regData.user?.id, JSON.stringify(regData).slice(0, 100));
check('Register sets access token cookie', cookies.has('cp_access'));
check('Register sets refresh token cookie', cookies.has('cp_refresh'));

// 1b. Session check (session persistence)
const sessRes = await fetchWithCookies(`${WEB_URL}/api/backend/auth/session`);
const sessData = await sessRes.json();
check('Session returns user after register', !!sessData.user?.id, JSON.stringify(sessData).slice(0, 100));

// 1c. Logout
cookies.clear(); // Clear local cookies
const logoutRes = await fetchWithCookies(`${WEB_URL}/api/backend/auth/logout`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({}),
});
const logoutData = await logoutRes.json();
check('Logout returns success', logoutData.success === true || logoutRes.status === 200);
cookies.clear(); // Cookies are cleared by the server

// 1d. Login
const loginRes = await fetchWithCookies(`${WEB_URL}/api/backend/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: testEmail, password: testPassword }),
});
const loginData = await loginRes.json();
check('Login returns 200', loginRes.status === 200, `got ${loginRes.status}`);
check('Login returns user', !!loginData.user?.id, JSON.stringify(loginData).slice(0, 100));
check('Login sets access token cookie', cookies.has('cp_access'));
check('Login sets refresh token cookie', cookies.has('cp_refresh'));

// 1e. Session after login
const sess2Res = await fetchWithCookies(`${WEB_URL}/api/backend/auth/session`);
const sess2Data = await sess2Res.json();
check('Session returns user after login', !!sess2Data.user?.id);

// ─── Journey 2: Browse Content ──────────────────────────────────────
console.log('\n▶ Journey 2: Browse Content');

// 2a. Live categories
const catsRes = await fetchWithCookies(`${WEB_URL}/api/backend/iptv?action=get_live_categories`);
const cats = await catsRes.json();
check('Live categories fetched', Array.isArray(cats) && cats.length > 0, `got ${Array.isArray(cats) ? cats.length : 'non-array'}`);

// 2b. Live streams (channels)
const streamsRes = await fetchWithCookies(`${WEB_URL}/api/backend/iptv?action=get_live_streams`);
const streams = await streamsRes.json();
check('Live channels fetched', Array.isArray(streams) && streams.length > 0, `got ${Array.isArray(streams) ? streams.length : 'non-array'}`);
if (Array.isArray(streams) && streams.length > 0) {
  check('Channel has stream_id', !!streams[0].stream_id, JSON.stringify(streams[0]).slice(0, 100));
  check('Channel has name', !!streams[0].name);
}

// 2c. VOD streams (movies)
const vodRes = await fetchWithCookies(`${WEB_URL}/api/backend/iptv?action=get_vod_streams`);
const vod = await vodRes.json();
check('VOD movies fetched', Array.isArray(vod), `got ${Array.isArray(vod) ? vod.length : 'non-array'}`);

// ─── Journey 3: Live Playback ───────────────────────────────────────
console.log('\n▶ Journey 3: Live Playback');

if (Array.isArray(streams) && streams.length > 0) {
  const channelId = streams[0].stream_id;
  const channelName = streams[0].name;

  // 3a. Request playback URL
  const playRes = await fetchWithCookies(`${WEB_URL}/api/backend/play?type=live&id=${channelId}&output=hls`);
  const playData = await playRes.json();
  check('Playback URL returned', playData.url && playData.url.includes('/iptv/stream/'), JSON.stringify(playData).slice(0, 100));

  // 3b. Fetch the HLS manifest through the proxy
  if (playData.url) {
    const manifestRes = await fetch(playData.url);
    const manifestText = await manifestRes.text();
    check('Manifest fetch returns 200', manifestRes.status === 200, `got ${manifestRes.status}`);
    check('Manifest is valid HLS', manifestText.includes('#EXTM3U'), manifestText.slice(0, 80));
    check('Manifest has rewritten segment URLs', manifestText.includes('/iptv/segment/'));

    // 3c. Fetch a segment through the proxy
    const segMatch = manifestText.match(/\/iptv\/segment\/[^\s]+/);
    if (segMatch) {
      const variantRes = await fetch(`${API_URL}${segMatch[0]}`);
      const variantText = await variantRes.text();
      check('Variant playlist fetch returns 200', variantRes.status === 200);

      const segMatch2 = variantText.match(/\/iptv\/segment\/[^\s]+/);
      if (segMatch2) {
        const segRes = await fetch(`${API_URL}${segMatch2[0]}`);
        const segBuffer = Buffer.from(await segRes.arrayBuffer());
        check('Media segment returns real bytes', segBuffer.length > 100, `got ${segBuffer.length} bytes`);
      }
    }
  }
}

// ─── Journey 4: VOD Playback ────────────────────────────────────────
console.log('\n▶ Journey 4: VOD Playback');

if (Array.isArray(vod) && vod.length > 0) {
  const vodId = vod[0].stream_id;
  const vodName = vod[0].name;

  const vodPlayRes = await fetchWithCookies(`${WEB_URL}/api/backend/play?type=vod&id=${vodId}&output=hls`);
  const vodPlayData = await vodPlayRes.json();
  check('VOD playback URL returned', vodPlayData.url && vodPlayData.url.includes('/iptv/stream/'), JSON.stringify(vodPlayData).slice(0, 100));

  if (vodPlayData.url) {
    const vodManifestRes = await fetch(vodPlayData.url);
    const vodManifestText = await vodManifestRes.text();
    check('VOD manifest fetch returns 200', vodManifestRes.status === 200, `got ${vodManifestRes.status}`);
    check('VOD manifest is valid HLS', vodManifestText.includes('#EXTM3U'));
  }
} else {
  check('VOD content available', false, 'No VOD titles in backend — run test-ffmpeg-transcode.mjs first');
}

// ─── Journey 5: Auth Security ───────────────────────────────────────
console.log('\n▶ Journey 5: Auth Security');

// 5a. Wrong password
const wrongRes = await fetch(`${WEB_URL}/api/backend/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: testEmail, password: 'wrong-password' }),
});
check('Wrong password rejected', wrongRes.status === 401 || wrongRes.status === 400, `got ${wrongRes.status}`);

// 5b. Invalid playback request (missing id)
const noIdRes = await fetch(`${WEB_URL}/api/backend/play?type=live&output=hls`);
check('Missing stream ID rejected', noIdRes.status === 400, `got ${noIdRes.status}`);

// 5c. Non-existent stream
const fakeRes = await fetch(`${WEB_URL}/api/backend/play?type=live&id=nonexistent-id&output=hls`);
check('Non-existent stream returns error', fakeRes.status === 404 || fakeRes.status === 502, `got ${fakeRes.status}`);

// ─── Journey 6: Viewing Progress Persistence ────────────────────────
console.log('\n▶ Journey 6: Viewing Progress Persistence');

// Get a VOD title ID dynamically (the database is recreated on each staging restart)
const progressVodRes = await fetchWithCookies(`${WEB_URL}/api/backend/iptv?action=get_vod_streams`);
const progressVodData = await progressVodRes.json();
const titleId = Array.isArray(progressVodData) && progressVodData.length > 0 ? progressVodData[0].stream_id : null;
check('VOD title available for progress test', !!titleId, 'no VOD titles in backend');

if (!titleId) {
  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log(`  RESULTS: ${passCount} passed, ${failCount} failed`);
  console.log('═══════════════════════════════════════════════════════════════');
  if (failCount > 0) process.exit(1);
}

// 6a. Update progress
const progressRes = await fetchWithCookies(`${WEB_URL}/api/backend/progress`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ titleId, positionSec: 250, durationSec: 3600 }),
});
const progressData = await progressRes.json();
check('Progress update returns 200', progressRes.status === 200, `got ${progressRes.status}`);
check('Progress position saved', progressData.positionSec === 250, JSON.stringify(progressData).slice(0, 100));

// 6b. Get progress
const getProgressRes = await fetchWithCookies(`${WEB_URL}/api/backend/progress`);
const getProgressData = await getProgressRes.json();
check('Progress retrieved', Array.isArray(getProgressData) && getProgressData.length > 0);
if (Array.isArray(getProgressData) && getProgressData.length > 0) {
  const found = getProgressData.find(p => p.titleId === titleId);
  check('Progress position matches', found && found.positionSec === 250);
}

// 6c. Update again (upsert)
const progress2Res = await fetchWithCookies(`${WEB_URL}/api/backend/progress`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ titleId, positionSec: 500, durationSec: 3600, completed: true }),
});
const progress2Data = await progress2Res.json();
check('Progress upsert works', progress2Res.status === 200 && progress2Data.positionSec === 500);

// ─── Journey 7: Entitlement Enforcement ──────────────────────────────
console.log('\n▶ Journey 7: Entitlement Enforcement');

// 7a. Unauthorized access (no token) to progress
const noAuthRes = await fetch(`${WEB_URL}/api/backend/progress`);
check('Unauthenticated progress access rejected', noAuthRes.status === 401, `got ${noAuthRes.status}`);

// 7b. Unauthorized access to admin sources
const noAdminRes = await fetch(`${WEB_URL}/api/backend/admin/sources`);
check('Unauthenticated admin access rejected', noAdminRes.status === 401, `got ${noAdminRes.status}`);

// 7c. Customer cannot access admin endpoints
const custAdminRes = await fetchWithCookies(`${WEB_URL}/api/backend/admin/sources`);
check('Customer cannot access admin sources', custAdminRes.status === 401 || custAdminRes.status === 403, `got ${custAdminRes.status}`);

// ─── Final Summary ──────────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════');
console.log(`  RESULTS: ${passCount} passed, ${failCount} failed`);
console.log('═══════════════════════════════════════════════════════════════');

if (failCount > 0) process.exit(1);
