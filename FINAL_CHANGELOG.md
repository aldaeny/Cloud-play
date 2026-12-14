# FINAL CHANGELOG

**Date:** 2026-12-11  
**Branch:** `arena/4a7d7f39-cloud-play`

---

## Commit History (Since Base `d2ca27f`)

### `292ef5c` — feat(auth): implement secure password reset with single-use token enforcement
**Date:** 2026-12-11  
**Files:** 7 changed, 294 insertions

- Implemented secure password reset flow (`POST /api/auth/password/reset-request` and `/password/reset-confirm`)
- Stateless single-use enforcement via password hash marker in JWT
- Anti-enumeration: same response for all emails (registered or not)
- 15-minute token TTL, argon2id password hashing
- Revokes all existing refresh tokens on password change
- New Prisma model: `PasswordResetToken` (with RLS)
- New migration: `20261212000300_password_reset_token`
- New test: `staging-password-reset.mjs` — 12/12 checks PASS
- **Total tests:** 1018 (was 1006)

### `2417731` — fix(auth): resolve login 500 bugs + comprehensive final audit
**Date:** 2026-12-11  
**Files:** 10 changed, 1708 insertions

- Fixed CRITICAL bug: RefreshToken deviceId UUID validation (login 500 on non-UUID device ID)
- Fixed HIGH bug: JWT token uniqueness collision (same-second issuance → unique constraint violation)
- Added `normalizeDeviceId()` — validates UUID v4, returns null for invalid
- Added `jti: crypto.randomUUID()` to all JWT payloads
- Staging script: added JWT secrets, replicated main.ts bootstrap
- Staging `/health` endpoint now returns 200
- New tests: `staging-auth-security.mjs` (19 checks), `staging-tenant-isolation.mjs` (24 checks)
- 6 audit documents created
- **Total tests:** 1006

### `f7d531e` — feat(staging): Phase 5 real staging deployment with live performance verification
**Date:** 2026-12-11  
**Files:** 5 changed, 1357 insertions

- Created `staging-deploy.mjs`: boots embedded PostgreSQL 17 + NestJS API on port 3000
- WASM Prisma engine with driver adapter for real database queries
- 22 migrations applied, RLS on 59 tables
- Seeds tenant + IPTV account + catalog data (5 categories, 50 channels)
- Created `staging-perf-test.mjs`: 22 performance tests (10/25/50 concurrent)
- Added `@nestjs/platform-express` dependency
- **Performance:** 12+ req/sec, 0% error rate, 175 requests in 15s stability test

### `93538b4` — docs: Phase 4 final validation + release candidate documentation
**Date:** 2026-12-11

- Phase 4 final validation report (991 assertions, 5 readiness scores)
- Release candidate documentation (deployment guide, env vars, rollback)

### `652e359` — docs: Phase 3 reality validation report with honest readiness scoring
**Date:** 2026-12-11

- Phase 3 reality validation with honest scoring
- Performance measurements from streaming-performance.spec.ts

### `ad25f08` — feat(iptv): E2E playback pipeline + VOD FFmpeg integration + performance tests
**Date:** 2026-12-11

- 13-test E2E playback pipeline
- 6-test VOD E2E with real FFmpeg
- 6-test concurrent performance suite

### `17ac7d5` — feat(iptv): complete IPTV streaming platform with real verification
**Date:** 2026-12-11

- Complete IPTV streaming platform
- Squash of remote's 8 commits + additional fixes
- Xtream Codes API, M3U/XMLTV parsers, secure stream proxy
- Consumer-facing endpoints, admin endpoints, worker

---

## Bug Fixes Summary

| Bug | Severity | Commit | Status |
|-----|----------|--------|--------|
| Login 500: deviceId UUID | CRITICAL | `2417731` | ✅ FIXED |
| Login 500: JWT collision | HIGH | `2417731` | ✅ FIXED |
| Staging missing /health | MEDIUM | `2417731` | ✅ FIXED |
| Staging missing JWT secrets | MEDIUM | `2417731` | ✅ FIXED |
| Password reset missing | MEDIUM | `292ef5c` | ✅ IMPLEMENTED |
| ExternalServer status check constraint | LOW | `f7d531e` | ✅ FIXED |

---

## Test Count Evolution

| Phase | Tests | Live HTTP | Total |
|-------|-------|-----------|-------|
| Phase 3 | 911 | 0 | 911 |
| Phase 4 | 911 | 0 | 991 (with standalone) |
| Phase 5 | 911 | 22 | 1006 |
| Final | 911 | 77 | 1018 |

---

## Migration History

| Migration | Date | Purpose |
|-----------|------|---------|
| `202611010001_initial` | 2026-11-01 | Core schema |
| `20261110010000_backend_rls_default_deny` | 2026-11-10 | RLS on all backend tables |
| `202611110001_external_candidates` | 2026-11-11 | External server/channel infrastructure |
| `20261211000100_iptv_consumer_api` | 2026-12-11 | IPTV consumer tables |
| `20261212000100_drop_orphaned_active_source_fk` | 2026-12-12 | FK cleanup |
| `20261212000200_iptv_rls_enable` | 2026-12-12 | RLS on IPTV consumer tables |
| `20261212000300_password_reset_token` | 2026-12-12 | Password reset tokens (NEW) |
| **Total** | | **23 migrations** |
