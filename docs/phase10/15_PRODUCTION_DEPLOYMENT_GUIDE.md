# Phase 10 — Deliverable 15: Production Deployment Guide

> **Step-by-step guide for deploying Cloud Play to a production environment, including prerequisites, configuration, verification, and post-deployment validation.**

**Date:** 2026-12-11

---

## 1. Prerequisites

### 1.1 Infrastructure Requirements

| Component | Requirement | Purpose |
|-----------|-------------|---------|
| PostgreSQL 15+ | Dedicated instance with SSL | Primary database |
| Redis 7+ | Dedicated instance | BullMQ job queue |
| MinIO/S3 | S3-compatible object storage | Media storage |
| Node.js 22+ | Runtime for API + Worker | Application runtime |
| FFmpeg 7+ | With libx264/libvpx | Transcoding |
| Docker (optional) | For containerized deployment | Isolation |
| Load balancer | Nginx/Traefik/ALB | TLS termination, routing |
| Chromium (optional) | For E2E testing | Playwright |

### 1.2 Network Requirements

| Port | Service | Exposed |
|------|---------|---------|
| 443 | Load balancer (TLS) | External |
| 3000 | API | Internal |
| 3001 | Web | Internal |
| 3002 | Admin | Internal |
| 3004 | Worker | Internal |
| 5432 | PostgreSQL | Internal |
| 6379 | Redis | Internal |
| 9000 | MinIO | Internal |

### 1.3 DNS Requirements

| Record | Target | Purpose |
|--------|--------|---------|
| `play.example.com` | Load balancer | Web frontend |
| `api.example.com` | Load balancer | API |
| `admin.example.com` | Load balancer | Admin panel |
| `*.play.example.com` | Load balancer | Tenant subdomains (optional) |

---

## 2. Environment Configuration

### 2.1 Required Environment Variables

```bash
# ─── Application ───
NODE_ENV=production
API_END_USER_AUTHORITY=supabase

# ─── JWT Secrets (MUST be distinct, ≥32 chars, non-placeholder) ───
JWT_ACCESS_SECRET=<generate-64-char-random>
JWT_REFRESH_SECRET=<generate-64-char-random>
ADMIN_JWT_SECRET=<generate-64-char-random>
JWT_ACCESS_TTL=900

# ─── Database ───
DATABASE_URL=postgresql://user:pass@host:5432/db?connection_limit=20&pool_timeout=10&sslmode=require

# ─── Encryption ───
XTREAM_ENCRYPTION_KEY=<generate-64-char-hex>  # 32 bytes as hex

# ─── Tenant ───
DEFAULT_TENANT_ID=<valid-uuid-of-existing-tenant>

# ─── IPTV ───
IPTV_STREAM_TOKEN_SECRET=<generate-64-char-random>

# ─── CORS ───
CORS_ORIGINS=https://play.example.com,https://admin.example.com

# ─── Rate Limiting ───
RATE_LIMIT_STORE=postgres  # or 'local' for single-replica

# ─── Storage (MinIO/S3) ───
S3_ENDPOINT=https://minio.example.com
S3_BUCKET=cloudplay-media
S3_ACCESS_KEY=<access-key>
S3_SECRET_KEY=<secret-key>

# ─── Redis ───
REDIS_URL=redis://redis:6379

# ─── Payment Provider (when ready) ───
# PAYMENT_PROVIDER=stripe
# STRIPE_SECRET_KEY=<stripe-secret>
# STRIPE_WEBHOOK_SECRET=<webhook-secret>
```

### 2.2 Secret Generation

```bash
# JWT secrets (64 chars each, must be distinct)
openssl rand -hex 32  # → JWT_ACCESS_SECRET
openssl rand -hex 32  # → JWT_REFRESH_SECRET
openssl rand -hex 32  # → ADMIN_JWT_SECRET

# XTREAM_ENCRYPTION_KEY (64 hex chars = 32 bytes)
openssl rand -hex 32  # → XTREAM_ENCRYPTION_KEY

# IPTV_STREAM_TOKEN_SECRET
openssl rand -hex 32  # → IPTV_STREAM_TOKEN_SECRET
```

### 2.3 Production Config Validation

The `validateProductionConfig()` function will **refuse to start** if any of these are misconfigured:
- JWT secrets < 32 chars → ERROR
- JWT secrets not distinct → ERROR
- JWT secrets contain placeholder words → ERROR
- DATABASE_URL missing or wrong protocol → ERROR
- DATABASE_URL missing `connection_limit` (1-50) → ERROR
- DATABASE_URL missing `pool_timeout` (1-30) → ERROR
- XTREAM_ENCRYPTION_KEY not 64-char hex → ERROR
- DEFAULT_TENANT_ID not valid UUID → ERROR
- API_END_USER_AUTHORITY not `supabase` → ERROR

---

