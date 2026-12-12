# INFRASTRUCTURE AUDIT

**Date:** 2026-12-11  
**Method:** Actual environment probing + source inspection

---

## Infrastructure Availability

| Component | Available | How Verified |
|-----------|-----------|-------------|
| Docker | ❌ NO | `docker --version` fails |
| Docker Compose | ❌ NO | `docker compose version` fails |
| Redis | ❌ NO | `redis-cli ping` fails, no process |
| MinIO/S3 | ❌ NO | No endpoint reachable |
| PostgreSQL | ✅ Embedded | embedded-postgres npm (PostgreSQL 17) |
| FFmpeg | ✅ YES | `/usr/local/bin/ffmpeg` v9.0.2 |
| ffprobe | ✅ YES | `/usr/local/bin/ffprobe` |
| Node.js | ✅ YES | v22.22.3 |
| HTTPS/TLS | ❌ NO | No certificates, no reverse proxy |
| Browser | ❌ NO | See BROWSER_COMPATIBILITY.md |

---

## Docker Configuration (Source Inspection — NOT Runtime Verified)

### compose.yml (`infra/docker/compose.yml`)

Complete production stack:

| Service | Image | Health Check | Ports |
|---------|-------|-------------|-------|
| postgres | postgres:16-alpine | pg_isready | internal |
| redis | redis:7-alpine | redis-cli ping | internal |
| minio | minio/minio:RELEASE.2025-04-22 | mc ready local | 9000, 9001 |
| minio-init | minio/mc | bucket creation | — |
| api | custom build | HTTP GET /health | 3000 |
| worker-media | custom build | TCP connect 3004 | — |

### Health Checks
- PostgreSQL: 10s interval, 5s timeout, 10 retries
- Redis: 10s interval, 5s timeout, 10 retries
- MinIO: 10s interval, 5s timeout, 10 retries
- API: 15s interval, 5s timeout, 5 retries, 30s start_period
- Worker: 15s interval, 5s timeout, 5 retries, 30s start_period

### Volumes
- `postgres_data`: PostgreSQL persistent storage
- `redis_data`: Redis AOF persistence
- `minio_data`: Object storage

### Networks
- `internal`: Bridge network, all services isolated

---

## Redis Architecture (Source Inspection)

### Worker Queue
- **Library:** BullMQ
- **Connection:** IORedis (`redis://redis:6379`)
- **Queue:** Media transcoding jobs
- **Worker:** Processes `processTranscode(mediaAssetId, transcodeJobId)`

### Redis Configuration (compose.yml)
```yaml
redis:
  image: redis:7-alpine
  command: ["redis-server", "--appendonly", "yes", "--appendfsync", "everysec", "--maxmemory-policy", "noeviction"]
```

### Worker Concurrency
- Configurable via `MEDIA_WORKER_CONCURRENCY` (default: 2)
- Concurrency gate: rejects if `inflight >= maxConcurrency`
- Active FFmpeg processes tracked in `Set<ChildProcess>`

---

## MinIO/S3 Architecture (Source Inspection)

### Storage Service (`apps/api/src/common/storage.service.ts`)
- **SDK:** `@aws-sdk/client-s3`
- **Endpoint:** `STORAGE_ENDPOINT` env var
- **Credentials:** `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`
- **Buckets:** `cloudplay-video`, `cloudplay-images`, `cloudplay-subtitles`

### VOD Delivery (`apps/api/src/modules/playback/vod-delivery.service.ts`)
- Object storage serving via signed URLs
- Range request support for seeking
- Manifest rewriting for object storage

### Worker Upload
- `PutObjectCommand` for transcoded HLS segments
- Multipart upload for large files
- Thumbnail upload

---

## Environment Variables (`.env.example`)

### Critical Production Variables
| Variable | Required | Purpose |
|----------|----------|---------|
| `DATABASE_URL` | YES | PostgreSQL with connection_limit and pool_timeout |
| `JWT_ACCESS_SECRET` | YES | ≥32 chars, distinct |
| `JWT_REFRESH_SECRET` | YES | ≥32 chars, distinct |
| `ADMIN_JWT_SECRET` | YES | ≥32 chars, distinct |
| `IPTV_STREAM_TOKEN_SECRET` | YES | ≥32 chars |
| `XTREAM_ENCRYPTION_KEY` | YES | 64-char hex (32 bytes) |
| `DEFAULT_TENANT_ID` | YES | Valid tenant UUID |
| `API_END_USER_AUTHORITY` | YES | `legacy` or `supabase` |
| `REDIS_URL` | YES (worker) | `redis://redis:6379` |
| `STORAGE_ENDPOINT` | YES (VOD) | `http://minio:9000` |
| `CORS_ORIGINS` | YES | Comma-separated allowed origins |
| `RATE_LIMIT_STORE` | NO | `local` (default) or `postgres` |

### Production Config Validation
`production-config.ts` validates on startup:
- JWT secrets: ≥32 chars, non-placeholder, distinct
- DATABASE_URL: explicit connection_limit (1-50) and pool_timeout (1-30)
- XTREAM_ENCRYPTION_KEY: 64-char hex
- DEFAULT_TENANT_ID: valid non-zero UUID
- API_END_USER_AUTHORITY: `supabase` for production

---

## CI/CD Workflows

### `.github/workflows/regression.yml`
- Trigger: PR to main
- Action: Jest tests, Node 22

### `.github/workflows/native-prisma.yml`
- Trigger: PR to main
- Calls: docker-runtime, regression, auth-recovery workflows
- Native PostgreSQL matrix verification

### `.github/workflows/docker-runtime.yml`
- Trigger: Called by native-prisma
- Action: Build production Docker image, health check

### `.github/workflows/auth-recovery.yml`
- Trigger: Called by native-prisma
- Action: Isolated auth SMTP lifecycle with disposable PostgreSQL

---

## Score: 45%

Infrastructure configuration is comprehensive (Docker Compose, CI/CD, health checks, env validation), but runtime verification is blocked by the lack of Docker, Redis, and MinIO in the sandbox.
