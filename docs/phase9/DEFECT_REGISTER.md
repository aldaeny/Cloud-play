# Phase 9 — Defect Register

**Date:** 2026-12-12  
**Evidence category:** static source, real HTTP, real DB

## Defect Classification
- **P0** — Critical security/data-loss
- **P1** — Production-blocking
- **P2** — Major functionality
- **P3** — Minor/improvement

## Phase 9 Defects Fixed

### DEFECT-P9-001: Worker Dockerfile Runs as Root (P3)

| Field | Value |
|-------|-------|
| ID | DEFECT-P9-001 |
| Severity | P3 |
| Affected | `apps/worker-media/Dockerfile` |
| Root cause | No `USER node` directive; container runs as root |
| Fix | Multi-stage build with non-root runtime, proper ownership |
| Verification | Dockerfile inspection — `USER node` present |
| Status | ✅ FIXED |

### DEFECT-P9-002: Web/Admin Dockerfiles Lack Healthchecks (P3)

| Field | Value |
|-------|-------|
| ID | DEFECT-P9-002 |
| Severity | P3 |
| Affected | `apps/web/Dockerfile`, `apps/admin/Dockerfile` |
| Root cause | No HEALTHCHECK directive; no multi-stage build; runs as root |
| Fix | Multi-stage build, non-root, healthcheck added |
| Verification | Dockerfile inspection — HEALTHCHECK present |
| Status | ✅ FIXED |

### DEFECT-P9-003: No Restart Policies in Production Compose (P3)

| Field | Value |
|-------|-------|
| ID | DEFECT-P9-003 |
| Severity | P3 |
| Affected | `infra/docker/compose.prod.yml` |
| Root cause | No `restart` policy on services |
| Fix | Added `restart: unless-stopped` to postgres, redis, minio, api, worker-media |
| Verification | grep confirms 5 restart policies |
| Status | ✅ FIXED |

## Phase 8 Defects — Verified Status

### DEFECT-001: Unauthenticated revoke-all (P0) — ✅ VERIFIED FIXED
- Phase 8 fix confirmed: JwtAuthGuard + self-only verification
- Tests: phase8-security-cert.mjs tests 8a/8b/8c all PASS

### DEFECT-002: JWT tenantId verification (P1) — ✅ VERIFIED FIXED
- Phase 8 fix confirmed: defense-in-depth check in JwtAuthGuard
- Tests: phase8-security-cert.mjs test 1 PASS, legacy-auth.security.spec.ts PASS

### DEFECT-003: Raw body for webhook (P1) — ✅ VERIFIED FIXED
- Phase 8 fix confirmed: Express verify callback preserves rawBody
- Tests: phase8-billing-cert.mjs test 6 PASS

### DEFECT-004: Invalid plan_id 500 (P2) — ✅ VERIFIED FIXED
- Phase 8 fix confirmed: UUID format validation
- Tests: phase8-billing-cert.mjs PASS

## Phase 8 False Positives — Corrected

### DEFECT-011: "No unique constraint on Payment.providerRef" — ❌ FALSE POSITIVE
- **Phase 8 claim:** No unique constraint, idempotency relies on application-level check only
- **Phase 9 finding:** `providerRef String? @unique` in schema, `Payment_providerRef_key` unique index in DB
- **Verification:** `pg_indexes` query confirms unique index exists
- **Status:** CORRECTED — defect does not exist

### DEFECT-015: "No CI/CD pipeline" — ❌ FALSE POSITIVE
- **Phase 8 claim:** No `.github/workflows/` directory
- **Phase 9 finding:** 4 workflow files exist: regression.yml, docker-runtime.yml, auth-recovery.yml, native-prisma.yml
- **Verification:** `ls .github/workflows/` confirms 4 files
- **Status:** CORRECTED — defect does not exist

## Unresolved Defects (From Phase 8, Still Open)

### DEFECT-012: No Durable Webhook Event Log (P2)

| Field | Value |
|-------|-------|
| ID | DEFECT-012 |
| Severity | P2 |
| Description | No `WebhookEvent` table for durable event recording and retry |
| Status | **UNRESOLVED** — Enhancement, not blocking for free-access |
| Proposed fix | Add `WebhookEvent` table with status, attempts, payload |

### DEFECT-014: No Terms/Privacy Pages (P3)

| Field | Value |
|-------|-------|
| ID | DEFECT-014 |
| Severity | P3 |
| Description | No `/terms` or `/privacy` route in frontend |
| Status | **UNRESOLVED** — Required for commercial launch |
| Proposed fix | Add legal pages |

## Summary

| Severity | Total | Fixed | Open | False Positive |
|----------|-------|-------|------|----------------|
| P0 | 1 | 1 | 0 | 0 |
| P1 | 3 | 3 | 0 | 0 |
| P2 | 2 | 1 | 1 | 1 (DEFECT-011) |
| P3 | 5 | 3 | 1 | 1 (DEFECT-015) |
| **Total** | **11** | **8** | **2** | **2** |

All P0 and P1 defects fixed. 2 P2/P3 defects remain open (documented, not hidden).
2 Phase 8 defects were false positives (corrected in Phase 9).
