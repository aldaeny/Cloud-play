# PRODUCTION DEPLOYMENT

**Date:** 2026-12-11  
**Scope:** Production deployment readiness, infrastructure, Docker, CI/CD  

---

## Executive Summary

The application has a complete Docker Compose deployment configuration, CI/CD workflows, and deployment documentation. However, Docker, Redis, and MinIO are NOT available in the sandbox, so the production deployment could NOT be verified by actually running it. The staging deployment (embedded PostgreSQL + NestJS API) IS verified live.

**Production Deployment Score: 60%**

---

## Infrastructure Availability (Verified)

| Component | Available | Method |
|-----------|-----------|--------|
| Docker | ❌ NO | `docker --version` fails |
| Docker Compose | ❌ NO | `docker compose version` fails |
| Redis | ❌ NO | `redis-cli ping` fails |
| MinIO/S3 | ❌ NO | No S3 endpoint reachable |
| PostgreSQL | ✅ Embedded | embedded-postgres npm package (PostgreSQL 17) |
| FFmpeg | ✅ YES | v9.0.2 at /usr/local/bin/ffmpeg |
| Node.js | ✅ YES | v22.22.3 |
| HTTPS/TLS | ❌ NO | No reverse proxy, no certificates |

---

## Docker Configuration (Source Inspection — NOT Runtime Verified)

### compose.yml (`infra/docker/compose.yml`)
Complete production stack with:
- **PostgreSQL 16**: Health-checked, persistent volume
- **Redis 7**: AOF persistence, no-eviction policy, health-checked
- **MinIO**: Object storage with init container for bucket creation
- **API**: NestJS on port 3000, health-checked, depends on postgres/redis/minio
- **Worker-media**: FFmpeg transcoder, depends on postgres/redis/minio

### Health Checks
- PostgreSQL: `pg_isready`
- Redis: `redis-cli ping`
- MinIO: `mc ready local`
- API: HTTP GET `/health` (returns 200 if database connected)
- Worker: TCP connect to port 3004

### Dockerfiles
- `Dockerfile` (root): Monorepo web build (node:22-alpine)
- `apps/api/Dockerfile`: API service
- `apps/web/Dockerfile`: Frontend
- `apps/worker-media/Dockerfile`: Worker
- `infra/docker/Dockerfile.ingress`: Nginx ingress
- `infra/docker/Dockerfile.storage`: Storage proxy
- `infra/docker/Dockerfile.tools`: Utility tools

### Compose Variants
- `compose.yml`: Base production stack
- `compose.local.yml`: Local development additions
- `compose.prod.yml`: Production overrides
- `compose.selfhost.yml`: Self-hosted with mTLS ingress

**Status: IMPLEMENTED — not runtime verified (Docker unavailable)**

---

## Environment Configuration

### Required Environment Variables (from `.env.example`)

| Variable | Purpose | Staging Value |
|----------|---------|---------------|
| `DATABASE_URL` | PostgreSQL connection | `postgresql://cloudplay_staging:***@127.0.0.1:PORT/postgres` |
| `JWT_ACCESS_SECRET` | Access token signing | ≥32 chars, distinct |
| `JWT_REFRESH_SECRET` | Refresh token signing | ≥32 chars, distinct |
| `ADMIN_JWT_SECRET` | Admin token signing | ≥32 chars, distinct |
| `IPTV_STREAM_TOKEN_SECRET` | Stream token HMAC | ≥32 chars |
| `XTREAM_ENCRYPTION_KEY` | Credential encryption | 64-char hex (32 bytes) |
| `DEFAULT_TENANT_ID` | Default tenant UUID | Valid tenant UUID |
| `API_END_USER_AUTHORITY` | Auth mode | `legacy` or `supabase` |
| `REDIS_URL` | Redis connection | `redis://redis:6379` |
| `STORAGE_ENDPOINT` | S3/MinIO endpoint | `http://minio:9000` |
| `STORAGE_ACCESS_KEY` | S3 access key | Required |
| `STORAGE_SECRET_KEY` | S3 secret key | Required |
| `CORS_ORIGINS` | Allowed origins | Comma-separated URLs |
| `RATE_LIMIT_STORE` | Rate limit backend | `local` or `postgres` |

### Production Config Validation
`production-config.ts` validates on startup:
- All JWT secrets ≥32 chars, non-placeholder, distinct
- `DATABASE_URL` present with explicit `connection_limit` (1-50) and `pool_timeout` (1-30)
- `XTREAM_ENCRYPTION_KEY` is 64-char hex
- `DEFAULT_TENANT_ID` is valid non-zero UUID
- `API_END_USER_AUTHORITY` is `supabase` (for production)

