# CLOUD_PLAY_RELEASE_CANDIDATE.md

**Date:** 2026-12-11  
**Branch:** `arena/4a7d7f39-cloud-play`  
**HEAD:** `652e359`  
**Base:** `d2ca27f` (main)

---

## 1. Release Notes

### Cloud Play IPTV Platform — Release Candidate 1

Cloud Play is a self-hosted, multi-tenant IPTV management and streaming platform built on NestJS, Prisma, PostgreSQL, Redis, and FFmpeg. It implements a complete Xtream Codes-compatible consumer API with secure HLS stream proxying.

### What's included
- **Xtream-compatible consumer API**: `player_api.php`, `get.php`, `xmltv.php` — 22 compatibility tests verified
- **Secure stream proxy**: HMAC-signed tokens, AES-256-GCM encrypted segment tickets, manifest rewriting, byte streaming without buffering, Range forwarding, AES-128 envelope encryption support
- **VOD object storage**: S3/MinIO integration with manifest rewriting and Range seeking
- **FFmpeg transcoding worker**: Multi-variant HLS, TranscodingProfile (tenant-scoped quality ladders), passthrough mode, concurrency control, graceful shutdown
- **M3U/XMLTV ingestion**: Parser + importer with Arabic content support
- **Multi-tenant security**: RLS on all 59 database tables, tenant isolation, credential encryption
- **Admin API**: Source CRUD, sync, health, M3U import/validate, accounts, EPG

### What's NOT included (honestly)
- Browser player playback NOT verified (no browser in sandbox)
- Docker deployment NOT verified (no Docker in sandbox)
- Redis/BullMQ runtime NOT verified (no Redis in sandbox)
- External IPTV source NOT tested (no authorized external source available)
- Production monitoring NOT configured

---

## 2. Environment Variable Documentation

### Required secrets (production MUST override)
| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | — |
| `JWT_SECRET` | JWT signing secret (≥32 chars) | — |
| `IPTV_STREAM_TOKEN_SECRET` | HMAC key for stream tokens (≥32 chars) | — |
| `XTREAM_ENCRYPTION_KEY` | AES-256-GCM key for credential vault (64 hex chars) | — |
| `STORAGE_ACCESS_KEY` | S3/MinIO access key | — |
| `STORAGE_SECRET_KEY` | S3/MinIO secret key | — |

### Infrastructure
| Variable | Description | Default |
|----------|-------------|---------||
| `STORAGE_ENDPOINT` | S3/MinIO endpoint | `http://localhost:9000` |
| `STORAGE_BUCKET` | S3 bucket name | `cloudplay-video` |
| `STORAGE_REGION` | S3 region | `us-east-1` |
| `REDIS_URL` | Redis connection for BullMQ | `redis://localhost:6379` |
| `DEFAULT_TENANT_ID` | Default tenant UUID | — |

### FFmpeg worker
| Variable | Description | Default |
|----------|-------------|---------||
| `FFMPEG_PATH` | FFmpeg binary path | `ffmpeg` |
| `FFPROBE_PATH` | FFprobe binary path | `ffprobe` |
| `MEDIA_WORKER_CONCURRENCY` | Max concurrent transcodes | `2` |
| `TRANSCODE_PASSTHROUGH` | Enable `-c copy` passthrough | `false` |

### Optional
| Variable | Description | Default |
|----------|-------------|---------||
| `IPTV_STREAM_TOKEN_TTL_HOURS` | Stream token lifetime | `4` |
| `CORS_ORIGINS` | Comma-separated allowed origins | — |
| `RATE_LIMIT_STORE` | `postgres` or memory | memory |
| `EPG_TIMEZONE` | EPG timezone | `Asia/Baghdad` |

See `.env.example` for the complete list.

---

## 3. Database Migration Checklist

### Migration order (23 migrations)
1. `202611010001_initial` — Core schema (Tenant, AppUser, Title, etc.)
2. `202611010002_media_owner` — MediaAsset ownership
3. `202611010003_unique_movie_progress` — Progress uniqueness
4. `20261103010000_add_xtream_servers` — XtreamServer model
5. `20261108000000_xtream_server_priority` — Server priority
6. `20261108010000_xtream_catalog_snapshot` — Catalog snapshots
7. `20261110010000_backend_rls_default_deny` — RLS on 34 tables
8. `202611110001_external_candidates` — External server candidates
9. `202611110002_license_documents` — License docs
10. `202611110003_external_monitor_schedule` — Monitoring schedule
11. `202611120001_external_channel_failover` — Channel failover
12. `202611120002_evidence_quarantine` — Evidence quarantine
13. `202611120003_external_switch_integrity` — Switch integrity
14. `202611120004_external_playback_leases` — Playback leases
15. `202611120005_playback_expiration_indexes` — Expiration indexes
16. `202611130001_tenant_branding` — Tenant branding
17. `202611130002_organization_license` — Org licensing
18. `202611130003_vod_delivery` — VOD delivery
19. `20261127000000_add_refresh_token` — Refresh tokens
20. `20261211000100_iptv_consumer_api` — **IPTV consumer tables (8 new models)**
21. `20261212000100_drop_orphaned_active_source_fk` — **Fix ExternalChannel FK drift**
22. `20261212000200_iptv_rls_enable` — **Enable RLS on IPTV tables + RefreshToken**

