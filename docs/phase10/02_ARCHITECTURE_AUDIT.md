# Phase 10 — Deliverable 02: Architecture Audit

> **Deep inspection of the Cloud Play system architecture — module boundaries, data flow, dependency graph, and design integrity.**

**Date:** 2026-12-11
**Inspection method:** Source code analysis of all modules, controllers, services, and the Prisma schema.

---

## 1. System Topology

```
                    ┌──────────────┐
                    │   Browser    │
                    │  (Next.js)   │
                    └──────┬───────┘
                           │ HTTPS (relative URLs)
                    ┌──────▼───────┐
                    │  API (Nest)  │  ← Helmet, rate limit, CORS, ValidationPipe
                    │  Port 3000   │
                    └──┬──┬──┬──┬──┘
                       │  │  │  │
          ┌────────────┘  │  │  └──────────────┐
          │               │  │                 │
     ┌────▼───┐    ┌──────▼┐ │          ┌──────▼──────┐
     │PostgreSQL│   │Supabase│ │         │  MinIO/S3   │
     │  (RLS)  │    │  Auth  │ │         │ (presigned) │
     └─────────┘    └────────┘ │          └─────────────┘
                               │
                    ┌──────────▼──────────┐
                    │   Worker-Media      │
                    │   (BullMQ + FFmpeg) │
                    │   Port 3004         │
                    └─────────────────────┘
```

**Verification level:** Source (architecture review)

---

## 2. Module Inventory (API)

| Module | Responsibility | Controllers | Services |
|--------|---------------|-------------|----------|
| AppModule | Root composition | — | — |
| Catalog | Channel/title browsing | — | CatalogService |
| Identity | Auth, JWT, Supabase hybrid | IdentityController | IdentityService |
| Profiles | User watch profiles | ProfilesController | ProfilesService |
| Rights | Entitlement/rights management | — | RightsService |
| Playback | Manifests, HLS/DASH | PlaybackController | PlaybackService |
| IPTV | Xtream consumer API, stream tokens | IPTVController | IPTVService |
| Billing | Subscriptions, payments, webhooks | BillingController | BillingService, PaymentAdapter |
| Media | Upload presign, confirm | MediaController | MediaService |
| Admin | External servers, channels, evidence | ExternalServersController | ExternalServersService, ExternalChannelsService, ExternalMonitorService |
| Entitlement | Subscription+rights+device checks | — | EntitlementService |
| Support | Support tickets | — | SupportService |

**Verification level:** Source (module + controller + service enumeration)

---

## 3. Data Flow Patterns

### 3.1 Authentication Flow (Hybrid Supabase + JWT)

```
Browser → POST /api/auth/login
  → IdentityService.login()
    → Supabase Auth (identity source of truth)
    → On success: issue JWT (access + refresh)
    → Store RefreshToken in PostgreSQL (hashed, RLS-protected)
  → Return { accessToken, refreshToken } in HttpOnly cookie
```

- Access JWT TTL: 900s (15 min, configurable via `JWT_ACCESS_TTL`)
- Refresh token: stored hashed (`tokenHash` field, `@unique`)
- Defense-in-depth: `JwtAuthGuard` validates tenantId claim matches request context

**Verification level:** Source + integration (auth security tests 19/19 pass)

### 3.2 IPTV Consumer API Flow (Xtream-compatible)

```
IPTV client → GET /player_api.php?username=X&password=Y
  → IPTVController (NO JWT — uses IPTV credential auth)
  → Validate credentials against IPTVAccount table
  → Return user_info, server_info, live categories, streams, EPG
```

- Credentials validated via `IPTVAccount` table (tenant-scoped)
- Stream tokens signed with `IPTV_STREAM_TOKEN_SECRET` (≥32 chars enforced)
- `/iptv/stream/:id` validates token + entitlement before proxying

**Verification level:** Source + integration (IPTV DB tests 7/7, streaming 30 pass)

### 3.3 VOD Transcoding Flow

```
Admin → POST /api/media/upload-url (presigned URL)
Admin → PUT to MinIO/S3 (direct upload)
Admin → POST /api/media/confirm (object exists check)
  → Worker picks up job via BullMQ
  → Worker downloads source from S3
  → FFmpeg transcode (spawn, NOT shell)
  → Upload renditions to S3
  → Update MediaAsset + TranscodeJob status
```

