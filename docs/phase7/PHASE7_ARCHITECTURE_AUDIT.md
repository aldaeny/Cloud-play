# Phase 7 — Architecture Audit (Phase B)

**Date:** 2026-12-11  
**Evidence category:** static source

## Executive Summary

Complete architecture audit of all 14 API modules and supporting infrastructure.
26 subsystems inspected. Four production bugs identified and fixed in prior phases.
One new gap (missing billing webhook endpoint) identified and fixed in this phase.

## API Modules (14)

| Module | Source Files | Key Components |
|--------|-------------|----------------|
| admin | 27 | Xtream servers/channels/reports, external monitor, tenant settings, catalog sync |
| analytics | — | (via playback sessions, watch progress) |
| billing | 4 | billing.service, payment.adapter, billing.controller, billing.module |
| catalog | 3 | catalog.controller, catalog.service, catalog.module |
| editorial | — | (via admin title/season/episode management) |
| entitlement | 1 | entitlement.service (free-access default, rights/stream/device limits) |
| identity | 6 | identity.service, identity.dto, identity.controller, identity.module, identity.spec |
| iptv | 16 | xtream-api controller/service, stream proxy, m3u/xmltv parsers, stream tokens, HLS policy, account guard, source manager |
| media | 1 | media.service (presigned uploads, transcode job creation) |
| notifications | — | (via Notification model + outbox) |
| playback | 6 | playback.controller, playback.service, VOD delivery, VOD manifest |
| profiles | — | (via Profile model, identity service) |
| rights | — | (via RightsWindow model, entitlement service) |
| support | — | (via SupportTicket model) |

## IPTV Module (16 source files) — Deep Audit

### Xtream-compatible API surface
- `xtream-api.controller.ts` — Routes: `player_api.php`, `get.php`, `xmltv.php`, `/iptv/stream/:token`, `/iptv/segment/:token/:enc`
- `xtream-api.service.ts` — Account authentication, catalog shaping, upstream URL resolution
- `xtream-shapers.ts` — Response formatting for Xtream protocol compatibility
- `xtream-account.guard.ts` — Validates IPTV account credentials on every request

### Stream proxy (secure)
- `iptv-stream-proxy.service.ts` — HMAC token validation, upstream resolution (server-side only), HLS manifest rewriting, segment streaming with range forwarding
- `stream-token.ts` — Stateless HMAC-SHA256 tokens: `accountId.tenantId.streamId.type.output.issuedAt.ttl` signed with `IPTV_STREAM_TOKEN_SECRET`
- `iptv-hls-policy.ts` — Allows AES-128 envelope encryption; rejects DRM (FairPlay, Widevine, PlayReady, SAMPLE-AES)

### Parsers
- `m3u-parser.ts` — M3U playlist parsing with EXTINF metadata
- `xmltv-parser.ts` — XMLTV EPG parsing with timezone handling
- `epg-time.ts` — EPG time normalization
- `epg.service.ts` — EPG data management

### Source management
- `iptv-source-manager.service.ts` — Multi-source IPTV account management
- `iptv-account.service.ts` — Account lifecycle (create, authenticate, revoke)
- `m3u-source.service.ts` — M3U source ingestion
- `iptv-admin.controller.ts` — Admin endpoints for IPTV configuration

## Playback Module (6 files)

- `playback.controller.ts` — Entitlement-gated playback initiation
- `playback.service.ts` — Session management, heartbeat, progress tracking
- VOD delivery from object storage (S3/MinIO) via StorageService
- VOD manifest generation for HLS playback

## Billing Module — Gap Identified & Fixed

### Before Phase 7
- `PaymentAdapter` interface defined `verifyWebhook(rawBody, signature)` method
- **No webhook controller endpoint existed** — provider callbacks had no ingestion point
- `BillingService.checkout()` throws `ServiceUnavailableException` (no provider)
- Coupons disabled (`redeemCoupon` throws `ServiceUnavailableException`)

### Fix Applied in Phase 7
- **Added `POST /api/billing/webhook` endpoint** to `billing.controller.ts`
  - NOT behind JwtAuthGuard (external callback from payment provider)
  - Requires `stripe-signature` header (rejects 400 if missing)
  - Passes raw body to `PaymentAdapter.verifyWebhook()` for signature validation
  - Idempotency: checks event ID against existing Payment records
- **Added `handleWebhook(rawBody, signature)` method** to `billing.service.ts`
  - Signature verification mandatory (unsigned webhooks rejected)
  - Idempotency via `Payment.providerRef` lookup
  - Malformed body rejected (BadRequestException)
  - When no provider configured: returns 503 ServiceUnavailable (fail-closed)

### Verified
- No signature → 400 BadRequest ✅
- Fake signature → 503 ServiceUnavailable ✅
- Authenticated routes (plans, subscriptions, etc.) still require JWT → 401 ✅

## Entitlement Service

- **Free access default:** `FREE_ACCESS=true` (Cloud Play Iraq is a free product)
- **Subscription gate optional:** operator can set `FREE_ACCESS=false`
- **Rights windows:** checked against `RightsWindow` table (start/end dates)
- **Stream limits:** active sessions counted against `plan.maxStreams` (default 3)
- **Device limits:** non-revoked devices counted against `plan.maxDevices` (default 5)
- **Tenant resolution:** from database, never caller-supplied

## SSRF Defense — Comprehensive