---

## Database Migrations

### Migration Count: 22
All migrations applied successfully to staging PostgreSQL 17:

```
[staging] 22 migrations applied
[staging] RLS tables: 59/59, Total tables: 59, ExternalChannel FKs: 1/1
```

### Clean Database Verification
The staging script applies ALL migrations from a clean (empty) embedded PostgreSQL instance. This verifies the full migration chain works from zero state.

### Key Migrations
- `202611010001_initial`: Core schema (Tenant, AppUser, Title, MediaAsset, etc.)
- `20261110010000_backend_rls_default_deny`: RLS on all backend tables
- `202611110001_external_candidates`: External server/channel infrastructure
- `20261211000100_iptv_consumer_api`: IPTV consumer tables (IPTVAccount, IPTVConnection, etc.)
- `20261212000200_iptv_rls_enable`: RLS on IPTV consumer tables

---

## Staging Deployment (VERIFIED LIVE)

### Architecture
- Embedded PostgreSQL 17 (real database server)
- WASM Prisma query engine with driver adapter
- NestJS API with full production bootstrap (global prefix, validation, CORS, health)
- Bound to `0.0.0.0:3000`

### Verified Capabilities
| Check | Result |
|-------|--------|
| All 22 migrations applied | ✅ |
| RLS on 59 tables | ✅ |
| Tenant + IPTV account seeded | ✅ |
| 5 categories + 50 channels seeded | ✅ |
| Health endpoint | ✅ 200, database connected |
| Auth endpoints (register/login/refresh/logout) | ✅ All pass |
| Xtream API endpoints | ✅ All 8 pass |
| Multi-tenant isolation | ✅ 24/24 pass |
| Performance (10/25/50 concurrent) | ✅ 22/22 pass |
| Process RSS | 206 MB |

### Staging is NOT Production
- Uses embedded PostgreSQL (not a managed database)
- Uses WASM Prisma engine (not native — slower)
- No Redis (worker untested)
- No MinIO (object storage untested)
- No HTTPS/TLS
- No reverse proxy
- No Docker containerization

---

## CI/CD Workflows (Source Inspection)

### `.github/workflows/regression.yml`
- Runs on PR to main
- Jest tests with `DATABASE_URL` pointed at unused port
- Node 22, npm ci

### `.github/workflows/native-prisma.yml`
- Calls docker-runtime, regression, auth-recovery workflows
- Native PostgreSQL verification with matrix strategy

### `.github/workflows/docker-runtime.yml`
- Builds actual production Docker image
- Requires native Prisma engine (mandatory)
- Health check verification

### `.github/workflows/auth-recovery.yml`
- Isolated auth SMTP lifecycle testing
- Disposable PostgreSQL + SMTP capture

**Status: IMPLEMENTED — not runtime verified (GitHub Actions not executed in sandbox)**

---

## Deployment Guide

### Prerequisites
1. Docker + Docker Compose installed
2. PostgreSQL 16+ (or use compose service)
3. Redis 7+ (or use compose service)
4. MinIO or S3-compatible storage
5. FFmpeg + ffprobe installed
6. Node.js 22+

### Steps
1. Clone repository
2. Copy `.env.example` to `.env`, fill in all secrets
3. Run `docker compose -f infra/docker/compose.yml up -d`
4. Apply migrations: `npx prisma migrate deploy`
5. Seed default tenant
6. Verify health: `curl http://localhost:3000/health`
7. Configure reverse proxy with TLS

### Rollback Strategy
- Database migrations are forward-only (Prisma migrate)
- Application rollback: redeploy previous Docker image
- Database rollback: restore from backup (pg_dump)

### Backup
- PostgreSQL: `pg_dump` or managed backup
- MinIO: `mc mirror` to backup bucket
- Redis: AOF persistence + `redis-cli bgsave`

---

## Deployment Score Breakdown

| Component | Score | Notes |
|-----------|-------|-------|
| Docker configuration | 80% | Complete compose stack, not runtime verified |
| CI/CD workflows | 80% | 4 workflows defined, not executed |
| Migration chain | 100% | 22 migrations from clean DB verified |
| Health checks | 100% | All services have health checks, API verified live |
| Environment validation | 100% | Production config validator verified |
| Staging deployment | 100% | Live, all endpoints verified |
| Docker runtime | 0% | BLOCKED — Docker unavailable |
| Redis integration | 0% | BLOCKED — Redis unavailable |
| MinIO/S3 integration | 0% | BLOCKED — MinIO unavailable |
| HTTPS/TLS | 0% | BLOCKED — No reverse proxy |
| **Overall** | **60%** | |
