# PHASE 18 — BASELINE REPORT

**Date:** 2026-12-11
**Branch:** `arena/4a7d7f39-cloud-play`
**HEAD at start:** `daa5428` (Phase 17 final)
**HEAD after fix:** `292200a` (Phase 18: Next.js build fix)

## Repository Identity

| Property | Value |
|----------|-------|
| Repository | https://github.com/aldaeny/Cloud-play |
| Remote | origin → https://github.com/aldaeny/Cloud-play.git |
| Current branch | arena/4a7d7f39-cloud-play |
| main branch | 341f140 (unchanged since Phase 17) |

## Branch and HEAD

| Property | Value |
|----------|-------|
| HEAD at start | daa542831a8c1b9f3afcad157a245b1896b57c3d |
| origin/arena | daa5428 (matched local at start) |
| origin/main | 341f14056ef2bbe6a722e7839f74614b7b7c191f |
| Commits ahead of main | 38 (at start), 39 (after fix) |
| Commits behind main | 1 |
| Merge base | None (unrelated histories, shallow clone) |

## Working Tree State

**At start:** Clean — 0 uncommitted files.
**After fix:** Clean — all changes committed and pushed.

## Remote Divergence

- Local and remote arena branch: in sync
- main unchanged since Phase 17 (341f140)
- No new remote commits appeared

## PR Status

| Property | Value |
|----------|-------|
| PR #29 | OPEN |
| Title | Phase 15-17: IPTV streaming platform... |
| Mergeable | MERGEABLE |
| Commits | 38 (at start) |
| CI checks | 6 failing + 1 success (at start) |

## Infrastructure Availability

| Service | Status |
|---------|--------|
| Staging API (port 3000) | ✅ Healthy, DB connected |
| Web dev server (port 3001) | ✅ Running, 200 OK |
| IPTV Fixture (port 9123) | ✅ Running, 200 OK |
| Media Worker | ✅ Running |
| Redis | ✅ Running |
| Docker | ❌ Not available in sandbox |
| External network | ❌ Restricted (github.com, npm, pypi only) |
| Prisma native binary | ❌ Unreachable (binaries.prisma.sh) |
| GitHub Actions | ✅ Available (CI running) |
| Vercel | ✅ Available (connector enabled) |

## Baseline Test Results

Executed independently at HEAD `daa5428`:

| Check | Result |
|-------|--------|
| Jest | ✅ 933/933 pass, 67/67 suites |
| TypeScript API | ✅ 0 errors |
| TypeScript Web | ✅ 0 errors |
| Customer journey | ✅ 37/37 pass |
| Browser E2E | ✅ 32/32 pass, live playback verified |
| npm ci | ✅ Exit 0 (1196 packages) |
| Next.js production build | ❌ FAILED — "Invariant: page wasn't built" |
| Backend production build | ✅ nest build succeeds |

## Key Baseline Finding

The Next.js production build was the **primary blocker**. All other tests passed. The build failure prevented Vercel deployment and was the root cause of the `application-regression` CI workflow failure.
