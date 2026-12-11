# Cloud Play IPTV — Architecture

**Date:** 2026-12-11 · **Branch:** `arena/4a7d7f39-cloud-play` · **Commit:** `134ed2c`

This document describes the architecture of the IPTV layer as **implemented and
tested** in this engagement. It extends (and does not replace) the existing
multi-tenant streaming platform; nothing was rebuilt.

---

## 1. System context

```
                      IPTV clients (Android TV / mobile / iOS / Apple TV / web)
                                        │  Xtream protocol
                                        ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  NestJS API (apps/api)                                                    │
│  ─────────────────────────                                                │
│  /player_api.php  ─┐                                                      │
│  /get.php         ─┼─ XtreamApiController (IptvModule)                    │
│  /xmltv.php       ─┘    │                                                 │
│  /iptv/stream/:token ◄─┤  IptvStreamProxyService (HMAC token + SSRF-safe  │
│  /iptv/segment/:enc  ◄─┘   proxy + HLS rewrite)                           │
│                          │                                                 │
│  /api/iptv/admin/* ◄── IptvAdminController (AdminJwtGuard, RBAC)          │
│                          │                                                 │
│  /api/admin/external-playback/* ◄── existing hardened reverse proxy        │
│  /api/playback/*              ◄── existing VOD delivery                    │
└──────────────────────────┬───────────────────────────────────────────────┘
                           │ Prisma (PostgreSQL, multi-tenant, RLS)
                           ▼
        Tenant-scoped catalog: ExternalChannel, Title/Episode/MediaAsset,
        IPTVAccount, IPTVConnection, EPGChannel/EPGProgram, IPTVCategory,
        M3USource, XtreamServer (encrypted creds), IPTVSyncJob, ...
                           │
                           ▼
        Upstream providers (Xtream / M3U / local object storage)
        reached only server-side via pinnedProviderRequest (SSRF-safe)
```

The API is a **NestJS modular monolith**. The new `IptvModule` lives alongside
the existing `AdminModule`, `PlaybackModule`, `CatalogModule`, etc. and reuses
their Prisma client, credential vault (`XtreamServersService`), and SSRF-safe
fetcher (`pinnedProviderRequest`).

---

## 2. The two playback planes

Cloud Play now has two complementary secure playback planes:

| Plane | Route | Auth | Use case |
|---|---|---|---|
| **Xtream consumer API** (new) | `get.php` → `/iptv/stream/:token` + `/iptv/segment/:token/:enc` | IPTVAccount (username/password) + HMAC token | IPTV clients speaking the Xtream protocol |
| **Reverse-proxy VOD/live** (existing) | `/api/admin/external-playback/:id/{manifest,resource}` | Supabase identity + DB lease + encrypted ticket | Web app / authenticated platform users |

Both enforce: short-lived tokens, per-request re-auth, tenant isolation,
SSRF-safe upstream fetch, secret-reflection denial, and HLS segment rewriting.
The Xtream plane uses **stateless HMAC tokens** (no DB lease per stream) but
re-checks account status on every manifest/segment request, so revoked rights
fail closed mid-session.

---

## 3. Module decomposition (apps/api/src/modules/iptv)

```
iptv/
├── m3u-parser.ts            # pure M3U/M3U8 parser (attrs, EXTGRP, series markers)
├── xmltv-parser.ts          # saxes-based XMLTV parser (multi-lang, icons)
├── epg-time.ts              # XMLTV date parsing (tz-correct), now/next, ranges, gaps
├── stream-token.ts          # HMAC-SHA256 short-lived stream token sign/verify
├── xtream-shapers.ts        # pure domain→Xtream JSON response shapers
├── iptv-account.service.ts  # IPTVAccount CRUD, argon2id auth, connection limits
├── xtream-account.guard.ts  # reads username/password query → attaches account
├── xtream-api.service.ts    # player_api/get/xmltv dispatch + catalog reads
├── xtream-api.controller.ts # the .php + /iptv/* routes
├── iptv-stream-proxy.service.ts # secure manifest/segment proxy
├── m3u-source.service.ts    # M3U source CRUD + parse + import categories
├── epg.service.ts           # XMLTV → EPGChannel/EPGProgram import, now/next
├── iptv-source-manager.service.ts # unified inventory + sync façade
├── iptv-admin.controller.ts # admin REST (sources/accounts/EPG)
└── iptv.module.ts           # wiring
```

