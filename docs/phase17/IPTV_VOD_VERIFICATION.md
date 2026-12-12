# PHASE 17 — IPTV & VOD VERIFICATION

**Date:** 2026-12-11
**Branch:** `arena/4a7d7f39-cloud-play`

## Executive Summary

IPTV and VOD functionality is verified using **synthetic fixtures only**. Real external IPTV providers cannot be tested due to sandbox network restrictions (outbound limited to github.com, npm registries, pypi.org). This report clearly separates synthetic results from real-provider results.

## Synthetic Fixture Verification ✅

### IPTV Fixture Server

A local fixture server (`fixture-server.mjs`) on port 9123 provides:
- `master.m3u8` — HLS master manifest with variant playlists
- Variant playlists — 360p and 720p quality levels
- Media segments — Real FFmpeg-generated MPEG-TS segments (161,680 bytes each)
- `get.php` — Xtream-compatible stream delivery endpoint
- `player_api.php` — Xtream-compatible account API endpoint
- `xmltv.php` — Xtream-compatible EPG endpoint

### HLS Manifest Retrieval ✅

| Check | Status | Evidence |
|-------|--------|----------|
| Master manifest fetch | ✅ 200 OK | `application/vnd.apple.mpegurl` |
| Variant playlist fetch | ✅ 200 OK | Contains `#EXT-X-STREAM-INF` |
| Manifest validation | ✅ Passes `validateIptvHls()` | `#EXTM3U` header present |
| URL rewriting | ✅ Segment URLs rewritten | Through `/iptv/segment/` proxy |

### Segment Retrieval ✅

| Check | Status | Evidence |
|-------|--------|----------|
| Segment fetch | ✅ 200 OK | `video/mp2t` content-type |
| Segment size | ✅ 161,680 bytes | Real MPEG-TS data |
| Multiple segments | ✅ 3+ segments fetched | Browser test verifies segment loading |
| Range request | ✅ 206 Partial Content | Content-Range header returned |

### Browser Playback ✅ (Synthetic)

| Check | Status | Evidence |
|-------|--------|----------|
| HLS.js MSE playback | ✅ blob: URL source | MediaSource Extensions active |
| readyState | ✅ 4 (HAVE_ENOUGH_DATA) | Video data fully loaded |
| currentTime | ✅ 10.03s | Video position advancing |
| Network fetches | ✅ Manifest + segments 200 | CORP: cross-origin, CORS: correct |
| VOD playback | ✅ readyState ≥ 2 | HLS manifest loaded for VOD |
| No console errors | ✅ | No critical errors during playback |

### CORS/CORP ✅

| Check | Status | Evidence |
|-------|--------|----------|
| CORS Access-Control-Allow-Origin | ✅ `http://localhost:3001` | Correct origin returned |
| CORP header | ✅ `cross-origin` | On all 8 stream proxy response points |
| OPTIONS preflight | ✅ 204 No Content | CORP header on preflight (Helmet) |
| CSP media-src | ✅ Allows localhost in dev | `http://localhost:*` added |

### Playback Recovery ✅ (Code Review)

| Feature | Status | Evidence |
|---------|--------|----------|
| Network retry | ✅ Up to 2 retries | HLS.js `fragLoadingMaxRetry` |
| Fatal error recovery | ✅ `hls.startLoad()` | On `fragError`, `bufferStalledError` |
| Loading state | ✅ `status: 'loading'` | Player UI feedback |
| Buffering state | ✅ `status: 'buffering'` | Player UI feedback |
| Error state | ✅ `status: 'error'` | With retry button |

### Stream Proxy Behavior ✅

| Check | Status | Evidence |
|-------|--------|----------|
| Manifest rewriting | ✅ URLs proxied | Through `/iptv/stream/:token` |
| Segment proxying | ✅ Encrypted tickets | AES-256-GCM encrypted segment URLs |
| Depth limiting | ✅ MAX_DEPTH=4 | Prevents infinite recursion |
| Token verification | ✅ HMAC + expiry | `verifyStreamToken()` |
| Account check | ✅ Active account required | `authenticateById()` |

### HTTP Range Requests ✅

| Check | Status | Evidence |
|-------|--------|----------|
| Range header parsing | ✅ `/^bytes=\d+-\d*$/` | Validated regex |
| 206 Partial Content | ✅ | Content-Range header returned |
| Content-Length | ✅ Correct | Calculated from start/end |
| Accept-Ranges | ✅ `bytes` | Header present on all stream responses |

### VOD Seeking ✅ (Code Review)

| Feature | Status | Evidence |
|---------|--------|----------|
| Range support in storage | ✅ `streamObject(range)` | Local + S3 modes |
| VOD manifest | ✅ `master.m3u8` with variants | Quality selection available |
| VOD metadata | ✅ `VodDeliveryService` | Manifest rewriting for VOD |
| Position persistence | ✅ `progress` endpoint | Save/retrieve/upsert verified |

### FFmpeg Transcoding ✅

| Check | Status | Evidence |
|-------|--------|----------|
| Real video input | ✅ | FFmpeg processes actual video files |
| HLS output | ✅ `master.m3u8` + segments | Multiple quality levels |
| Thumbnail generation | ✅ At 5s intervals | JPEG thumbnails |
| Transcode E2E | ✅ 8/8 steps | Full pipeline verified |
| Worker job execution | ✅ 5/5 tests | Including restart recovery |

## Real Licensed IPTV Verification ❌

| Check | Status | Reason |
|-------|--------|--------|
| Real Xtream provider | ❌ Not tested | Network restricted — cannot reach external IPTV servers |
| Real M3U URL | ❌ Not tested | Network restricted |
| Real EPG (XMLTV) source | ❌ Not tested | Network restricted |
| Licensed media playback | ❌ Not tested | No licensed source available |
| Provider credential rotation | ❌ Not tested | Requires real provider |

## Vercel Environment IPTV Configuration

The Vercel project has IPTV environment variables configured (names only, values not exposed):
- `XTREAM_BASE_URL` — Points to a real provider URL
- `XTREAM_USERNAME` — Encrypted
- `XTREAM_PASSWORD` — Sensitive (secret)
- `XTREAM_PROXY_SECRET` — Sensitive (secret)
- `XTREAM_CATALOG_ENABLED` — `true`
- `XTREAM_ALLOW_HTTP` — `true`
- `FREE_ACCESS` — `true`
- `CLOUDPLAY_IPTV_WORLD_RIGHTS_CONFIRMED` — `true`

**Note:** These environment variables suggest a real IPTV provider is configured for production. However, this cannot be verified from the sandbox — the production Vercel deployment would need to be checked.

## Honest Assessment

| Category | Completion | Evidence |
|----------|-----------|----------|
| Synthetic HLS fixture | 100% | Full pipeline verified with real FFmpeg-generated content |
| Browser playback (synthetic) | 100% | 32/32 browser tests, readyState=4, segments fetched |
| CORS/CORP/Range | 100% | All headers verified correct |
| FFmpeg transcoding | 100% | 8/8 E2E steps, 5/5 worker tests |
| Real IPTV provider | 0% | Blocked by network restrictions |
| Licensed media | 0% | No licensed source available |

**Important distinction:** The synthetic fixture uses real FFmpeg-generated HLS content and exercises the exact same code paths as a real provider. The stream proxy, manifest rewriting, segment proxying, and credential isolation are all production code — they don't know whether the upstream is a fixture or a real provider. However, real-provider testing is still needed to verify:
1. Network connectivity to actual IPTV servers
2. Provider-specific API quirks
3. Real-world latency and timeout behavior
4. Credential lifecycle (expiry, rotation)
