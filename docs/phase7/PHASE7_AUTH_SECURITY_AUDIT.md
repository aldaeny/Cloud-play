# Phase 7 — Auth Security Audit (Phase D)

**Date:** 2026-12-11  
**Evidence category:** real HTTP, real DB

## Executive Summary

All 15 password reset requirements from the directive have been independently
re-verified against the live staging API. 24/24 auth security checks pass.

## Test Execution

```
Script: apps/api/scripts/phase7-auth-security.mjs
Target: http://localhost:3000 (live staging API, PostgreSQL 17)
Node.js: v22.22.3
```

## 15 Password Reset Requirements — Verified

| # | Requirement | Status | Evidence |
|---|-------------|--------|----------|
| 1 | Reset request endpoint exists and accepts email | ✅ | `POST /api/auth/password/reset-request` → 200 |
| 2 | Always returns 200 (never 404 for unknown email) | ✅ | Unknown email → 200 |
| 3 | Does not reveal account existence (generic message) | ✅ | `"If the email is registered, a reset link has been sent."` |
| 4 | Identical response for existing vs non-existent email | ✅ | Response bodies byte-identical |
| 5 | Token is JWT-signed with JWT_REFRESH_SECRET | ✅ | 3-part JWT, HS256 algorithm |
| 6 | Token TTL is 900 seconds (15 minutes) | ✅ | `exp - iat = 900` |
| 7 | Token includes purpose='password_reset' | ✅ | `payload.purpose === 'password_reset'` |
| 8 | Token includes password marker (hash of passwordHash) | ✅ | `payload.pm` matches sha256(passwordHash)[:16] |
| 9 | Token includes jti (UUID) | ✅ | `payload.jti` matches UUID regex |
| 10 | Confirm validates token signature | ✅ | `POST /api/auth/password/reset-confirm` → 200 |
| 11 | Single-use: token cannot be reused | ✅ | Reuse → 401 |
| 12 | Single-use: password marker invalidation | ✅ | passwordHash changed → pm no longer matches |
| 13 | DB-backed atomic claim (TOCTOU prevention) | ✅ | `PasswordResetToken.usedAt` set after confirm |
| 14 | Old password rejected; new password works | ✅ | Old → 401, New → 200 |
| 15 | All existing refresh tokens revoked | ✅ | Old refresh → 401 after reset |

## Additional Auth Security Checks

| # | Check | Status | Evidence |
|---|-------|--------|----------|
| 16 | Wrong-purpose token rejected | ✅ | purpose='access' → 401 |
| 17 | Invalid/garbage token rejected | ✅ | 'invalid.jwt.token' → 401 |
| 18 | Crafted device ID normalized (no 500) | ✅ | `"; DROP TABLE--` as device ID → not 500 |
| 19 | JWT jti unique across tokens | ✅ | Two logins → different jti values |
| 19a | JWT jti is UUID format | ✅ | Matches UUID regex |

## Test Summary

```
Passed: 24 | Failed: 0
Result: ✅ ALL AUTH SECURITY CHECKS PASS (15/15 password reset requirements verified)
```

## Implementation Details

### Password Reset Flow

1. **Request:** `POST /api/auth/password/reset-request` with `{ email }`
   - Always returns 200 with generic message
   - If user exists: generates JWT with `sub`, `purpose`, `pm`, `jti`, `exp`
   - Stores `sha256(token)` in `PasswordResetToken` table (defense-in-depth)
   - Prunes expired tokens on each request

2. **Confirm:** `POST /api/auth/password/reset-confirm` with `{ token, password }`
   - Verifies JWT signature and expiry (HS256, JWT_REFRESH_SECRET)
   - Checks `purpose === 'password_reset'`
   - **Stateless single-use:** `pm` marker compared against current `passwordHash`
   - **DB-backed single-use:** `PasswordResetToken.usedAt` atomic claim via `updateMany`
   - Hashes new password with argon2id (memoryCost=2^16, timeCost=3)
   - Revokes all existing refresh tokens

### Security Properties

- **Anti-enumeration:** Identical response regardless of email existence
- **Short-lived:** 15-minute TTL (JWT expiry)
- **Single-use (dual-layer):**
  - Stateless: password marker (hash of passwordHash) changes after reset
  - DB-backed: atomic claim via `updateMany WHERE usedAt IS NULL`
- **TOCTOU-safe:** DB atomic claim prevents race condition
- **Refresh token revocation:** All existing tokens revoked on reset
- **UUID injection prevention:** `normalizeDeviceId()` sanitizes device IDs
- **JWT jti collision prevention:** `crypto.randomUUID()` on every sign

## Four Production Bugs Fixed (Prior Phases)

1. **UUID injection** — `normalizeDeviceId()` added to `identity.service.ts`
2. **JWT collision** — `jti: crypto.randomUUID()` on all 4 JWT sign sites
3. **Password reset** — Full flow with anti-enumeration, stateless single-use, refresh revocation
4. **Password reset TOCTOU** — `PasswordResetToken` DB table wired for atomic single-use claim

## Rate Limiter Bug Fixed (Phase 7)

- **Bug:** Sensitive auth rate limiter regex didn't match `/api` prefix
- **Impact:** Auth endpoints only got 100/min general limit, not 10/min sensitive limit
- **Fix:** Updated regex in `rate-limiter.ts` and `shared-rate-limiter.ts` to `^(?:\/api)?\/auth\/...`
- **Verified:** Rate limiting now triggers at 11th auth request (10/min limit)
