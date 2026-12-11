# Cloud Play IPTV — API Documentation

**Branch:** `arena/4a7d7f39-cloud-play` · **Commit:** `134ed2c`

This documents the **consumer-facing Xtream-compatible API** and the
**operator-facing admin REST API** for the IPTV platform. All consumer
endpoints sit at the server root (no `/api` prefix) so IPTV clients can point at
them like a real Xtream panel.

## Authentication

IPTV clients authenticate with `username` and `password` **query parameters**
against an `IPTVAccount` (argon2id-hashed). There is no bearer-token option —
IPTV clients cannot present one. Bad/missing credentials return `401` before any
catalog access.

| Param | Required | Description |
|---|---|---|
| `username` | yes | IPTVAccount username |
| `password` | yes | IPTVAccount password |

---

## 1. `GET /player_api.php`

The main catalog + auth endpoint. With no `action`, returns account info;
otherwise dispatches on `action`.

### Account info (no action)

`GET /player_api.php?username=X&password=Y`

```json
{
  "user_info": {
    "username": "X",
    "password": "",
    "auth": 1,
    "status": "Active",
    "exp_date": "1735689600",
    "is_trial": "0",
    "active_cons": "0",
    "created_at": "...",
    "max_connections": "2",
    "allowed_output_formats": ["m3u8", "ts", "rtmp"]
  },
  "server_info": {
    "url": "iptv.example.com",
    "port": "8080",
    "https_port": "8080",
    "server_protocol": "http",
    "rtmp_port": "1935",
    "timezone": "Asia/Baghdad",
    "timestamp_now": 1735689600,
    "time_now": "2026-12-11T..."
  }
}
```

`password` is always empty — never echoed. Bad credentials return:

```json
{ "user_info": { "auth": 0, "status": "Banned", "message": "..." }, "server_info": {} }
```

### Catalog actions

| `action` | Extra params | Returns |
|---|---|---|
| `get_live_categories` | — | `[{category_id, category_name, parent_id}]` |
| `get_live_streams` | `category_id?` | `[{num, name, stream_type:"live", stream_id, stream_icon, epg_channel_id, added, category_id, ...}]` |
| `get_vod_categories` | — | category array |
| `get_vod_streams` | `category_id?` | `[{num, name, stream_type:"movie", stream_id, stream_icon, rating, rating_5based, added, category_id, container_extension, ...}]` |
| `get_series_categories` | — | category array |
| `get_series` | `category_id?` | `[{num, name, series_id, cover, plot, genre, releaseDate, rating, category_id, ...}]` |
| `get_vod_info` | `vod_id` | `{info:{...}, movie_data:{stream_id, name, container_extension, ...}}` |
| `get_series_info` | `series_id` | `{info:{...}, seasons:[...], episodes:{"1":[{id, episode_num, title, ...}]}}` |
| `get_short_epg` | `stream_id` | `{epg_listings:[{id, start, end, title, description, category, ...}]}` |

Catalog actions register a connection (enforcing `max_connections`). At the
limit, the response carries `connection_error: "max_connections_reached"`.

`stream_id` / `series_id` / `category_id` are the Cloud Play UUIDs (accepted by
modern Xtream clients). Live categories come from `ProviderGroup`; VOD/series
categories from title genres; the catalog rows come from `ExternalChannel`
(live) and `Title`/`Episode`/`MediaAsset` (VOD/series).

---

## 2. `GET /get.php`

Issues a short-lived signed stream token and redirects to the secure proxy.

`GET /get.php?username=X&password=Y&type=live&id=STREAM_ID&output=hls`

| Param | Values |
|---|---|
| `type` | `live` · `vod` · `series` (default `live`) |
| `output` | `hls` · `ts` (default `hls`) |
| `id` | stream_id / vod_id / series_id |

**Response:** `302` → `/iptv/stream/<token>.m3u8` (or `.ts` / `.mp4`). Errors:
`401` bad creds, `404` stream not found, `400` missing id.

The token is an HMAC-SHA256 over `accountId.tenantId.streamId.type.output.issuedAt.ttl`
(default TTL 4h, env `IPTV_STREAM_TOKEN_TTL_HOURS`). It carries **no upstream
URL** — the origin is resolved server-side only when the proxy validates the
token.

---

## 3. `GET /xmltv.php`

