# PHASE 16 — IMPLEMENTATION REPORT

**Date:** 2026-12-11  
**Branch:** `arena/4a7d7f39-cloud-play`

## Summary of Implemented Changes

### 1. Browser Environment — NSS Library Resolution

**Problem:** Chromium binary at `/tmp/chromium` was missing `libnss3.so`, `libnspr4.so`, and `libnssutil3.so`. These are Mozilla Network Security Services libraries required for SSL/TLS in Chromium.

**Root cause:** The libraries were bundled in the `@sparticuz/chromium` package's `al2023.tar.br` archive (designed for AWS Lambda) but had not been extracted.

**Fix:** Extracted the `al2023.tar.br` archive to `/tmp/sparticuz-extract/libs/lib/` and set `LD_LIBRARY_PATH` to include this directory. After extraction, `ldd chromium` reports **0 missing libraries**.

**SwiftShader:** Also extracted `swiftshader.tar.br` for software GPU rendering (needed for headless rendering without a physical GPU).

### 2. Cross-Origin Resource Policy (CORP) Fix

**Problem:** HLS.js created a MediaSource (blob: URL) but couldn't fetch the HLS manifest — `readyState` stayed at 0.

**Root cause:** Helmet's default `Cross-Origin-Resource-Policy: same-origin` header blocked cross-origin resource loading. The stream proxy runs on port 3000, but the web app runs on port 3001. Even though CORS headers were correct (`Access-Control-Allow-Origin: http://localhost:3001`), the CORP header on the **OPTIONS preflight response** caused the browser to block the actual request.

**Fix:** 
1. Configured Helmet with `crossOriginResourcePolicy: { policy: 'cross-origin' }` in both `main.ts` and `staging-deploy.mjs`
2. Added explicit `res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')` to all 8 response points in the stream proxy service (manifests, segments, byte streams)

**Files modified:**
- `apps/api/src/main.ts` — Helmet CORP config
- `apps/api/scripts/staging-deploy.mjs` — Staging Helmet CORP config
- `apps/api/src/modules/iptv/iptv-stream-proxy.service.ts` — 8 response points

### 3. Content Security Policy (CSP) Fix

**Problem:** Even after the CORP fix, the stream fetch was blocked with error `csp` — the browser's Content Security Policy prevented connections to `http://localhost:3000`.

**Root cause:** The CSP in `security-headers.js` only allowed `https:` for `media-src` and `connect-src` directives. In development, the stream proxy runs over HTTP on localhost.

**Fix:** Added `http://localhost:*` and `http://127.0.0.1:*` to `media-src` and `connect-src` directives in development mode. Production mode keeps HTTPS-only (streams would be served over HTTPS in production).

**Files modified:**
- `apps/web/security-headers.js` — CSP development mode allowance

### 4. Browser E2E Test Suite

**New files:**
- `apps/api/scripts/browser-test.mjs` — 32-check browser E2E test
- `apps/api/scripts/debug-playback.mjs` — Network monitoring debug script
- `apps/api/scripts/debug-cors.mjs` — CORS debugging script
- `apps/api/scripts/staging-setup.mjs` — Post-restart database initialization

**Test coverage (32/32 pass):**
- Login page rendering (5 checks)
- Registration flow (3 checks)
- Login flow (1 check)
- Dashboard rendering (4 checks)
- **LIVE video playback (10 checks)** — HLS.js loads manifest, fetches segments, video readyState=4, currentTime advancing
- **VOD video playback (2 checks)** — HLS manifest loaded, readyState>=2
- Mobile viewport (1 check)
- English language toggle (1 check)
- Admin page + login + sources (5 checks)
- Console errors (1 check)

### 5. Customer Journey Test Improvement

- Fixed hardcoded title ID in progress test → dynamic VOD stream ID fetch
- Test now passes 37/37 (was 36/36)

## What Was NOT Changed

- **HLS.js integration:** Already present in `VideoPlayer.tsx` (comprehensive: MSE, native Safari fallback, loading/buffering/error/retry states, quality selection, mobile gestures)
- **VideoPlayer component:** Already fully featured — no changes needed
- **Dashboard page:** Already uses VideoPlayer correctly — no changes needed
- **Backend stream proxy:** Already handles HLS manifest rewriting, segment proxying, Range support — only CORP header was added

## Build and Test Status

| Check | Result |
|-------|--------|
| Jest regression | ✅ 933/933 pass, 67/67 suites |
| API TypeScript | ✅ 0 errors |
| Web TypeScript | ✅ 0 errors |
| Browser E2E | ✅ 32/32 pass |
| Customer journey E2E | ✅ 37/37 pass |
| FFmpeg transcode E2E | ✅ 8/8 pass |
| Worker transcode E2E | ✅ 5/5 pass |