Dependency direction: controllers → services → Prisma + vault + shared utils.
Parsers and shapers are pure functions (no DI), which is why they carry the
densest unit test coverage.

---

## 4. Data model (additive)

Eight new tenant-scoped Prisma models (migration
`20261211000100_iptv_consumer_api`). See `CLOUD_PLAY_IPTV_AUDIT.md` §5 for the
full existing schema. The new models deliberately **do not duplicate** existing
ones:

| New model | Purpose | Reuses instead of duplicating |
|---|---|---|
| `IPTVCategory` | unified consumer-facing category registry | (ProviderGroup = failover grouping; Title.genres = tags) |
| `M3USource` | the missing M3U playlist source type | XtreamServer for the credential vault |
| `IPTVAccount` | end-user Xtream-style lineups | AppUser = platform identity (distinct) |
| `IPTVConnection` | connection-limit registry | ExternalPlaybackLease = proxy lease (distinct path) |
| `EPGChannel` / `EPGProgram` | EPG store | none existed |
| `TranscodingProfile` | configurable quality ladder | replaces hardcoded worker ladder |
| `IPTVSyncJob` | durable sync records | XtreamCatalogSnapshot.history JSON (lighter) |

The unified live catalog is served from the **existing** `ExternalChannel` +
`ProviderGroup` + `ChannelSource` + `ExternalServer` models; VOD/series from
`Title`/`Season`/`Episode`/`MediaAsset`. This avoids schema duplication while
giving the Xtream API a coherent catalog.

---

## 5. Authentication & authorization flow

```
IPTV client → GET /player_api.php?username=X&password=Y&action=...
                 │
                 ▼
   XtreamAccountGuard
     ├─ read query username/password (no bearer token possible)
     ├─ IptvAccountService.authenticate(X, Y)
     │    ├─ prisma.iPTVAccount.findFirst({ username, status:'active' })
     │    ├─ argon2.verify(hash, Y)
     │    └─ check expiresAt > now
     ├─ on fail → 401 (before any catalog DB access)
     └─ on success → req.iptvAccount = { id, tenantId, maxConnections, ... }
                 │
                 ▼
   XtreamApiService.handlePlayerApi(account, query, req)
     ├─ no action → account info (user_info + server_info), password never echoed
     ├─ catalog action → registerConnection(account) enforces maxConnections
     └─ all reads scoped to account.tenantId (tenant isolation)
```

`get.php` authenticates the same way, then issues `signStreamToken(accountId,
tenantId, streamId, type, output)` and 302-redirects to
`/iptv/stream/:token.{m3u8|ts|mp4}`. The proxy `verifyStreamToken`s the HMAC,
then **re-checks the account by id** (`authenticateById`) on every request — a
revoked/expired account fails closed even with a still-unexpired token.

Tenant resolution: Xtream clients send only username/password. The account is
looked up by username (`findFirst`) and all subsequent queries are scoped to the
account's `tenantId`. For single-operator self-hosted deployments
`DEFAULT_TENANT_ID` can pin a tenant; multi-tenant deployments must keep IPTV
usernames globally unique (documented in `IPTV_DEPLOYMENT_GUIDE.md`).

---

## 6. Secure streaming pipeline

`/iptv/stream/:token.m3u8` (live HLS):

