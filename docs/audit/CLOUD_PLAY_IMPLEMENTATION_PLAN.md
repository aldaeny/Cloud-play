# Cloud Play — Implementation Plan (post-audit)

Audit SHA: `61e17743db3cf33624ad567d20872d83852a9dce`. Per the directive, **no source changes were made during the audit**; every item below is proposed for explicit approval, smallest-safe-change sized.

## P1 — TMDB attribution (smallest compliance change) — *requires approval*

TMDB's API terms require attribution once the enrichment is used ("This product uses the TMDB API but is not endorsed or certified by TMDB."). The integration is otherwise complete and compliant: official API, server-side key, Arabic-first, cached, graceful fallback, free non-commercial tier.

**Change:** one line of display copy beside the existing `tmdbNote` in `apps/web/app/library/page.tsx` (both `ar` and `en` dictionaries) + optionally the film viewer footer.
**Tests:** extend `apps/web/tests/site-branding.test.mjs`-style check or a one-assertion node test that the string ships in the built page. No runtime behaviour change.

## P2 — Verify the free-account path end-to-end — *no source change*

1. Add `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` to the Vercel project envs → redeploy.
2. On the deployed site: create an account in `/login`, favourite a film, reload, confirm the favourites row count and the sync badge.
3. Re-run the same flow against the FreeMilk preview once its build server recovers (publish attempts timed out during the audit window — build-server-side, not repo-side).
4. If the entered value is a project **reference** rather than the full `https://<ref>.supabase.co` URL, the client silently stays unconfigured (`accountsConfigured` false) — re-check the value, not the code.

## P3 — Dispatch the regression suite — *no source change*

Run `regression.yml` (workflow_dispatch) on `main` at the audit SHA. Expected gates: API jest suites, `tsc --noEmit` ×3, lint ×3, production builds, browser CSP/playback/navigation tests, protected-media bundle scan, npm audit artifacts. Attach the run ID to the audit trail. This converts every "code review says" in the security report into "CI says".

## P4 — Optional, only if the operator layer is ever wanted — *no change now*

Host `apps/api` (its Dockerfile is ready) at a free-tier container host with `DATABASE_URL` on a free Postgres, then set a single web env `API_INTERNAL_URL`. The web already degrades honestly without it; protected live playback additionally needs the operator-only `EXTERNAL_*` configuration documented in `.env.example`. **Do not host it merely to "complete" the deployment — the live site is fully functional without it.**

## P5 — Explicitly rejected

- Introducing any second identity/metadata provider (Firebase, Auth0, …) — duplicative.
- Enabling payments/DRM/CDN — declared disabled, consistent with the free product.
- Migrating the Prisma/Postgres schema into Supabase — nothing is migrated; the two sync tables are additive and independent. No DB migration is needed or proposed.
- Setting `NEXT_PUBLIC_DESIGN_PREVIEW`, enabling `EXTERNAL_MONITOR_SCHEDULER_ENABLED`, or shipping operator M3U content without rights confirmation.

## Order of execution

P2 (configuration, today) → P3 (CI evidence) → P1 (one-line change + test, after approval) → P4 (deferred indefinitely).

## Decision rationale

Every integration the live product needs already exists in code; what remains is (a) two configuration values reaching the deployed site, (b) one compliance string, and (c) CI evidence on the current SHA. None of these is a structural, security, or architectural deficiency → **CONDITIONAL GO**.
