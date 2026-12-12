# Phase 9 — Infrastructure Certification (Phase G)

**Date:** 2026-12-12  
**Evidence category:** static source

## Executive Summary

Infrastructure configurations improved in Phase 9: Dockerfile hardening
(multi-stage, non-root, healthchecks), restart policies in compose.prod.yml.
Docker, Redis, and MinIO remain unavailable in sandbox for runtime testing.
CI workflows verified (4 files — Phase 8 incorrectly reported as missing).

## Dockerfile Improvements (Phase 9)

### Worker Dockerfile — FIXED (was running as root)
- ✅ Multi-stage build (builder + runtime)
- ✅ Non-root execution (`USER node`)
- ✅ ffmpeg + openssl in runtime image
- ✅ Pruned dev dependencies
- ✅ Proper file ownership (`--chown=node:node`)

### Web Dockerfile — IMPROVED
- ✅ Multi-stage build
- ✅ Non-root execution (`USER node`)
- ✅ Healthcheck added (`fetch('http://127.0.0.1:3001/')`)
- ✅ Pruned dev dependencies

### Admin Dockerfile — IMPROVED
- ✅ Multi-stage build
- ✅ Non-root execution (`USER node`)
- ✅ Healthcheck added (`fetch('http://127.0.0.1:3002/')`)
- ✅ Pruned dev dependencies

### API Dockerfile — Already Good (from Phase 7)
- ✅ Multi-stage build
- ✅ Non-root execution (`USER node`)
- ✅ Healthcheck (`/health`)
- ✅ Prisma native engine verification

## Docker Compose Improvements (Phase 9)

### compose.prod.yml — Restart Policies Added
- ✅ `postgres: restart: unless-stopped`
- ✅ `redis: restart: unless-stopped`
- ✅ `minio: restart: unless-stopped`
- ✅ `api: restart: unless-stopped`
- ✅ `worker-media: restart: unless-stopped`

## Dockerfile Matrix (All 5)

| Image | Multi-stage | Non-root | Healthcheck | Status |
|-------|-------------|----------|-------------|--------|
| API | ✅ | ✅ | ✅ | Complete |
| Web | ✅ | ✅ | ✅ (Phase 9) | Complete |
| Admin | ✅ | ✅ | ✅ (Phase 9) | Complete |
| Worker | ✅ | ✅ (Phase 9) | ❌ | Improved |
| Ingress | ❌ | ❌ | ❌ | Static only |

## CI/CD Workflows (4 files — Verified)

### regression.yml
- npm ci, tsc, lint, jest, build, audit
- Triggers: workflow_call, workflow_dispatch

### docker-runtime.yml
- Production Docker image build (native Prisma)
- Container health check
- Triggers: workflow_call, workflow_dispatch

### auth-recovery.yml
- Disposable Auth PostgreSQL + SMTP capture
- Full auth lifecycle testing
- Triggers: workflow_call, workflow_dispatch

### native-prisma.yml (Orchestrator)
- Calls all three workflows above
- Native PostgreSQL matrix testing
- Triggers: pull_request to main, workflow_dispatch

## Configuration Separation

| Config | Environment | Purpose |
|--------|-------------|---------|
| `.env.example` | Template | All variables documented |
| `compose.yml` | Development | Full stack |
| `compose.local.yml` | Local dev | Development overrides |
| `compose.prod.yml` | Production | Restart policies, healthchecks |
| `compose.selfhost.yml` | Self-hosted | Customer-owned resources |
| `compose.ingress.yml` | Ingress | NGINX proxy |

## Production Validation Gate

`validateProductionConfig()` runs before listening socket opens:
- ✅ JWT secrets: distinct, ≥32 chars, no placeholders
- ✅ DATABASE_URL: PostgreSQL with connection_limit (1-50) + pool_timeout (1-30s)
- ✅ API_END_USER_AUTHORITY=supabase required
- ✅ XTREAM_ENCRYPTION_KEY: 64-char hex
- ✅ DEFAULT_TENANT_ID: valid UUID

## Health Checks

| Service | Check | Interval |
|---------|-------|----------|
| API | `GET /health` → 200 | 30s |
| Web | `GET /` → 200 | 30s |
| Admin | `GET /` → 200 | 30s |
| PostgreSQL | `pg_isready` | 10s |
| Redis | `redis-cli ping` | 10s |
| MinIO | `mc ready local` | 10s |

## Graceful Shutdown

| Service | Method |
|---------|--------|
| API | HTTP drain (track in-flight) → app.close() → exit |
| Worker | Kill FFmpeg processes → SIGTERM → SIGKILL after 2s |

## Persistent Volumes
- `postgres_data` ✅
- `redis_data` ✅
- `minio_data` ✅

## Runtime Verification

| Component | Status | Reason |
|-----------|--------|--------|
| Docker build | ❌ BLOCKED | Docker not installed |
| Container startup | ❌ BLOCKED | Docker not installed |
| Redis runtime | ❌ BLOCKED | Redis not installed |
| MinIO runtime | ❌ BLOCKED | MinIO not installed |
| CI execution | ❌ BLOCKED | No GitHub Actions runner in sandbox |

## Conclusion

Infrastructure is configuration-complete with Phase 9 improvements (Dockerfile
hardening, restart policies). CI workflows exist and are well-structured. All
runtime testing is BLOCKED by sandbox limitations (no Docker, Redis, MinIO).
The configurations would need to be tested in a CI environment with Docker.
