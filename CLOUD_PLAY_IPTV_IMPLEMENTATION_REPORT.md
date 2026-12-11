# Cloud Play IPTV — Implementation Report

**Branch:** `arena/4a7d7f39-cloud-play` · **Commit:** `134ed2c` · **Date:** 2026-12-11

This report records what was implemented, how it was verified, and what remains.
It is evidence-based: every claim ties to a file or an executed test.

## 1. Starting point

The audit (`CLOUD_PLAY_IPTV_AUDIT.md`) found a mature operator-side IPTV
aggregation layer (encrypted Xtream credentials, catalog sync, failover,
hardened reverse-proxy playback) but **no consumer-facing IPTV server surface**
and **no server-side M3U/XMLTV ingestion**. The `XtreamModule`/`EpgModule`/
`SeriesModule` referenced in `app.module.ts` did not exist (commented out).

Baseline: 735 tests / 48 suites passing, build + lint green.

## 2. What was implemented

### 2.1 Xtream-compatible server API (Phase 3, the core gap)
- `XtreamApiController` serving **`/player_api.php`**, **`/get.php`**,
  **`/xmltv.php`** at the server root (excluded from the `api` global prefix in
  `main.ts`).
- `XtreamApiService` dispatch: account info handshake, `get_live_categories`,
  `get_live_streams`, `get_vod_categories`, `get_vod_streams`,
  `get_series_categories`, `get_series`, `get_vod_info`, `get_series_info`,
  `get_short_epg`. Catalog read from existing `ExternalChannel`/`ProviderGroup`
  (live) and `Title`/`Season`/`Episode`/`MediaAsset` (VOD/series).
- Pure response shapers (`xtream-shapers.ts`) producing documented-compatible
  JSON structures.

### 2.2 Secure streaming pipeline (Phase 6)
- `get.php` → short-lived **HMAC-signed token** → `302` to
  `/iptv/stream/:token.{m3u8|ts|mp4}`.
- `IptvStreamProxyService`: token verification, per-request account re-check
  (fail-closed), SSRF-safe upstream fetch (`pinnedProviderRequest`), HLS manifest
  rewriting to encrypted `/iptv/segment/:token/:enc` routes, same-origin segment
  containment, range support, secret-reflection denial.
- The upstream URL is never exposed to the client.

### 2.3 M3U/M3U8 processing (Phase 4)
- Server-side `m3u-parser.ts` (attrs, EXTGRP, series markers, http-only URL
  validation, row cap, Arabic-aware, serialize, group-by-category).
- `M3uSourceService`: encrypted-URL CRUD, parse + validate + import categories
  into `IPTVCategory`, dedupe counting, health tracking.

### 2.4 XMLTV EPG engine (Phase 5)
- `xmltv-parser.ts` (saxes-based, multi-lang, icons, invalid-date drop, cap).
- `epg-time.ts` (tz-correct XMLTV date parsing, now/next, range slice, gap
  detection).
- `EpgService`: idempotent import into `EPGChannel`/`EPGProgram`, now/next,
  schedule, gap detection. Feeds `xmltv.php`.

### 2.5 IPTV source management (Phase 2)
- `IptvSourceManagerService`: unified inventory + sync over Xtream/M3U/local/
  XMLTV, with `IPTVSyncJob` recording.
- `IptvAdminController`: admin-guarded REST for sources/accounts/EPG.

### 2.6 Account & connection management
- `IPTVAccount` (argon2id lineups, expiry), `IPTVConnection` (concurrent
  limit enforcement), `XtreamAccountGuard`.

### 2.7 Database (Phase 1 extension)
- 8 additive tenant-scoped models + migration `20261211000100_iptv_consumer_api`
  (+ rollback): `IPTVCategory`, `M3USource`, `IPTVAccount`, `IPTVConnection`,
  `EPGChannel`, `EPGProgram`, `TranscodingProfile`, `IPTVSyncJob`.
- Reuses the existing AES-256-GCM vault; no schema duplication.

### 2.8 Configuration
- `.env.example` extended with `IPTV_STREAM_TOKEN_SECRET`,
  `IPTV_STREAM_TOKEN_TTL_HOURS`, `DEFAULT_TENANT_ID`.
- `infra/docker/compose.yml` api service exposes the IPTV env vars.

## 3. Verification

