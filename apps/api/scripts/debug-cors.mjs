import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: '/tmp/sparticuz-extract/chromium',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-zygote'],
  env: { ...process.env, LD_LIBRARY_PATH: `/tmp/sparticuz-extract/libs/lib:/tmp/sparticuz-extract/swiftshader:${process.env.LD_LIBRARY_PATH || ''}` },
});

const page = await browser.newPage();
await page.goto('http://localhost:3001/dashboard', { waitUntil: 'networkidle', timeout: 30000 });

// Get a stream URL
const streamUrl = await page.evaluate(async () => {
  const res = await fetch('/api/backend/play?type=live&id=b5b1df2c-309f-4f8d-be45-cc9bbdff5561&output=hls');
  const data = await res.json();
  return data.url;
});

console.log('Stream URL:', streamUrl?.substring(0, 80));

// Try to fetch the stream URL directly from the browser
const fetchResult = await page.evaluate(async (url) => {
  try {
    const res = await fetch(url, { mode: 'cors' });
    const text = await res.text();
    return {
      status: res.status,
      statusText: res.statusText,
      contentType: res.headers.get('content-type'),
      corp: res.headers.get('cross-origin-resource-policy'),
      cors: res.headers.get('access-control-allow-origin'),
      bodyLength: text.length,
      bodyStart: text.substring(0, 100),
    };
  } catch (e) {
    return { error: e.message, name: e.name };
  }
}, streamUrl);

console.log('Fetch result:', JSON.stringify(fetchResult, null, 2));

await browser.close();
