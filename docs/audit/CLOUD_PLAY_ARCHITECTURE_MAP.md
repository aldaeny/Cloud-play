# Cloud Play — Architecture Map

Audit SHA: `61e17743db3cf33624ad567d20872d83852a9dce`. Monorepo, npm workspaces (`apps/*`, `packages/*`).

## Deployment reality (what is live today)

```
                    ┌────────────────────────────────────────────┐
  Browser  ───────▶ │  Vercel — apps/web (Next.js, hybrid router) │
                    │  cloud-play-iraq.vercel.app                │
                    └───────┬───────────────┬────────────────────┘
        same-origin /api/*  │               │  Supabase Auth + Postgres/RLS
        (serverless routes) │               │  (browser-side: sign-in, favorites,
                            ▼               ▼   progress sync; anon key + RLS)
              archive.org · TMDB · broadcaster HLS · Xtream servers
              (all reached by Next server routes, never by browser URLs)
```

- **The NestJS API, Admin app and FFmpeg worker are built and tested but not hosted.** The web was designed for this: `apps/web/src/server/api-bridge.ts` — "The API is optional. When `API_INTERNAL_URL` is unset the bridge reports `API_NOT_CONFIGURED` and callers keep their existing behaviour."
- Identity in the hybrid design is Supabase Auth: the bridge forwards the caller's Supabase access token; `apps/api/src/common/supabase-auth.guard.ts` verifies it. Two identity tiers, one shared provider.

## Component map

| Layer | Path | Role | Key dependencies |
|---|---|---|---|
| Web UI | `apps/web` | Pages Router (`pages/`: home, movies, search, settings, login, account…) + App Router (`app/`: `/live`, `/live/[id]`, `/library`) | Next 16, React 18, hls.js, dashjs, lucide-react, Tailwind (`tw-` prefix), IBM Plex Sans Arabic |
| Web server routes | `apps/web/pages/api/*` | Every browser request stays same-origin: movie watch proxy, archive search, TMDB enrich, IPTV lists, Xtream catalog/play/stream, playlist import/stream, external session/manifest, site branding, account profiles | `src/server/*` — safe-fetch (SSRF guard), rate-limit, playlist-token (signed stream tokens), api-bridge, protected-live |
| Free-account sync | `apps/web/src/lib/supabase.ts` + `library-sync.ts` | localStorage is the source of truth; cloud merge on sign-in, push on change; both tables RLS-own-row | Supabase Auth + `cloudplay_favorites` / `cloudplay_progress` |
| API (operator tier) | `apps/api` (NestJS) | Identity (Argon2id, JWT access+refresh), profiles w/ PIN, catalog, rights windows, playback sessions + entitlements, media, billing (disabled), editorial, admin, analytics | Prisma + PostgreSQL, Redis-optional rate limiting, Supabase Auth verification |
| Data model | `apps/api/prisma/schema.prisma` (824 lines) + 22 migrations | Tenant, AppUser/Profile/Device, Plan/Subscription, Title/Season/Episode, MediaAsset/TranscodeJob, PlaybackSession/WatchProgress, Favorite/Watchlist, editorial, admin/audit, outbox | PostgreSQL 16 |
| Admin | `apps/admin` (Next.js) | Titles CRUD, Xtream/external servers, tenant branding | server-side `ADMIN_JWT_SECRET` verification (`lib/auth.ts`), backend proxy (`lib/backend.ts`) |
| Media worker | `apps/worker-media` | FFmpeg transcode jobs | MinIO storage |
| TV/web clients | `mobile/android`, `mobile/ios`, `mobile/webos`, `apps/webos` | Same OpenAPI contract (`docs/api/openapi.yaml`), brand tokens in `packages/ui-tokens` | ExoPlayer / AVPlayer / Video.js |
| Infra | `infra/docker/compose*.yml`, root `Dockerfile` (builds `apps/web`), `cloudflare-worker/` | Optional self-host of the full stack; Vercel deploys web only | Docker, Cloudflare (Xtream proxy, optional) |
| CI | `.github/workflows/*` | `regression.yml` (workflow_call/dispatch): API suites, tsc×3, lint×3, production builds, browser CSP/playback tests, protected-media asset scan, npm audit artifacts | GitHub Actions |

## Data flows (actual, not aspirational)

1. **Film playback:** browser → `/api/movies/watch/<id>` → archive.org item metadata → 302 to archive.org file (bytes never traverse the app). Progress saved in localStorage, synced to Supabase when signed in.
2. **Live TV (open):** `/live` renders the static curated list (SSG); detail pages resolve the channel from the same static list; browser plays the broadcaster's HLS directly.
3. **Live TV (operator, future):** browser → `/api/external/<id>/manifest` → (bridge) NestJS lease/entitlement → signed manifest. Fail-closed today.
4. **Search:** static catalog client-side + `/search` (films + curated channels) + global command palette.
5. **Favorites/progress:** localStorage ⇄ Supabase merge/push, own-rows only via RLS.
6. **Library:** `/library` → `/api/movies/archive` (archive.org) + `/api/tmdb/enrich` (Arabic display) — display-only, never a playback source.