- FFmpeg invoked via `child_process.spawn` (no shell injection)
- Input validated: absolute path, .mp4/.mov only, network protocols disabled
- Concurrency gate: `maxConcurrency` (default 2, configurable)
- Error handling: marks job FAILED, logs error

**Verification level:** Source + integration (FFmpeg 11/11, VOD 6/6, Worker 6/6 pass)

### 3.4 Payment Webhook Flow

```
Provider → POST /api/billing/webhook (raw body + signature)
  → BillingController preserves raw body (verify callback)
  → BillingService.handleWebhook()
    → verifyWebhook(rawBody, signature) via PaymentAdapter
    → If no provider configured → 503 ServiceUnavailable (fail-closed)
    → If signature invalid → 400 BadRequest
    → Parse event JSON
    → Idempotency: findFirst(providerRef) + DB unique constraint
    → Process event type (when provider configured)
    → Return { received: true }
```

- Raw body preserved via `verify(req, res, buf)` callback in `json()` middleware
- Idempotency: fast-path `findFirst` + DB `@unique` constraint (prevents duplicate processing under concurrent delivery)
- Fail-closed: no provider → 503 (never processes unverified events)

**Verification level:** Source + integration (billing 32/32 pass)

---

## 4. Dependency Graph Integrity

### 4.1 No Circular Dependencies

All modules import downward:
- `AppModule` imports feature modules
- Feature modules import `PrismaModule` (shared)
- No feature module imports another feature module directly (they use DI services)

**Verification level:** Source (import graph analysis)

### 4.2 Shared Infrastructure

| Service | Scope | Purpose |
|---------|-------|---------|
| PrismaService | Global | Database access (Prisma client singleton) |
| ConfigService | Global | Environment configuration |
| JwtModule | Global | JWT signing/verification |
| StorageService | Media module | S3/MinIO presigned URLs |
| VaultService | Admin module | Encryption for license documents |

**Verification level:** Source (module decorator analysis)

---

## 5. Cross-Cutting Concerns

### 5.1 Multi-Tenancy

Every tenant-scoped table includes a `tenantId` column with RLS enabled. The API service role bypasses RLS (superuser connection), but all queries include `tenantId` in the `where` clause as defense-in-depth.

- `JwtAuthGuard`: validates `tenantId` from JWT claim
- `AdminJwtGuard`: validates `ADMIN_JWT_SECRET` separately
- `EntitlementService`: all queries are tenant-scoped

**Verification level:** Source + integration (tenant isolation 24/24 pass)

### 5.2 Error Handling

- All services throw NestJS exceptions (`BadRequestException`, `NotFoundException`, `ServiceUnavailableException`)
- No raw error messages leaked to clients
- Worker errors are logged and persisted in `TranscodeJob.error`

**Verification level:** Source (exception analysis)

### 5.3 Audit Trail

- 68 audit fields across schema (`createdAt`, `updatedAt`, `createdBy`)
- Admin actions logged via `audit()` helper in transactions
- License document operations tracked (`RIGHTS_DOCUMENT_ATTACHED_NOT_APPROVED`, etc.)

**Verification level:** Source (schema + service analysis)

---

## 6. Architecture Quality Assessment

| Criterion | Rating | Notes |
|-----------|--------|-------|
| Module separation | ✅ Excellent | Clear module boundaries, no circular deps |
| Dependency injection | ✅ Excellent | Proper NestJS DI, no service locators |
| Data flow clarity | ✅ Good | All flows traceable end-to-end |
| Error handling | ✅ Good | Consistent exception usage |
| Multi-tenancy | ✅ Excellent | RLS + defense-in-depth tenantId checks |
| Audit trail | ✅ Good | Comprehensive audit fields and logging |
| API design | ✅ Good | RESTful + Xtream-compatible consumer API |
| Worker design | ✅ Good | Queue-based, graceful shutdown, concurrency gate |

**No P0/P1 architecture defects found.**

---

## Conclusion

The Cloud Play architecture is well-structured with clear module boundaries, proper dependency injection, comprehensive multi-tenancy via RLS + defense-in-depth, and robust cross-cutting concerns. No circular dependencies, no service locator anti-patterns, and consistent error handling throughout. The system is architecturally sound for production deployment.

**Architecture classification: SOUND.**
