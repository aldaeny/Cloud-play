# Phase 7 — Operations Runbook (Phase J)

**Date:** 2026-12-11  
**Evidence category:** static source, real HTTP

## Executive Summary

Operational procedures for deploying, monitoring, and maintaining Cloud Play.
Health checks, graceful shutdown, database management, and incident response
procedures documented.

## Health Checks

### API Health Endpoint
```
GET /health → 200
{
  "status": "healthy",
  "database": "connected",
  "timestamp": "2026-12-11T...",
  "uptime": 746
}
```

- Returns 503 if database disconnected
- `PrismaService.checkConnection()` reconnects stale pool
- Docker healthcheck: `fetch('http://127.0.0.1:3000/health')` (30s interval)

### Database Health
- PostgreSQL: `pg_isready -U $POSTGRES_USER -d $POSTGRES_DB` (10s interval)
- Connection pool: `connection_limit` (1-50), `pool_timeout` (1-30s)

### Redis Health
- `redis-cli ping` (10s interval)
- Append-only file: `--appendonly yes --appendfsync everysec`
- Memory policy: `--maxmemory-policy noeviction`

### MinIO Health
- `mc ready local` (10s interval)
- Buckets: `cloudplay-video`, `cloudplay-images`, `cloudplay-subtitles`
- Anonymous access: `none` (private)

## Graceful Shutdown

### API Server
```
PrismaService.enableShutdownHooks(app):
1. SIGTERM/SIGINT received
2. HTTP_DRAIN_STARTED (track in-flight requests)
3. drainHttpServer() — wait for in-flight requests to complete
4. HTTP_DRAIN_COMPLETED
5. app.close() — NestJS lifecycle hooks
6. process.exit(0)
```

- HTTP drain prevents request truncation
- Database disconnect after drain
- Error handling: `HTTP_DRAIN_FAILED` logged (never URL/headers/tokens)

### Worker (Media Transcoding)
```
MediaProcessor.killActiveProcesses():
1. SIGTERM to each active FFmpeg process
2. Wait 2 seconds
3. SIGKILL if still alive
4. Clear active process set
```

- Concurrency gate prevents new transcodes during shutdown
- Active processes killed gracefully

## Database Operations

### Migrations
```bash
# Apply migrations
npx prisma migrate deploy

# Generate Prisma Client
npm run prisma:generate

# Create new migration
npx prisma migrate dev --name <description>
```

**Note:** `npx prisma` may resolve to v8 RC. Use `npm run prisma:generate` for offline generate.

### RLS Management
- RLS enabled on all 60 tables via migration `20261110010000_backend_rls_default_deny`
- Default-deny: browser roles have no policies
- API connections retain privileged access (not FORCE RLS)
- To verify: `SELECT relname, relrowsecurity FROM pg_class WHERE relrowsecurity = true AND relkind = 'r'`

### Backup
- PostgreSQL: `pg_dump` or continuous WAL archiving
- MinIO: `mc mirror` to backup destination
- Redis: AOF (appendonly) + RDB snapshots

## Monitoring

### External Monitor Service
- `ExternalMonitorService` — periodic health checks of IPTV sources
- Disabled by default (`EXTERNAL_MONITOR_SCHEDULER_ENABLED` must be `true`)
- CAS lease prevents concurrent checks (durable, crash-recoverable)
- Failed checks logged as `MONITOR_JOB_FAILED_OR_RATE_LIMITED`

### Audit Logging
- `AuditLog` — user actions (app-level)
- `ServerAuditLog` — server/source actions (admin-level)
- `ExternalFailoverEvent` — failover events
- All logs are tenant-scoped

### Rate Limiting Monitoring
- Rate limit hits return 429 with `Retry-After` header
- Local limiter: in-memory, per-instance (not distributed)
- Postgres limiter: shared, distributed (for multi-replica)
- Monitor: `quota:` prefix records in `ExternalGeoNonce` table

## Incident Response

### Database Outage
1. Health endpoint returns 503
2. `PrismaService.checkConnection()` attempts reconnect
3. If reconnect fails: API returns 503 on all requests
4. Recovery: database comes back → `checkConnection()` reconnects → 200

### IPTV Provider Outage
1. External monitor detects failure (`MONITOR_JOB_FAILED_OR_RATE_LIMITED`)
2. Stream proxy returns 404/503 for affected streams
3. Failover events logged in `ExternalFailoverEvent`
4. Operator can configure failover sources via admin dashboard

### Rate Limit Exhaustion
1. User receives 429 with `Retry-After` header
2. Rate limit window resets after 60 seconds
3. No data loss — requests are rejected, not queued

### High Load
1. Latency increases (visible in performance metrics)
2. Rate limiter prevents abuse (100/min general, 10/min auth)
3. HTTP drain on shutdown prevents request loss
4. Scale: add more API replicas behind load balancer

## Deployment

### Staging
```bash
node apps/api/scripts/staging-deploy.mjs
# Starts embedded PostgreSQL 17, applies migrations, seeds data, boots NestJS
```

### Production (Docker)
```bash
# Set up .env from .env.example
cp .env.example .env
# Edit .env with real values

# Deploy
docker compose -f infra/docker/compose.prod.yml up -d

# Verify
curl http://localhost:3000/health
```

### Production Validation Gate
Before the API opens a listening socket, `validateProductionConfig()` checks:
- JWT secrets: distinct, ≥32 chars, no placeholders
- DATABASE_URL: has `connection_limit` (1-50) and `pool_timeout` (1-30s)
- API_END_USER_AUTHORITY=supabase
- XTREAM_ENCRYPTION_KEY: 64-char hex
- DEFAULT_TENANT_ID: valid UUID

If any check fails, the process exits before listening.

## Configuration Management

### Environment Variables (Production-Critical)
| Variable | Requirement |
|----------|-------------|
| `DATABASE_URL` | PostgreSQL with `connection_limit` and `pool_timeout` |
| `JWT_ACCESS_SECRET` | ≥32 chars, distinct |
| `JWT_REFRESH_SECRET` | ≥32 chars, distinct |
| `ADMIN_JWT_SECRET` | ≥32 chars, distinct |
| `XTREAM_ENCRYPTION_KEY` | 64-char hex (32 bytes) |
| `DEFAULT_TENANT_ID` | Valid UUID (not all-zeros) |
| `API_END_USER_AUTHORITY` | `supabase` (production) |
| `IPTV_STREAM_TOKEN_SECRET` | ≥32 chars |
| `STORAGE_ACCESS_KEY` | MinIO/S3 access key |
| `STORAGE_SECRET_KEY` | MinIO/S3 secret key |

### Non-Critical (with defaults)
| Variable | Default |
|----------|---------|
| `FREE_ACCESS` | `true` |
| `RATE_LIMIT_STORE` | `local` |
| `MEDIA_WORKER_CONCURRENCY` | `2` |
| `TRANSCODE_PASSTHROUGH` | `false` |
| `CORS_ORIGINS` | localhost:3001,3002,3003 |
| `IPTV_STREAM_TOKEN_TTL_HOURS` | `4` |

## Conclusion

Operational procedures are well-defined:
- Health checks on all services
- Graceful shutdown with HTTP drain
- Database migration and RLS management
- Audit logging and monitoring
- Incident response procedures
- Production validation gate

The platform is operationally ready for deployment with proper infrastructure
(external PostgreSQL, Redis, MinIO, load balancer).
