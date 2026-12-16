# Cloud Play — API Security Report

Audit SHA: `61e17743db3cf33624ad567d20872d83852a9dce`. Read-only inspection; no credentials are reproduced in this report.

## 1. Secrets in client-side bundles

| Check | Result | Evidence |
|---|---|---|
| `service_role` / Supabase secret key in browser code | **Absent.** Grep across the repo finds `service_role` only in docs, local test fixtures and server-side test scripts (`apps/api/scripts/test-*.mjs`) — never in `apps/web/src`, never in a `NEXT_PUBLIC_*` variable. `.env.example:119` states the rule explicitly. | grep output, audit SHA |
| Privileged DB keys in browser code | Absent. `apps/web` touches the database only through the Supabase anon client (`src/lib/supabase.ts`) and same-origin server routes. | file review |
| Only key exposed to browsers | `NEXT_PUBLIC_SUPABASE_ANON_KEY` — publishable by design; every reachable table row is owner-only (RLS, §4). Rendered server-side into `window.CLOUDPLAY_ACCOUNTS` (`accountsRuntimeScript()` in `src/lib/supabase.ts`, included from `pages/_document.tsx` and `app/layout.tsx`). | code review |
| Secrets in git | `.env.example` contains placeholders only; `.gitignore` excludes `.env`. Recent commits (b99d4ef, 61e1774) contain no credentials. | git diff review |

## 2. Authentication & authorization

- **Operator tier (`apps/api`):** Argon2id password hashing (README/backend docs), JWT access + refresh (`token-ttl.ts`), admin tokens with a distinct `tokenType` claim and a dedicated secret. `validateProductionConfig()` refuses known-insecure production configs at boot (`common/production-config.ts`).
- **Admin app:** `apps/admin/lib/auth.ts` — HS256 verification against `ADMIN_JWT_SECRET`, **no hardcoded fallback** (missing secret ⇒ unauthorized), `tokenType === 'admin'` enforced.
- **Free tier (Supabase):** browser auth only; the anon key cannot read or write another user's rows (§4). Server never trusts client identity claims without verification (`common/supabase-auth.guard.ts` verifies Supabase access tokens for the API tier).
- **Protected live playback:** fail-closed by design — playback denied until a signed-in user has a live Supabase-bound lease; `.env.example:146–167` documents the deny-by-default posture and warns against trusting client country headers.

## 3. Transport & browser hardening

`apps/web/security-headers.js` (wired through `next.config.js` for every route, production flag):
CSP (`default-src 'self'`, controlled `script-src` incl. documented allowances for Next inline bootstrap and the Cast SDK, `frame-ancestors 'self'` in production), `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` denying camera/microphone/geolocation/payment, HSTS in production.

Known accepted weakness (documented in the file itself): `script-src 'unsafe-inline'` while Next emits inline bootstrap/hydration scripts; remediation is a nonce pipeline — non-blocking, tracked.

## 4. Database access controls

- **API tier:** PostgreSQL via Prisma with a dedicated role; CI evidence files in `docs/evidence/` record RLS default-deny migration `20261110010000_backend_rls_default_deny` and an RLS test suite (`apps/api/scripts/test-rls.mjs`).
- **Free tier:** `supabase/migrations/20261105000000_cloudplay_free_account_sync.sql` creates exactly two tables (`cloudplay_favorites`, `cloudplay_progress`), enables RLS on both, and defines select/insert/update/delete policies gated on `auth.uid() = user_id` with `to authenticated` — a signed-in user can touch only their own rows; the anon role can read nothing.

## 5. Input validation, CORS, rate limiting

- API: global `ValidationPipe` (`whitelist: true, transform: true`) on every route; CORS is an explicit origin allow-list (`CORS_ORIGINS`, localhost defaults) with credentials and a fixed method/header set; rate limiting on all routes — 100 req/min global, 10 req/min on auth, with an optional shared PostgreSQL limiter for multi-replica deployments.
- Web server routes: per-bucket rate limiting (`src/server/rate-limit.ts`) applied to public, catalog and other buckets (seen in `api/movies/watch/[id].ts`, `api/tmdb/enrich.ts`, `api/iptv/licensed.ts`).
- Outbound fetch safety: `src/server/safe-fetch.ts` (SSRF guard), `pinned-get.ts`/`pinned-provider-request.ts` (pinned provider transport, TLS spec tests), playlist tokens that are domain-separated so an Xtream proxy token cannot replay against the playlist proxy (`playlist-token.ts`, `apps/web/tests/playlist-import.test.mjs`).

## 6. Secure media access

- Open tier: 33 curated channels are broadcaster-published, credential-free, HTTPS-only, hand-verified (`public-tv.ts` header comment + per-entry verification dates).
- Xtream: browser never receives provider credentials — signed, expiring, domain-separated tokens; direct browser-to-provider only via "Browser Direct" with the user's own credentials entered client-side.
- Xtream worker rejects network playlist uploads (`apps/worker-media` test in CI); media tickets are kept out of request logs (`next.config.js: logging.incomingRequests: false`).
- CI includes an artifact scan that inspects built browser bundles for server-only stream URLs (`scripts/check-protected-media-assets.mjs`).

## 7. Testing evidence (honest)

- **No unit/integration test suite was executed during this audit.** The device has no shell; running `npm test` here is not possible. Nothing in this report should be read as "tests passed" for the audited SHA.
- **What did actually run:**
  - Vercel production build + deploy of commits `b99d4ef` (fix batch) and `61e1774` (runtime account config) — **both completed successfully** (GitHub check runs; deployment URLs recorded in this chat's history).
  - Browser-level verification of the deployed production site recorded in this chat: intro-once, search-to-channel deep links, curated channel detail playback readiness, genre filters — behavioural checks, not the repo's test suite.
- **What has not run:** the repo's own `regression.yml` suite (API jest suites, 3× `tsc --noEmit`, 3× lint, production builds, Playwright browser tests, protected-media asset scan, npm audit) is `workflow_call`/`workflow_dispatch` only and was **not dispatched** for these commits. This is the single most valuable next verification step.
- Dependency posture: project docs record a dependency audit with remaining advisories (`docs/CURRENT_NPM_ADVISORY_REVIEW.md`); CI retains full vs production `npm audit` artifacts as a strict production gate.

## 8. Findings summary

| # | Severity | Finding |
|---|---|---|
| S1 | Low | `script-src 'unsafe-inline'` in CSP — documented necessity until nonce pipeline exists. |
| S2 | Low | TMDB attribution text not yet in the UI (compliance, not exploitability). |
| S3 | Info | Supabase values entered in the FreeMilk runtime but end-to-end sign-in/sync unverified; Vercel project envs still need the same two variables. |
| S4 | Info | Regression suite not dispatched on the audited commits. |
| S5 | Info | `apps/web/Dockerfile` self-declares "not tested in Docker" — root Dockerfile path (used by FreeMilk/Cloud Build) is the tested one; the web Dockerfile is for the optional self-host path. |

No secret exposure, no client-privileged key, no authentication bypass, and no missing rate limit was found in the inspected paths.