## 3. Database Setup

### 3.1 Create Database

```sql
CREATE DATABASE cloudplay_prod;
CREATE USER cloudplay WITH ENCRYPTED PASSWORD '<strong-password>';
GRANT ALL PRIVILEGES ON DATABASE cloudplay_prod TO cloudplay;
```

### 3.2 Apply Migrations

```bash
# Generate Prisma client
npm run prisma:generate --workspace aether-api

# Apply migrations
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
```

This applies all 23 forward-only migrations.

### 3.3 Create Default Tenant

```sql
INSERT INTO "Tenant" (id, name, created_at, updated_at)
VALUES ('<uuid>', 'Default Tenant', now(), now());
```

Set this UUID as `DEFAULT_TENANT_ID` in the environment.

### 3.4 Verify RLS

```sql
-- Verify RLS is enabled on all tables
SELECT relname, relrowsecurity
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relkind = 'r'
  AND relrowsecurity = true;
-- Should return 60 rows
```

---

## 4. Deployment Steps

### 4.1 Option A: Docker Compose

```bash
# 1. Clone repository
git clone https://github.com/aldaeny/Cloud-play.git
cd Cloud-play

# 2. Configure environment
cp .env.example .env.production
# Edit .env.production with real values (see §2)

# 3. Build and start
docker compose -f infra/docker/compose.prod.yml up -d

# 4. Apply migrations
docker compose exec api npx prisma migrate deploy

# 5. Verify health
curl https://api.example.com/health
# Expected: {"status":"healthy","database":"connected"}
```

### 4.2 Option B: Manual Deployment

```bash
# 1. Install dependencies
npm ci --legacy-peer-deps

# 2. Build API
npm run build --workspace aether-api

# 3. Build Web
npm run build --workspace web

# 4. Generate Prisma client
npm run prisma:generate --workspace aether-api

# 5. Apply migrations
npx prisma migrate deploy

# 6. Start API
NODE_ENV=production node apps/api/dist/main.js

# 7. Start Worker
NODE_ENV=production node apps/worker-media/dist/main.js

# 8. Start Web
npm run start --workspace web
```

### 4.3 Load Balancer Configuration

```nginx
# Nginx example
upstream api {
  server api-1:3000;
  server api-2:3000;
}

upstream web {
  server web-1:3001;
}

server {
  listen 443 ssl http2;
  server_name api.example.com;
  
  ssl_certificate /path/to/cert.pem;
  ssl_certificate_key /path/to/key.pem;
  
  location / {
    proxy_pass http://api;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

---

## 5. Post-Deployment Verification

### 5.1 Health Check

```bash
curl https://api.example.com/health
# Expected: {"status":"healthy","database":"connected"}
```

### 5.2 API Verification

```bash
# Auth endpoint
curl -X POST https://api.example.com/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"test"}'
# Expected: 401 (invalid credentials) or 200

# Plans endpoint (requires JWT)
curl https://api.example.com/api/billing/plans \
  -H "Authorization: Bearer <jwt>"
# Expected: 200 with plans array

# IPTV endpoint
curl "https://api.example.com/player_api.php?username=test&password=test"
# Expected: 401 (invalid) or 200 (valid)
```

### 5.3 Run Test Suite

```bash
# Set staging URL
export STAGING_URL=https://api.example.com

# Run certification tests
cd apps/api
node scripts/staging-auth-security.mjs
node scripts/staging-tenant-isolation.mjs
node scripts/phase8-billing-cert.mjs
node scripts/phase8-security-cert.mjs
```

### 5.4 Browser E2E (Gate A Requirement)

```bash
# Install Playwright
npx playwright install chromium

# Run browser-based playback tests
# (Create Playwright test specs for HLS/DASH playback)
```

---

## 6. Payment Provider Integration

### 6.1 Implement the Interface

Create a new file `apps/api/src/modules/billing/stripe.adapter.ts`:

```typescript
import { PaymentProvider } from './payment.adapter';

