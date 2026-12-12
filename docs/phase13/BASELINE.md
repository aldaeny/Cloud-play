# Phase 13 Baseline

**Date:** 2026-12-11  
**Base commit:** `5612c4a` (Phase 12 final)  
**Branch:** `arena/4a7d7f39-cloud-play`

## Starting State (Reproduced)

| Metric | Value | Evidence |
|--------|-------|----------|
| Node.js | v22.22.3 | `node --version` |
| npm | 10.9.8 | `npm --version` |
| FFmpeg | n9.0.2 | `ffmpeg -version` |
| TypeScript (API) | 0 errors | `npx tsc --noEmit -p apps/api/tsconfig.json` |
| TypeScript (Worker) | 0 errors | `npx tsc --noEmit -p apps/worker-media/tsconfig.json` |
| Jest suites | 66 passed / 66 total | `npm run test --workspace aether-api` |
| Jest tests | 915 passed / 915 total | Same |
| API build | Clean | `npm run build --workspace aether-api` |
| Web build | Clean | `npm run build --workspace aether-web` |
| Phase 12 cert | 53/53 pass | `node apps/api/scripts/phase12-cert.mjs` |
| Previous readiness | 85.60%, Grade B | Phase 12 final report |

## Key Gaps Identified at Baseline

1. **Storage abstraction missing:** `StorageService` was S3-only (MinIO/S3 presigned URLs). No local filesystem fallback. This blocked the entire VOD upload → transcode → playback pipeline in environments without object storage.

2. **VOD HLS extension bug:** `get.php` with `type=vod&output=hls` issued tokens with `.mp4` extension instead of `.m3u8`. The stream proxy then treated VOD HLS manifests as direct byte streams, returning raw manifest text as binary data instead of rewriting segment URIs.

3. **Live proxy crash on invalid upstream:** `IptvStreamProxyService.serveStream()` called `new URL(upstream.url)` without a try/catch. When the upstream endpoint was undecryptable or malformed, this threw an unhandled `TypeError`, resulting in HTTP 500 instead of a graceful 502/404.

4. **Billing tenant isolation gap:** `handleSubscriptionUpdated()` in `BillingService` looked up plans by `id` only, without scoping by `tenantId`. A webhook event could activate a subscription against a plan from a different tenant.

5. **Worker-media S3-only:** The transcode worker downloaded source files from and uploaded HLS output to S3 only. No local filesystem support, blocking the transcode pipeline without MinIO.

6. **No storage integration tests:** No tests exercised the storage abstraction against real I/O.

## Environment Constraints

- Docker/Redis/MinIO: NOT available in sandbox
- Browser testing (Playwright/Chromium): NOT available
- External IPTV source: NOT available (sandbox network limited to GitHub/npm/PyPI)
- PostgreSQL: Available via embedded-postgres in staging-deploy.mjs
- FFmpeg: Available (n9.0.2)
