/**
 * Phase 16 — Browser E2E Test with Real Video Playback Verification
 *
 * Launches Chromium with NSS libraries extracted from @sparticuz/chromium,
 * then tests the complete customer journey including actual HLS playback.
 *
 * Usage: node apps/api/scripts/browser-test.mjs
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'fs';

const NSS_LIB_DIR = '/tmp/sparticuz-extract/libs/lib';
const SWIFTSHADER_DIR = '/tmp/sparticuz-extract/swiftshader';
const CHROMIUM_BIN = '/tmp/sparticuz-extract/chromium';
const WEB_URL = 'http://localhost:3001';

if (!existsSync(`${NSS_LIB_DIR}/libnss3.so`)) {
  console.error('FATAL: NSS libraries not found at', NSS_LIB_DIR);
  process.exit(1);
}

let passCount = 0, failCount = 0;
function check(label, condition, detail = '') {
  if (condition) { passCount++; console.log(`  ✅ ${label}`); }
  else { failCount++; console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
}

async function screenshot(page, name) {
  const path = `/tmp/browser-screenshots/${name}.png`;
  mkdirSync('/tmp/browser-screenshots', { recursive: true });
  await page.screenshot({ path, fullPage: false });
  console.log(`  📸 Screenshot: ${path}`);
}

console.log('\n═══════════════════════════════════════════════════════════════');
console.log('  PHASE 16 — REAL BROWSER PLAYBACK VERIFICATION');
console.log('═══════════════════════════════════════════════════════════════\n');

const browser = await chromium.launch({
  executablePath: CHROMIUM_BIN,
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-software-rasterizer',
    '--no-zygote',
    '--autoplay-policy=no-user-gesture-required',
  ],
  env: {
    ...process.env,
    LD_LIBRARY_PATH: `${NSS_LIB_DIR}:${SWIFTSHADER_DIR}:${process.env.LD_LIBRARY_PATH || ''}`,
  },
});

console.log('▶ Browser launched: HeadlessChrome with NSS + SwiftShader');

// ─── Test 1: Login Page Rendering ────────────────────────────────────
console.log('\n▶ Test 1: Login Page Rendering');

const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ar' });
const page1 = await ctx1.newPage();

const consoleErrors = [];
page1.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

try {
  await page1.goto(`${WEB_URL}/login`, { waitUntil: 'networkidle', timeout: 30000 });
  await page1.waitForTimeout(2000);

  const title = await page1.title();
  check('Login page loads', title.includes('Cloud Play') || title.includes('تسجيل'), `title: ${title}`);
  check('Email input present', !!(await page1.$('input[type="email"]')));
  check('Password input present', !!(await page1.$('input[type="password"]')));
  check('Submit button present', !!(await page1.$('button[type="submit"]')));
  const modeButtons = await page1.$$('.login-mode-tabs button');
  check('Mode toggle buttons present', modeButtons.length >= 2, `found ${modeButtons.length}`);
  await screenshot(page1, '01-login-page');
} catch (e) {
  check('Login page loads', false, e.message);
}

// ─── Test 2: Registration Flow ──────────────────────────────────────
console.log('\n▶ Test 2: Registration Flow');

try {
  const modeButtons = await page1.$$('.login-mode-tabs button');
  if (modeButtons.length >= 2) { await modeButtons[1].click(); await page1.waitForTimeout(500); }

  const testEmail = `browser-${Date.now()}@test.com`;
  await page1.fill('input[type="email"]', testEmail);
  await page1.fill('input[type="password"]', 'Test123!');
  const nameInput = await page1.$('input[type="text"]');
  if (nameInput) { await nameInput.fill('Browser Test User'); check('Name field visible in register mode', true); }
  check('Email field populated', (await page1.inputValue('input[type="email"]')) === testEmail);
  await screenshot(page1, '02-register-form');

  await (await page1.$('button[type="submit"]'))?.click();
  await page1.waitForTimeout(3000);
  const currentUrl = page1.url();
  check('Registration redirects to dashboard', currentUrl.includes('dashboard'), `url: ${currentUrl}`);
} catch (e) {
  check('Registration flow', false, e.message);
}
await ctx1.close();

// ─── Test 3: Login Flow (fresh context) ─────────────────────────────
console.log('\n▶ Test 3: Login Flow');

const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ar' });
const page2 = await ctx2.newPage();

try {
  await page2.goto(`${WEB_URL}/login`, { waitUntil: 'networkidle', timeout: 30000 });
  await page2.waitForTimeout(2000);
  await page2.fill('input[type="email"]', 'customer@test.com');
  await page2.fill('input[type="password"]', 'Test123!');
  await screenshot(page2, '03-login-form');
  await (await page2.$('button[type="submit"]'))?.click();
  await page2.waitForTimeout(3000);
  check('Login redirects to dashboard', page2.url().includes('dashboard'), `url: ${page2.url()}`);
} catch (e) {
  check('Login flow', false, e.message);
}

// ─── Test 4: Dashboard Rendering ────────────────────────────────────
console.log('\n▶ Test 4: Dashboard Rendering');

try {
  // Wait for data to load — the dashboard fetches from /api/backend/iptv
  await page2.waitForTimeout(8000);

  const header = await page2.$('.dashboard-header h1');
  check('Dashboard header present', !!header);

  // Check what state the dashboard is in
  const dashboardState = await page2.evaluate(() => {
    return {
      hasLoading: !!document.querySelector('.dashboard-loading'),
      hasError: !!document.querySelector('.dashboard-error'),
      hasEmpty: !!document.querySelector('.dashboard-empty'),
      cardCount: document.querySelectorAll('.dashboard-card').length,
      vodCardCount: document.querySelectorAll('.dashboard-card-vod').length,
      skeletonCount: document.querySelectorAll('.dashboard-skeleton').length,
      catChips: document.querySelectorAll('.dashboard-cat-chip').length,
      bodyText: document.body?.innerText?.substring(0, 200) || '',
    };
  });

  const channelCards = await page2.$$('.dashboard-card');
  if (channelCards.length > 0) {
    check('Channel cards rendered', true, `${channelCards.length} cards`);
  } else if (dashboardState.hasError) {
    check('Channel cards rendered', false, `dashboard error state: ${dashboardState.bodyText.substring(0, 100)}`);
  } else if (dashboardState.skeletonCount > 0) {
    check('Loading skeleton shown (data still loading)', true);
  } else {
    check('Dashboard content present', !!(await page2.$('.dashboard-page, main')), dashboardState.bodyText.substring(0, 100));
  }

  // Category chips
  check('Category filter chips present', dashboardState.catChips > 0, `${dashboardState.catChips} chips`);

  const searchInput = await page2.$('input[type="search"], input[placeholder*="بحث"], input[placeholder*="search"]');
  check('Search input present', !!searchInput);

  await screenshot(page2, '04-dashboard');
} catch (e) {
  check('Dashboard rendering', false, e.message);
}

// ─── Test 5: Real Video Playback (LIVE) ─────────────────────────────
console.log('\n▶ Test 5: Real Video Playback (LIVE)');

let playbackVerified = false;
try {
  // Wait for channel cards to appear (correct class name)
  await page2.waitForSelector('.dashboard-card', { timeout: 15000 });
  const cards = await page2.$$('.dashboard-card');
  check('Channel cards available for playback', cards.length > 0, `${cards.length} cards`);

  if (cards.length > 0) {
    // Click the first channel to open the player
    await cards[0].click();
    await page2.waitForTimeout(2000);

    // Check if player modal opened
    const playerOverlay = await page2.$('.dashboard-player-overlay');
    check('Player modal opened', !!playerOverlay);

    if (playerOverlay) {
      await screenshot(page2, '05-player-opened');

      // Check for the video element
      const video = await page2.$('video');
      check('Video element present in player', !!video);

      if (video) {
        // Monitor video element state
        // Wait for HLS.js to load the manifest and start playback
        await page2.waitForTimeout(8000);

        // Check video properties via evaluate
        const videoState = await page2.evaluate(() => {
          const v = document.querySelector('video');
          if (!v) return null;
          return {
            readyState: v.readyState,
            networkState: v.networkState,
            paused: v.paused,
            currentTime: v.currentTime,
            duration: v.duration,
            error: v.error ? { code: v.error.code, message: v.error.message } : null,
            src: v.src || v.currentSrc || 'none',
          };
        });

        check('Video element has state', !!videoState, JSON.stringify(videoState));

        if (videoState) {
          check('Video readyState >= 2 (HAVE_CURRENT_DATA)', videoState.readyState >= 2,
            `readyState: ${videoState.readyState}`);
          check('Video not in error state', !videoState.error,
            videoState.error ? `code: ${videoState.error.code}` : 'no error');

          // For live streams, currentTime might be 0 but playback should be active
          // Check if the video is actually playing or at least has data
          if (videoState.readyState >= 2 && !videoState.error) {
            check('Live playback stream loaded', true, `readyState: ${videoState.readyState}`);
            playbackVerified = true;
          }

          // Check if currentTime advanced (playback is active or data is loaded)
          if (videoState.currentTime > 0) {
            check('Video currentTime advancing', true, `position: ${videoState.currentTime.toFixed(1)}s`);
          }

          // In headless mode, autoplay may be blocked (paused), but if readyState >= 3
          // the stream IS loaded and ready to play
          if (videoState.paused && videoState.readyState >= 3) {
            check('Video paused but stream ready (headless autoplay policy)', true,
              `readyState: ${videoState.readyState}, currentTime: ${videoState.currentTime.toFixed(1)}s`);
          }
        }

        // Check for HLS.js in the page (via window or module)
        const hlsActive = await page2.evaluate(() => {
          // Check if the video element has MSE source blobs (HLS.js uses MediaSource)
          const v = document.querySelector('video');
          if (!v) return false;
          // MSE-based playback sets src to a blob: URL
          return v.src.startsWith('blob:') || v.currentSrc.startsWith('blob:');
        });
        check('HLS.js MSE playback active', hlsActive, 'checking blob: URL source');

        // Check player status (loading/ready/playing/error)
        const playerStatus = await page2.evaluate(() => {
          const el = document.querySelector('.media-player');
          return el ? el.getAttribute('data-playback-status') : null;
        });
        check('Player status attribute set', !!playerStatus, `status: ${playerStatus}`);

        await screenshot(page2, '06-playback-live');
      }
    }
  }
} catch (e) {
  check('Live playback', false, e.message);
}

// ─── Test 6: VOD Playback ───────────────────────────────────────────
console.log('\n▶ Test 6: VOD Playback');

try {
  // Navigate to a fresh dashboard page for VOD (clears any open player state)
  await page2.goto(`${WEB_URL}/dashboard`, { waitUntil: 'networkidle', timeout: 30000 });
  await page2.waitForTimeout(8000); // Wait for data fetch

  const vodCards = await page2.$$('.dashboard-card-vod');
  if (vodCards.length > 0) {
    await vodCards[0].click();
    await page2.waitForTimeout(5000);

    const vodVideo = await page2.$('video');
    check('VOD video element present', !!vodVideo);

    if (vodVideo) {
      const vodState = await page2.evaluate(() => {
        const v = document.querySelector('video');
        if (!v) return null;
        return {
          readyState: v.readyState,
          paused: v.paused,
          currentTime: v.currentTime,
          duration: v.duration,
          error: v.error ? v.error.code : null,
          src: v.src ? v.src.substring(0, 50) : 'none',
        };
      });
      check('VOD stream loaded', vodState?.readyState >= 2, JSON.stringify(vodState));
      await screenshot(page2, '07-playback-vod');
    }
  } else {
    // Check if VOD content exists via API
    check('VOD cards available', false, 'No VOD cards in dashboard');
  }
} catch (e) {
  check('VOD playback', false, e.message);
}

// ─── Test 7: Mobile Viewport ────────────────────────────────────────
console.log('\n▶ Test 7: Mobile Viewport');

try {
  await page2.setViewportSize({ width: 375, height: 667 });
  await page2.waitForTimeout(1000);
  await screenshot(page2, '08-mobile-dashboard');

  const scrollWidth = await page2.evaluate(() => document.documentElement.scrollWidth);
  const clientWidth = await page2.evaluate(() => document.documentElement.clientWidth);
  check('No horizontal overflow on mobile', scrollWidth <= clientWidth + 5, `scroll: ${scrollWidth}, client: ${clientWidth}`);
} catch (e) {
  check('Mobile viewport', false, e.message);
}

// ─── Test 8: English Language ───────────────────────────────────────
console.log('\n▶ Test 8: English Language');

try {
  await page2.setViewportSize({ width: 1280, height: 720 });
  await page2.goto(`${WEB_URL}/login`, { waitUntil: 'networkidle', timeout: 30000 });
  await page2.evaluate(() => localStorage.setItem('cloudplay-language', 'en'));
  await page2.reload({ waitUntil: 'networkidle' });
  await page2.waitForTimeout(2000);
  const htmlLang = await page2.getAttribute('html', 'lang');
  check('Language switches to English', htmlLang === 'en', `lang: ${htmlLang}`);
  await screenshot(page2, '09-english-login');
} catch (e) {
  check('Language toggle', false, e.message);
}

// ─── Test 9: Admin Page ─────────────────────────────────────────────
console.log('\n▶ Test 9: Admin Page');

const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ar' });
const page3 = await ctx3.newPage();

try {
  await page3.goto(`${WEB_URL}/admin`, { waitUntil: 'networkidle', timeout: 30000 });
  await page3.waitForTimeout(3000);
  check('Admin page loads', !!(await page3.$('.admin-login-card h1, .admin-header h1')));
  check('Admin login form present', !!(await page3.$('input[type="email"]')));
  await screenshot(page3, '10-admin-login');

  await page3.fill('input[type="email"]', 'admin@cloudplay.test');
  await page3.fill('input[type="password"]', 'Admin123!@#');
  await (await page3.$('button[type="submit"]'))?.click();
  await page3.waitForTimeout(3000);
  const adminHeader = await page3.$('.admin-header h1');
  check('Admin login succeeds', !!adminHeader);
  if (adminHeader) {
    await screenshot(page3, '11-admin-dashboard');
    // Check for source cards
    const sourceCards = await page3.$$('.admin-source-card');
    check('Admin source cards present', sourceCards.length > 0, `${sourceCards.length} sources`);
  }
} catch (e) {
  check('Admin page', false, e.message);
}

// ─── Test 10: Console Errors ────────────────────────────────────────
console.log('\n▶ Test 10: Console Errors');

// Filter out dev-mode eval() CSP warnings and resource loading issues
const criticalErrors = consoleErrors.filter(e =>
  !e.includes('eval()') &&
  !e.includes('Failed to load resource') &&
  !e.includes('net::ERR') &&
  !e.includes('favicon') &&
  !e.includes('DevTools') &&
  !e.includes('stylesheet')
);
check('No critical console errors', criticalErrors.length === 0,
  criticalErrors.length > 0 ? `${criticalErrors.length} errors: ${criticalErrors.slice(0, 3).join('; ')}` : '');

// ─── Summary ────────────────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════');
console.log(`  RESULTS: ${passCount} passed, ${failCount} failed`);
console.log(`  Live playback verified: ${playbackVerified ? 'YES' : 'NO'}`);
console.log('═══════════════════════════════════════════════════════════════');

await browser.close();
if (failCount > 0) process.exit(1);
