# PHASE 17 — VERCEL FAILURE ANALYSIS

**Date:** 2026-12-11
**Branch:** `arena/4a7d7f39-cloud-play`
**Failed commit:** `e09d06683bccf13fce1b7e13a066bccf2f2bb0d7`
**Fix commit:** `d8082f5`

## Deployment Details

| Property | Value |
|----------|-------|
| Project | cloud-play-iraq |
| Project ID | `prj_zxlqaeLb1EvuMDFcnHHvRAelbHad` |
| Team | `team_nmqPC9TkSiA2rxnHqz6cVADh` |
| Framework | Next.js |
| Root directory | `apps/web` |
| Build command | `npm run build` |
| Install command | `cd ../.. && npm ci --no-audit --no-fund` |
| Node version | 26.x |
| Build machine | 2 cores, 8 GB (iad1) |
| Failed deployment ID | `dpl_FaoiqwENAxZEkd9rc71fn1fE5Csq` |
| readyState | ERROR |
| Build duration | ~6 seconds (failed during install) |

## Root Cause Analysis

### The Error

The Vercel build failed during the `npm ci` install step with an `ERESOLVE` (peer dependency resolution) error:

```
npm error code ERESOLVE
npm error could not resolve
npm error While resolving: @nestjs/platform-express@12.6.3
npm error Found: @nestjs/common@11.2.12
npm error peer @nestjs/common@"^12.0.0" from @nestjs/platform-express@12.6.3
npm error Conflicting peer dependency: @nestjs/common@12.6.3
```

### Root Cause

The root `package.json` declared `@nestjs/platform-express@^12.6.3` as a dependency. This package requires `@nestjs/common@^12.0.0` as a peer dependency. However, the API workspace (`apps/api/package.json`) uses `@nestjs/common@^11.2.9` and `@nestjs/platform-express@^11.2.9`.

Since Vercel's install command runs `npm ci` (strict lockfile installation) **without** `--legacy-peer-deps`, npm's strict peer dependency resolution fails when it encounters the version conflict between the root-level `@nestjs/platform-express@^12.6.3` and the workspace's `@nestjs/common@^11.x`.

### Why It Was Added

The root-level dependencies were introduced by the parallel development branch (8 commits from the remote that were merged in commit `e09d066`). These commits added several dependencies to the root `package.json` that belong in workspace packages:

| Root dependency | Where it belongs | Why |
|----------------|-----------------|-----|
| `@nestjs/platform-express@^12.6.3` | `apps/api` (already has `^11.2.9`) | Causes ERESOLVE conflict |
| `puppeteer-core@^26.1.0` | Not used anywhere | Dead dependency |
| `nss@^0.0.1` | Not used anywhere | Dead dependency |
| `@sparticuz/chromium@^158.0.1` | `apps/web` devDeps | Used by `apps/web/scripts/shot.mjs` |
| `@types/cookie@^0.6.0` | `apps/web` devDeps | Used by web API routes |

### Why Main Succeeded

The main branch (`341f140`) has a clean root `package.json` with only `@prisma/client`. No conflicting dependencies. Vercel deployment for main succeeded.

## The Fix

Commit `d8082f5` cleaned up the root `package.json`:

**Before (root package.json):**
```json
"dependencies": {
  "@nestjs/platform-express": "^12.6.3",
  "@prisma/client": "^5.22.0",
  "@sparticuz/chromium": "^158.0.1",
  "nss": "^0.0.1",
  "puppeteer-core": "^26.1.0"
},
"devDependencies": {
  "@types/cookie": "^0.6.0",
  "prisma": "^5.22.0"
}
```

**After (root package.json):**
```json
"dependencies": {
  "@prisma/client": "^5.22.0"
},
"devDependencies": {
  "prisma": "^5.22.0"
}
```

**Moved to `apps/web/package.json` devDependencies:**
- `@sparticuz/chromium: ^158.0.1`
- `@types/cookie: ^0.6.0`

**Removed entirely (dead dependencies):**
- `@nestjs/platform-express` (already in `apps/api` at correct version)
- `puppeteer-core` (not imported anywhere)
- `nss` (not imported anywhere)

## Verification

