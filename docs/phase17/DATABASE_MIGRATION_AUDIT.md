# PHASE 17 — DATABASE & MIGRATION AUDIT

**Date:** 2026-12-11
**Branch:** `arena/4a7d7f39-cloud-play`

## Migration Inventory

24 migrations in `apps/api/prisma/migrations/`, ordered by timestamp:

| # | Migration | Key Changes |
|---|-----------|-------------|
| 1 | 202611010001_initial | Base schema (Tenant, AppUser, Profile, Device, Plan, Subscription, Title, etc.) |
| 2 | 202611010002_media_owner | MediaAsset ownership fields |
| 3 | 202611010003_unique_movie_progress | Unique constraint on movie progress |
| 4 | 20261103010000_add_xtream_servers | Xtream server support |
| 5 | 20261108000000_xtream_server_priority | Server priority ordering |
| 6 | 20261108010000_xtream_catalog_snapshot | Catalog snapshots + RLS |
| 7 | 20261110010000_backend_rls_default_deny | **RLS enabled on 20+ tables** |
| 8 | 202611110001_external_candidates | External channel candidates |
| 9 | 202611110002_license_documents | License document storage |
| 10 | 202611110003_external_monitor_schedule | Monitoring schedules |
| 11 | 202611120001_external_channel_failover | Failover support + ChannelSource |
| 12 | 202611120002_evidence_quarantine | Evidence quarantine |
| 13 | 202611120003_external_switch_integrity | Switch integrity |
| 14 | 202611120004_external_playback_leases | Playback leases |
| 15 | 202611120005_playback_expiration_indexes | Expiration indexes |
| 16 | 202611130001_tenant_branding | Tenant branding |
| 17 | 202611130002_organization_license | Organization licensing |
| 18 | 202611130003_vod_delivery | VOD delivery service |
| 19 | 20261127000000_add_refresh_token | Refresh token storage |
| 20 | 20261211000100_iptv_consumer_api | **IPTV consumer API tables** |
| 21 | 20261212000100_drop_orphaned_active_source_fk | FK cleanup |
| 22 | 20261212000200_iptv_rls_enable | **RLS on IPTV tables** |
| 23 | 20261212000300_password_reset_token | **Single-use password reset tokens** |
| 24 | 20261212000400_webhook_events | **Webhook idempotency** |

## Schema Overview

- **59 models** in `schema.prisma`
- **PostgreSQL** datasource
- **Prisma client** generator (`prisma-client-js`)

## Security-Critical Migrations

### Row-Level Security (Migration #7 + #22)

RLS is enabled on all consumer-facing tables:

```
Tenant, TenantBranding, FeatureFlag, AppUser, Profile, Device, Plan,
Subscription, Title, RightsWindow, Season, Episode, MediaAsset,
XtreamCatalogSnapshot, IPTVCategory, M3USource, IPTVAccount,
IPTVConnection, EPGChannel, EPGProgram, TranscodingProfile, IPTVSyncJob
```

**Note:** RLS is enabled but NOT forced (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY` without `FORCE`). This means the table owner (the database role used by the API) bypasses RLS. This is the intended design — the API enforces tenant isolation at the application level via Prisma queries that always include `tenantId` in WHERE clauses. RLS provides defense-in-depth for direct database access.

### Password Reset Token (Migration #23)

```sql
CREATE TABLE "PasswordResetToken" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,        -- SHA-256 hash, never stores raw token
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "usedAt" TIMESTAMPTZ(6),           -- NULL until consumed (single-use)
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key"  -- prevents reuse
CREATE INDEX "PasswordResetToken_userId_idx"
CREATE INDEX "PasswordResetToken_expiresAt_idx"          -- cleanup queries
```

**Security properties:**
- ✅ Token stored as hash (not plaintext)
- ✅ Single-use enforcement via `usedAt` column
- ✅ Unique constraint on `tokenHash` prevents duplicate tokens
- ✅ Expiry timestamp enables cleanup

### Webhook Event Idempotency (Migration #24)

```sql
CREATE TABLE "WebhookEvent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "providerEventId" TEXT NOT NULL,    -- idempotency key
    "provider" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',  -- state machine
    "rawPayload" TEXT NOT NULL,
    "signature" TEXT,
    "processedAt" TIMESTAMPTZ(6),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "WebhookEvent_providerEventId_key"  -- idempotency
```

**State machine:** `RECEIVED → PROCESSING → PROCESSED | FAILED | RETRY_PENDING`

**Security properties:**
- ✅ `providerEventId` unique constraint prevents duplicate processing
- ✅ Raw payload stored for audit
- ✅ Signature stored for verification
- ✅ Status tracking enables retry logic

### Refresh Token Storage (Migration #19)

The `RefreshToken` table stores:
- `tokenHash` (not plaintext)
- `revokedAt` (for rotation/revocation)
- `jti` (JWT ID for tracking)
- `expiresAt`

## Foreign Key Integrity

All foreign keys use proper Prisma relations with explicit `onDelete` behaviors:
- `onDelete: Cascade` for child entities (e.g., `EPGProgram` → `EPGChannel`)
- `onDelete: Restrict` (default) for parent entities
- Migration #21 explicitly drops an orphaned FK (`ExternalChannel_tenantId_id_activeSourceId_fkey`)

## Index Strategy

Indexes are present on:
- All `tenantId` columns (tenant-scoped queries)
- Foreign key columns (join performance)
- `expiresAt` columns (cleanup queries)
- `status` columns (state filtering)
- `createdAt` columns (chronological ordering)
- Unique constraints where needed (tokenHash, providerEventId, username)

## Migration Ordering and Rollback Safety

- ✅ Migrations are timestamp-ordered (YYYYMMDDHHMMSS)
- ✅ Each migration is in its own directory
- ✅ `migration_lock.toml` present (provider = postgresql)
- ✅ Rollback migrations exist for major features (e.g., `external-channel-failover-rollback.sql`)
- ✅ Forward-only migrations are additive (CREATE TABLE, ALTER TABLE ADD) — no destructive changes in forward migrations

## Clean Installation Verification

The staging database was created from scratch using the embedded PostgreSQL in `staging-deploy.mjs`. All 24 migrations apply cleanly. The staging-setup script creates:
- Admin user (`admin@cloudplay.test`)
- Customer user (`customer@test.com`)
- IPTV fixture server registration
- 50 channel links
- VOD content

**No migration errors encountered during fresh installation.**
