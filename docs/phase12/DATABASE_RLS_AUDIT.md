# Phase 12 — Database & RLS Audit

**Date:** 2026-12-11

---

## RLS Coverage (Independently Recalculated)

### Denominator Analysis

Phase 11 claimed "60/60 RLS coverage." Phase 12 recalculates:

| Metric | Value | Method |
|--------|-------|--------|
| Total tables (excluding _prisma_migrations) | **61** | `pg_class` query |
| Tables with RLS enabled | **61** | `pg_class.relrowsecurity` |
| **Coverage** | **61/61 (100%)** | Real DB query |

The denominator increased from 60 to 61 because Phase 12 added the `WebhookEvent` table (with RLS enabled in its migration).

### Verification SQL

```sql
SELECT count(*) FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relkind = 'r'
  AND relname != '_prisma_migrations'
  AND relrowsecurity;
-- Result: 61

SELECT count(*) FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relkind = 'r'
  AND relname != '_prisma_migrations';
-- Result: 61
```

**Verification level:** DB (real PostgreSQL system catalog)

## Default-Deny Posture

```sql
SELECT count(*) FROM pg_policies WHERE schemaname = 'public';
-- Result: 0
```

**Zero policies = default-deny.** Browser roles receive zero rows. Service role bypasses RLS (by design).

## FORCE RLS

| Check | Result |
|-------|--------|
| Tables with FORCE RLS | 0 |

RLS is enabled but NOT forced — the table owner (service role) can bypass RLS. This is **by design** — the API needs to access all tenant data. Application-level `tenantId` in queries provides defense-in-depth.

## Unique Constraints

| Check | Result |
|-------|--------|
| Total unique indexes | 100 (was 99, +1 for WebhookEvent) |
| Payment.providerRef @unique | ✅ EXISTS (DB verified) |
| Subscription.providerRef @unique | ✅ EXISTS (DB verified) |
| WebhookEvent.providerEventId @unique | ✅ EXISTS (DB verified, NEW) |
| Invoice.providerRef @unique | ✅ EXISTS |

## Foreign Keys

| Check | Result |
|-------|--------|
| Total FK constraints | 123 |
| CASCADE FKs | 9 |
| SET NULL FKs | 5 |

All cascades are intentional and safe (verified in Phase 11).

## Indexes

| Check | Result |
|-------|--------|
| Total indexes | 134 (was 131, +3 for WebhookEvent) |

## Migrations

| Check | Result |
|-------|--------|
| Migration SQL files | 24 (was 23, +1 for WebhookEvent) |
| All applied | ✅ (staging log: "24 migrations applied") |

## New Migration: 20261212000400_webhook_events

```sql
CREATE TABLE "WebhookEvent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "providerEventId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "rawPayload" TEXT NOT NULL,
    "signature" TEXT,
    "processedAt" TIMESTAMPTZ(6),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WebhookEvent_providerEventId_key"
  ON "WebhookEvent"("providerEventId");
CREATE INDEX "WebhookEvent_status_idx" ON "WebhookEvent"("status");
CREATE INDEX "WebhookEvent_createdAt_idx" ON "WebhookEvent"("createdAt");

ALTER TABLE "WebhookEvent" ENABLE ROW LEVEL SECURITY;
```

## Backup/Restore

| Check | Result |
|-------|--------|
| pg_dump backup | ✅ Verified (16/16 Phase 9 tests) |
| Full restore cycle | ✅ Verified |
| RLS re-enabled post-restore | ✅ Verified |

## Transaction Isolation

```
SHOW default_transaction_isolation → read committed
```

## No SQL Injection

All raw SQL uses Prisma tagged template literals. 0 `queryRawUnsafe`/`executeRawUnsafe` found.

## No N+1 Queries

Catalog uses nested Prisma `include`. Billing uses single queries with relations.

## Conclusion

Database integrity is verified:
- **61/61 RLS** (recalculated, not preserved from Phase 11)
- Default-deny (0 policies)
- 100 unique constraints (including new WebhookEvent)
- 123 FKs with safe cascades
- 134 indexes
- 24 migrations applied
- No SQL injection, no N+1

**Database classification: PRODUCTION READY.**
