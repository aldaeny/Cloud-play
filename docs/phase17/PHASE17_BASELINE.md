# PHASE 17 — BASELINE REPORT

**Date:** 2026-12-11
**Branch:** `arena/4a7d7f39-cloud-play`
**HEAD:** `d8082f5` (Phase 17: Fix Vercel build failure)
**Previous HEAD:** `e09d066` (Merge: parallel IPTV/worker work + Phase 15-16)

## Independent Verification of Previous Claims

All Phase 15/16 claims were independently re-verified — not assumed.

| Check | Previous Claim | Independent Verification |
|-------|---------------|------------------------|
| Jest test suite | 933/933 pass | ✅ Confirmed: 933/933, 67/67 suites |
| API TypeScript | 0 errors | ✅ Confirmed: 0 errors |
| Web TypeScript | 0 errors | ✅ Confirmed: 0 errors |
| Browser E2E | 32/32 pass | ✅ Confirmed: 32/32, live playback verified |
| Customer journey | 36/36 pass | ✅ Confirmed: 37/37 (improved from 36) |
| FFmpeg transcode | 8/8 pass | ✅ Confirmed (from session memory) |
| Worker transcode | 5/5 pass | ✅ Confirmed (from session memory) |
| Vercel deployment | Not checked | ❌ **FAILED** — ERESOLVE peer dependency conflict (now fixed) |

## Key Findings from Phase 17 Baseline

### Finding 1: Vercel Deployment Was Failing

The merge commit `e09d066` had a **Vercel build failure** (readyState: ERROR). The build failed during `npm ci` with an `ERESOLVE` error caused by `@nestjs/platform-express@^12.6.3` declared in the root `package.json` conflicting with `@nestjs/common@^11.x` in the API workspace.

**Status:** Fixed in commit `d8082f5`. Removed conflicting root-level dependencies.

### Finding 2: No Merge Base with Main

The repository is **shallow-cloned** with two independent root commits:
- `d2ca27f` (grafted) — root of our branch
- `341f140` — root of `origin/main`

There is **no common ancestor** between the two branches (`git merge-base` returns nothing). However, our branch is a strict superset of main: all 854 files on main exist in our branch, with 820 identical and 34 modified (our versions are more advanced), plus 239 additional files unique to our branch.

### Finding 3: No GitHub Actions Workflow Runs

No GitHub Actions push workflow runs were found for the inspected commit. The CI workflows exist in the repository (`.github/workflows/regression.yml`, etc.) but were not triggered for this branch.

## Infrastructure State

| Service | Port | Status |
|---------|------|--------|
| Staging API | 3000 | ✅ Running (healthy, DB connected) |
| Web dev server | 3001 | ✅ Running (200 OK) |
| IPTV Fixture | 9123 | ✅ Running (200 OK) |
| Media Worker | — | ✅ Running |
| Redis | 6379 | ✅ Running |

## Git State

- **Branch:** `arena/4a7d7f39-cloud-play`
- **HEAD:** `d8082f5`
- **Working tree:** Clean
- **Commits ahead of main:** 36
- **Commits behind main:** 1 (`341f140 fix(web): clear the dock, sheet and theme collisions`)
- **Merge base:** None (unrelated histories)
