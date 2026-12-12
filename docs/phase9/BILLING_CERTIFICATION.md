# Phase 9 — Billing Certification (Phase F)

**Date:** 2026-12-12  
**Evidence category:** real HTTP, static source, real DB

## Executive Summary

32 billing certification checks pass. The billing system is architecturally
complete with fail-closed design. No payment provider is configured — all
adapter methods throw ServiceUnavailable. Idempotency is enforced at the
database level via unique constraints on `providerRef` (Phase 8 incorrectly
reported this as missing — verified present in Phase 9).

## Commercial Lifecycle

```
Plans → Checkout → Payment provider → Webhook → Payment verification
→ Subscription activation → Entitlement enforcement → Renewal
→ Expiration → Cancellation → Refund handling
```

| Stage | Status | Notes |
|-------|--------|-------|
| Plans | ✅ Working | `GET /api/billing/plans` returns active plans |
| Checkout | ⚠️ Fail-closed | Throws 503 (no provider); plan_id validated |
| Payment provider | ❌ Not configured | Adapter methods throw ServiceUnavailable |
| Webhook | ✅ Endpoint exists | Raw body preserved, signature required |
| Payment verification | ⚠ Adapter only | `verifyWebhook()` exists, throws without provider |
| Subscription activation | ✅ Code exists | Cannot activate without verified payment |
| Entitlement enforcement | ✅ Working | `EntitlementService.check()` verified |
| Renewal | ⚠️ Not implemented | No automatic renewal logic |
| Expiration | ✅ Working | `currentPeriodEnd > now` checked |
| Cancellation | ⚠️ Requires provider | `cancelSubscription()` throws without provider |
| Refund handling | ⚠️ Adapter only | `refundPayment()` exists, throws without provider |

## Certification Levels (Clearly Distinguished)

| Level | Status | Evidence |
|-------|--------|----------|
| Unit-level billing verification | ✅ 32 checks | Webhook security, adapter interface, route guards |
| Simulated webhook verification | ✅ | Raw body preservation, signature rejection, idempotency logic |
| Provider sandbox verification | ❌ BLOCKED | No provider credentials |
| Real payment verification | ❌ BLOCKED | No provider configured |

## Database-Level Idempotency (Phase 8 Correction)

Phase 8 DEFECT-011 reported "No unique constraint on Payment.providerRef."
This was a **false positive** — verified in Phase 9:

```sql
-- Verified via pg_indexes
Payment_providerRef_key: CREATE UNIQUE INDEX "Payment_providerRef_key"
  ON public."Payment" USING btree ("providerRef")

Subscription_providerRef_key: CREATE UNIQUE INDEX "Subscription_providerRef_key"
  ON public."Subscription" USING btree ("providerRef")
```

Both `Payment.providerRef` and `Subscription.providerRef` have `@unique` in the
Prisma schema and unique indexes in the database. Concurrent duplicate webhook
delivery cannot create duplicate records — the second insert fails with a
unique constraint violation.

## Test Results (32/32 PASS)

### Webhook Security (6 tests)
1. ✅ Missing signature rejected (400)
2. ✅ Fake signature fail-closed (503)
3. ✅ Malformed body rejected
4. ✅ No provider fail-closed
5. ✅ Webhook external (no JWT)
6. ✅ Raw body verify in build

### Payment Adapter Interface (8 tests)
7a-d. ✅ All 4 methods exist (createCheckout, verifyWebhook, cancelSubscription, refundPayment)
8a-d. ✅ All 4 methods throw ServiceUnavailable (fail-closed)

### Billing API Routes (7 tests)
9-15. ✅ All JWT-gated routes return 401 without auth

### Authenticated Billing Flow (7 tests)
- ✅ Plans returns 200 with JWT
- ✅ Plans returns array
- ✅ Subscriptions returns 200
- ✅ Current subscription returns 200/404
- ✅ Checkout rejects invalid plan_id (400)
- ✅ Checkout validates plan existence (404)
- ✅ Invoices returns 200

### Idempotency & Safety (4 tests)
- ✅ providerRef lookup exists
- ✅ findFirst for existing event
- ✅ Signature verification mandatory
- ✅ Fail-closed on bad signature

## Security Properties

| Property | Status |
|----------|--------|
| Never trust frontend payment success | ✅ Server-side verification required |
| Never activate without verified payment | ✅ `checkout()` calls adapter, throws without provider |
| Raw body signature validation | ✅ `req.rawBody` preserved (Phase 8 fix) |
| Webhook idempotency | ✅ DB unique constraint + application-level check |
| Duplicate event protection | ✅ `findFirst` + unique constraint |
| Tenant isolation | ✅ Plans scoped by tenantId |

## What Remains Unverified

1. Real Stripe webhook signature verification (no credentials)
2. Real payment processing (checkout → charge → activation)
3. Real refund/chargeback handling
4. Automatic subscription renewal
5. Durable webhook event log (no `WebhookEvent` table)

## Test Script
```
apps/api/scripts/phase8-billing-cert.mjs — 32 checks, all PASS
```

## Conclusion

Billing is architecturally complete with proper fail-closed design. The unique
constraint on `providerRef` provides database-level idempotency (correcting the
Phase 8 false positive). A real payment provider must be integrated before
subscription features can be commercially activated.
