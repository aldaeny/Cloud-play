# Phase 12 — IPTV & Media Audit

**Date:** 2026-12-11

---

## Test Results

| Category | Pass | Blocked | Fail | Level |
|----------|------|---------|------|-------|
| Xtream API auth | 5 | 0 | 0 | HTTP |
| Content discovery | 3 | 0 | 0 | HTTP |
| Stream security | 1 | 0 | 0 | HTTP |
| FFmpeg transcoding | 11 | 0 | 0 | Real-FFmpeg |
| VOD E2E | 6 | 0 | 0 | Real-FFmpeg |
| IPTV DB | 7 | 0 | 0 | Real-infra |
| Worker profiles | 6 | 0 | 0 | Real-infra |
| Tenant isolation | 24 | 0 | 0 | HTTP |
| External provider | 0 | 3 | 0 | BLOCKED |
| Browser playback | 0 | 3 | 0 | BLOCKED |
| **Total** | **63** | **6** | **0** | |

## Xtream Codes Compatibility

| Endpoint | Auth | Result |
|----------|------|--------|
| `/player_api.php` (no auth) | None | 401 ✅ |
| `/player_api.php` (valid) | IPTV creds | 200 ✅ |
| `?action=get_live_categories` | IPTV creds | 5 categories ✅ |
| `?action=get_live_streams` | IPTV creds | 50 streams ✅ |
| `/xmltv.php` | IPTV creds | Valid XML ✅ |
| `/iptv/stream/invalid.m3u8` | Token | 403 ✅ |

## FFmpeg Security

| Check | Status | Evidence |
|-------|--------|----------|
| spawn (not shell) | ✅ | worker.ts SRC |
| Input path validation | ✅ Absolute only | local-media-input.ts |
| Extension whitelist | ✅ .mp4/.mov | local-media-input.ts |
| Network protocols | ✅ Disabled | -protocol_whitelist file,pipe |
| DREF | ✅ Disabled | -enable_drefs 0 |
| Concurrency | ✅ Bounded (2) | worker.ts |
| Graceful shutdown | ✅ SIGTERM→SIGKILL | worker.ts |

## Entitlement

Multi-factor check: subscription (ACTIVE + currentPeriodEnd > now) + rights windows + device limits + concurrent sessions. All tenant-scoped.

## Blocked Items

| # | Test | Blocker |
|---|------|---------|
| 1 | External IPTV provider | No authorized source |
| 2 | Browser playback (hls.js) | No chromium |
| 3 | Browser playback (dashjs) | No chromium |
| 4 | MinIO/S3 VOD | No MinIO |
| 5 | External IPTV (P7) | No source |
| 6 | External IPTV (P8) | No source |

All environmental, not code defects. Clearly labeled BLOCKED.