`GET /xmltv.php?username=X&password=Y`

Returns an XMLTV document (`Content-Type: application/xml`) built from
`EPGChannel`/`EPGProgram` for the account's tenant. Multi-language
`<display-name>`/`<title>` preserved; timestamps emitted in UTC. `401` on bad
creds.

---

## 4. Secure proxy (token-bearing, no query creds)

These are what `get.php` redirects to; IPTV clients follow the redirect
automatically.

### `GET /iptv/stream/:token.(m3u8|ts|mp4)`

Validates the HMAC token, re-checks the account is still active (revoked →
`403`), resolves the upstream URL server-side, and:
- **HLS (`.m3u8`, live):** fetches via the SSRF-safe fetcher, rewrites every
  segment/key URI to an encrypted `/iptv/segment/:token/:enc` route, returns the
  rewritten manifest (`Cache-Control: private, no-store`).
- **Direct (`.ts`/`.mp4`):** proxies bytes with HTTP range support.

Errors: `403` invalid/expired token or account inactive, `404` stream gone,
`403 VOD_OBJECT_STORAGE_NOT_CONFIGURED` for non-HTTP upstreams, `502` upstream
unavailable, `422` protected/invalid manifest.

### `GET /iptv/segment/:token/:enc`

Decrypts the segment ticket, re-validates token + account, enforces
**same-origin containment** (segment host must equal the manifest host), proxies
bytes with range support. Depth-limited to 3.

---

## 5. Operator Admin REST (`/api/iptv/admin/*`)

Admin-guarded (`AdminJwtGuard` + `iptv:manage` permission), tenant-scoped via
the staff principal.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/iptv/admin/sources` | unified source inventory (xtream/m3u/local) |
| GET | `/api/iptv/admin/sync-jobs` | recent sync job records |
| POST | `/api/iptv/admin/sources/sync` | `{type, sourceId, content?, xmltv?}` trigger sync |
| GET | `/api/iptv/admin/sources/:type/:id/health` | per-source health |
| GET | `/api/iptv/admin/m3u` | list M3U sources |
| POST | `/api/iptv/admin/m3u` | create `{name, url?, content?, enabled?}` |
| PATCH | `/api/iptv/admin/m3u/:id` | update |
| DELETE | `/api/iptv/admin/m3u/:id` | delete |
| POST | `/api/iptv/admin/m3u/:id/import` | `{content?}` parse + import categories |
| POST | `/api/iptv/admin/m3u/:id/validate` | validate reachability/parse |
| GET | `/api/iptv/admin/accounts` | list IPTV lineups (no hashes) |
| POST | `/api/iptv/admin/accounts` | create `{username, password, maxConnections?, expiresAt?}` |
| POST | `/api/iptv/admin/epg/import` | `{xmltv}` import XMLTV |
| GET | `/api/iptv/admin/epg/:xmltvId/now-next` | current + next programme |

All credential-bearing writes encrypt at rest (AES-256-GCM); list responses
never include `passwordHash`/`passwordEncrypted`/`urlEncrypted`.

---

## 6. Compatibility notes

- `stream_id` values are UUIDs (string). Most modern Xtream clients accept
  string ids; legacy numeric-only clients may need an alias layer (future work).
- `allowed_output_formats` is reported as `["m3u8","ts","rtmp"]`; only `hls` and
  `ts` outputs are actually proxied today.
- The `get.php` redirect uses a relative path so it works behind any reverse
  proxy without rewriting.
- `xmltv.php` returns the full guide (no `EPG_DAYS` truncation server-side yet;
  the parser caps programmes at 100k to bound memory).

## 7. Example client flow

```
1. GET /player_api.php?username=bob&password=secret        → account info (auth:1)
2. GET /player_api.php?...&action=get_live_categories      → [{category_id:"grp-1",...}]
3. GET /player_api.php?...&action=get_live_streams&category_id=grp-1
                                                            → [{stream_id:"ch-1", name:"CNN",...}]
4. GET /get.php?...&type=live&id=ch-1&output=hls           → 302 /iptv/stream/<token>.m3u8
5. GET /iptv/stream/<token>.m3u8                           → rewritten HLS manifest
6. GET /iptv/segment/<token>/<enc>                         → segment bytes (per segment)
7. GET /xmltv.php?...                                       → XMLTV guide
```