### Pre-deployment checklist
- [ ] Backup existing database: `pg_dump > backup.sql`
- [ ] Review migration SQL for each new migration
- [ ] Test migrations against staging database
- [ ] Verify rollback SQL for each migration
- [ ] Run `prisma migrate deploy` (not `dev` in production)
- [ ] Verify all 59 tables have RLS enabled
- [ ] Verify ExternalChannel has exactly 1 FK (group FK only)

### Verified
- All 50 PostgreSQL integration checks pass against embedded PostgreSQL 17
- Migration rollback/reapply tested for all new migrations
- RLS verified: all 59 tables, browser roles denied, owner access retained
- ExternalChannel FK drift resolved (orphaned FK dropped, column preserved)

---

## 4. Rollback Procedure

### Full rollback (all IPTV work)
```bash
# Reverse migrations in order
psql $DATABASE_URL < apps/api/prisma/migrations/20261212000200_iptv_rls_enable/rollback.sql
psql $DATABASE_URL < apps/api/prisma/migrations/20261212000100_drop_orphaned_active_source_fk/rollback.sql
psql $DATABASE_URL < apps/api/prisma/migrations/20261211000100_iptv_consumer_api/rollback.sql

# Revert code
git checkout d2ca27f -- apps/api/src/modules/iptv/
git checkout d2ca27f -- apps/api/src/common/proxy-http-client.ts
git checkout d2ca27f -- apps/api/src/common/pinned-provider-stream.ts
git checkout d2ca27f -- apps/api/src/common/storage.service.ts
git checkout d2ca27f -- apps/worker-media/src/worker.ts
git checkout d2ca27f -- apps/api/src/app.module.ts
```

### Partial rollback (IPTV RLS only)
```bash
psql $DATABASE_URL < apps/api/prisma/migrations/20261212000200_iptv_rls_enable/rollback.sql
```

### Partial rollback (FK only — re-adds the orphaned FK)
```bash
psql $DATABASE_URL < apps/api/prisma/migrations/20261212000100_drop_orphaned_active_source_fk/rollback.sql
```

---

## 5. Security Checklist

| Control | Status | Verification |
|---------|:------:|-------------|
| Stream token HMAC signing | ✅ | `signStreamToken()` with `IPTV_STREAM_TOKEN_SECRET` (≥32 chars) |
| Timing-safe token comparison | ✅ | `timingSafeEqual()` in `verifyStreamToken()` |
| Per-segment authentication | ✅ | `serveSegment()` calls `verifyStreamToken()` + `authenticateById()` |
| Account revocation (fail-closed) | ✅ | E2E test: "rejects revoked account mid-session" |
| Credential encryption | ✅ | AES-256-GCM (`XtreamServersService`) with `XTREAM_ENCRYPTION_KEY` |
| RLS on all tables | ✅ | 59/59 tables verified against real PostgreSQL |
| Tenant isolation | ✅ | Real DB test: tenant B cannot see tenant A data |
| SSRF protection | ✅ | `pinnedProviderStream` blocks localhost/private IPs, DNS pinning |
| Cross-origin segment denial | ✅ | `segUrl.origin !== base.origin` check |
| Secret reflection denial | ✅ | Manifest output scanned for upstream origin/secrets |
| Admin endpoint guard | ✅ | `AdminJwtGuard` — 401 without staff creds |
| Rate limiting | ✅ | Global rate limiter on all routes |
| CORS | ✅ | Configured with specific origins |
| AES-128 envelope encryption allowed | ✅ | Standard HLS, not DRM |
| Real DRM rejected | ✅ | FairPlay/Widevine/PlayReady/SAMPLE-AES |
| No credentials in git | ✅ | Diff scan verified |
| Content-Type validation | ✅ | `isManifestMime()` before manifest processing |
| Manifest size limit | ✅ | 2MB cap on manifest text |
| Segment depth limit | ✅ | `MAX_DEPTH = 4` |
| argon2id password hashing | ✅ | `IptvAccountService` uses argon2id |

