# FINAL TEST RESULTS

**Date:** 2026-12-11  
**Environment:** Linux sandbox, Node.js v22.22.3, embedded PostgreSQL 17, FFmpeg 9.0.2  
**Hardware:** Single-core cloud sandbox, ~2GB RAM  

---

## Test Summary

| Test Suite | Tests | Passed | Failed | Status |
|-----------|-------|--------|--------|--------|
| Jest unit/integration (66 suites) | 911 | 911 | 0 | ✅ VERIFIED |
| FFmpeg transcoding (standalone) | 11 | 11 | 0 | ✅ VERIFIED |
| VOD E2E with FFmpeg (standalone) | 6 | 6 | 0 | ✅ VERIFIED |
| IPTV DB integration (standalone) | 7 | 7 | 0 | ✅ VERIFIED |
| Worker profiles DB (standalone) | 6 | 6 | 0 | ✅ VERIFIED |
| Live staging performance | 22 | 22 | 0 | ✅ VERIFIED |
| Live tenant isolation | 24 | 24 | 0 | ✅ VERIFIED |
| Live auth & security | 19 | 19 | 0 | ✅ VERIFIED |
| **TOTAL** | **1006** | **1006** | **0** | ✅ |

---

## A. Static Source Inspection

| Check | Command | Result |
|-------|---------|--------|
| TypeScript type check | `npx tsc --noEmit` | ✅ 0 errors |
| ESLint | `npx eslint "scripts/staging-*.mjs"` | ✅ 0 errors |
| API build | `npm run build` | ✅ CLEAN |
| Frontend build | `npm run build` (apps/web) | ✅ CLEAN (36 SSG pages) |
| Worker type check | `npx tsc --noEmit` (apps/worker-media) | ✅ 0 errors |
| Prisma schema | 57 models, 22 migrations | ✅ Valid |
| Dependency audit (production) | `npm audit --omit=dev` | ✅ 0 vulnerabilities |
| Dependency audit (dev) | `npm audit` | 33 (32 moderate, 1 critical — all dev-only) |

---

## B. Automated Tests

### Jest Suite (911 tests / 66 suites)

```
$ cd apps/api && npx jest --silent
Test Suites: 66 passed, 66 total
Tests:       911 passed, 911 total
Time:        13.5s
```

Key suites verified:
- `identity.service.spec.ts` — 12 tests (auth, token rotation, password verification)
- `xtream-api.http.spec.ts` — HTTP-level Xtream API tests
- `xtream-compatibility.spec.ts` — Xtream response structure compatibility
- `streaming-performance.spec.ts` — 6 concurrent performance tests
- `e2e-playback-pipeline.spec.ts` — 13 E2E pipeline tests
- `iptv-stream-proxy.service.spec.ts` — Stream proxy tests
- `stream-token.spec.ts` — HMAC token signing/verification
- `iptv-hls-policy.spec.ts` — HLS manifest validation
- `xmltv-parser.spec.ts` — XMLTV parsing
- `m3u-parser.spec.ts` — M3U playlist parsing

### FFmpeg Transcoding (11 tests)

```
$ node scripts/test-ffmpeg-transcode.mjs
11 passed, 0 failed
```

Tests: H.264 transcoding, HLS segment generation, passthrough mode, thumbnail extraction, disk cleanup, multi-resolution output.

### VOD E2E Pipeline (6 tests)

```
$ node scripts/test-vod-e2e-ffmpeg.mjs
6 passed, 0 failed
```

Tests: FFmpeg transcode → S3 storage → content retrieval. Proves the full VOD delivery pipeline.

---

## C. Real Database Verification

### Migration Application
```
[staging] 22 migrations applied
[staging] RLS tables: 59/59, Total tables: 59, ExternalChannel FKs: 1/1
```

### Multi-Tenant Isolation (24 checks)

```
$ node scripts/staging-tenant-isolation.mjs
Passed: 24 | Failed: 0 | Blocked: 0
✅ ALL TENANT ISOLATION CHECKS PASS
```

Key verifications:
- Two distinct tenants created with separate IPTV accounts
- Tenant A sees only A-Channel-* (5 channels), never B-Channel-*
- Tenant B sees only B-Channel-* (5 channels), never A-Channel-*
- Cross-tenant password rejected (401)
- Reverse cross-tenant password rejected (401)
- RLS enabled on ExternalChannel, IPTVAccount, IPTVConnection, ProviderGroup
- RLS on all 59 public tables
- No channel ID overlap between tenants

### IPTV DB Integration (7 tests)
```
$ node scripts/test-iptv-db.mjs
7 passed, 0 failed
```

### Worker Profiles DB (6 tests)
```
$ node scripts/test-worker-profiles.mjs
6 passed, 0 failed
```