- **840 tests pass / 60 suites** (105 new). Build + lint green.
- End-to-end HTTP (supertest, mocked Prisma, **real argon2**): auth denial,
  account info, catalog, connection limit, tenant isolation, `get.php` 302,
  `xmltv.php` XML, proxy fail-closed on revoked rights.
- Full mapping to the prompt's required test areas in `IPTV_TEST_REPORT.md`.
- 735 pre-existing tests still pass — no regressions.

## 4. What is NOT complete (honest)

| Item | Status | Why |
|---|---|---|
| FFmpeg transcoding from the API (Phase 7) | Not done | FFmpeg lives in `worker-media`; `TranscodingProfile` model added but not wired into the worker's hardcoded ladder. Next phase. |
| VOD via object storage through `/iptv/stream` | Rejected honestly (`403`) | Proxy handles HTTP(S) live upstreams; object-key VOD needs the storage-backed path. Platform users use `/api/playback/*`. |
| Admin Dashboard UI screens (Phase 8) | API only | Admin REST endpoints exist (`/api/iptv/admin/*`); the Next.js admin panels were not rebuilt this engagement. |
| User TV interface upgrades (Phase 9) | Not done | Web app not modified; the API is Xtream-protocol-compatible so existing IPTV clients work. |
| Native mobile/Android TV/Apple TV shells (Phase 10) | Not done | Protocol-compatible; app packaging is separate. |
| Live-DB / live-FFmpeg integration tests (Phase 11) | Not executed | Sandbox has neither; unit + HTTP tests use mocked Prisma per the existing baseline. |
| Docker production hardening beyond env wiring (Phase 12) | Partial | compose env wired; full prod nginx TLS + secrets rotation runbook is in the deployment guide. |

## 5. Changed files

```
.env.example                                         (IPTV env vars)
apps/api/prisma/schema.prisma                        (8 new models)
apps/api/prisma/migrations/20261211000100_iptv_consumer_api/{migration,rollback}.sql
apps/api/src/app.module.ts                           (import IptvModule)
apps/api/src/main.ts                                 (global prefix exclude for .php + /iptv/*)
apps/api/src/modules/admin/admin.module.ts           (export XtreamServersService)
apps/api/src/modules/iptv/*                          (16 new files: module, controllers, services, parsers, shapers, guard, 11 specs)
infra/docker/compose.yml                             (api IPTV env vars)
CLOUD_PLAY_IPTV_AUDIT.md, CLOUD_PLAY_IPTV_ARCHITECTURE.md, IPTV_API_DOCUMENTATION.md,
IPTV_DEPLOYMENT_GUIDE.md, IPTV_SECURITY_REPORT.md, IPTV_TEST_REPORT.md, CLOUD_PLAY_IPTV_IMPLEMENTATION_REPORT.md
```

## 6. Blockers encountered & resolved

| Blocker | Resolution |
|---|---|
| Prisma query-engine host unreachable in sandbox | Offline type generation (existing script) — types compile; mocked-Prisma tests run; live DB on deploy. |
| saxes API is `.on(event)` not property assignment | Rewrote parser to use `parser.on('opentag', …)`. |
| Global `api` prefix would bury `.php` endpoints | `setGlobalPrefix('api', { exclude: [...] })` in `main.ts`. |
| `XtreamServersService` not exported from AdminModule | Added to AdminModule exports so the IPTV module reuses the vault. |
| Admin spec hit a POST-only route with GET | Added `GET /accounts` list endpoint. |

## 7. Production readiness decision

**Not production-ready as a standalone turnkey IPTV server yet**, but the
**consumer-facing protocol surface and secure streaming pipeline are real and
tested**. Required before production:
1. Run real `prisma generate` + `migrate deploy` on a networked host.
2. Generate production secrets; terminate TLS at nginx; disable query-string logging.
3. Wire `TranscodingProfile` into the worker (or accept the hardcoded ladder).
4. Wire VOD object-storage proxying (or use the platform `/api/playback/*` path).
5. Add a cron for `pruneExpired` connections.
6. Add live-DB + live-FFmpeg integration tests on deploy infra.

The engagement delivered the **highest-priority missing functionality**
(Xtream server API + M3U/XMLTV ingestion + secure stream proxy) with executed
tests, on a reviewable branch, without rebuilding or disabling any existing
feature.
