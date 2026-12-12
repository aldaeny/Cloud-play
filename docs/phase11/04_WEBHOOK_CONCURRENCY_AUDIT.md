# Phase 11 — Deliverable 04: Webhook Concurrency Audit

> **Genuine verification of webhook idempotency through real concurrent database operations. No code comments accepted as proof.**

**Date:** 2026-12-11

---

## 1. Executive Summary

The webhook idempotency claim was investigated through **real concurrent database inserts** against a live PostgreSQL 17 instance. The unique constraint on `Payment.providerRef` is **verified to exist and work correctly**. However, the webhook handler's idempotency code path (`findFirst`) is **unreachable** in the current codebase because `verifyWebhook` throws 503 before it is ever called.

---

## 2. Database-Level Verification (REAL)

### 2.1 Unique Constraint Exists

Verified by querying `pg_indexes` on the live database:

```
Payment.providerRef → index: Payment_providerRef_key (UNIQUE)
Subscription.providerRef → index: Subscription_providerRef_key (UNIQUE)
```

**Verification level:** DB (real PostgreSQL query)

### 2.2 Concurrent Duplicate Insert Test

Two concurrent `INSERT` statements with the same `providerRef` were executed via `Promise.allSettled` against separate PostgreSQL clients:

```
Promise.allSettled([
  client2.query('INSERT INTO "Payment" (...) providerRef = $dupRef'),
  client3.query('INSERT INTO "Payment" (...) providerRef = $dupRef'),
])
```

**Result:**
- Exactly 1 insert succeeded
- Exactly 1 insert rejected with: `duplicate key value violates unique constraint "Payment_providerRef_key"`
- Post-test count: 1 record with that providerRef

**Verification level:** CONCURRENCY (real concurrent PostgreSQL inserts)

### 2.3 Sequential Duplicate Insert Test

After the concurrent test, a third sequential insert with the same providerRef was attempted:

**Result:** Rejected with the same unique constraint violation.

### 2.4 Transaction Isolation

```
SHOW default_transaction_isolation → read committed
```

Read committed is the PostgreSQL default and is appropriate for this use case.

---

## 3. Webhook Handler Code Path Analysis

### 3.1 The Code

```typescript
async handleWebhook(rawBody, signature) {
  // Step 1: verifyWebhook — ALWAYS throws 503 (no provider configured)
  const verified = await this.payments.verifyWebhook(rawBody, signature);
  
  // Step 2: NEVER REACHED — parse event
  let event = JSON.parse(rawBody.toString('utf8'));
  
  // Step 3: NEVER REACHED — idempotency check
  if (event.id) {
    const existing = await this.prisma.payment.findFirst({
      where: { providerRef: event.id },
    });
    if (existing) return { received: true };
  }
  
  // Step 4: NEVER REACHED — process event
  return { received: true };
}
```

### 3.2 Why the Idempotency Code Is Unreachable

The `PaymentAdapter.verifyWebhook()` method ALWAYS throws `ServiceUnavailableException`:

```typescript
async verifyWebhook(_rawBody, _signature) {
  return this.unavailable(); // throws ServiceUnavailableException
}
```

Because `verifyWebhook` throws before the `findFirst` idempotency check, **the idempotency code path is never executed**. The `findFirst` and the comment about "concurrent duplicate delivery cannot create duplicate records" describe behavior that **cannot occur** in the current codebase.

### 3.3 What This Means

1. **The webhook is fail-closed** — no event is ever processed without a real provider ✅
2. **The unique constraint is the real protection** — verified at DB level ✅
3. **The `findFirst` idempotency check is dead code** — unreachable until a provider is configured ❌
4. **No actual event processing code exists** — `handleWebhook` just acknowledges receipt ❌

---

## 4. Webhook HTTP Behavior (Verified)

| Scenario | HTTP Status | Response |
|----------|-------------|----------|
| No `stripe-signature` header | 400 | `{"message":"Missing signature header"}` |
| With `stripe-signature` header, no provider | 503 | `{"message":"No verified sandbox payment provider configured"}` |

