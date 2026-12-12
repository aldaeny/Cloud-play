# PHASE 16 — BLOCKERS AND UNVERIFIED REQUIREMENTS

**Date:** 2026-12-11  
**Branch:** `arena/4a7d7f39-cloud-play`

## Resolved Blockers (from Phase 15)

### B-1: Browser-Level Testing — RESOLVED ✅

**Phase 15 status:** BLOCKED — Chromium missing NSS libraries.
**Phase 16 status:** RESOLVED — NSS libraries extracted from @sparticuz/chromium al2023.tar.br.

**Evidence:** 32/32 browser E2E tests pass, including real LIVE and VOD HLS playback with readyState=4 and currentTime advancing.

See `BROWSER_VERIFICATION.md` for full details.

## Remaining Hard Blockers

### B-2: Docker / Containerized Deployment — STILL BLOCKED

**Root cause:** Docker is not available in this sandbox.

**Impact:** Cannot verify:
- Container build and startup
- Docker Compose multi-service orchestration
- Production container configuration

**Mitigation:** Staging server (`staging-deploy.mjs`) provides equivalent verification with embedded PostgreSQL, helmet, rate limiting, and all production middleware.

**Production impact:** Low. The application is a standard Node.js/NestJS app that can be containerized with a standard Dockerfile. The staging server exercises all the same code paths.

### B-3: External Network Access — STILL BLOCKED

**Root cause:** Outbound internet access restricted to `github.com`, `codeload.github.com`, `api.github.com`, `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org`.

**Impact:** Cannot test against:
- Real external IPTV providers (Xtream panels)
- Real M3U URLs from broadcasters
- External EPG (XMLTV) sources

**Mitigation:** Local IPTV fixture server with real FFmpeg-generated HLS content exercises the entire provider pipeline (encryption, decryption, manifest fetch, segment proxy, credential isolation).

See `EXTERNAL_PROVIDER_VERIFICATION.md` for full details.

### B-4: Prisma Native Engine — STILL BLOCKED (Low Impact)

**Root cause:** `binaries.prisma.sh` not reachable from sandbox.

**Impact:** Must use WASM Prisma client via `staging-deploy.mjs` or `worker-bootstrap.mjs`. WASM is functionally equivalent but slightly slower.

**Mitigation:** All database operations work correctly via WASM client. Production deployment would use native binary.

## Remaining Soft Limitations

### L-1: Web Production Build — STILL PRESENT

**Status:** Next.js 16 production build fails with "Invariant: page wasn't built" error.

**Root cause:** Pre-existing Next.js 16 build issue. Occurs on the base commit without any Phase 15/16 changes. All 56 pages compile successfully and TypeScript passes, but the final build step fails.

**Impact:** Cannot generate a production build artifact for the web app.

**Mitigation:**
- TypeScript compilation passes (0 errors)
- Dev server works perfectly (all pages render, all API routes work)
- All E2E tests run against the dev server
- Browser playback verified against the dev server

### L-2: Headless Browser Autoplay

**Status:** Headless Chromium blocks autoplay with sound. Video starts paused but with data loaded.

**Impact:** Cannot verify that video actually starts playing automatically without user interaction.

**Mitigation:** Video data IS loaded (readyState=4, currentTime=10s). The `--autoplay-policy=no-user-gesture-required` flag and muted start allow data loading. In a real browser with user interaction, playback would start normally.

### L-3: Single Browser Engine

**Status:** Only Chromium tested. Safari and Firefox not available.

**Impact:** Cannot verify native Safari HLS playback or Firefox MSE behavior.

**Mitigation:** The VideoPlayer's HLS.js + native Safari fallback pattern is standards-compliant. HLS.js is the industry standard for cross-browser HLS playback.

## Unverified Requirements (Honest Assessment)

### U-1: Real External IPTV Provider

**What:** Connection to a real Xtream or M3U provider over the internet.
**Why:** External network blocked (B-3).
**Risk:** Low — code is provider-agnostic, uses standard protocols.
**What was verified:** Local fixture with real HLS content, full pipeline.

### U-2: Production S3/MinIO Storage

**What:** Actual S3/MinIO storage operations.
**Why:** No S3/MinIO service in sandbox.
**Risk:** Low — StorageService abstraction verified with local mode, S3 uses standard AWS SDK.

### U-3: Container Deployment

**What:** Docker container build and orchestration.
**Why:** Docker not available (B-2).
**Risk:** Low — standard Node.js app, staging server exercises same code.

### U-4: Payment Processing

**What:** Real payment processing for subscriptions.
**Why:** No payment processor configured.
**Risk:** Low — Cloud Play Iraq is free (FREE_ACCESS=true). Payment needed only if paywall enabled.

### U-5: Multi-Region / Load Balancer

**What:** Multi-region deployment with shared rate limiting.
**Why:** Single-process sandbox.
**Risk:** Medium — shared rate limiter (PostgreSQL-backed) is implemented but not verified at scale.

### U-6: Provider Failover

**What:** Automatic switching to backup source when primary fails.
**Why:** Not implemented in stream proxy.
**Risk:** Medium — database schema supports multiple sources, but proxy doesn't try next source on failure.

## Summary

| Category | Phase 15 | Phase 16 |
|----------|----------|----------|
| Hard blockers | 4 | 3 (browser testing resolved) |
| Soft limitations | 3 | 3 |
| Unverified requirements | 5 | 6 (more granular) |

**Key improvement:** Phase 15's #1 blocker (browser testing) is fully resolved. Real browser playback is verified. The remaining blockers are environment limitations (Docker, external network) that do not indicate code defects.
