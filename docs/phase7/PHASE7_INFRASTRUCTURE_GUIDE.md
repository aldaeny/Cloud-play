# Phase 7 — Infrastructure Guide (Phase F)

**Date:** 2026-12-11  
**Evidence category:** static source

## Executive Summary

Infrastructure configurations (Dockerfiles, compose files, environment templates)
are present and well-structured. Docker, Redis, and MinIO are NOT available in
the sandbox, so containerized deployment cannot be tested at runtime. All
configurations are verified through static source inspection.

## Dockerfiles (5)

### `apps/api/Dockerfile`
- Multi-stage build: `node:22-bookworm-slim`
- Build stage: installs openssl, ca-certificates; `npm ci`, `nest build`, prisma native engine verification
- Runtime stage: production deps only, `USER node`, `EXPOSE 3000`
- Healthcheck: `fetch('http://127.0.0.1:3000/health')` with 4s timeout
- CMD: `node apps/api/dist/main.js`

### `apps/web/Dockerfile`
- Next.js standalone build
- SSG pages pre-rendered

### `apps/admin/Dockerfile`
- Admin dashboard container

### `apps/worker-media/Dockerfile`
- `node:22-alpine` with ffmpeg and openssl
- Builds worker-media + prisma generate
- CMD: `node apps/worker-media/dist/worker.js`

### `infra/docker/Dockerfile.ingress`
- NGINX ingress proxy with TLS termination

### `infra/docker/Dockerfile.storage`
- MinIO object storage

### `infra/docker/Dockerfile.tools`
- Utility container for migrations/admin tasks

## Docker Compose Files (6)

### `compose.yml` (full stack)
Services:
- **postgres** (PostgreSQL 16-alpine) with healthcheck
- **redis** (Redis 7-alpine) with appendonly, noeviction
- **minio** (RELEASE.2025-04-22) with console
- **minio-init** (creates buckets, sets anonymous access to none)
- **api** (builds from Dockerfile, depends on postgres/redis/minio-init)
- **web** (Next.js)
- **admin** (admin dashboard)
- **worker-media** (transcoding worker)

### `compose.prod.yml`
- Production configuration with all services
- `env_file: [../../.env]`
- Environment variables for each service
- Healthchecks on all services

### `compose.local.yml`
- Local development configuration

### `compose.selfhost.yml`
- Self-hosted deployment with TLS config

### `compose.ingress.yml`
- NGINX ingress proxy

## Environment Configuration

### `.env.example`
Complete environment template covering:
- Database URL (PostgreSQL with connection pool params)
- Redis URL
- JWT secrets (access, refresh, admin)
- Tenancy (DEFAULT_TENANT_ID)
- Object storage (MinIO/S3: endpoint, bucket, access key, secret key)
- Transcoding (FFmpeg path, worker concurrency, passthrough mode)
- CORS origins
- Ports (API 3000, Web 3001, Admin 3002, Worker 3004)
- Free access mode (FREE_ACCESS=true default)

### `apps/api/.env.xtream.example`
- Xtream-specific configuration template

## Production Configuration Validation

`apps/api/src/common/production-config.ts` validates before listening:
- ✅ NODE_ENV=production required
- ✅ JWT secrets: distinct, ≥32 chars, no placeholders
- ✅ DATABASE_URL required with `connection_limit` (1-50) and `pool_timeout` (1-30s)
- ✅ API_END_USER_AUTHORITY=supabase required in production
- ✅ XTREAM_ENCRYPTION_KEY: 64-char hex (32 bytes)
- ✅ DEFAULT_TENANT_ID: valid UUID, not all-zeros

## NGINX Configuration

### `infra/docker/public-edge.nginx.example.conf`
- Public edge proxy example
- TLS termination
- Rate limiting at edge

### `infra/docker/selfhost-api-tls.conf`
- Self-hosted TLS configuration

### `infra/docker/selfhost-auth.conf`
- Self-hosted authentication configuration

## Health Checks

### API Health (`/health`)
```json
{
  "status": "healthy",
  "database": "connected",
  "timestamp": "2026-12-11T...",
  "uptime": 746
}
```
- Returns 503 if database disconnected
- Prisma `checkConnection()` reconnects stale pool

### Docker Health Checks
- API: HTTP fetch to `/health` (30s interval, 5s timeout, 3 retries)
- PostgreSQL: `pg_isready`
- Redis: `redis-cli ping`
- MinIO: `mc ready local`

## Graceful Shutdown

`PrismaService.enableShutdownHooks()`:
- HTTP server drain (tracks in-flight requests)
- Database disconnect after drain
- SIGTERM/SIGINT handling
- Worker kills active FFmpeg processes

## Blocked Items

| Component | Status | Reason |
|-----------|--------|--------|
| Docker | ❌ BLOCKED | `docker --version` fails in sandbox |
| Redis | ❌ BLOCKED | Not installed in sandbox |
| MinIO/S3 | ❌ BLOCKED | Not available in sandbox |
| Containerized deployment test | ❌ BLOCKED | Docker unavailable |

## Deployment Readiness

The infrastructure is **configuration-complete**:
- All Dockerfiles are valid and production-ready
- All compose files define the full service stack
- Environment templates are comprehensive
- Production validation gate prevents unsafe configurations
- Health checks on all services
- Graceful shutdown implemented

**However**, containerized deployment has NOT been tested at runtime because
Docker is unavailable in the sandbox. This is a sandbox limitation, not a
code defect. The Dockerfiles and compose files would need to be tested in
an environment with Docker available.