**Verification level:** HTTP (real fetch against live API)

### Finding: Stripe-Specific Header (P3)

The controller hardcodes `@Headers('stripe-signature')`. This is Stripe-specific. If a different provider (PayPal, Razorpay) is used, the header name would differ. This is a P3 design issue — acceptable while the system targets Stripe, but should be made configurable for multi-provider support.

---

## 5. What Would Need to Change for Real Webhook Processing

For the webhook idempotency to be genuinely exercised:

1. **Implement a real `PaymentProvider`** (e.g., StripeAdapter) that:
   - Actually verifies HMAC signatures
   - Returns `true/false` instead of throwing

2. **Implement event processing in `handleWebhook`**:
   - Parse event type (payment_succeeded, subscription_canceled)
   - Create Payment/Subscription/Invoice records inside a `$transaction`
   - Use `findFirst` as fast-path + unique constraint as guarantee

3. **The unique constraint is already in place** — verified working

---

## 6. Concurrent Delivery Scenario Analysis

### Scenario: Two identical webhooks arrive simultaneously

**With current code (no provider):**
1. Both call `verifyWebhook` → both get 503 → both fail-closed
2. No records created → no duplicate risk
3. **SAFE but non-functional**

**With a real provider:**
1. Both call `verifyWebhook` → both verify signature → both proceed
2. Both call `findFirst(providerRef)` → both return null (not yet processed)
3. Both attempt to INSERT Payment with same providerRef
4. Unique constraint rejects the second INSERT
5. **SAFE — unique constraint prevents duplicate**

**The unique constraint IS the genuine atomic protection.** The `findFirst` is a performance optimization (avoids the exception), not the safety mechanism.

---

## 7. Phase 11 Concurrency Test Results

Script: `apps/api/scripts/phase11-webhook-concurrency.mjs`

| Check | Result |
|-------|--------|
| Payment.providerRef unique index in DB | ✅ PASS |
| Subscription.providerRef unique index in DB | ✅ PASS |
| Payment.providerRef column exists | ✅ PASS (text, nullable) |
| Invoice table exists | ✅ PASS (7 columns) |
| Concurrent dup insert: 1 succeeds | ✅ PASS |
| Concurrent dup insert: 1 rejected | ✅ PASS |
| Rejection is unique constraint violation | ✅ PASS |
| Only 1 record after concurrent insert | ✅ PASS |
| Sequential dup insert rejected | ✅ PASS |
| Transaction isolation: read committed | ✅ PASS |
| Webhook without signature → 400 | ✅ PASS |
| Webhook with signature, no provider → 503 | ✅ PASS |
| 503 response is ServiceUnavailable | ✅ PASS |
| NULL providerRef allows multiple | ✅ PASS (SQL standard) |

**14/14 PASS. 0 FAIL.**

---

## 8. Defects Found

| ID | Severity | Description | Status |
|----|----------|-------------|--------|
| P11-WEB-001 | P2 | Webhook idempotency `findFirst` code is unreachable (dead code) — verifyWebhook throws 503 before it | Documented (by design — no provider configured) |
| P11-WEB-002 | P2 | No actual event processing code in handleWebhook — only acknowledges receipt | Documented (by design — provider integration pending) |
| P11-WEB-003 | P3 | `stripe-signature` header hardcoded — provider-specific | Documented |

These are **not bugs to fix** — they are the intentional fail-closed design. The system correctly refuses to process webhooks without a real provider. The unique constraint (verified working) will protect against duplicates when a provider is integrated.

---

## Conclusion

**Webhook concurrency is genuinely verified at the database level:**
- The unique constraint on `Payment.providerRef` EXISTS and WORKS
- Concurrent duplicate inserts ARE correctly rejected (real test, not comment)
- The webhook handler is fail-closed (503 without provider)
- The idempotency code path is unreachable but the DB constraint is the real protection

**No P0/P1 defects. Two P2 findings (dead code, no event processing) are by-design given the fail-closed state.**

**Webhook concurrency: VERIFIED at DB level. Event processing: NOT IMPLEMENTED (by design).**