| Check | Result |
|-------|--------|
| `npm ci --no-audit --no-fund` (Vercel's exact command) | ✅ Exit 0 (1198 packages installed) |
| `npm ci` WITHOUT `--legacy-peer-deps` | ✅ Exit 0 (no ERESOLVE) |
| Jest tests | ✅ 933/933 pass |
| TypeScript API | ✅ 0 errors |
| TypeScript Web | ✅ 0 errors |
| Browser E2E | ✅ 32/32 pass |
| Customer journey | ✅ 37/37 pass |
| Lockfile updated | ✅ `package-lock.json` regenerated (572 lines removed) |

## Environment Variables (Names Only — Values Not Exposed)

The Vercel project has these environment variables configured:
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `XTREAM_CATALOG_ENABLED`
- `XTREAM_BASE_URL`
- `XTREAM_ALLOW_HTTP`
- `XTREAM_USERNAME`
- `XTREAM_PASSWORD`
- `XTREAM_PROXY_SECRET`
- `XTREAM_OWNER_EMAILS`
- `FREE_ACCESS`
- `NEXT_PUBLIC_API_URL`
- `CLOUDPLAY_IPTV_WORLD_RIGHTS_CONFIRMED`

All target production, preview, and development environments.

## Vercel Project Configuration Assessment

| Setting | Value | Assessment |
|---------|-------|------------|
| Framework | nextjs | ✅ Correct |
| Root directory | apps/web | ✅ Correct |
| Build command | npm run build | ✅ Runs Next.js build |
| Install command | cd ../.. && npm ci | ✅ Installs from monorepo root |
| Node version | 26.x | ⚠️ Latest, but 22.x LTS is more stable for production |
| Production branch | main | ✅ Correct |
| Build machine | basic (2 cores, 8 GB) | ⚠️ May be slow for large builds |

## Post-Fix Deployment Status

### Commit `d8082f5` (ERESOLVE fix) — Install PASSES, Build FAILS

**Vercel deployment ID:** `dpl_Fr9mTb86by8kBKKGv3X6hJnyjN5w`
**readyState:** ERROR
**errorCode:** `nextjs_docs`

**Stage 1 — Install (npm ci):** ✅ SUCCESS
```
added 1196 packages in 37s
```
The ERESOLVE fix worked. `npm ci --no-audit --no-fund` succeeds without `--legacy-peer-deps`.

**Stage 2 — Build (npm run build → next build):** ❌ FAILED
```
Invariant: page wasn't built
npm error Lifecycle script `build` failed with error:
npm error code 1
npm error path /vercel/build/apps/web
npm error command sh -c next build
Error: [BUILD_UTILS_SPAWN_1] Command "npm run build" exited with 1
```

This is the pre-existing Next.js 16 "Invariant: page wasn't built" error. The install step now passes, but the Next.js production build still fails. This is the same error documented in Phase 16.

**Note:** Main branch (`341f140`) deployed successfully with `bundler: "turbopack"`. Our branch's additional files (239 unique, 34 modified) may include page components or imports that trigger this Next.js internal error.

### Commit `78b5d9f` (Phase 17 reports) — BUILDING

**Vercel deployment ID:** `dpl_9M4kfJTjhmto9eMLXztRvL2A7s1D`
**readyState:** BUILDING (in progress at time of report)

This deployment includes the same code as `d8082f5` plus the Phase 17 report files (docs only). The build result is expected to be the same — install passes, Next.js build fails.

### Comparison with Main

| Commit | Install | Build | State |
|--------|---------|-------|-------|
| `341f140` (main) | ✅ | ✅ | READY (production) |
| `3cc4b66` (parallel dev) | ✅ | ✅ | READY (staged) |
| `e09d066` (merge) | ❌ ERESOLVE | — | ERROR |
| `d8082f5` (ERESOLVE fix) | ✅ | ❌ Next.js | ERROR |
| `78b5d9f` (reports) | ✅ | Building... | PENDING |

**Key finding:** The parallel development branch (`3cc4b66`) deployed successfully. The ERESOLVE conflict was introduced when we merged that branch's root `package.json` dependencies. After fixing the ERESOLVE, the remaining build failure is the Next.js 16 issue, which is pre-existing in our branch (not present in main or the parallel dev branch).

This suggests the Next.js build issue was introduced by our Phase 15/16 work — likely a page component or import that breaks Next.js 16's build process. This needs investigation in a future phase.

## Recommendation

1. ✅ Root `package.json` cleaned up (done in `d8082f5`)
2. ⚠️ Consider downgrading Node to 22.x LTS on Vercel for stability
3. ⚠️ Investigate Next.js 16 production build issue (may still fail after install succeeds)
4. ⚠️ Consider adding `--legacy-peer-deps` to install command as belt-and-suspenders (not needed now, but protects against future peer conflicts)
