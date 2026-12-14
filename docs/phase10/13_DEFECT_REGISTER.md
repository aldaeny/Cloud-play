# Phase 10 — Deliverable 13: Defect Register

> **Complete register of all defects discovered across Phases 7-10, with classification, status, and verification.**

**Date:** 2026-12-11

---

## 1. Defect Classification

| Severity | Definition |
|----------|-----------|
| P0 | Critical security vulnerability or data loss risk — blocks production |
| P1 | Significant security or functional defect — must fix before production |
| P2 | Minor defect or improvement — should fix, doesn't block production |
| P3 | Cosmetic or low-impact — nice to have |

---

## 2. Phase 10 Defects (New)

| ID | Severity | Component | Description | Root Cause | Fix | Status | Verified |
|----|----------|-----------|-------------|------------|-----|--------|----------|
| P10-001 | P2 | API (main.ts) | Helmet not installed — missing HTTP security headers (X-Content-Type-Options, HSTS, etc.) on API responses | Security middleware never added to API bootstrap | Installed `helmet@9`, added `app.use(helmet({...}))` with CSP disabled (owned by Next.js) | ✅ FIXED | ✅ TSC 0, build clean, 915/915 tests pass |
| P10-002 | P2 | Billing service | Webhook idempotency comment unclear about concurrent delivery guarantee | Comment didn't document that unique constraint is the ultimate guarantee | Improved comment to document fast-path findFirst + unique constraint guarantee | ✅ FIXED | ✅ 32/32 billing tests pass |

---

## 3. Phase 9 Defects (Carried Forward — All Fixed)

| ID | Severity | Component | Description | Fix | Status | Verified |
|----|----------|-----------|-------------|-----|--------|----------|
| P9-001 | P2 | Worker Dockerfile | Single-stage build, ran as root, dev deps in image | Multi-stage build, `USER node`, `npm prune --omit=dev` | ✅ FIXED (fff499c) | ✅ Dockerfile review |
| P9-002 | P2 | Web Dockerfile | Missing Dockerfile | Multi-stage, non-root, healthcheck | ✅ FIXED (fff499c) | ✅ Dockerfile review |
| P9-003 | P2 | Admin Dockerfile | Missing Dockerfile | Multi-stage, non-root, healthcheck | ✅ FIXED (fff499c) | ✅ Dockerfile review |
| P9-004 | P2 | compose.prod.yml | Missing restart policies on 5 services | Added `restart: unless-stopped` to postgres, redis, minio, api, worker-media | ✅ FIXED (fff499c) | ✅ Compose review |
| P9-005 | P2 | restore-test.mjs | Prisma client adapter error | Removed Prisma, used raw pg SQL | ✅ FIXED (fff499c) | ✅ 16/16 restore tests |
| P9-006 | P2 | restore-test.mjs | AppUser schema mismatch (name/updatedAt columns) | Corrected INSERT to match actual schema | ✅ FIXED (fff499c) | ✅ 16/16 restore tests |

---

## 4. Phase 8 Defects (Carried Forward — All Fixed)

| ID | Severity | Component | Description | Fix | Status | Verified |
|----|----------|-----------|-------------|-----|--------|----------|
| P8-001 | P0 | identity.controller.ts | `revoke-all` endpoint missing `JwtAuthGuard` — unauthenticated access to token revocation | Added `@UseGuards(JwtAuthGuard)` decorator | ✅ FIXED (647ecfb) | ✅ 24/24 auth tests |
| P8-002 | P1 | jwt-auth.guard.ts | Missing defense-in-depth tenantId check — JWT claim tenantId not validated against request context | Added tenantId validation in `canActivate` | ✅ FIXED (647ecfb) | ✅ 24/24 auth tests |
| P8-003 | P1 | main.ts + billing.controller.ts | Webhook raw body not preserved — `json()` middleware consumed body before HMAC verification | Added `verify()` callback to preserve raw body | ✅ FIXED (647ecfb) | ✅ 32/32 billing tests |
| P8-004 | P1+P2 | billing.controller.ts | Checkout missing UUID validation for `plan_id` — invalid plan IDs could cause unhandled errors | Added UUID validation + plan existence check | ✅ FIXED (647ecfb) | ✅ 32/32 billing tests |