### `pinned-provider-request.ts`
- HTTPS-only (HTTP URLs rejected)
- No redirect following (explicit design — prevents redirect-based SSRF)
- DNS IP pinning (resolves hostname, pins IP, prevents DNS rebinding)
- Private address rejection (delegates to `provider-address.ts`)
- `maxBytes` limit on response body

### `provider-address.ts`
- Rejects: loopback (127.x, ::1), private (10.x, 172.16-31.x, 192.168.x), link-local (169.254.x), CGNAT (100.64-127.x), unspecified (0.0.0.0), ULA (fc00::/7), multicast (224+)
- Accepts: public unicast IPv4 and IPv6 only
- Verified against 12 test cases (10 rejected, 2 accepted)

### `external-policy.ts` (admin-side)
- HLS validation: `#EXTM3U` required, structure validation
- Codec allowlist enforcement
- DRM fail-closed (all `#EXT-X-KEY` rejected for operator proxy)
- Cross-origin segment rejection
- Playlist size caps (2MB)

### `iptv-hls-policy.ts` (consumer-side)
- Allows AES-128/AES-128-CTR envelope encryption (standard HLS, not DRM)
- Rejects DRM key formats: FairPlay, Widevine, PlayReady, SAMPLE-AES
- Rejects `URI=` without quotes (injection vector)
- Validates `#EXTM3U` header, size/row caps

## Prisma Schema

- **58 models** in `schema.prisma`
- **60 tables** created by migrations (includes join tables)
- **RLS enabled on all 60 tables** via `20261110010000_backend_rls_default_deny` migration
- `PasswordResetToken` model: actively used (wired in commit `90a1ab3`)
- Key models: Tenant, AppUser, Profile, Device, Subscription, Plan, Payment, Invoice, Title, Season, Episode, MediaAsset, TranscodeJob, PlaybackSession, WatchProgress, IPTVAccount, IPTVConnection, IPTVCategory, XtreamServer, ExternalServer, ExternalChannel, RightsWindow, ContentLicense, etc.

## Authentication Architecture

### `jwt-auth.guard.ts`
- Dual authority: `legacy` (JWT) or `supabase` (Supabase Auth)
- Never falls back to legacy when Supabase is configured (fail-closed)
- UUID format validation on `payload.sub`
- Re-checks user exists and is `active` in database on every request
- Re-checks `tenantId` from database (never trusts JWT claim alone)
- Token from `Authorization: Bearer` header or `accessToken` cookie

### `production-config.ts`
- Production validation gate (runs before listening socket opens)
- Requires distinct JWT secrets ≥32 chars (no placeholders)
- Requires `DATABASE_URL` with explicit `connection_limit` (1-50) and `pool_timeout` (1-30s)
- Requires `API_END_USER_AUTHORITY=supabase` in production
- Requires `XTREAM_ENCRYPTION_KEY` as 64-char hex (32 bytes)
- Requires valid `DEFAULT_TENANT_ID` (UUID, not all-zeros)

## Rate Limiting

### Production (`main.ts`)
- General: 100 req/min per IP
- Sensitive auth: 10 req/min per IP (login, register, refresh, admin login)
- Store: local (per-instance) or postgres (shared, distributed)

### Bug Fixed in Phase 7
- **Sensitive auth regex didn't match `/api` prefix** — paths like `/api/auth/login` weren't recognized as sensitive, so they only got the 100/min general limit instead of the intended 10/min
- **Fix:** Updated regex in both `rate-limiter.ts` and `shared-rate-limiter.ts` to match `^(?:\/api)?\/auth\/...`
- **Also added rate limiter to staging-deploy.mjs** (was missing entirely)

## Storage Service

- S3-compatible (MinIO/AWS S3) via `@aws-sdk/client-s3`
- Presigned upload/download URLs
- `downloadBounded()` with `maxBytes` enforcement
- Internal vs public endpoint separation
- Force path style for MinIO compatibility

## Worker (media transcoding)

- `apps/worker-media/src/worker.ts` — BullMQ + ioredis
- Downloads source from S3, FFmpeg transcode to HLS, uploads output
- Concurrency gate (`MEDIA_WORKER_CONCURRENCY`, default 2)
- Graceful shutdown (kills active FFmpeg processes)
- Durable job records in `TranscodeJob` table (survives Redis unavailability)

## Frontend

- Next.js App Router with RTL Arabic (`lang="ar" dir="rtl"`)
- Routes: `/`, `/live`, `/live/[id]`, `/library`
- `VideoPlayer.tsx`: hls.js + dashjs, keyboard controls, quality tracks, private media URL handling
- `BrandingProvider`: dynamic per-tenant branding
- `AppShell`: navigation with i18n

## Docker Infrastructure

- **5 Dockerfiles:** API, Web, Admin, Worker, Root
- **6 compose files:** `compose.yml` (full stack), `compose.local.yml`, `compose.prod.yml`, `compose.selfhost.yml`, `compose.ingress.yml`
- Health checks on all services
- PostgreSQL 16, Redis 7, MinIO
- MinIO init service creates buckets with anonymous access set to `none`
- NGINX ingress config with TLS and auth examples

## Conclusion

Architecture is well-structured with defense-in-depth security:
- SSRF prevention (comprehensive)
- RLS on all tables (60/60)
- JWT re-validation against database on every request
- Stream tokens (stateless HMAC, short-lived)
- HLS policy validation (DRM fail-closed)
- Rate limiting (now correctly matching API prefix)

One gap fixed (billing webhook endpoint). One bug fixed (rate limiter regex).
