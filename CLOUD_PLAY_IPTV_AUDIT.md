# Cloud Play — IPTV Engineering Audit

**Date:** 2026-12-11
**Branch:** `arena/4a7d7f39-cloud-play` (base `d2ca27f` on `main`)
**Auditor:** Arena Agent Mode (automated, evidence-based)
**Repository:** https://github.com/aldaeny/Cloud-play

> This audit was produced by directly inspecting source, schema, migrations, tests
> and build output. It does **not** trust the many existing markdown "status" reports
> in the repo — several of those claim completion for features whose source does not
> exist. Every claim below is tied to a file or to an executed command.

---

## 1. Executive summary

Cloud Play is a **multi-tenant streaming platform** (NestJS API + Next.js web/admin +
media worker + Expo/mobile) built on Prisma/PostgreSQL, Supabase Auth, Redis and S3.
It already contains a substantial, security-conscious **operator-side** IPTV layer:
encrypted Xtream provider credentials, catalog metadata sync, external server/channel
failover groups, and a hardened **reverse-proxy playback pipeline** with signed,
encrypted, depth-limited HLS/DASH segment tokens, SSRF protection and tenant isolation.

What it **does not** have — and what the master prompt requires — is the **consumer-facing
IPTV server surface** that turns the platform into something an IPTV client can point at:

| Required capability | Present in source? | Evidence |
|---|---|---|
| Xtream-compatible **server** API (`player_api.php`, `get.php`, `xmltv.php`) | **No** | `grep` for these literals finds only *upstream client* code in `admin/`; no controller serves them. `app.module.ts` comments `XtreamModule`/`EpgModule`/`SeriesModule` as "not yet implemented". |
| Server-side **M3U/M3U8** source parsing & import | **No** (frontend only) | Only `apps/web/src/lib/m3u-parser.ts` exists; no API-side parser/source type. |
| **XMLTV EPG** engine (parse, store, serve) | **No** | No `epg`/`xmltv` directory under `apps/api/src/modules`; `EPG_*` env vars have no consumer in API src. |
| Unified **IPTV source manager** abstraction | **Partial** | `XtreamServer` + `ExternalServer` exist but are separate; no unified source CRUD/health/sync façade. |
| **IPTVAccount** (end-user lineups, expiry, connection limits) | **No** model | Not in `schema.prisma` (49 models, none named IPTVAccount). |
| **EPGChannel / EPGProgram** models | **No** | Not in schema. |
| **TranscodingProfile** model | **No** | Hardcoded ladder in worker only. |
| **FFmpeg transcoding** executed from API | **No** | `media.service.ts` only enqueues a `TranscodeJob`; the actual `spawn('ffmpeg')` lives in `apps/worker-media`. No multi-profile ABR engine in the API. |
| Admin IPTV management screens | **Partial** | `xtream-servers-panel`, `external-servers-panel`, `external-channels-panel` exist; no EPG, sessions, server-monitoring or dashboard screens. |

**Bottom line:** the platform is a hardened *aggregator/proxy* of upstream providers, not
yet a *self-hosted IPTV server* in the Xtream/XMLTV sense. The highest-leverage missing
work is the consumer API plus the M3U/XMLTV ingestion that feeds it.

---

## 2. Repository & working-tree state

```
Branch:   arena/4a7d7f39-cloud-play
Base:     d2ca27f chore: tighten site copy and drop emauses
Status:   clean working tree at audit start
Remote:   origin https://github.com/aldaeny/Cloud-play.git
```

Monorepo (`npm` workspaces, `packageManager npm@10.9.8`):

```
apps/api          NestJS 11 API (aether-api)        — 142 TS files, 48 spec files
apps/web          Next.js 16 end-user TV app
apps/admin        Next.js 16 admin app
apps/worker-media BullMQ + FFmpeg transcoding worker
apps/webos        placeholder
packages/ui-tokens shared design tokens
mobile/{expo,android,ios,webos}
infra/docker      compose.local/prod/selfhost/ingress + nginx samples
supabase/migrations (empty placeholder dir)
scripts/          ~30 smoke/integration scripts
docs/             ~60 markdown reports (many aspirational)
```

### Build/test baseline (executed during audit)

| Check | Command | Result |
|---|---|---|
| Dependency install | `npm install` | OK (1185 packages) |
| Prisma client gen | `npm run prisma:generate` (apps/api) | **Offline fallback**: types only, no query engine (sandbox cannot reach Prisma engine host). 49 models typed. |
| Unit tests | `npm test` (apps/api) | **735 passed / 48 suites** ✅ |
| Build | `npm run build` (apps/api) | OK ✅ |

