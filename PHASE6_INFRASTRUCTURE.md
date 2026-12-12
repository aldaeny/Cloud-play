# PHASE 6 — INFRASTRUCTURE

**Date:** 2026-12-12  
**Method:** Actual environment probing + source inspection

---

## Infrastructure Availability

| Component | Available | How Verified |
|-----------|-----------|-------------|
| Docker | ❌ NO | `docker --version` → command not found |
| Docker Compose | ❌ NO | `docker compose version` → command not found |
| Redis | ❌ NO | `redis-cli --version` → command not found |
| MinIO/S3 | ❌ NO | No endpoint reachable |
| PostgreSQL | ✅ Embedded | embedded-postgres (PostgreSQL 17) |
| FFmpeg | ✅ YES | v9.0.2 at `/usr/local/bin/ffmpeg` |
| Node.js | ✅ YES | v22.22.3 |
| HTTPS/TLS | ❌ NO | No certificates, no reverse proxy |

---

## Docker Configuration (Source — NOT Runtime Verified)

### compose.yml (`infra/docker/compose.yml`)

| Service | Image | Health Check | Verified |
|---------|-------|-------------|----------|
| postgres | postgres:16-alpine | pg_isready | Source only |
| redis | redis:7-alpine | redis-cli ping | Source only |
| minio | minio/minio:RELEASE.2025-04-22 | mc ready local | Source only |
| minio-init | minio/mc | bucket creation | Source only |
| api | custom build | HTTP GET /health | ✅ Live (staging) |
| worker-media | custom build | TCP connect 3004 | Source only |

### Health Check Verification
- API health check: ✅ VERIFIED — `GET /health` returns 200, `database: connected`
- Other services: NOT verified (Docker unavailable)

---

## Redis (Source — NOT Runtime Verified)

### Worker Queue
- Library: BullMQ
- Connection: IORedis (`redis://redis:6379`)
- Queue: Media transcoding jobs
- Concurrency: Configurable (`MEDIA_WORKER_CONCURRENCY`, default 2)
- Graceful shutdown: Kills active FFmpeg processes on SIGTERM

### Redis Configuration
```yaml
redis:
  command: ["redis-server", "--appendonly", "yes", "--appendfsync", "everysec", "--maxmemory-policy", "noeviction"]
```

### Blocked
- Cannot verify queue processing, retries, dead-letter handling
- Worker cannot start without Redis

---

## MinIO/S3 (Source — NOT Runtime Verified)

### Storage Service
- SDK: `@aws-sdk/client-s3`
- Endpoint: `STORAGE_ENDPOINT`
- Buckets: `cloudplay-video`, `cloudplay-images`, `cloudplay-subtitles`
- Signed URLs for private content
- Range request support for VOD seeking

### Blocked
- Cannot verify upload/download/presigned URLs
- VOD storage integration tested via unit tests only

---

## Environment Variables

### Critical (Validated by `production-config.ts`)
| Variable | Validation |
|----------|-----------|
| `DATABASE_URL` | Required, must have `connection_limit` (1-50) and `pool_timeout` (1-30) |
| `JWT_ACCESS_SECRET` | ≥32 chars, non-placeholder, distinct |
| `JWT_REFRESH_SECRET` | ≥32 chars, non-placeholder, distinct |
| `ADMIN_JWT_SECRET` | ≥32 chars, non-placeholder, distinct |
| `IPTV_STREAM_TOKEN_SECRET` | ≥32 chars |
| `XTREAM_ENCRYPTION_KEY` | 64-char hex (32 bytes) |
| `DEFAULT_TENANT_ID` | Valid non-zero UUID |
| `API_END_USER_AUTHORITY` | `supabase` for production |

### Staging Values (Non-Production)
All staging secrets are clearly labeled, ≥32 chars, distinct.

---

## CI/CD Workflows

| Workflow | Trigger | Function |
|----------|---------|----------|
| `regression.yml` | PR to main | Jest tests |
| `native-prisma.yml` | PR to main | Docker + regression + auth |
| `docker-runtime.yml` | Called | Build Docker image, health check |
| `auth-recovery.yml` | Called | Auth SMTP lifecycle |

### Blocked
- CI workflows not executed in sandbox (GitHub Actions not available)

---

## Production Configuration

### Startup Validation
`production-config.ts` validates on bootstrap:
- JWT secrets strength and distinctness
- DATABASE_URL format and connection limits
- XTREAM_ENCRYPTION_KEY format
- DEFAULT_TENANT_ID validity
- API_END_USER_AUTHORITY = `supabase`

### Health Endpoints
- `GET /health` → 200 `{status: healthy, database: connected, uptime}` (VERIFIED)
- API container health check uses this endpoint

### Graceful Shutdown
- Prisma shutdown hooks enabled
- Worker kills active FFmpeg processes on SIGTERM
- Staging server cleans up PostgreSQL on SIGTERM (VERIFIED)

---

## Infrastructure Readiness: 45%

Configuration is comprehensive (Docker Compose, CI/CD, health checks, env validation). Runtime verification is BLOCKED by lack of Docker, Redis, and MinIO.