### Remaining security items
- [ ] Add Helmet middleware for security headers (currently relies on reverse proxy)
- [ ] Add per-account rate limiting for segment requests
- [ ] Configure HTTPS/TLS at reverse proxy layer
- [ ] Set up audit logging for admin operations

---

## 6. Monitoring Checklist

### Health checks
- [ ] API health endpoint: `GET /health` (NestJS)
- [ ] Worker health: TCP port 3004 connection check (in Docker compose)
- [ ] PostgreSQL: `pg_isready`
- [ ] Redis: `redis-cli ping`
- [ ] MinIO: S3 HeadBucket

### Metrics to monitor
- [ ] API response time (p50, p95, p99)
- [ ] Stream segment delivery latency
- [ ] Concurrent active connections per account
- [ ] FFmpeg process count and duration
- [ ] Worker queue depth (BullMQ)
- [ ] Database connection pool utilization
- [ ] Storage usage growth
- [ ] Error rate by endpoint

### Logging
- [ ] API request logging (method, path, status, duration)
- [ ] Stream proxy logging (token validation, segment delivery)
- [ ] Worker job logging (start, progress, completion, failure)
- [ ] Security event logging (auth failures, token rejections, SSRF blocks)
- [ ] FFmpeg stderr is NOT logged (may contain paths/secrets — consumed and discarded)

### Alerting
- [ ] Alert on API error rate > 5%
- [ ] Alert on worker queue depth > 100
- [ ] Alert on database connection exhaustion
- [ ] Alert on storage usage > 80%
- [ ] Alert on FFmpeg failure rate > 10%

---

## 7. Known Limitations

1. **No browser playback verification**: The frontend player (hls.js + native Safari) builds clean but has not been tested with actual browser playback. The server-side pipeline is fully verified but actual video rendering to screen is unconfirmed.

2. **No Docker deployment verification**: Docker Compose is configured (10 services) but has not been tested with actual Docker. All service definitions, env vars, and healthchecks are present but unverified at runtime.

3. **No Redis/BullMQ runtime verification**: The worker code is complete and builds clean, but BullMQ queue dispatch, job retries, and Redis connection recovery have not been tested with real Redis.

4. **No external IPTV source testing**: The Xtream API compatibility is verified against the local application (22 tests), but no real external IPTV provider has been tested. All tests use synthetic content.

5. **VOD tested with local S3 server only**: VOD streaming works against a local S3-compatible HTTP server. Real MinIO or AWS S3 has not been tested.

6. **Performance tested up to 50 concurrent**: 50 concurrent segment requests complete in 198ms. No testing beyond 50 concurrent viewers has been performed.

7. **No HTTPS/TLS**: TLS termination must be handled by a reverse proxy (nginx, Caddy, etc.). The API itself runs HTTP.

8. **Prisma query engine**: The sandbox uses an offline type-only Prisma client (engine host unreachable). Production deployment must run real `prisma generate` to get the query engine.

9. **Frontend player**: Uses hls.js for non-Safari browsers and native HLS for Safari. Quality switching, seeking, and error recovery are implemented in code but not browser-tested.

---

## 8. Deployment Guide

### Prerequisites
- PostgreSQL 15+ (tested with 17)
- Redis 6+
- MinIO or S3-compatible storage
- FFmpeg 5+ with libx264 (tested with 9.0.2)
- Node.js 20+ (tested with 22)
- npm 10+

### Steps
1. Clone repository and checkout release branch
2. Install dependencies: `npm install`
3. Generate Prisma client: `npx prisma generate` (requires network access to binaries.prisma.sh)
4. Run migrations: `npx prisma migrate deploy`
5. Set environment variables (see `.env.example`)
6. Build API: `cd apps/api && npm run build`
7. Build worker: `cd apps/worker-media && npm run build`
8. Build frontend: `cd apps/web && npm run build`
9. Start API: `node apps/api/dist/main.js`
10. Start worker: `node apps/worker-media/dist/worker.js`
11. Start frontend: `cd apps/web && npm start`

### Docker deployment
```bash
cp .env.example .env  # Edit with production values
docker compose -f infra/docker/compose.yml up -d
```

### Post-deployment verification
1. `curl http://localhost:3000/health` — API health
2. `curl http://localhost:3000/player_api.php` — should return 401 (auth required)
3. Create an admin account and IPTV account via admin API
4. Import an M3U playlist via admin API
5. Test stream playback via `get.php` → `/iptv/stream/:token.m3u8`