**Critical environment caveat:** the sandbox has **no live PostgreSQL, no FFmpeg, no
Docker, and the Prisma query-engine host is unreachable.** All 735 existing tests pass
because they mock `PrismaService` with plain objects (see §6). New code follows the same
pattern so it stays verifiable here; live-DB/FFmpeg integration is deferred to deployment
(see `IPTV_DEPLOYMENT_GUIDE.md`).

---

## 3. Existing IPTV / Xtream / playback modules (what already works)

All under `apps/api/src/modules/admin/` (operator-side, admin-guarded):

### 3.1 Xtream server management (`xtream-servers.*`)
- CRUD with tenant scoping (`@@unique([tenantId,name])`), priority + `isDefault` selection,
  bounded health sweeps (`MAX_SERVERS_PER_SWEEP`), never-reveal-credentials list responses.
- **Credential encryption at rest:** AES-256-GCM with 12-byte IV + auth tag, key from
  `XTREAM_ENCRYPTION_KEY` (64 hex chars). `encryptSecret`/`decryptSecret` are reused as a
  general authenticated-token/secret vault by the playback layer. Tampered ciphertext
  throws opaque errors — no secret leakage.
- `xtream-health.service.ts` performs the `player_api.php` auth handshake **as a client**
  and records honest `connectionStatus`.
- `xtream-selection.ts` orders enabled servers by priority/default/health for failover.

### 3.2 Catalog sync (`xtream-catalog-sync.*`, `xtream-provider.adapter.ts`, `xtream-sync-runner.*`)
- `XtreamProviderAdapter.retrieve()` calls `player_api.php` with `get_live_streams`,
  `get_vod_streams`, `get_series`, `get_live_categories`, `get_vod_categories`,
  `get_series_categories`. **HTTPS-only, no URL creds, redirect:error, 2 MB cap, 10k-row cap.**
  Provider names are scrubbed of the plaintext username/password before persistence.
- `normalizeCatalog()` requires all six arrays (no partial = mass-delete), validates IDs,
  rejects control chars / `<>`, dedupes, sorts, 1 MB cap. `catalogDiff()` reports add/change/remove.
- Persisted as **metadata-only** `XtreamCatalogSnapshot` (no credentials, no playback URLs).

### 3.3 External servers / channels / failover (`external-*`)
- `ExternalServer` (candidate intake, `endpointEncrypted`, license link, health checks,
  soft delete), `ProviderGroup`, `ExternalChannel` (failover policy: threshold, retry,
  hold-down, stability, freshness), `ChannelSource` (priority/role, consecutive failures,
  healthy-since), `ExternalFailoverEvent` (audit trail).
- `external-channels.service.ts`: advisory-transaction-locked policy updates, failover
  promotion, playback-failure recording.
- `external-monitor.service.ts` + `external-reports.service.ts`: scheduled health checks
  and report delivery with lease locking.

### 3.4 Hardened reverse-proxy playback (`external-playback.controller.ts`)
This is the strongest existing asset. Highlights:
- **Authenticated playback sessions:** every request requires a live Supabase identity
  (`SupabaseAuthGuard`) **and** a server-issued `ExternalPlaybackLease` (DB-backed,
  absolute expiry, revocable). Concurrent-stream limits enforced via lease counting.
- **Geo/platform assertions** come from a trusted edge HMAC (`EXTERNAL_PLAYBACK_CONTEXT_KEY`),
  never from browser headers.
- **Encrypted, depth-limited resource tickets** (`depth <= 3`) bind URL+user+tenant+channel+
  source+session+expiry. HLS/DASH manifests are **rewritten** so every segment/key URL
  routes back through `/external-playback/:id/resource?ticket=…` (re-validated per request).
- **SSRF protection:** `pinned-provider-request.ts` validates URLs (scheme/host/port),
  disables redirects by default, enforces TLS (cleartext opt-in only), caps body size,
  resolves DNS safely, classifies transport errors.
- **Secret-reflection denial:** manifest bytes are scanned for the upstream origin/secret
  params and rejected if reflected. `206` from upstream is rejected (no open range proxy).
- Failover during fetch fails **closed** (`SOURCE_CHANGED_REFRESH_MANIFEST`).

### 3.5 VOD / media / transcoding
- `playback/` module: `PlaybackSession`, `WatchProgress` (movie + episode composites),
  `VodDeliveryService` (range-aware media read), `vod-manifest.ts` (HLS shaping).
