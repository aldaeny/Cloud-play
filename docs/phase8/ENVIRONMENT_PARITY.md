# Phase 8 — Environment Parity (Phase B)

**Date:** 2026-12-12  
**Evidence category:** static source, real HTTP

## Executive Summary

Staging and production environments share the same codebase, build pipeline, and configuration validation gate. The key differences are infrastructure (embedded vs external PostgreSQL/Redis/MinIO) and rate limiting limits (test vs production). All production safety gates are verified in source.

## Environment Matrix

| Component | Staging | Production | Match |
|-----------|---------|------------|-------|
| Node.js | v22.22.3 | v22 (Dockerfile: `node:22-bookworm-slim`) | ✅ |
| Package manager | npm 10.9.8 | npm ci (lockfile) | ✅ |
| Database | Embedded PostgreSQL 17 | PostgreSQL 16 (compose.yml) | ⚠️ Version |
| Prisma migrations | 24 applied | Same migration files | ✅ |
| Redis | Not available | Redis 7-alpine (compose) | ❌ Untested |
| FFmpeg | n9.0.2 | Installed in worker Dockerfile | ✅ |
| Storage | Not available | MinIO (compose) | ❌ Untested |
| Rate limiter | 50K/min general, 1K/min auth | 100/min general, 10/min auth | ⚠️ Test config |
| CORS | localhost:3001,3002,3003 | Configurable via CORS_ORIGINS | ✅ |
| JWT secrets | Staging secrets (hardcoded in script) | Operator-provided (validated) | ✅ |
| Auth authority | legacy | supabase (production gate) | ⚠️ Staging uses legacy |

## Production Configuration Validation Gate

`apps/api/src/common/production-config.ts` — runs before listening socket opens:

| Check | Requirement | Status |
|-------|-------------|--------|
| NODE_ENV | Must be `production` | ✅ |
| JWT secrets | 3 distinct secrets, ≥32 chars, no placeholders | ✅ |
| DATABASE_URL | PostgreSQL with `connection_limit` (1-50) + `pool_timeout` (1-30s) | ✅ |
| API_END_USER_AUTHORITY | Must be `supabase` | ✅ |
| XTREAM_ENCRYPTION_KEY | 64-char hex (32 bytes) | ✅ |
| DEFAULT_TENANT_ID | Valid UUID, not all-zeros | ✅ |

## Cookie Security

- `cookieParser()` installed but **tokens returned in JSON body, not cookies**
- JwtAuthGuard checks `Authorization: Bearer` header first, cookie as fallback
- No `httpOnly`, `secure`, or `sameSite` cookie attributes set (because tokens are in JSON body)
- **Recommendation:** If cookie-based auth is added, use `httpOnly: true, secure: true, sameSite: 'strict'`

## CORS Configuration

```typescript
app.enableCors({
  origin: process.env.CORS_ORIGINS?.split(',') || ['http://localhost:3001', ...],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
});
```

- Origin: configurable via env, defaults to localhost dev origins
- Credentials: true (needed for cookie auth if used)
- No wildcard origin in production (explicit list)

## JWT Configuration

| Property | Value |
|----------|-------|
| Algorithm | HS256 |
| Access TTL | 900s (15 min) |
| Refresh TTL | 604800s (7 days) |
| Secret separation | JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, ADMIN_JWT_SECRET |
| jti | crypto.randomUUID() on every sign |
| sub validation | UUID format regex |
| tenantId | Verified against DB (defense-in-depth, Phase 8 fix) |

## Rate Limiting

### Production (`main.ts`)
- General: 100 req/min per IP
- Sensitive auth: 10 req/min per IP (login, register, refresh, admin login)
- Store: local (per-instance) or postgres (shared)

### Staging (`staging-deploy.mjs`)
- General: 50,000 req/min
- Auth: 1,000 req/min
- Allows test suites to exercise full auth flow without exhausting budget

### Regex Fix (Phase 7)
- Sensitive auth regex now matches `^(?:\/api)?\/auth\/...` — correctly identifies `/api/auth/login` as sensitive

## Health Checks

### API `/health`
```json
{ "status": "healthy", "database": "connected", "timestamp": "...", "uptime": N }
```
- Returns 503 if database disconnected
- Prisma reconnect on stale pool

### Docker Health Checks
- API: HTTP fetch to `/health` (30s interval, 5s timeout, 3 retries)
- PostgreSQL: `pg_isready` (10s)
- Redis: `redis-cli ping` (10s)
- MinIO: `mc ready local` (10s)

## Logging

- NestJS Logger (console-based)
- Fixed event names only (no URLs, headers, tokens in logs)
- Staging logs truncated reset tokens (never in production)
- HTTP drain events: `HTTP_DRAIN_STARTED`, `HTTP_DRAIN_COMPLETED`, `HTTP_DRAIN_FAILED`

## Background Workers

- `ExternalMonitorService`: periodic IPTV source health checks
  - Disabled by default (`EXTERNAL_MONITOR_SCHEDULER_ENABLED !== 'true'`)
  - CAS lease prevents concurrent checks
  - Failed checks logged as `MONITOR_JOB_FAILED_OR_RATE_LIMITED`

## Staging/Production Mismatches

| Mismatch | Impact | Risk |
|----------|--------|------|
| PostgreSQL 17 (staging) vs 16 (compose) | Minor — both support RLS, advisory locks | Low |
| Auth authority: legacy (staging) vs supabase (prod) | Staging can't test Supabase auth flow | Medium |
| Rate limits: 50K/1K (staging) vs 100/10 (prod) | Staging doesn't test rate limit exhaustion at production thresholds | Low |
| Redis unavailable in staging | Worker queues, distributed rate limiting untested | Medium |
| MinIO unavailable in staging | Object storage, VOD delivery untested | Medium |

## Conclusion

Environment parity is good for code/config but limited for infrastructure testing.
The production validation gate prevents unsafe configurations. The main gaps are
infrastructure availability (Redis, MinIO) which cannot be tested in the sandbox.
