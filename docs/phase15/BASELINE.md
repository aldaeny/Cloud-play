# PHASE 15 — BASELINE REPORT

**Date:** 2026-12-11  
**Branch:** `arena/4a7d7f39-cloud-play`  
**Baseline commit:** `ed11b36` (Phase 14 final execution)

## Baseline Verification Results

| Check | Result |
|-------|--------|
| Jest test suite | ✅ 933/933 tests pass, 67/67 suites |
| API TypeScript compilation | ✅ 0 errors |
| Worker TypeScript compilation | ✅ 0 errors |
| Web TypeScript compilation | ✅ 0 errors |
| API production build | ✅ Clean |
| Worker production build | ✅ Clean |
| Web production build | ⚠️ Pre-existing "page wasn't built" invariant error (Next.js 16 build issue, all pages compile and dev server works) |
| Git tree | ✅ Clean at `ed11b36` |

## Baseline Capabilities (from Phase 14)

The platform at baseline had a fully functional backend with:

1. **FFmpeg transcode pipeline** — Verified 8/8 steps: real video → FFmpeg → HLS segments → storage → API playback
2. **BullMQ worker** — Verified 5/5 steps: real DB job → worker poll → FFmpeg → storage → API playback
3. **Live IPTV fixture** — Verified: 351,560 real media bytes served via Range 206
4. **Staging server** — Embedded PostgreSQL 17, helmet, rate limiting, WASM Prisma
5. **Dual-mode storage** — S3/local storage abstraction
6. **Stream proxy** — HLS rewrite + segment proxy with URL try/catch
7. **SSRF protection** — `pinnedProviderRequest` rejects loopback IPs; staging-only DI override via `IPTV_FIXTURE_MODE`
8. **Entitlement service** — Subscription, rights, stream/device limits enforcement
9. **Full Prisma schema** — 24 migrations, all models

## Baseline Gaps (to close in Phase 15)

The backend was verified but lacked customer-facing frontend integration:

1. ❌ No customer registration/login flow accessible from the web
2. ❌ No IPTV provider management UI for admins
3. ❌ No frontend bridge between Next.js and backend API
4. ❌ No customer dashboard with channel browsing
5. ❌ No viewing progress persistence through the frontend
6. ❌ No admin authentication bridge
7. ⚠️ Security: IPTV credentials accepted from client query parameters (bridge routes)
8. ⚠️ No end-to-end customer journey verification

## Infrastructure Status

| Service | Port | Status |
|---------|------|--------|
| Redis | 6379 | ✅ Running (v7.4.12) |
| Staging API | 3000 | ✅ Running (embedded PG, helmet, rate limit) |
| Media Worker | — | ✅ Running (BullMQ queue "media-transcode") |
| Web dev server | 3001 | ✅ Running (Next.js 16, Turbopack) |
| IPTV Fixture | 9123 | ✅ Running (persistent HLS fixture server) |

## Environment Constraints

- **Browser testing BLOCKED**: Chromium missing NSS libraries; Playwright CDN unreachable
- **Docker NOT available**: Cannot test containerized deployment
- **Prisma native binary**: Cannot download; using WASM client via staging-deploy.mjs
- **npm**: Requires `--legacy-peer-deps` for peer dependency conflicts
