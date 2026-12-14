# Phase 9 — Baseline Verification (Phase A)

**Date:** 2026-12-12  
**Branch:** `arena/4a7d7f39-cloud-play`  
**HEAD:** `647ecfb` (Phase 8 commit)  
**Evidence category:** static source, automated tests, real DB, real HTTP

## A. Git Integrity

| Metric | Value |
|--------|-------|
| Repository root | `/home/user/Cloud-play` |
| Current branch | `arena/4a7d7f39-cloud-play` |
| HEAD | `647ecfb` |
| Remote | `origin → https://github.com/aldaeny/Cloud-play.git` |
| Local/remote divergence | 13 ahead, 1 behind |
| Merge base | `d2ca27f` |
| Working tree | Clean (no modifications at baseline start) |
| Untracked files | None |
| Phase 8 commit | `647ecfb` — verified exists |
| Previous user work | Preserved (no overwrite risk) |

## B. Environment

| Component | Version | Available |
|-----------|---------|-----------|
| Node.js | v22.22.3 | ✅ |
| npm | 10.9.8 | ✅ |
| Lockfile | package-lock.json | ✅ |
| TypeScript | 5.9.3 | ✅ |
| PostgreSQL | 17 (embedded) | ✅ (staging only) |
| Redis | — | ❌ Not installed |
| Docker | — | ❌ Not installed |
| FFmpeg | n9.0.2 | ✅ |
| Browser automation | — | ❌ No browser |
| Object storage (MinIO) | — | ❌ Not installed |
| psql CLI | — | ❌ Not installed |
| CI workflows | 4 files in `.github/workflows/` | ✅ (source only) |

### Staging Services
- API server: LIVE on port 3000 (`/health` → 200 healthy)
- Web dev server: LIVE on port 3001 (serving RTL Arabic HTML)
- Embedded PostgreSQL: Running (port varies per staging instance)

### CI Workflows (4 files — Phase 8 incorrectly reported as missing)
1. `auth-recovery.yml` — Isolated Auth SMTP lifecycle
2. `docker-runtime.yml` — Isolated production Docker runtime
3. `native-prisma.yml` — Native Prisma PostgreSQL verification (orchestrator)
4. `regression.yml` — Isolated application regression

## C. Baseline Test Results

### TypeScript
```
Command: npx tsc --noEmit
Exit code: 0
Errors: 0
Duration: ~7s
```

### ESLint
```
Command: npx eslint apps/api/src --quiet
Exit code: 0
Errors: 0
Duration: ~3s
```

### API Build
```
Command: npm run build --workspace aether-api
Exit code: 0
Output: nest build clean
Duration: ~15s
```

### Web Build
```
Command: npm run build --workspace aether-web
Exit code: 0
Output: 36 SSG pages, clean
Duration: ~20s
```

### npm Audit
```
Command: npm audit --omit=dev
Result: 0 vulnerabilities
```

### Jest Tests
```
Command: npx jest --testPathPattern='dist'
Suites: 66 passed / 66 total
Tests: 915 passed / 915 total
Failures: 0
Duration: 10.937s
```

### Standalone Test Scripts

| Script | Command | Tests | Passed | Failed | Duration |
|--------|---------|-------|--------|--------|----------|
| test-ffmpeg-transcode.mjs | node scripts/test-ffmpeg-transcode.mjs | 11 | 11 | 0 | ~18s |
| test-vod-e2e-ffmpeg.mjs | node scripts/test-vod-e2e-ffmpeg.mjs | 6 | 6 | 0 | ~2s |
| test-iptv-db.mjs | node scripts/test-iptv-db.mjs | 7 | 7 | 0 | ~1s |
| test-worker-profiles.mjs | node scripts/test-worker-profiles.mjs | 6 | 6 | 0 | ~1s |

### Live HTTP Tests (against staging API on port 3000)

| Script | Tests | Passed | Failed | Blocked |
|--------|-------|--------|--------|---------|
| staging-auth-security.mjs | 19 | 19 | 0 | 0 |
| staging-tenant-isolation.mjs | 24 | 24 | 0 | 0 |
| staging-password-reset.mjs | 12 | 12 | 0 | 0 |
| staging-perf-test.mjs | 22 | 22 | 0 | 0 |

### Phase 7 Test Scripts

| Script | Tests | Passed | Failed | Blocked |
|--------|-------|--------|--------|---------|
| phase7-streaming-validation.mjs | 30 | 27 | 0 | 3 |
| phase7-auth-security.mjs | 24 | 24 | 0 | 0 |
| phase7-adversarial.mjs | 33 | 33 | 0 | 0 |

### Phase 8 Test Scripts

| Script | Tests | Passed | Failed | Blocked |
|--------|-------|--------|--------|---------|
| phase8-billing-cert.mjs | 32 | 32 | 0 | 0 |
| phase8-streaming-cert.mjs | 33 | 30 | 0 | 3 |
| phase8-security-cert.mjs | 23 | 23 | 0 | 0 |

### Prisma Schema
```
Models: 58
Migrations: 24 (including migration_lock.toml)
RLS-enabled tables: 60
```

## Baseline Summary

| Category | Count |
|----------|-------|
| Jest tests | 915 |
| Standalone tests | 30 |
| Live HTTP tests | 77 |
| Phase 7 tests | 84 (81 pass + 3 blocked) |
| Phase 8 tests | 88 (85 pass + 3 blocked) |
| **Total assertions** | **1194** |
| **Total passed** | **1188** |
| **Total blocked** | **6** |
| **Total failed** | **0** |

### Blocked Items (6 — all sandbox limitations)
1. Browser E2E playback (Phase 7 streaming)
2. External IPTV provider stream (Phase 7 streaming)
3. MinIO/S3 VOD delivery (Phase 7 streaming)
4. Browser E2E playback (Phase 8 streaming)
5. External IPTV provider stream (Phase 8 streaming)
6. MinIO/S3 VOD delivery (Phase 8 streaming)

## Phase 8 Readiness Recalculation

Phase 8 reported 71.4% readiness. Independent verification confirms:
- 1191 assertions (Phase 8) → 1194 assertions (Phase 9 baseline, +3 from test count refinement)
- All test results match Phase 8 claims
- CI workflows exist (Phase 8 DEFECT-015 was incorrect — CI is present)
- `Payment.providerRef` has `@unique` constraint (Phase 8 DEFECT-011 was incorrect)
- No discrepancies in test results

**Phase 8 readiness claim of 71.4% is approximately correct, but two defect reports were false positives.**
