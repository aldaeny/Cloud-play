import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: '/tmp/sparticuz-extract/chromium',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--disable-software-rasterizer', '--no-zygote', '--autoplay-policy=no-user-gesture-required'],
  env: { ...process.env, LD_LIBRARY_PATH: `/tmp/sparticuz-extract/libs/lib:/tmp/sparticuz-extract/swiftshader:${process.env.LD_LIBRARY_PATH || ''}` },
});

const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ar' });
const page = await ctx.newPage();

// Monitor network
page.on('request', req => {
  if (req.url().includes('3000') || req.url().includes('stream') || req.url().includes('segment')) {
    console.log(`  [REQ ${req.method()}] ${req.url().substring(0, 100)}`);
  }
});
page.on('response', async res => {
  if (res.url().includes('3000') || (res.url().includes('stream') && !res.url().includes('3001')) || res.url().includes('segment')) {
    const status = res.status();
    const headers = await res.allHeaders();
    console.log(`  [RES ${status}] ${res.url().substring(0, 80)}`);
    console.log(`    CORP:${headers['cross-origin-resource-policy']||'none'} CORS:${headers['access-control-allow-origin']||'none'} CT:${(headers['content-type']||'').substring(0,30)}`);
  }
});
page.on('requestfailed', req => {
  if (req.url().includes('3000') || req.url().includes('stream')) {
    console.log(`  [FAILED] ${req.url().substring(0, 100)} — ${req.failure()?.errorText || 'unknown'}`);
  }
});
page.on('console', msg => {
  const text = msg.text();
  if (text.toLowerCase().includes('hls') || text.toLowerCase().includes('error') || text.toLowerCase().includes('fetch') || text.toLowerCase().includes('manifest') || text.toLowerCase().includes('cors')) {
    console.log(`  [${msg.type()}] ${text.substring(0, 200)}`);
  }
});

console.log('Navigating to dashboard...');
await page.goto('http://localhost:3001/dashboard', { waitUntil: 'networkidle', timeout: 30000 });
await page.waitForTimeout(8000);

console.log('\nClicking first channel...');
const cards = await page.$$('.dashboard-card');
if (cards.length > 0) {
  await cards[0].click();
  console.log('Clicked, waiting 15s for playback...');
  await page.waitForTimeout(15000);

  const state = await page.evaluate(() => {
    const v = document.querySelector('video');
    return v ? { readyState: v.readyState, networkState: v.networkState, paused: v.paused, currentTime: v.currentTime, src: (v.src||'').substring(0,60) } : null;
  });
  console.log('\nVideo state:', JSON.stringify(state));

  const status = await page.evaluate(() => document.querySelector('.media-player')?.getAttribute('data-playback-status'));
  console.log('Player status:', status);
  
  // Check HLS.js internal state
  const hlsInfo = await page.evaluate(() => {
    // Try to find the HLS instance through the video element
    const v = document.querySelector('video');
    if (!v) return null;
    // Check if there are any error messages in the player UI
    const errorEl = document.querySelector('.cp-player-status p');
    const errorText = errorEl ? errorEl.textContent : null;
    return { errorText, videoSrc: v.src.substring(0, 60) };
  });
  console.log('HLS info:', JSON.stringify(hlsInfo));
}

await browser.close();