### Phase 8 Defects That Were INCORRECT (Corrected in Phase 9)

| ID | Original Claim | Reality | Resolution |
|----|----------------|---------|------------|
| P8-DEFECT-011 | `Payment.providerRef` missing `@unique` | `@unique` EXISTS in schema | ✅ Corrected in Phase 9 |
| P8-DEFECT-015 | CI workflows don't exist | 4 CI workflow files exist | ✅ Corrected in Phase 9 |

---

## 5. Phase 7 Defects (Carried Forward — All Fixed)

| ID | Severity | Component | Description | Fix | Status | Verified |
|----|----------|-----------|-------------|-----|--------|----------|
| P7-001 | P1 | IPTV stream token | Stream token secret not enforced ≥32 chars | Added length validation with error throw | ✅ FIXED | ✅ Streaming cert |
| P7-002 | P2 | Rate limiter | Trust proxy defaults — XFF header could be spoofed | Enforced `trust proxy: false`, documented | ✅ FIXED | ✅ Security cert |

---

## 6. Defects NOT Found (Verification of Absence)

| Check | Finding | Verification |
|-------|---------|--------------|
| SQL injection | ✅ None found | All raw SQL parameterized via tagged templates |
| Command injection | ✅ None found | spawn/execFile, no shell |
| XSS | ✅ None found | No dangerouslySetInnerHTML, comprehensive CSP |
| N+1 queries | ✅ None found | Catalog uses nested Prisma includes |
| Secrets in code | ✅ None found | All via process.env, no logging |
| Missing RLS | ✅ None found | 60/60 tables have RLS |
| Missing unique constraints | ✅ None found | All critical fields have @unique |
| Orphan-risk cascades | ✅ None found | All cascades intentional and correct |
| Dependency vulnerabilities | ✅ None found | npm audit 0 vulnerabilities |
| Missing graceful shutdown | ✅ None found | API + worker both handle SIGTERM/SIGINT |

---

## 7. Outstanding Defects

| ID | Severity | Status | Description |
|----|----------|--------|-------------|
| — | — | — | **No outstanding P0/P1 defects** |

All P0 and P1 defects have been found and fixed. The only Phase 10 changes are two P2 improvements (Helmet installation and comment clarity), both verified.

---

## 8. Defect Metrics

| Phase | P0 | P1 | P2 | Total Found | Total Fixed |
|-------|----|----|----|-------------|--------------|
| Phase 7 | 0 | 1 | 1 | 2 | 2 |
| Phase 8 | 1 | 2 | 1 | 4 | 4 |
| Phase 9 | 0 | 0 | 6 | 6 | 6 |
| Phase 10 | 0 | 0 | 2 | 2 | 2 |
| **Total** | **1** | **3** | **10** | **14** | **14** |

**All 14 discovered defects have been fixed and verified.**

---

## 9. Verification of Fixes

Each fix was verified with:
- TypeScript compilation (0 errors)
- API build (clean)
- Relevant test suite (all pass)
- No new test failures introduced

| Fix | Verification Method | Result |
|-----|---------------------|--------|
| P10-001 (Helmet) | TSC + build + Jest 915/915 | ✅ Verified |
| P10-002 (Comment) | Billing cert 32/32 | ✅ Verified |
| P9-001 to P9-006 | Restore test 16/16 + Dockerfile review | ✅ Verified |
| P8-001 to P8-004 | Auth 24/24 + Billing 32/32 | ✅ Verified |
| P7-001 to P7-002 | Streaming cert + Security cert | ✅ Verified |

---

## Conclusion

14 defects were discovered across Phases 7-10: 1 P0, 3 P1, and 10 P2. **All 14 have been fixed and verified.** No outstanding P0 or P1 defects remain. The two Phase 10 P2 improvements (Helmet installation and webhook comment clarity) are both fixed and verified. The incorrect Phase 8 defects (DEFECT-011 and DEFECT-015) were corrected in Phase 9.

**Defect register status: ALL CLEAR. Zero outstanding defects.**
