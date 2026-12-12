# Phase 12 — Release Checklist

**Date:** 2026-12-11

---

## Pre-Deployment

### Code Quality
- [x] TSC: 0 errors
- [x] ESLint: 0 errors
- [x] API build: Clean
- [x] Jest: 915/915 pass
- [x] Lockfile: npm ci compatible

### Security
- [x] Helmet: Applied + HTTP headers verified (both main.ts and staging)
- [x] JWT: Production config enforces ≥32 chars, distinct, non-placeholder
- [x] RLS: 61/61 tables, default-deny
- [x] SQL injection: 0 vectors
- [x] Command injection: 0 vectors
- [x] XSS: 0 vectors
- [x] SSRF: Protected
- [x] Rate limiting: Local + shared
- [x] npm audit: 0 critical, 0 high

### Database
- [x] RLS: 61/61 tables
- [x] Unique constraints: 100 (including WebhookEvent)
- [x] FK constraints: 123
- [x] Indexes: 134
- [x] Migrations: 24
- [x] Backup/restore: 16/16 tests

### Webhook Pipeline (NEW in Phase 12)
- [x] WebhookEvent table: Created with RLS
- [x] Event persistence: RECEIVED state
- [x] Signature verification: Fail-closed (503)
- [x] Idempotency: providerEventId @unique
- [x] Transactional processing: $transaction
- [x] Event state machine: RECEIVED → PROCESSING → PROCESSED/FAILED
- [x] 8 event type handlers: Implemented
- [x] Concurrent delivery: Verified (1 record)
- [x] No duplicate subscription: providerRef @unique
- [x] No duplicate payment: providerRef @unique
- [x] Multi-provider header: stripe-signature + x-signature
- [ ] Real payment provider: NOT CONFIGURED (BLOCKED)

### IPTV/Streaming
- [x] Xtream API: Verified
- [x] FFmpeg: Safe (spawn, validation, protocol disabled)
- [x] Transcoding: 11/11 tests
- [x] Tenant isolation: 24/24
- [ ] External IPTV provider: NOT TESTED (BLOCKED)
- [ ] Browser playback: NOT TESTED (BLOCKED)

### Infrastructure
- [x] Docker: Multi-stage, non-root, healthchecks
- [x] Compose: restart policies
- [x] CI: 4 workflows
- [x] Production config gate
- [x] Health endpoint
- [x] Graceful shutdown
- [ ] Docker build: NOT TESTED (BLOCKED)
- [ ] CI execution: NOT TESTED (BLOCKED)

## Deployment Verification (Gate A Requirements)

- [ ] Deploy to staging with real PostgreSQL, Redis, MinIO
- [ ] Run CI pipeline (open PR to main)
- [ ] Browser playback test (Playwright)
- [ ] Configure external IPTV provider
- [ ] MinIO/S3 VOD E2E
- [ ] Implement payment provider (Stripe)
- [ ] Test real webhook event processing
- [ ] Load test with production infrastructure

## Current Status

**Grade B — Conditional Production (85.60%)**
**Outstanding P0: 0**
**Outstanding P1: 0**
**Blocked: 6 environmental items**
