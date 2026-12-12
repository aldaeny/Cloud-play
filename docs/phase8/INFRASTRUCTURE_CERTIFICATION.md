# Phase 8 — Docker, Redis & Storage Certification (Phase E)

**Date:** 2026-12-12  
**Evidence category:** static source

## Executive Summary

Infrastructure configurations are present and well-structured. Docker, Redis, and
MinIO are NOT available in the sandbox — containerized deployment, Redis queues,
and object storage cannot be tested at runtime. All configurations verified through
static source inspection. None can be marked as "verified at runtime."

## Docker

### Dockerfile Inspection (5 images)

| Image | Base | Non-root | Healthcheck | Status |
|-------|------|----------|-------------|--------|
| API | `node:22-bookworm-slim` | ✅ `USER node` | ✅ HTTP /health | ✅ Static verified |
| Web | Next.js standalone | ✅ | ❌ No healthcheck | ⚠️ |
| Admin | Admin dashboard | ✅ | ❌ No healthcheck | ⚠️ |
| Worker | `node:22-alpine` + ffmpeg | ❌ Runs as root | ❌ No healthcheck | ⚠️ |
| Ingress | NGINX | ❌ | ❌ | ⚠️ |

### Issues Found
- **Worker Dockerfile runs as root** — should add `USER node` after installing ffmpeg
- **Web/Admin Dockerfiles lack healthchecks** — should add HTTP healthcheck
- **Resource limits not set** — no memory/CPU limits in compose files

### Docker Compose (6 files)
- `compose.yml`: Full stack (postgres, redis, minio, api, web, admin, worker)
- `compose.prod.yml`: Production with healthchecks on all services
- `compose.local.yml`, `compose.selfhost.yml`, `compose.ingress.yml`

### Container Health Checks (compose.prod.yml)
| Service | Healthcheck | Status |
|---------|-------------|--------|
| PostgreSQL | `pg_isready` (10s) | ✅ Configured |
| Redis | `redis-cli ping` (10s) | ✅ Configured |
| MinIO | `mc ready local` (10s) | ✅ Configured |
| API | HTTP /health (15s) | ✅ Configured |

### Persistent Storage
- `postgres_data` volume ✅
- `redis_data` volume ✅
- `minio_data` volume ✅

### Graceful Shutdown
- API: HTTP drain → app.close() → process.exit(0) ✅
- Worker: Kill active FFmpeg processes → SIGTERM → SIGKILL after 2s ✅

### Restart Policies
- Not explicitly set in compose files
- Default: `no` (containers don't restart automatically)
- **Recommendation:** Add `restart: unless-stopped` for production

### Runtime Verification
❌ **BLOCKED** — Docker not available in sandbox (`docker: command not found`).
Images cannot be built or tested at runtime.

## Redis

### Connection Management
- Worker uses `ioredis` with `IORedis` connection
- Redis URL from `REDIS_URL` env var
- Connection: `new IORedis(process.env.REDIS_URL)`

### Authentication
- Redis compose config: no AUTH (internal network only)
- **Recommendation:** Add `requirepass` for production

### Persistence
- `--appendonly yes --appendfsync everysec` ✅
- `--maxmemory-policy noeviction` ✅ (never evict keys)

### Queue Behavior (BullMQ)
- Worker processes transcode jobs from BullMQ queue
- Concurrency gate: `MEDIA_WORKER_CONCURRENCY` (default 2)
- Durable job records in `TranscodeJob` table (survives Redis outage)

### Worker Recovery
- Active FFmpeg processes tracked in `Set<ChildProcess>`
- Killed on graceful shutdown
- Durable DB records allow re-queue after crash

### Redis Outage Handling
- API: `rateLimiter` falls back to in-memory if Redis unavailable
- Worker: BullMQ will fail to connect; jobs remain in DB
- `MediaService.confirmUpload`: creates DB record regardless of Redis state

### Runtime Verification
❌ **BLOCKED** — Redis not available in sandbox.
Cannot test queue behavior, distributed rate limiting, or outage handling.

## Storage (MinIO/S3)

### Integration
- `StorageService` uses `@aws-sdk/client-s3`
- Endpoint: `STORAGE_ENDPOINT` (internal) vs `STORAGE_PUBLIC_ENDPOINT` (browser-facing)
- Force path style for MinIO compatibility

### Upload Validation
- Content type whitelist: `video/mp4`, `video/quicktime` only ✅
- Object key validation: UUID format, tenant-scoped prefix ✅
- Presigned URL: 1 hour expiry for uploads, 10 min for downloads ✅

### File Size Limits
- `downloadBounded(maxBytes)`: rejects objects exceeding limit ✅
- No upload size limit on presigned URLs ⚠️
- **Recommendation:** Add `Content-Length` condition to presigned URLs

### Content Type Validation
- Controller validates `contentType` before issuing presigned URL ✅
- S3 stores `ContentType` metadata ✅

### Object Access Policies
- MinIO init: `mc anonymous set none` (private) ✅
- All access via presigned URLs or API proxy ✅

### Signed URL Expiration
- Upload: 3600s (1 hour) ✅
- Download: 600s (10 min) ✅

### Range Request Support
- `streamObject(objectKey, range)`: supports HTTP Range for VOD seeking ✅
- Returns 206 Partial Content with Content-Range header ✅

### Runtime Verification
❌ **BLOCKED** — MinIO not available in sandbox.
Cannot test upload, download, presigned URLs, or streaming.

## Conclusion

Infrastructure is **configuration-complete** but **runtime-unverified** due to
sandbox limitations. Dockerfiles and compose files are well-structured with
health checks and persistent volumes. Redis and MinIO configurations are
correctly defined but cannot be tested. The following must be verified in a
production environment:

1. Docker image builds and container startup
2. Redis queue behavior and distributed rate limiting
3. MinIO upload/download/presigned URL lifecycle
4. Container restart policies under failure
5. Resource limits under load
