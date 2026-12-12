# PHASE 18 — CI/CD AUDIT

**Date:** 2026-12-11
**Branch:** `arena/4a7d7f39-cloud-play`
**HEAD:** `839e5b8`

## GitHub Actions Workflows

Four workflows exist in `.github/workflows/`:

### 1. native-prisma.yml (Parent Workflow)

Triggers on `pull_request` to `main`. Calls three reusable workflows + runs native-postgres matrix.

### 2. regression.yml (application-regression)

| Step | Status (commit 292200a) | Status (commit 839e5b8) |
|------|------------------------|------------------------|
| npm ci | ✅ | ✅ |
| Offline ops plan tests | ✅ | ✅ |
| mTLS ingress tests | ✅ | ✅ |
| Viewer white label | ✅ | ✅ |
| API behavioral suites (Jest) | ✅ | ✅ |
| Web and Admin contract/socket tests | ❌ (pre-existing) | ✅ FIXED |
| TypeScript and lint | ⏭️ Skipped | In progress |
| Production builds | ⏭️ Skipped | In progress |
| Browser regression | ⏭️ Skipped | In progress |

**Key improvement:** The "Web and Admin contract/socket tests" step was failing due to pre-existing test issues (FREE_ACCESS env var not set, layout regex mismatch). Fixed in commit `839e5b8`. Now 254/254 web contract tests pass.

### 3. docker-runtime.yml (production-docker)

Builds Docker images and runs production runtime tests. Requires Docker (available on GitHub Actions runners, not in sandbox).

**Previous failures:** Docker build or runtime test failures. Not investigated in sandbox (Docker unavailable).

### 4. auth-recovery.yml (isolated-auth-smtp)

Starts Docker containers (PostgreSQL + Mailpit) for auth recovery testing. Requires Docker.

**Previous failures:** Docker container or auth test failures.

### 5. native-postgres (matrix: Node 22, 24, 26)

Runs `test:postgres:native` which creates an embedded PostgreSQL instance and tests the Prisma service lifecycle with the native engine.

**Previous failures:** "Native engine + real PostgreSQL + actual PrismaService lifecycle" step failed. The test uses `PRISMA_CLIENT_ENGINE_TYPE=library` which requires the native Prisma binary. This should work on GitHub Actions (binaries.prisma.sh is reachable from there). The failure might be in the test itself or the native binary download.

## CI Status Summary

| Workflow | Commit 292200a | Commit 839e5b8 |
|----------|---------------|---------------|
| application-regression | ❌ (web contracts) | ⏳ In progress (fixed) |
| native-postgres (22) | ❌ | ⏳ In progress |
| native-postgres (24) | ❌ | ⏳ In progress |
| native-postgres (26) | ❌ | ⏳ In progress |
| production-docker | ❌ | ⏳ In progress |
| isolated-auth-smtp | ❌ | ⏳ In progress |
| Vercel | ✅ SUCCESS | ⏳ Pending |
| Vercel Preview Comments | ✅ | ✅ |

## What Was Fixed

### Fix 1: Next.js Production Build (commit 292200a)
- **Root cause:** Route conflict between `pages/[section].tsx` and `app/login/page.tsx`
- **Fix:** Removed 'login' from Pages Router sections
- **Impact:** `next build` now succeeds → Vercel deployment succeeds

### Fix 2: Web Contract Tests (commit 839e5b8)
- **Root cause:** Tests expected `FREE_ACCESS='false'` but env var wasn't set; layout regex didn't match `suppressHydrationWarning`
- **Fix:** Set `FREE_ACCESS='false'` in test setup; fixed regex
- **Impact:** 254/254 web contract tests pass (was unreachable)

## Remaining CI Blockers

1. **native-postgres** — Needs investigation on GitHub Actions runner (not reproducible in sandbox due to Prisma binary download restriction)
2. **production-docker** — Needs investigation on GitHub Actions runner (Docker not available in sandbox)
3. **isolated-auth-smtp** — Needs investigation on GitHub Actions runner (Docker not available in sandbox)

These failures may be pre-existing (same code on main would also fail) or may be environment-specific. They cannot be investigated from the sandbox.

## CI/CD Completion: 40%

- Application regression: Fixed (pending CI verification)
- Vercel deployment: ✅ Verified successful
- Native PostgreSQL: Not verified (blocked)
- Docker runtime: Not verified (blocked)
- Auth SMTP: Not verified (blocked)
