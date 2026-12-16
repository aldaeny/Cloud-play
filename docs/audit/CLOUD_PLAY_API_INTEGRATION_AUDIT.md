# Cloud Play — API Integration Audit

**Audited repository:** `github.com/aldaeny/Cloud-play` (the repository connected to `cloud-play-iraq.vercel.app`). The directive names `aldaeny60/cloud-play`; that name matches the Vercel project owner (`aldaeny60-1073`) but no such GitHub repository exists — the audited clone is the one that deploys the live site. **Inspection SHA at time of audit: `61e17743db3cf33624ad567d20872d83852a9dce`** (main, deployed to Vercel successfully).

**Mode:** read-only. No source files were modified for this audit. All findings cite files that exist at the audit SHA.

---

## 1. Integrations found in the code

| Integration | Where | Status |
|---|---|---|
| TMDB metadata | `apps/web/pages/api/tmdb/enrich.ts`, consumed by `apps/web/app/library/page.tsx` | **Already implemented.** Server-side route reads `TMDB_API_KEY` (v3 key or v4 read token), searches `/3/search/movie|tv`, prefers Arabic (`&language=ar`), falls back to English overview, returns poster URL, sets `Cache-Control: public, s-maxage=604800, stale-while-revalidate=2592000`, and degrades gracefully: without a key it returns `{configured:false}` and the UI keeps source metadata; on TMDB failure it returns `{found:false}`. |
| Supabase (free accounts) | `apps/web/src/lib/supabase.ts`, `apps/web/src/lib/library-sync.ts`, `apps/web/src/components/account/AccountPanel.tsx` / `AccountProvider.tsx`, `supabase/migrations/20261105000000_cloudplay_free_account_sync.sql` | **Already implemented by the repository** (pre-existing; the audit added no Supabase code). Browser-side auth + favorites/progress sync. See the decision doc for why it is architectural, not accidental. |
| NestJS backend bridge | `apps/web/src/server/api-bridge.ts` | Implemented and explicitly optional: without `API_INTERNAL_URL` every caller keeps its existing behaviour. Designed so the web ships standalone. |
| Internet Archive (VOD) | `apps/web/pages/api/movies/watch/[id].ts`, `apps/web/pages/api/movies/archive.ts`, `apps/web/app/library/page.tsx` | Implemented; runtime metadata resolution, 6h cache, one retry on transient failure. |
| Curated public live TV | `apps/web/src/server/public-tv.ts` | Implemented — 33 hand-verified broadcaster-owned HLS streams, no credentials. |
| Xtream (operator library) | `apps/web/src/server/xtream-*.ts`, `apps/web/pages/api/xtream/*`, `apps/web/src/lib/xtream-client.ts` (Browser Direct), `cloudflare-worker/xtream-proxy.js` | Implemented. Credentials never reach the browser: server-minted signed tokens (`playlist-token.ts`), SSRF-guarded fetches (`safe-fetch.ts`). |
| Operator licensed playlist | `apps/web/pages/api/iptv/licensed.ts` + `src/server/licensed-iptv.ts` | Implemented; requires operator-only env (`CLOUDPLAY_IPTV_RIGHTS_CONFIRMED` + file/M3U). Returns an honest empty catalog when unconfigured. |
| Protected live (Phase 2) | `apps/api/src/modules/admin/external-*.ts`, `apps/web/pages/api/external/*` | Implemented in code; fail-closed by default; requires an operator-configured backend (`API_INTERNAL_URL`, bindings, signing keys). |
| Payment / DRM / CDN | `.env.example` declares `PAYMENT_PROVIDER="disabled"`, empty DRM/CDN values | **Not integrated — and correctly so.** Cloud Play Iraq is free; no code calls Stripe/DRM. Nothing to add. |

## 2. Missing integrations

**None that the code requires.** The only missing pieces are configuration values, not integrations:

1. `TMDB_API_KEY` value — registered in the deployment environment but not yet supplied; the endpoint degrades gracefully until it is.
2. TMDB attribution text ("This product uses the TMDB API…") — required by TMDB's API terms once the enrichment is actually used; not present in the UI yet. Smallest change: one line under the library's existing `tmdbNote`. Listed in the implementation plan, pending approval.
3. `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` — values entered in the FreeMilk runtime environment, but the Vercel project settings still need the same two variables, and end-to-end sign-in is not yet verified (see testing evidence).

## 3. Unnecessary integrations

- **A second identity system.** The repo already has two coherent identity paths (NestJS/Argon2/JWT for operator tier; Supabase Auth for the free tier, which the API's own `supabase-auth.guard.ts`/`supabase-auth.service.ts` verify). Adding Firebase, Auth0 or anything else would be pure duplication.
- **Paid services.** Nothing in the live path requires a subscription. Stripe/DRM/CDN remain declared-but-disabled and should stay that way.
- **`NEXT_PUBLIC_DESIGN_PREVIEW`** stays `false`; design-only artwork must never ship.

## 4. Configuration requirements (exact)

| Variable | Consumer | Tier | Required for |
|---|---|---|---|
| `TMDB_API_KEY` | `apps/web` server route | free (TMDB standard API, non-commercial personal use) | Arabic titles/posters/overviews in the Archive library |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `apps/web` browser bundle (via `NEXT_PUBLIC_*` at build or `window.CLOUDPLAY_ACCOUNTS` rendered from server runtime env) | free (Supabase free tier) | sign-in + cross-device favorites/progress sync |
| `API_INTERNAL_URL` | `apps/web` server bridge | free tier of any host that can run a container, if the operator layer is ever wanted | protected live / operator features only — **not** required today |
| `CLOUDPLAY_IPTV_RIGHTS_CONFIRMED` + `CLOUDPLAY_IPTV_FILE`/`CLOUDPLAY_IPTV_M3U` | `apps/web` server | none | operator licensed playlist only |

Everything else in `.env.example` (Postgres/Redis/MinIO/JWT/FFmpeg/EPG/player/catch-up) is consumed by `apps/api`, `apps/admin` or `worker-media`, which are **not deployed**; those variables are required only when the operator backend is hosted.

## 5. Security-sensitive fields

See the security report. Short form: the two `NEXT_PUBLIC_*` Supabase values are public by design and protected by RLS; the anon key is the only key that ever reaches a browser bundle. No `service_role`, no DB password, no signing key appears in any client path (verified by grep and by the CI asset scanner `scripts/check-protected-media-assets.mjs`).

## 6. Test evidence

See the security report §7 for the full evidence statement. Summary: **no unit tests were executed during this audit** (the device has no shell); CI evidence available is the **Vercel production deployment of commits `b99d4ef` and `61e1774` (both passed)** plus browser-level verification of the deployed site recorded in this chat. The repo's own regression suite has not been dispatched on these commits — non-blocking, listed as a next step.