- `media/` module: asset upload, `TranscodeJob` enqueue. **Actual FFmpeg lives in
  `apps/worker-media`** (`spawn('ffmpeg')`, S3 download/upload, HLS multi-resolution).
  The API never spawns FFmpeg itself.

### 3.6 Security baseline (cross-cutting)
`@Global` rate limiter (100/min general, 10/min auth; local or shared-Postgres store),
`production-config` validation, `token-ttl`, RLS default-deny migration
(`20261110010000_backend_rls_default_deny`), audit logs (`AuditLog`, `ServerAuditLog`),
content licensing (`ContentLicense`, `LicenseReview`, `LicenseDocument`) gating
redistribution (`mayRedistribute`). Tenant isolation is pervasive (`tenantId` on every
model, scoped `findFirst`/`findMany`).

---

## 4. Incomplete / disabled / disconnected / duplicated modules

| Item | Finding |
|---|---|
| `app.module.ts` | `XtreamModule`, `EpgModule`, `SeriesModule` are **imported as comments** ("DAX TV Features - not yet implemented"). No such files exist. |
| `EPG_*` / `CLOUDPLAY_EPG_*` env vars | Declared in `.env.example` but **no API-side consumer**. |
| `CLOUDPLAY_IPTV_M3U` env var | Declared; consumed only by web frontend (`m3u-parser.ts`), not by a server source manager. |
| `XTREAM_SYNC_EPG=true` | Flag exists; no EPG sync code path implements it. |
| `TranscodeJob` model | Present and used by `media.service.ts` (enqueue) and `worker-media` (process), but **no `TranscodingProfile`** — the quality ladder is hardcoded in the worker. |
| `PlaybackSession` | Exists but is VOD-focused; no concept of an Xtream-style live "connection" account. `ExternalPlaybackLease` is the live equivalent but is lease/ticket-only, not an IPTV account. |
| Documentation drift | ~60 markdown reports in `docs/` and root (e.g. `MASTER_DELIVERY_2026-11-02.md`, `FINAL_PROJECT_COMPLETION_REPORT.md`) claim broad completion. Source inspection contradicts several claims (no player_api.php server endpoint, no EPG engine). This audit supersedes them for engineering decisions. |
| `supabase/migrations/` | Empty placeholder directory; the real migrations live in `apps/api/prisma/migrations/` (22 migrations). |

---

## 5. Database schema & migrations

`apps/api/prisma/schema.prisma` — 824 lines, **49 models**, PostgreSQL, UUID PKs,
`timestamptz`. Relevant to IPTV:

- **Tenancy:** `Tenant` is the root; every content model carries `tenantId`. Composite
  unique constraints often include `tenantId` (e.g. `ExternalChannel @@unique([tenantId,id])`).
- **Catalog:** `Title` (MOVIE/SERIES), `Season`, `Episode`, `MediaAsset`, `RightsWindow`.
- **IPTV provider side:** `XtreamServer`, `XtreamCatalogSnapshot`, `ExternalServer`,
  `ContentLicense`, `ProviderGroup`, `ExternalChannel`, `ChannelSource`,
  `ExternalFailoverEvent`, `ExternalPlaybackLease`, `ExternalGeoNonce`,
  `ServerHealthCheck`, `ServerSchedule`, `ExternalReportSchedule/Delivery`.
- **Users/subscriptions:** `AppUser`, `Profile`, `Device`, `Plan`, `Subscription`,
  `RefreshToken`.

**Missing models required by the prompt:** `IPTVSource` (unified), `IPTVAccount`
(end-user lineups), `EPGChannel`, `EPGProgram`, `TranscodingProfile`, and a first-class
`IPTVCategory`/`IPTVChannel`/`IPTVStream` unified catalog. Today live/VOD/series data is
spread across `ExternalChannel`/`XtreamCatalogSnapshot`(JSON)/`Title` with no single
consumer-facing catalog row.

Migrations are sequential SQL (`apps/api/prisma/migrations/202611*`) with rollback files
for most. RLS default-deny is applied via `20261110010000_backend_rls_default_deny`.

---

## 6. Tests & CI

- **48 spec files / 735 tests, all passing.** Coverage spans catalog, identity, profiles,
  rights, media, playback, billing, editorial, admin (xtream/external), analytics, support,
  and cross-cutting security (rate limit, RLS, pinned-provider TLS, geo policy, token TTL,
  production config, secret redaction).
- Pattern: **mocked `PrismaService`** (plain object with `jest.fn()` per delegate) — no live
  DB needed. HTTP tests use `supertest` against a `Test.createTestingModule` that overrides
  `PrismaService` and `SupabaseAuthService`. `protected-endpoints.http.spec.ts` + the
  AST `auth-matrix.cjs` automatically exercise **every** controller route under
  `apps/api/src/modules/` for auth denial — so new controllers must be guarded correctly
  to stay green.
