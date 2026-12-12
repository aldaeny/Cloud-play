# Phase 11 — Deliverable 14: Production Release Checklist

> **Actionable checklist for achieving Gate A (Production Verified).**

**Date:** 2026-12-11

---

## Pre-Deployment Checklist

### Code Quality
- [x] TypeScript: 0 errors
- [x] ESLint: 0 errors
- [x] API build: Clean
- [x] npm audit: 0 vulnerabilities
- [x] Jest: 915/915 pass
- [x] Lockfile: npm ci compatible

### Security
- [x] Helmet: Applied + HTTP headers verified
- [x] JWT secrets: Production config enforces ≥32 chars, distinct, non-placeholder
- [x] RLS: 60/60 tables, default-deny
- [x] SQL injection: 0 vectors (all parameterized)
- [x] Command injection: 0 vectors (spawn/execFile)
- [x] XSS: 0 vectors (no dangerouslySetInnerHTML)
- [x] SSRF: Protected (4 URL validators)
- [x] Rate limiting: Local + shared (postgres)
- [x] CORS: Origin allowlist
- [x] Upload security: Content type whitelist, size limits, evidence scanning
- [x] Secret handling: No secrets in code/logs
- [x] Dependency audit: 0 vulnerabilities
- [x] Worker isolation: Non-root Docker, dev deps pruned

### Database
- [x] RLS: 60/60 tables enabled
- [x] Default-deny: 0 policies
- [x] Unique constraints: 99 (including providerRef, email, tokenHash)
- [x] FK constraints: 123 (safe cascades)
- [x] Indexes: 131
- [x] Migrations: 23, forward-only
- [x] Backup/restore: 16/16 tests pass
- [x] Concurrent duplicate insert: Rejected by unique constraint

### IPTV/Streaming
- [x] Xtream API: Auth + content discovery verified
- [x] Stream tokens: ≥32 char secret enforced, 403 on invalid
- [x] FFmpeg: spawn (safe), input validation, protocol disabled
- [x] Transcoding: 11/11 real FFmpeg tests pass
- [x] VOD pipeline: 6/6 tests pass
- [x] Tenant isolation: 24/24 tests pass
- [x] Entitlement: Multi-factor check (subscription + rights + devices + sessions)

### Infrastructure
- [x] Docker: Multi-stage, non-root, health checks
- [x] Compose: restart: unless-stopped on 5 services
- [x] CI: 4 workflows configured
- [x] Production config gate: Hard fail on misconfiguration
- [x] Health endpoint: /health verified
- [x] Graceful shutdown: API + worker

### Billing
- [x] Payment adapter interface: Clean, implementable
- [x] Fail-closed: No provider → 503
- [x] Webhook: Raw body preserved, signature required
- [x] Idempotency: Unique constraint verified (concurrent test)
- [x] Checkout: UUID validation
- [ ] Payment provider: NOT integrated (fail-closed by design)
- [ ] Event processing: NOT implemented (acknowledges receipt only)

---

## Deployment Verification Checklist

### Must Verify Before Gate A

- [ ] Deploy to staging with real PostgreSQL, Redis, MinIO
- [ ] Run CI pipeline (open PR to main)
- [ ] Verify Docker images build on GitHub Actions
- [ ] Browser playback test (Playwright + chromium)
  - [ ] HLS playback (hls.js)
  - [ ] DASH playback (dashjs)
  - [ ] Chromecast sender
- [ ] Configure external IPTV provider
  - [ ] Test real stream playback
  - [ ] Test EPG from real source
- [ ] MinIO/S3 VOD E2E
  - [ ] Upload via presigned URL
  - [ ] Transcode via worker
  - [ ] Playback transcoded renditions
- [ ] Implement payment provider (Stripe)
  - [ ] Create StripeAdapter implementing PaymentProvider
  - [ ] Test checkout flow
  - [ ] Test webhook event processing
  - [ ] Test subscription lifecycle
- [ ] Run full test suite in production environment
- [ ] Load test with production infrastructure
- [ ] Verify p95 < 200ms under production load

### Already Verified (No Action Needed)

- [x] Code quality (915/915 Jest)
- [x] Security (154 tests + HTTP headers)
- [x] Database (60/60 RLS, 99 unique constraints)
- [x] FFmpeg transcoding (11/11 real tests)
- [x] Tenant isolation (24/24)
- [x] Backup/restore (16/16)
- [x] Production config gate
- [x] Graceful shutdown
- [x] Webhook fail-closed behavior
- [x] Webhook unique constraint (concurrent test)

---

## Environment Configuration

### Required Secrets

```bash
# Generate with: openssl rand -hex 32
JWT_ACCESS_SECRET=<64-char-hex>
JWT_REFRESH_SECRET=<64-char-hex>  # MUST be distinct
ADMIN_JWT_SECRET=<64-char-hex>    # MUST be distinct
XTREAM_ENCRYPTION_KEY=<64-char-hex>
IPTV_STREAM_TOKEN_SECRET=<64-char-hex>
```

### Required Config

```bash
NODE_ENV=production
API_END_USER_AUTHORITY=supabase
DATABASE_URL=postgresql://user:pass@host:5432/db?connection_limit=20&pool_timeout=10&sslmode=require
DEFAULT_TENANT_ID=<valid-tenant-uuid>
CORS_ORIGINS=https://play.example.com,https://admin.example.com
RATE_LIMIT_STORE=postgres
```

### Production Config Gate

The server will REFUSE TO START if:
- JWT secrets < 32 chars
- JWT secrets not distinct
- JWT secrets contain placeholder words
- DATABASE_URL missing or wrong protocol
- connection_limit not 1-50
- pool_timeout not 1-30s
- XTREAM_ENCRYPTION_KEY not 64-char hex
- DEFAULT_TENANT_ID not valid UUID
- API_END_USER_AUTHORITY not "supabase"

---

## Post-Deployment

- [ ] Health check: `curl https://api.example.com/health` → `{"status":"healthy"}`
- [ ] Security headers: `curl -sI https://api.example.com/health` → Helmet headers present
- [ ] IPTV auth: `curl "https://api.example.com/player_api.php"` → 401
- [ ] Rate limiting: Verify 429 on excessive requests
- [ ] Monitoring: Configure alerts for health, errors, latency
- [ ] Backup: Schedule daily pg_dump
- [ ] Restore: Test restore procedure
- [ ] Logs: Configure log rotation, no secrets in logs

---

## Gate A Certification

**When ALL items above are checked:**

→ Score exceeds 90%
→ Gate A (Production Verified)
→ Commercially deployable

**Current status: Gate B (Conditional Production) — 85.20%**
**Outstanding: 6 environmental/feature items require real-environment verification**