export class StripeAdapter implements PaymentProvider {
  async createCheckout(planId, customerId) {
    // Stripe checkout session creation
  }
  async verifyWebhook(rawBody, signature) {
    // Stripe signature verification
  }
  async cancelSubscription(subscriptionId) {
    // Stripe subscription cancellation
  }
  async refundPayment(paymentId) {
    // Stripe refund
  }
}
```

### 6.2 Register the Adapter

In `billing.module.ts`:
```typescript
{ provide: 'PAYMENT_PROVIDER', useClass: StripeAdapter }
```

### 6.3 Configure Webhooks

Set up a Stripe webhook endpoint pointing to:
```
POST https://api.example.com/api/billing/webhook
```

The endpoint already handles:
- ✅ Raw body preservation
- ✅ Signature verification
- ✅ Idempotency (providerRef unique constraint)
- ✅ Fail-closed (503 if misconfigured)

---

## 7. Monitoring

### 7.1 Health Monitoring

| Endpoint | Check | Alert |
|----------|-------|-------|
| `GET /health` | `status: healthy` | Alert if `unhealthy` |
| `GET /health` | `database: connected` | Alert if `disconnected` |
| Docker healthcheck | Container status | Alert if `unhealthy` |

### 7.2 Log Monitoring

Monitor for:
- `TRANSCODE_FAILED` — FFmpeg failures
- `TRANSCODE_CONCURRENCY_LIMIT` — Worker overload
- `RATE_LIMITED` — Rate limit hits
- `PAYMENT_PROVIDER_UNAVAILABLE` — Payment config issues
- `ServiceUnavailable` — Storage/DB issues

### 7.3 Metrics to Track

| Metric | Target | Alert |
|--------|--------|-------|
| API p95 latency | < 500ms | > 1000ms |
| Error rate | < 1% | > 5% |
| Worker queue depth | < 10 | > 50 |
| Database connections | < 50% of limit | > 80% |
| Disk usage (media) | < 80% | > 90% |

---

## 8. Scaling

### 8.1 Horizontal Scaling

| Service | Scale Method | Min Replicas |
|---------|-------------|--------------|
| API | Behind load balancer | 2 |
| Worker | Multiple instances | 2 (per `maxConcurrency`) |
| Web | Behind CDN | 2 |
| PostgreSQL | Read replicas | 1 primary |
| Redis | Cluster mode | 1 (scale as needed) |
| MinIO | Distributed mode | 4 (minimum for erasure coding) |

### 8.2 Connection Pool Sizing

```
connection_limit = (max_replicas × pool_per_replica)
Total ≤ PostgreSQL max_connections
```

Example: 4 API replicas × 10 connections = 40 (≤ 50 max enforced by config).

### 8.3 Rate Limiting at Scale

Set `RATE_LIMIT_STORE=postgres` for multi-replica deployments. The shared rate limiter uses PostgreSQL advisory locks for atomic cross-replica counting.

---

## 9. Rollback Procedure

### 9.1 Application Rollback

```bash
# Deploy previous image
docker compose -f infra/docker/compose.prod.yml up -d --no-deps api web admin worker-media

# Or with explicit version
docker compose -f infra/docker/compose.prod.yml up -d api:v1.0.0
```

### 9.2 Database Rollback

**CAUTION:** Database rollbacks are destructive. Always backup before rolling back.

```bash
# Backup current state
pg_dump $DATABASE_URL > backup_$(date +%s).sql

# Restore previous backup
psql $DATABASE_URL < previous_backup.sql
```

### 9.3 Blue-Green Deployment

For zero-downtime deployments:
1. Deploy new version to "green" environment
2. Run health checks on green
3. Switch load balancer to green
4. Keep "blue" running for quick rollback
5. After verification, decommission blue

---

## 10. Security Hardening Checklist

- [ ] Generate all JWT secrets (distinct, ≥32 chars)
- [ ] Generate XTREAM_ENCRYPTION_KEY (32-byte hex)
- [ ] Set `NODE_ENV=production`
- [ ] Set `API_END_USER_AUTHORITY=supabase`
- [ ] Configure `CORS_ORIGINS` with production domains
- [ ] Set `RATE_LIMIT_STORE=postgres` (multi-replica)
- [ ] Enable TLS on load balancer
- [ ] Configure HSTS on load balancer
- [ ] Set up firewall rules (only 443 exposed externally)
- [ ] Configure PostgreSQL SSL
- [ ] Set up MinIO/S3 with HTTPS
- [ ] Enable audit logging
- [ ] Configure monitoring alerts
- [ ] Set up log rotation
- [ ] Configure backup schedule (daily)
- [ ] Test restore procedure

---

## 11. Gate A Certification Checklist

To achieve Gate A (Production Certified), verify all of the following:

- [ ] All Phase 10 tests pass in production environment
- [ ] Browser playback verified (HLS + DASH)
- [ ] External IPTV provider streaming verified
- [ ] MinIO/S3 VOD upload→transcode→playback verified
- [ ] CI pipeline passes on GitHub Actions
- [ ] Payment provider integration tested (if payments enabled)
- [ ] Load test passes (p95 < 500ms under production load)
- [ ] Backup/restore tested in production
- [ ] Monitoring and alerting configured
- [ ] Security hardening checklist complete

**When all items are checked → Gate A (Production Certified).**

---

## Conclusion

This deployment guide provides everything needed to deploy Cloud Play to production. The system is architecturally ready with a production config hard gate, comprehensive security, and verified backup/restore. The deployment process is straightforward (Docker Compose or manual), and the post-deployment verification suite ensures the system is healthy before going live.

**The code is production-ready. Follow this guide to deploy and verify in a real environment to achieve Gate A certification.**
