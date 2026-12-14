# PHASE 6 — PRODUCTION DEPLOYMENT

**Date:** 2026-12-12  
**Status:** Staging VERIFIED, Production BLOCKED

---

## Staging Deployment (VERIFIED LIVE)

| Component | Status | Detail |
|-----------|--------|--------|
| Embedded PostgreSQL 17 | ✅ LIVE | Real database, port dynamic |
| 23 migrations applied | ✅ | From clean DB |
| RLS on 60 tables | ✅ | Verified by query |
| NestJS API | ✅ LIVE | Port 3000, 0.0.0.0 |
| Health endpoint | ✅ | `/health` → 200, database connected |
| Auth endpoints | ✅ | 19/19 checks pass |
| Tenant isolation | ✅ | 24/24 checks pass |
| Password reset | ✅ | 12/12 checks pass |
| Performance | ✅ | 22/22 tests pass |
| Frontend | ✅ LIVE | Port 3001, serving HTML |
| Process RSS | 206 MB | |

---

## Production Docker Configuration (Source — NOT Runtime Verified)

### compose.yml Services
| Service | Status | Notes |
|---------|--------|-------|
| postgres:16-alpine | Source only | Health-checked, persistent volume |
| redis:7-alpine | Source only | AOF persistence, no-eviction |
| minio | Source only | Object storage with init container |
| API | ✅ Live (staging) | Health-checked, depends on pg/redis/minio |
| worker-media | Source only | Requires Redis + MinIO |

### Dockerfiles
- Root Dockerfile (web): `node:22-alpine`, monorepo build
- API Dockerfile: NestJS production build
- Web Dockerfile: Next.js production build
- Worker Dockerfile: Worker with FFmpeg
- Ingress Dockerfile: Nginx reverse proxy
- Storage Dockerfile: Storage proxy
- Tools Dockerfile: Utility container

### Compose Variants
- `compose.yml`: Base production
- `compose.local.yml`: Local development
- `compose.prod.yml`: Production overrides
- `compose.selfhost.yml`: Self-hosted with mTLS

---

## Migration Procedure (VERIFIED)

```bash
# From clean database:
node scripts/staging-deploy.mjs
# Result: 23 migrations applied, 60 tables, 60 RLS-enabled

# Production:
npx prisma migrate deploy
```

All 23 migrations apply cleanly from an empty database.

---

## Environment Configuration

### Startup Validation (`production-config.ts`)
Validates on bootstrap:
- JWT secrets: ≥32 chars, non-placeholder, distinct
- DATABASE_URL: explicit connection_limit (1-50) and pool_timeout (1-30)
- XTREAM_ENCRYPTION_KEY: 64-char hex
- DEFAULT_TENANT_ID: valid non-zero UUID
- API_END_USER_AUTHORITY: `supabase` for production
- Fails fast if critical config missing

### Required Environment Variables
| Variable | Required | Purpose |
|----------|----------|---------|
| `DATABASE_URL` | YES | PostgreSQL with connection limits |
| `JWT_ACCESS_SECRET` | YES | Access token signing |
| `JWT_REFRESH_SECRET` | YES | Refresh token signing |
| `ADMIN_JWT_SECRET` | YES | Admin token signing |
| `IPTV_STREAM_TOKEN_SECRET` | YES | Stream token HMAC |
| `XTREAM_ENCRYPTION_KEY` | YES | Credential encryption |
| `DEFAULT_TENANT_ID` | YES | Default tenant UUID |
| `API_END_USER_AUTHORITY` | YES | `legacy` or `supabase` |
| `REDIS_URL` | YES (worker) | Redis connection |
| `STORAGE_ENDPOINT` | YES (VOD) | S3/MinIO endpoint |
| `CORS_ORIGINS` | YES | Allowed origins |
| `RATE_LIMIT_STORE` | NO | `local` or `postgres` |

---

## Health Checks

| Service | Check | Verified |
|---------|-------|----------|
| API | `GET /health` → 200 | ✅ VERIFIED |
| PostgreSQL | `pg_isready` | Source only |
| Redis | `redis-cli ping` | Source only |
| MinIO | `mc ready local` | Source only |
| Worker | TCP connect 3004 | Source only |

---

## Rollback Strategy

| Component | Strategy |
|-----------|----------|
| Application | Redeploy previous Docker image |
| Database | Restore from `pg_dump` backup |
| Migrations | Forward-only; create reversal migration if needed |
| Redis | Restore from RDB/AOF backup |
| MinIO | Restore from `mc mirror` backup |

---

## Backup Procedures

### PostgreSQL
```bash
pg_dump -Fc -U $POSTGRES_USER $POSTGRES_DB > backup.dump
pg_restore -U $POSTGRES_USER -d $POSTGRES_DB < backup.dump
```

### Redis
```bash
redis-cli BGSAVE
cp /data/dump.rdb /backup/
```

### MinIO
```bash
mc mirror minio/cloudplay-video backup/cloudplay-video
```

---

## What's BLOCKED

| Requirement | Status | Blocker |
|-------------|--------|---------|
| Docker runtime | ❌ BLOCKED | Docker not installed |
| Redis runtime | ❌ BLOCKED | Redis not available |
| MinIO runtime | ❌ BLOCKED | MinIO not available |
| HTTPS/TLS | ❌ BLOCKED | No certificates |
| Reverse proxy | ❌ BLOCKED | No nginx/ingress |
| External deployment | ❌ BLOCKED | No production infrastructure |
| Code push | ❌ PENDING | Requires owner authorization |

---

## Deployment Readiness: 60%

Staging deployment fully verified. Docker configuration comprehensive but not runtime-tested. Production deployment requires Docker, Redis, MinIO, HTTPS, and owner authorization.