1. `verifyStreamToken(token)` — HMAC + structure + expiry.
2. `authenticateById(accountId)` — account still active/unexpired.
3. `resolveUpstream(tenantId, streamId, 'live')` — decrypt the active
   `ChannelSource → ExternalServer.endpointEncrypted` server-side.
4. `pinnedProviderRequest(url)` — SSRF-safe fetch (scheme/host/port validated,
   redirects off, TLS enforced unless explicitly allowed, body capped).
5. `parseHls()` validates the manifest; each segment/key URI is rewritten to an
   **encrypted** `/iptv/segment/:token/:enc` route (depth-limited).
6. Secret-reflection denial: rewritten bytes scanned for upstream origin/secrets.
7. Returned with `Cache-Control: private, no-store`.

`/iptv/segment/:token/:enc`:

1. Token + account re-checked.
2. `decryptSecret(enc)` → `{ url, depth }`; depth ≤ 3.
3. Segment URL resolved relative to the manifest base; **same-origin containment**
   enforced (segment host must equal manifest host).
4. Bytes proxied with HTTP range support (`mediaRange`).

The upstream URL is **never** returned to the client. This is a real
authenticated proxy, not a URL passthrough.

---

## 7. Source management

`IptvSourceManagerService` is a façade over the three source types:

| Source | Storage | Sync path |
|---|---|---|
| Xtream | `XtreamServer` (encrypted creds) | existing admin sync runner (referenced) |
| M3U/M3U8 | `M3USource` (encrypted URL) | `M3uSourceService.importContent` → parse + validate + `IPTVCategory` upsert |
| Local media | `MediaAsset` | n/a (already in catalog) |
| XMLTV EPG | (inline content) | `EpgService.importXmltv` → `EPGChannel`/`EPGProgram` |

Every sync records an `IPTVSyncJob` (status, counts, error) for operator
diagnostics. Health checks delegate to the per-type validator (M3U `validate`,
Xtream `checkHealth`).

---

## 8. Cross-cutting concerns

- **Tenant isolation:** every model carries `tenantId`; every query scopes by it;
  the Xtream API scopes by the authenticated account's tenantId.
- **Credential security:** AES-256-GCM at rest (reused vault); argon2id for
  account passwords; HMAC-SHA256 for stream tokens; secrets never echoed.
- **SSRF / open-proxy prevention:** `pinnedProviderRequest` everywhere; http(s)
  only; same-origin segment containment; object-storage keys rejected by the
  proxy (no fake passthrough).
- **Rate limiting:** the global limiter (100/min general, 10/min auth) applies to
  the admin REST surface; the `.php` consumer surface inherits the Express
  middleware installed in `main.ts`.
- **RLS:** the backend RLS default-deny migration remains in force.
- **i18n:** EPG and M3U parsers are Arabic/English aware (`pickName`, RTL-ready
  display names); `server_info.timezone` defaults to `Asia/Baghdad`.

---

## 9. Deployment topology

Self-hosted operator (single command via Docker Compose):

```
nginx (TLS termination) → api (NestJS, serves .php + /api/*) → postgres + redis
                                                     ↓
                                              worker-media (FFmpeg)
                                              object storage (MinIO/S3)
```

The API container serves both the platform (`/api/*`) and the IPTV consumer
surface (`player_api.php`, `get.php`, `xmltv.php`, `/iptv/*`) on one port.
See `IPTV_DEPLOYMENT_GUIDE.md`.

---

## 10. What is intentionally out of scope here (and why)

- **TranscodingProfile API + worker integration:** model added; the API does not
  yet spawn FFmpeg (the worker does, with a hardcoded ladder). Wiring profiles
  into the worker is the next phase.
- **Native mobile/Android TV/Apple TV client shells:** the API is
  protocol-compatible so any Xtream client works; native app packaging is a
  separate workstream.
- **Live-DB / live-FFmpeg integration tests:** the sandbox has neither; these
  run on deploy infrastructure. Unit + HTTP tests use mocked Prisma, matching
  the existing 735-test baseline.
