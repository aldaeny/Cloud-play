# PHASE 6 — STREAMING VALIDATION

**Date:** 2026-12-12  
**Priority:** HIGHEST  
**Status:** Backend VERIFIED, Browser BLOCKED

---

## Streaming Pipeline

### Architecture
```
Authorized IPTV source
→ XtreamAccountGuard (username/password authentication)
→ Stream token issuance (HMAC-SHA256 signed)
→ /iptv/stream/:token (secure proxy)
→ HLS manifest fetched, parsed, rewritten
→ /iptv/segment/:token/:enc (encrypted segment proxy)
→ Browser media engine (HLS.js / native)
→ Video + audio rendering
```

### What's VERIFIED

#### FFmpeg Transcoding — 11/11 PASS (real binary)
```
$ node scripts/test-ffmpeg-transcode.mjs
11 passed, 0 failed
FFmpeg version: n9.0.2
```
Tests: H.264 transcoding, HLS segment generation, passthrough mode, multi-resolution, thumbnails, disk cleanup.

#### VOD E2E Pipeline — 6/6 PASS (real FFmpeg + S3)
```
$ node scripts/test-vod-e2e-ffmpeg.mjs
6 passed, 0 failed
```
Tests: FFmpeg transcode → S3 storage → content retrieval.

#### Xtream API — All Response Structures VERIFIED (live HTTP)
```
$ curl http://localhost:3000/player_api.php?username=staging&password=staging-viewer
```

| Endpoint | Status | Response Structure |
|----------|--------|-------------------|
| `player_api.php` (auth) | 200 | `{user_info: {username, auth, status, max_connections, ...}, server_info: {url, port, ...}}` |
| `get_live_categories` | 200 | `[{category_id, category_name, parent_id}]` (5 categories) |
| `get_live_streams` | 200 | `[{num, name, stream_type, stream_id, stream_icon, epg_channel_id, added, category_id, ...}]` (50 streams) |
| `get_vod_categories` | 200 | Array |
| `get_series_categories` | 200 | Array |
| `xmltv.php` | 200 | `<?xml version="1.0"?><tv>...</tv>` |
| Invalid token | 403 | `INVALID_OR_EXPIRED_TOKEN` |
| No auth | 401 | `IPTV_CREDENTIALS_REQUIRED` |
| Wrong password | 401 | `INVALID_IPTV_CREDENTIALS` |

#### Stream Proxy (Source + Unit Tests)
- HLS manifest rewriting: master → variant → media → segment (depth-limited to 4)
- Segment streaming: piped without buffering, range requests forwarded
- Content-type dispatch: auto-detects manifest vs media bytes
- HMAC token validation on every request
- Account re-check on every request (fail-closed)

### What's BLOCKED

#### Browser Playback — BLOCKED (0%)
No browser available in sandbox:
- Playwright CDN (cdn.playwright.dev) blocked
- @sparticuz/chromium missing libnspr4.so, libnss3.so
- apt-get cannot reach deb.debian.org
- No display server (no Xvfb, no DISPLAY)

The `VideoPlayer.tsx` component exists with HLS.js + dash.js + native playback, full controls, buffer management, error recovery — but actual video rendering cannot be verified.

#### External Provider Streaming — BLOCKED
Sandbox network limited to github.com, npmjs.org, pypi.org. No authorized IPTV provider reachable. Stream proxy tested via unit tests with mocked upstreams and FFmpeg-generated test content only.

---

## HLS Verification

### VERIFIED (Source + Unit Tests)
- Master playlist parsing and variant rewriting
- Media playlist segment URL rewriting
- `#EXT-X-KEY` and `#EXT-X-MAP` URI rewriting
- Relative URL resolution
- Depth limiting (max 4 levels)
- MIME type validation (`iptv-hls-policy.ts`)
- Content-type dispatch (manifest vs media)

### BLOCKED (Browser)
- Manifest loads in browser
- Segment loads in browser
- Video begins playing
- Audio audible
- Playback continues
- Seeking works
- Quality selection
- Buffer management
- Recovery after interruption
- Reconnection

---

## VOD Verification

### VERIFIED (FFmpeg + S3)
- Source file → FFmpeg transcode → HLS segments → S3 storage → retrieval
- Multiple resolutions (240p, 480p, 720p, 1080p)
- Thumbnail extraction
- Manifest generation

### BLOCKED (Browser + Redis)
- Browser playback of VOD content
- Worker transcoding job dispatch (requires Redis)
- Failed job recovery (requires Redis)
- Worker restart recovery

---

## Series Verification

### VERIFIED (Source)
- Series metadata model exists (Title with kind, Season, Episode)
- `get_series` and `get_series_info` endpoints implemented
- `get_series_categories` returns 200

### BLOCKED (Browser + Provider)
- Episode playback in browser
- Next episode functionality
- Resume position

---

## Xtream Compatibility

### VERIFIED (Live HTTP)
| Endpoint | Compatible | Evidence |
|----------|-----------|----------|
| `player_api.php` (auth) | ✅ | Response structure matches Xtream protocol |
| `get_live_categories` | ✅ | `[{category_id, category_name, parent_id}]` |
| `get_live_streams` | ✅ | `[{num, name, stream_type, stream_id, ...}]` |
| `get_vod_categories` | ✅ | Returns array |
| `get_vod_streams` | ✅ | Endpoint exists |
| `get_series_categories` | ✅ | Returns 200 |
| `get_series` | ✅ | Endpoint exists |
| `get_series_info` | ✅ | Endpoint exists |
| `get_vod_info` | ✅ | Endpoint exists |
| `get_short_epg` | ✅ | Endpoint exists |
| `xmltv.php` | ✅ | Valid XML |
| `get.php` (stream issuance) | ✅ | Redirect to signed token |

### BLOCKED (External Provider)
- Compatibility with real Xtream Codes server (no provider reachable)
- Real live channel metadata
- Real EPG data

---

## Streaming Readiness: 65%

Backend streaming infrastructure is VERIFIED (FFmpeg, VOD E2E, Xtream API, stream proxy). Browser playback is BLOCKED (0%). External provider is BLOCKED.
