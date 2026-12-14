# PHASE 18 — NEXT.JS 16 ROOT CAUSE REPORT

**Date:** 2026-12-11
**Branch:** `arena/4a7d7f39-cloud-play`
**Fix commit:** `292200a`

## Exact Error

```
> Build error occurred
Error: Invariant: page wasn't built
    at ignore-listed frames
npm error Lifecycle script `build` failed with error:
npm error code 1
npm error path /home/user/Cloud-play/apps/web
npm error command sh -c next build
```

## Build Stage Analysis

The build proceeded through all stages successfully until the final duration-tracking step:

| Stage | Status | Duration |
|-------|--------|----------|
| Running next.config.js | ✅ | 27ms |
| Compiled successfully | ✅ | 9.0s |
| Running TypeScript | ✅ | 8.8s |
| Collecting page data | ✅ | — |
| Generating static pages (57/57) | ✅ | 579ms |
| Build finalization (duration tracking) | ❌ | — |

The error occurred AFTER all 57 static pages were generated successfully.

## Root Cause Identification

### Next.js Source Analysis

The error was located in `node_modules/next/dist/esm/build/index.js` line 2500:

```javascript
for (const page of combinedPages) {
    const isSsg = ssgPages.has(page);
    // ...
    const pageInfo = pageInfos.get(page);
    const durationInfo = exportResult.byPage.get(page);
    if (pageInfo && durationInfo) {
        if (pageInfo.ssgPageRoutes) {
            pageInfo.ssgPageRoutes.map((pagePath) => {
                const duration = durationInfo.durationsByPath.get(pagePath);
                if (typeof duration === 'undefined') {
                    throw new Error("Invariant: page wasn't built");
                }
```

The error fires when a page has `ssgPageRoutes` (statically generated paths from `getStaticPaths`), but one of those paths doesn't have a duration entry in the export result — meaning the path was expected to be built but wasn't.

### Route Conflict Discovery

**The root cause is a route conflict between Pages Router and App Router for the `/login` path.**

| Router | File | Route |
|--------|------|-------|
| Pages Router | `pages/[section].tsx` | `/login` (section='login', via `getStaticPaths`) |
| App Router | `app/login/page.tsx` | `/login` (added in Phase 15) |

Both routers claimed `/login`:
1. `pages/[section].tsx` has `login` in its sections list and generates `/login` as a static page via `getStaticPaths` with `fallback: false`
2. `app/login/page.tsx` (added in Phase 15) defines `/login` as an App Router page

Next.js 16's build system expected the App Router `/login` page to produce build output, but the Pages Router intercepted the route, causing the App Router page's SSG duration to be missing from the export result.

### Regression Introduction Point

The regression was introduced in **Phase 15** (commit `8c17d68` — "Customer auth flow + admin IPTV provider management") when `app/login/page.tsx` was added without removing `login` from the `pages/[section].tsx` sections list.

### Why Main Builds Successfully

Main branch (`341f140`) has `pages/[section].tsx` with `login` as a section, but does NOT have `app/login/page.tsx`. No route conflict → build succeeds.

### Why Parallel Dev Branch Built Successfully

The parallel development branch (`3cc4b66`) also does not have `app/login/page.tsx`. No route conflict → Vercel deployment succeeded.

## Files Responsible

| File | Role |
|------|------|
| `apps/web/pages/[section].tsx` | Pages Router page with `getStaticPaths` generating `/login` |
| `apps/web/app/login/page.tsx` | App Router page claiming `/login` (Phase 15 addition) |

## Reproduction Steps

1. Clone the repository at commit `daa5428`
2. `npm ci --no-audit --no-fund`
3. `cd apps/web && npx next build`
4. Build compiles, TypeScript passes, 57 pages generate
5. Error: `Invariant: page wasn't built`

## Proposed Correction

Remove `login` from the `pages/[section].tsx` sections list since the App Router `app/login/page.tsx` now provides full login/register functionality:

1. Remove `'login'` from the `Section` type union
2. Remove `login:{ar:'تسجيل الدخول',en:'Sign in'}` from the `titles` object
3. Remove `if(section==='login')return <AccountPanel language={language}/>;` render branch
4. Remove `'login'` from the `noIndex` array
5. Remove unused `AccountPanel` import

**This does not delete functionality.** The `/login` route still exists — it's served by `app/login/page.tsx` (App Router) which provides login, registration, session checking, and logout. The Pages Router section page that rendered `<AccountPanel>` is superseded by the more feature-complete App Router page.

## Verification Evidence

After the fix (commit `292200a`):

| Check | Before Fix | After Fix |
|-------|-----------|-----------|
| `next build` | ❌ "Invariant: page wasn't built" | ✅ Success |
| Build output | No BUILD_ID | BUILD_ID: `d3QfVwYbw-7D4U2w0UP8S` |
| `/login` in pages-manifest.json | Yes (conflict) | No (App Router only) |
| `login.html` in .next/server/app/ | Missing | ✅ Present |
| Jest | 933/933 | 933/933 |
| TypeScript | 0 errors | 0 errors |
| Browser E2E | 32/32 | 32/32 |
| Customer journey | 37/37 | 37/37 |