- CI workflows (`.github/workflows/`): `regression.yml`, `docker-runtime.yml`,
  `native-prisma.yml`, `auth-recovery.yml`. No dedicated IPTV workflow yet.
- **Honest gap:** there are no live-DB or live-FFmpeg integration tests in this sandbox
  (infrastructure unavailable). The existing `test:postgres` scripts require a running PG.

---

## 7. Security vulnerabilities & architectural blockers

### Strengths (keep)
AES-256-GCM at rest, signed/encrypted short-lived playback tokens, per-request identity,
SSRF/pinned-provider transport, secret-reflection denial, tenant isolation, RLS default-deny,
rate limiting, audit logs, content-license gating, opaque crypto errors.

### Gaps to close
1. **No consumer auth for IPTV lineups.** Xtream clients authenticate with
   `username`/`password` query params against `player_api.php`. There is no `IPTVAccount`
   model or credential set, so the server API cannot issue lineups today.
2. **No signed stream-token issuance for `get.php`-style live/VOD URLs** — the existing
   `ExternalPlaybackLease` is tied to the reverse-proxy manifest flow, not to a
   standalone `get.php`/`/stream` redirect with an HMAC token.
3. **EPG has no auth surface** — `xmltv.php` would be wide open without an account check.
4. **TranscodingProfile** absent → no configurable quality profiles / ABR negotiation.
5. **M3U ingestion** has no server-side validation → an operator-supplied M3U is only parsed
   in the browser, where URLs/creds could leak.

### Non-blockers (informational)
- Prisma query engine unreachable in sandbox → use mocked-prisma tests; run real `prisma generate` + migrate on deploy.
- No FFmpeg/Docker in sandbox → transcoding/deploy validated by configuration + worker code review, not execution, here.

---

## 8. Deployment architecture

- Root `Dockerfile`: builds **web only**, serves Next on `:8080`.
- `apps/api/Dockerfile`, `apps/admin/Dockerfile`, `apps/worker-media/Dockerfile` exist.
- `infra/docker/`: `compose.local.yml`, `compose.prod.yml`, `compose.selfhost.yml`,
  `compose.ingress.yml`, nginx edge/TLS/auth samples. Postgres + Redis + MinIO services
  referenced. `.env.example` is comprehensive.
- No container currently bundles the **API + a Postgres + Redis + FFmpeg** stack that an
  operator can run to get a working IPTV server in one command — `compose.selfhost.yml`
  is the closest but does not yet wire the new consumer API endpoints (they don't exist yet).

---

## 9. Priority ranking for implementation

| # | Work | Why first |
|---|---|---|
| 1 | **Xtream-compatible server API** (`player_api.php`, `get.php`, `xmltv.php`) + `IPTVAccount` model + signed stream tokens | The single defining capability of an "IPTV server". Enables every IPTV client. Backed by existing catalog + new account model. |
| 2 | **Server-side M3U/M3U8 parser + source import** | Required source type; pure function, fully testable, feeds the unified catalog. |
| 3 | **XMLTV parser + EPG engine** (`EPGChannel`/`EPGProgram` models, time/tz utils, `xmltv.php` data source) | Feeds `xmltv.php` + EPG guide; pure parser fully testable. |
| 4 | **Unified IPTV source manager** façade over Xtream + M3U + local sources | Consolidates §3.1–3.3 into one CRUD/health/sync surface. |
| 5 | TranscodingProfile model + API-side profile selection | Configurable quality/ABR. |
| 6 | Admin + user UI screens for the above | Surfacing; lower risk, follows API. |
| 7 | Docker self-host bundle for the new endpoints | Production readiness. |

Implementation in this session targets **1–4** with executed tests, plus the architecture
and deployment/security/test reports. Items 5–7 are scoped in the architecture doc with
honest status in the final report.

---

## 10. Audit conclusion

Cloud Play is **not starting from zero** — it has a mature, secure operator-side IPTV
aggregation layer and a working multi-tenant streaming platform. The decisive missing piece
is the **consumer-facing IPTV server protocol surface** (Xtream API + XMLTV EPG) and the
**server-side ingestion** (M3U/XMLTV) that populates it. These are implementable on top of
the existing Prisma schema, encryption vault, SSRF guard and tenant model without rebuilding
anything — exactly as the engineering rules require.

The next sections of this engagement implement that surface with real, tested code.
