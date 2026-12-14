# Cloud Play IPTV — Deployment Guide

**Branch:** `arena/4a7d7f39-cloud-play` · **Commit:** `134ed2c`

This guide covers running the IPTV platform locally (Docker) and in production.
It assumes the existing Cloud Play stack (Postgres + Redis + MinIO + API +
worker-media + web + admin) and adds the IPTV consumer surface.

## 1. Prerequisites (open-source only)

- Docker + Docker Compose
- PostgreSQL 17, Redis, MinIO (or S3-compatible) — all in the compose files
- FFmpeg (in the `worker-media` image) for transcoding
- nginx (TLS termination) at the edge
- No paid/commercial licenses required

## 2. Required environment variables

Add to `.env` (see `.env.example`):

| Variable | Purpose | Example |
|---|---|---|
| `DATABASE_URL` | Postgres connection | `postgresql://aether:pw@postgres:5432/aether?schema=public` |
| `XTREAM_ENCRYPTION_KEY` | AES-256-GCM vault key (64 hex) | `openssl rand -hex 32` |
| `IPTV_STREAM_TOKEN_SECRET` | HMAC key for stream tokens (≥32 chars) | `openssl rand -hex 32` |
| `IPTV_STREAM_TOKEN_TTL_HOURS` | Stream token TTL | `4` |
| `ADMIN_JWT_SECRET` | Staff JWT signing secret | `openssl rand -hex 32` |
| `DEFAULT_TENANT_ID` | (Optional) pin Xtream API to one tenant | a tenant UUID |
| `EXTERNAL_ALLOW_CLEARTEXT_MEDIA` | Allow http upstreams (dev only) | `false` |
| `CORS_ORIGINS` | Comma-separated web origins | `https://tv.example.com` |

**Production:** generate distinct secrets for `IPTV_STREAM_TOKEN_SECRET` and
`JWT_SECRET`. Never reuse `JWT_SECRET` across deployments.

## 3. Local Docker deployment

```bash
# 1. Configure env
cp .env.example .env
# edit .env: set DATABASE_URL, generate XTREAM_ENCRYPTION_KEY, IPTV_STREAM_TOKEN_SECRET, ADMIN_JWT_SECRET, DEFAULT_TENANT_ID

# 2. Generate the real Prisma client (needs network for the engine binary)
cd apps/api && npx prisma generate && cd ../..

# 3. Run migrations
docker compose -f infra/docker/compose.yml -f infra/docker/compose.local.yml run --rm tools \
  npx prisma migrate deploy --schema apps/api/prisma/schema.prisma

# 4. Bring up the stack
docker compose -f infra/docker/compose.yml -f infra/docker/compose.local.yml up -d

# 5. Seed an operator tenant + IPTV account (via the admin API or scripts/create-tenant)
```

The API serves both `/api/*` (platform) and the IPTV consumer surface
(`/player_api.php`, `/get.php`, `/xmltv.php`, `/iptv/*`) on port 3000.

## 4. Production deployment

Production uses `compose.prod.yml` + `compose.ingress.yml` (nginx TLS edge):

```
Internet → nginx (TLS, HTTP→HTTPS redirect) → api:3000
                                              → web:3001, admin:3002
   api → postgres, redis, minio
   worker-media (FFmpeg) → minio
```

**Mandatory edge configuration:**
- Terminate TLS at nginx; redirect all HTTP→HTTPS.
- **Do not log query strings** (IPTV credentials travel as `?username=&password=`).
- Proxy `player_api.php`, `get.php`, `xmltv.php`, `/iptv/` to the API unchanged.
- Apply rate limiting at the edge (the API also rate-limits, but edge limiting
  protects against volumetric abuse before it reaches the app).

See `infra/docker/public-edge.nginx.example.conf` for a starting point.

## 5. Multi-tenant considerations

The Xtream API authenticates by `username` (looked up across tenants via
`findFirst`), then scopes every query to the account's `tenantId`.

- **Single-operator (typical self-host):** set `DEFAULT_TENANT_ID` and create
  one tenant + accounts. Username lookup is unambiguous.
- **Multi-tenant:** keep IPTV usernames globally unique, OR run separate API
  instances per tenant pinned by `DEFAULT_TENANT_ID`. The same username in two
  tenants would resolve to the first match — avoid by convention.

## 6. Operator onboarding (post-deploy)

```bash
# Create an IPTV lineup (admin token required)
curl -X POST https://tv.example.com/api/iptv/admin/accounts \
  -H "Authorization: Bearer $ADMIN_JWT" \
  -H "Content-Type: application/json" \
  -d '{"username":"viewer1","password":"strong-pass","maxConnections":2}'

# Add an M3U source + import
curl -X POST https://tv.example.com/api/iptv/admin/m3u \
  -H "Authorization: Bearer $ADMIN_JWT" -H "Content-Type: application/json" \
  -d '{"name":"My Playlist","url":"https://provider/list.m3u"}'
curl -X POST https://tv.example.com/api/iptv/admin/m3u/$SOURCE_ID/import \
  -H "Authorization: Bearer $ADMIN_JWT"

# Import an XMLTV guide
curl -X POST https://tv.example.com/api/iptv/admin/epg/import \
  -H "Authorization: Bearer $ADMIN_JWT" -H "Content-Type: application/json" \
  -d "{\"xmltv\":\"$(cat guide.xml | jq -Rs .)\"}"
```

## 7. Pointing an IPTV client at the server

Configure any Xtream-compatible client (Tivimate, IPTV Smarters, OttPlayer,
Kodi PVR, etc.) with:

- **Portal/Server URL:** `https://tv.example.com`
- **Username:** `viewer1`
- **Password:** `strong-pass`

The client will call `player_api.php`, `get.php`, and `xmltv.php` automatically.
All stream URLs are signed and proxied through `/iptv/stream` + `/iptv/segment`.

## 8. Migrations

The IPTV migration is additive and safe:

```bash
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
# applies 20261211000100_iptv_consumer_api (8 new tables) + rollback available
```

Rollback (if ever needed):

```bash
psql "$DATABASE_URL" -f apps/api/prisma/migrations/20261211000100_iptv_consumer_api/rollback.sql
```

## 9. Health & operations

- `GET /health` — API + DB liveness.
- `GET /api/iptv/admin/sources` — unified source inventory + health.
- `GET /api/iptv/admin/sync-jobs` — recent sync results/errors.
- `GET /api/iptv/admin/sources/:type/:id/health` — per-source probe.
- Prune expired IPTV connections on a cron: call
  `IptvAccountService.pruneExpired()` (or a future `/api/iptv/admin/prune`
  endpoint). Until then, expired rows are pruned lazily on each
  `registerConnection`.

## 10. Known operational constraints

- **Live-DB required at runtime:** the sandbox used offline Prisma types; a
  deployed instance MUST run `npx prisma generate` on a network that can reach
  the engine host (or pre-supply `PRISMA_QUERY_ENGINE_LIBRARY`).
- **VOD via object storage:** the `/iptv/stream` proxy handles HTTP(S) upstreams
  (live HLS) fully. VOD `.mp4` served from MinIO uses the existing
  `/api/playback/*` path; the Xtream `get.php?type=vod` issues a token but the
  proxy returns `403 VOD_OBJECT_STORAGE_NOT_CONFIGURED` for object keys until the
  storage-backed VOD proxy is wired (next phase).
- **FFmpeg:** transcoding runs in `worker-media`; the API does not spawn FFmpeg.
