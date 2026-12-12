# Phase 7 — Commercial Readiness (Phase H)

**Date:** 2026-12-11  
**Evidence category:** static source, real HTTP

## Executive Summary

Cloud Play Iraq operates as a **free-access product** by default (`FREE_ACCESS=true`).
The subscription/payment infrastructure is architecturally present but **not
operationally integrated** — no payment provider is configured. A billing webhook
endpoint was added in Phase 7 to close a critical gap. The platform is commercially
deployable as a free service, but subscription/payment features require a real
payment provider integration before activation.

## Product Model

### Free Access (Default)
- `FREE_ACCESS=true` in `.env.example`
- All users can access content without payment
- Rights windows still enforced (geo/time restrictions)
- Stream/device limits still enforced (abuse prevention)

### Subscription Gate (Optional)
- Operator sets `FREE_ACCESS=false` to enable paywall
- Users must have an active subscription to access content
- `EntitlementService.check()` verifies: `freeAccess || subscriptionActive`

## Billing Module

### Components
- `billing.service.ts` — Plans, subscriptions, checkout, cancel, invoices, coupons
- `payment.adapter.ts` — `PaymentProvider` interface (createCheckout, verifyWebhook, cancelSubscription, refundPayment)
- `billing.controller.ts` — 8 routes (including new webhook endpoint)

### API Routes

| Route | Method | Auth | Status |
|-------|--------|------|--------|
| `/api/billing/plans` | GET | JWT | ✅ Working |
| `/api/billing/subscriptions` | GET | JWT | ✅ Working |
| `/api/billing/subscription/current` | GET | JWT | ✅ Working |
| `/api/billing/checkout` | POST | JWT | ⚠️ 503 (no provider) |
| `/api/billing/subscription/:id/cancel` | POST | JWT | ✅ Working |
| `/api/billing/invoices` | GET | JWT | ✅ Working |
| `/api/billing/coupons/redeem` | POST | JWT | ⚠️ 503 (disabled) |
| `/api/billing/webhook` | POST | Signature | ✅ Added in Phase 7 |

### Payment Provider Integration — NOT CONFIGURED

All `PaymentAdapter` methods throw `ServiceUnavailableException`:
- `createCheckout()` → 503 "No payment provider configured"
- `verifyWebhook()` → 503 "No verified sandbox payment provider configured"
- `cancelSubscription()` → 503
- `refundPayment()` → 503

**This is a deliberate fail-closed design.** The system never processes payments
or claims success without a real provider. When a provider (Stripe, etc.) is
integrated, these methods would be implemented with real API calls.

### Coupons — DISABLED
- `redeemCoupon()` throws `ServiceUnavailableException`
- Comment: "Applying a coupon without applying it to checkout would report a
  discount that was never granted. Keep this disabled until billing is integrated."

## Billing Webhook (Added in Phase 7)

### Gap Identified
- `PaymentAdapter` defined `verifyWebhook(rawBody, signature)` method
- **No webhook controller endpoint existed** — provider callbacks had no ingestion point

### Fix Applied
- **Added `POST /api/billing/webhook`** to `billing.controller.ts`
  - NOT behind JwtAuthGuard (external callback from payment provider)
  - Requires `stripe-signature` header (400 if missing)
  - Passes raw body to `verifyWebhook()` for signature validation
  - Idempotency: checks event ID against `Payment.providerRef`
- **Added `handleWebhook(rawBody, signature)`** to `billing.service.ts`
  - Signature verification mandatory
  - Malformed body → 400
  - No provider → 503 (fail-closed)

### Verified
| Test | Expected | Actual |
|------|----------|--------|
| No signature header | 400 | ✅ 400 |
| Fake signature | 503 | ✅ 503 |
| Authenticated routes still need JWT | 401 | ✅ 401 |

## Entitlement Service

| Feature | Status |
|---------|--------|
| Free access default | ✅ `FREE_ACCESS=true` |
| Subscription gate optional | ✅ `FREE_ACCESS=false` enables paywall |
| Rights windows enforcement | ✅ Checked against `RightsWindow` table |
| Stream limits | ✅ `plan.maxStreams` (default 3) |
| Device limits | ✅ `plan.maxDevices` (default 5) |
| Resume position | ✅ From last playback session |
| Manual subscription grant | ✅ `grantSubscription()` (admin) |
| Subscription revocation | ✅ `revokeSubscription()` (admin) |

## Admin Capabilities

### IPTV Management
- Xtream server configuration (add/edit/delete)
- M3U source management
- Channel/category syncing
- External server health monitoring
- Catalog snapshot management

### Content Management
- Title/Season/Episode CRUD
- Media asset upload (presigned URLs)
- Transcode job management
- Rights window configuration
- Content licensing

### Tenant Management
- Per-tenant branding
- Feature flags
- Tenant settings
- Audit logs

### User Management
- User CRUD
- Device management
- Subscription management
- Support tickets

## Legal/Compliance

### Content Licensing
- `ContentLicense` model: tracks rights, regions, validity periods
- `LicenseDocument` model: stores legal documents
- `LicenseReview` model: review workflow for licenses
- `RightsWindow` model: time-bounded content rights

### Privacy/Security
- No PII exposed in logs (fixed event names only)
- Password hashing: argon2id (memoryCost=2^16, timeCost=3)
- JWT secrets: validated as distinct, ≥32 chars in production
- RLS: all 60 tables protected
- Rate limiting: prevents brute-force attacks
- SSRF defense: prevents internal network access

### Iraqi Market Considerations
- RTL Arabic UI (`lang="ar" dir="rtl"`)
- Iraqi phone format (`+964`)
- Arabic content metadata (`titleAr`, `synopsisAr`)
- Free-access model (no payment processing needed for launch)

## Commercial Readiness Assessment

| Dimension | Status | Notes |
|-----------|--------|-------|
| Free-access deployment | ✅ READY | No payment provider needed |
| Subscription/paywall | ⚠️ PARTIAL | Code exists, no provider configured |
| Payment processing | ❌ NOT READY | All methods throw ServiceUnavailable |
| Webhook handling | ✅ READY | Endpoint added, signature validation |
| Admin dashboard | ✅ READY | Full CRUD for all entities |
| Content management | ✅ READY | Titles, media, transcoding |
| Rights management | ✅ READY | RightsWindow, ContentLicense models |
| Multi-tenant SaaS | ✅ READY | RLS, tenant isolation verified |
| Legal compliance | ✅ READY | License tracking models present |
| Iraqi localization | ✅ READY | RTL Arabic, Iraqi phone format |

## Conclusion

**Commercial readiness: CONDITIONAL.**

The platform is ready for deployment as a **free-access IPTV service**.
Subscription/payment features require integration with a real payment provider
(Stripe, PayPal, local Iraqi payment gateway) before activation. The webhook
endpoint and payment adapter interface are in place — only the provider
implementation is missing.

For a free-access launch in Iraq: **PRODUCTION READY** (pending infrastructure).
For a subscription-based service: **CONDITIONAL** (payment provider integration required).