---

## D. Real HTTP Verification

### Auth & Security Endpoints (19 checks)

```
$ node scripts/staging-auth-security.mjs
Passed: 19 | Failed: 0
✅ ALL AUTH & SECURITY CHECKS PASS
```

| Test | Endpoint | Expected | Actual | Result |
|------|----------|----------|--------|--------|
| Register | POST /api/auth/register | 201 | 201 | ✅ |
| Login | POST /api/auth/login | 200 + tokens | 200 + accessToken + refreshToken | ✅ |
| Token refresh | POST /api/auth/refresh | 200 + new token | 200 + accessToken | ✅ |
| Wrong password | POST /api/auth/login | 401 | 401 | ✅ |
| Non-existent user | POST /api/auth/login | 401 | 401 | ✅ |
| SQL injection (email) | POST /api/auth/login | 400/401 | 400 | ✅ |
| SQL injection (DROP TABLE) | POST /api/auth/login | 400/401 | 400 | ✅ |
| Weak password | POST /api/auth/register | 400/422 | 400 | ✅ |
| Invalid email | POST /api/auth/register | 400/422 | 400 | ✅ |
| Missing fields | POST /api/auth/register | 400/422 | 400 | ✅ |
| Logout | POST /api/auth/logout | 200 | 200 | ✅ |
| Revoked token rejected | POST /api/auth/refresh | 401 | 401 | ✅ |
| Health | GET /health | 200 + healthy | 200, database: connected | ✅ |

### IPTV/Xtream Endpoints (8 checks)

| Endpoint | Expected | Actual | Result |
|----------|----------|--------|--------|
| player_api.php (no auth) | 401 | 401 IPTV_CREDENTIALS_REQUIRED | ✅ |
| player_api.php (valid) | 200 + user_info | 200, username=staging, auth=1, status=Active | ✅ |
| get_live_categories | 200 + array | 200, 5 categories [{category_id, category_name, parent_id}] | ✅ |
| get_live_streams | 200 + array | 200, 50 streams [{num, name, stream_type, stream_id, ...}] | ✅ |
| xmltv.php | 200 + XML | 200, <?xml><tv> | ✅ |
| Invalid stream token | 403 | 403 INVALID_OR_EXPIRED_TOKEN | ✅ |
| Wrong password | 401 | 401 INVALID_IPTV_CREDENTIALS | ✅ |
| VOD/series categories | 200 | 200 | ✅ |

### Performance (22 tests)

```
$ node scripts/staging-perf-test.mjs
Tests passed: 22/22
```

| Metric | Value |
|--------|-------|
| Sequential latency (auth) | 79.7ms avg |
| 10 concurrent throughput | 12.9 req/sec |
| 25 concurrent throughput | 12.5 req/sec |
| 50 concurrent throughput | 12.7 req/sec |
| 10 concurrent avg latency | 543ms |
| 25 concurrent avg latency | 1175ms |
| 50 concurrent avg latency | 2224ms |
| p95 at 50 concurrent | 3887ms |
| Stability (15s) | 190 requests, 0.00% error rate |
| Process RSS | 206.1 MB |

---

## E. Real Browser Verification

**Status: BLOCKED**

No browser is available in the sandbox:
- Playwright CDN (cdn.playwright.dev): blocked by network allowlist
- @sparticuz/chromium: binary extracted but missing libnspr4.so, libnss3.so
- apt-get: cannot reach deb.debian.org
- No display server (no Xvfb, no DISPLAY)

The frontend builds cleanly and contains a full VideoPlayer component with HLS.js and dash.js integration, but actual browser playback cannot be verified.

---

## F. Real Streaming Verification

**Status: BLOCKED**

No external IPTV provider is reachable from the sandbox (network limited to github.com, npmjs.org, pypi.org). The stream proxy code is tested via unit/integration tests with mocked upstreams and FFmpeg-generated test streams, but real live HLS from an authorized provider cannot be tested.

FFmpeg transcoding IS verified (11/11 tests) and VOD E2E pipeline IS verified (6/6 tests) using locally generated content.

---

## G. External Production Deployment Verification

**Status: BLOCKED**

- Code is NOT pushed to remote (local `f7d531e` vs remote `3cc4b66`)
- Docker is NOT available in sandbox
- No production infrastructure (Redis, MinIO, HTTPS, reverse proxy)
- The staging deployment uses embedded PostgreSQL — not a production deployment

---

## Regression Verification

After fixing the two identity service bugs, the full test suite was re-run:

```
$ npx jest --silent
Test Suites: 66 passed, 66 total
Tests:       911 passed, 911 total
```

Zero regressions. All previously passing tests still pass.
