# Phase 10 — Deliverable 05: Security Audit

> **Comprehensive security audit: authentication, authorization, input validation, injection prevention, secrets management, HTTP headers, rate limiting, and attack surface analysis.**

**Date:** 2026-12-11
**Inspection method:** Source code audit, live HTTP security tests, dependency analysis.

---

## 1. Security Test Results

| Suite | Pass | Fail | Verification Level |
|-------|------|------|--------------------|
| Auth & security (staging) | 19/19 | 0 | Real-infra |
| Tenant isolation | 24/24 | 0 | Real-infra |
| Phase 7 auth re-audit | 24/24 | 0 | Real-infra |
| Phase 7 adversarial | 33/33 | 0 | Real-infra |
| Phase 8 security cert | 23/23 | 0 | Real-infra |
| **Total** | **123/123** | **0** | |

**Verification level:** Real-infra (live HTTP requests against running NestJS + PostgreSQL)

---

## 2. Authentication Security

### 2.1 JWT Configuration

| Check | Status | Detail |
|-------|--------|--------|
| Secret length | ✅ Enforced | Production config requires ≥32 chars |
| Secret distinctness | ✅ Enforced | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ADMIN_JWT_SECRET` must be distinct |
| Placeholder rejection | ✅ Enforced | Rejects `change?me`, `replace?me`, `example`, `placeholder`, `development` |
| Access token TTL | ✅ 900s (15 min) | Configurable via `JWT_ACCESS_TTL` |
| Refresh token storage | ✅ Hashed | `tokenHash` field (SHA-256), `@unique` |
| Refresh token rotation | ✅ Per session | Unique per session, verified |

### 2.2 Defense-in-Depth

| Check | Status | Detail |
|-------|--------|--------|
| tenantId claim validation | ✅ | `JwtAuthGuard` validates tenantId matches context |
| Admin separate secret | ✅ | `ADMIN_JWT_SECRET` validated separately in `AdminJwtGuard` |
| Cookie-based token | ✅ | HttpOnly cookie for access token |
| Token extraction | ✅ | Bearer header → cookie → fallback chain |

### 2.3 Hybrid Auth (Supabase + JWT)

Supabase Auth is the identity source of truth. JWTs are issued by the API after Supabase authentication succeeds. This provides:
- Supabase's battle-tested auth infrastructure (password hashing, MFA, etc.)
- JWT-based stateless API access (no Supabase round-trip per request)
- Refresh token lifecycle managed in PostgreSQL with RLS

**Verification level:** Source + integration (24/24 auth tests pass)

---

## 3. Authorization Security

### 3.1 Route Protection

| Endpoint type | Guard | Verified |
|---------------|-------|----------|
| User API (`/api/*`) | `JwtAuthGuard` | ✅ 19/19 auth tests |
| Admin API (`/api/admin/*`) | `AdminJwtGuard` | ✅ Security cert |
| IPTV consumer (`player_api.php`) | IPTV credential auth | ✅ Streaming cert |
| Billing webhook | No JWT (external) | ✅ Signature verified |
| `revoke-all` endpoint | `JwtAuthGuard` (P0 fix) | ✅ Fixed in Phase 8 |

### 3.2 Multi-Tenant Isolation

| Check | Status | Detail |
|-------|--------|--------|
| RLS on all tables | ✅ | 60/60 tables, default-deny |
| tenantId in all queries | ✅ | Defense-in-depth with RLS |
| Cross-tenant access blocked | ✅ | 24/24 isolation tests |
| Entitlement tenant-scoped | ✅ | Subscription + rights + devices + sessions |

**Verification level:** Real-infra (24/24 tenant isolation tests pass)

---

## 4. Input Validation

### 4.1 Global ValidationPipe

```typescript
new ValidationPipe({
  whitelist: true,          // Strips non-decorated properties
  transform: true,          // Auto-transforms types
  forbidNonWhitelisted: false, // Extra properties silently stripped
})
```

### 4.2 DTO Validation

All DTOs use `class-validator` decorators:
- `@IsEmail()`, `@IsString()`, `@MinLength()`, `@IsUUID()`, `@IsEnum()`, `@IsOptional()`
- Identity DTOs validated for email format, password length, phone format

### 4.3 Manual Validation (Non-DTO endpoints)

| Endpoint | Validation | Verified |
|----------|-----------|----------|
| Upload URL | Content type whitelist (mp4/quicktime) | ✅ |
| Upload confirm | Object key prefix + UUID + extension regex | ✅ |
| License document | MIME whitelist + base64 regex + 48KB max + evidence scan | ✅ |
| Checkout | UUID validation for plan_id | ✅ |
| IPTV credentials | Username/password against DB | ✅ |

**Verification level:** Source (DTO + manual validation review)

---

## 5. Injection Prevention

### 5.1 SQL Injection

| Check | Status |
|-------|--------|
| Raw SQL via tagged templates | ✅ All `$queryRaw`/`$executeRaw` use parameterized templates |
| No `queryRawUnsafe`/`executeRawUnsafe` | ✅ None found |
| Prisma ORM queries | ✅ All parameterized by Prisma |

**Zero SQL injection vectors.**

### 5.2 Command Injection

| Check | Status |
|-------|--------|
| FFmpeg invocation | ✅ `child_process.spawn` (not `exec`/`shell`) |
| External evidence scanner | ✅ `child_process.execFile` (no shell) |
| Binary path validation | ✅ Absolute path validated for evidence scanner |
| Bounded environment | ✅ `env: { PATH: '/usr/bin:/bin' }` for scanner |
| Bounded execution | ✅ `timeout: 5000`, `maxBuffer: 4096` |

**Zero command injection vectors.**

### 5.3 XSS

| Check | Status |
|-------|--------|
| Frontend `dangerouslySetInnerHTML` | ✅ None found |
| Frontend `innerHTML` | ✅ None found |
| `eval()` | ✅ None found |
| CSP headers | ✅ Comprehensive (see §7) |
| Input sanitization | ✅ React auto-escapes + ValidationPipe whitelist |

**Zero XSS vectors.**

### 5.4 SSRF Protection

Server-side URL validators reject:
- Loopback addresses (`127.0.0.1`, `localhost`, `[::1]`)
- IP addresses (rejects raw IPs)
- `.local` and `.localhost` hostnames
- Non-HTTPS protocols
- URLs with credentials/password
- Non-standard ports

**Verification level:** Source (URL validation functions in `iraq-playlist.ts`, `licensed-iptv.ts`, `api-bridge.ts`, `castWeb.ts`)

---

## 6. Secrets Management

### 6.1 No Secrets in Code

| Check | Status |
|-------|--------|
| Secrets in source | ✅ None — all via `process.env` |
| Secrets in logs | ✅ None — no password/token/secret logging |
| `.env` files in repo | ✅ Only `.env.example` (placeholders) |
| `.gitignore` | ✅ `.env`, `.key`, lifecycle archives excluded |

### 6.2 Production Config Validation

The `validateProductionConfig()` function enforces before the server starts:
- JWT secrets: ≥32 chars, distinct, non-placeholder
- `DATABASE_URL`: PostgreSQL protocol, explicit `connection_limit` (1-50), `pool_timeout` (1-30s)
- `XTREAM_ENCRYPTION_KEY`: 32-byte hex
- `DEFAULT_TENANT_ID`: Valid UUID, non-zero
- `API_END_USER_AUTHORITY`: Must be `supabase`
- `NODE_ENV=production`: All above enforced

**Verification level:** Source (production-config.ts)

---

## 7. HTTP Security Headers

### 7.1 API (Helmet — Phase 10 P2 Fix)

**DEFECT FIXED:** Helmet was not installed. Phase 10 added `helmet@9` to the API:

```typescript
app.use(helmet({
  contentSecurityPolicy: false, // CSP owned by Next.js
  crossOriginEmbedderPolicy: false, // media streaming requires cross-origin
}));
```

Helmet provides: X-Content-Type-Options, HSTS (production), X-DNS-Prefetch-Control, and other hardened defaults.

### 7.2 Web Frontend (security-headers.js)

Comprehensive security headers via Next.js config:

| Header | Value | Production Only |
|--------|-------|-----------------|
| Content-Security-Policy | Full policy with documented exceptions | Both |
| X-Content-Type-Options | `nosniff` | Both |
| Referrer-Policy | `strict-origin-when-cross-origin` | Both |
| Permissions-Policy | camera/mic/geo/payment=() | Both |
| X-Frame-Options | `SAMEORIGIN` | Production |
| Strict-Transport-Security | `max-age=31536000; includeSubDomains` | Production |

### 7.3 CSP Policy

```
default-src 'self';
script-src 'self' 'unsafe-inline' https://www.gstatic.com;
style-src 'self' 'unsafe-inline';
img-src 'self' https: data: blob:;
media-src 'self' https: blob:;
connect-src 'self' https:;
font-src 'self' data:;
object-src 'none';
base-uri 'self';
form-action 'self';
frame-ancestors 'self' (production);
upgrade-insecure-requests (production);
```

Each allowance is documented with justification:
- `script-src 'unsafe-inline'`: Next.js inline bootstrap/hydration
- `www.gstatic.com`: Chromecast sender SDK
- `style-src 'unsafe-inline'`: React inline styles + CSS custom properties
- `img-src https: data: blob:`: Channel logos, posters, MSE poster frames
- `media-src https: blob:`: HLS/DASH segments + MediaSource blobs

**Verification level:** Source (security-headers.js, next.config.js)

---

## 8. Rate Limiting

### 8.1 Local Rate Limiter (BoundedRateLimiter)

- General: 100 requests/minute per IP
- Sensitive (login/register/refresh): 10 requests/minute per IP
- Bounded key store: max 10,000 entries with cleanup
- Trust proxy: false (never trusts XFF header)

### 8.2 Shared Rate Limiter (PostgresRateLimiter)

- Uses PostgreSQL advisory locks (`pg_advisory_xact_lock`) for atomic cross-replica counting
- Uses DB time (`clock_timestamp()`), not replica clocks
- Same limits: 100 general, 10 sensitive per minute
- Prune: deletes expired quota records (LIMIT 500, FOR UPDATE SKIP LOCKED)
- Never falls back to local allowance on DB error (fail-closed)

### 8.3 Rate Limiter Selection

```typescript
if (process.env.RATE_LIMIT_STORE === 'postgres')
  sharedRateLimiter(new PostgresRateLimiter(prisma))
else
  rateLimiter // local
```

Invalid `RATE_LIMIT_STORE` values throw on startup.

**Verification level:** Source + integration (rate limiter compiled in dist, verified in security cert)

---

## 9. Webhook Security (Billing)

| Check | Status |
|-------|--------|
| Raw body preserved | ✅ `verify()` callback in `json()` middleware |
| Signature verification | ✅ Via `PaymentAdapter.verifyWebhook()` |
| Fail-closed (no provider) | ✅ 503 ServiceUnavailable |
| Invalid signature | ✅ 400 BadRequest |
| Idempotency | ✅ `findFirst` + `providerRef @unique` DB constraint |
| No JWT required | ✅ External endpoint (correct) |

**Verification level:** Source + integration (32/32 billing tests pass)

---

## 10. Adversarial Test Results

33/33 adversarial tests pass, covering:
- Path traversal attempts
- SQL injection attempts
- XSS attempts
- Tenant boundary violations
- Token replay attacks
- Rate limit bypass attempts
- Malformed input handling

**Verification level:** Real-infra (live HTTP, 33/33 pass)

---

## 11. Dependency Security

| Check | Result |
|-------|--------|
| `npm audit` | 0 vulnerabilities |
| Dependency count | Bounded (no unnecessary deps) |
| Helmet added | ✅ Phase 10 (P2 fix) |

---

## 12. Security Defects Found and Fixed

| ID | Severity | Description | Status |
|----|----------|-------------|--------|
| Phase 10-SEC-001 | P2 | Helmet not installed on API — missing HTTP security headers | ✅ FIXED: installed helmet@9, added to main.ts |

### Previously Fixed (Phase 8, carried forward)

| ID | Severity | Description | Status |
|----|----------|-------------|--------|
| P8-SEC-001 | P0 | `revoke-all` endpoint missing `JwtAuthGuard` | ✅ FIXED |
| P8-SEC-002 | P1 | `JwtAuthGuard` missing tenantId defense-in-depth check | ✅ FIXED |
| P8-SEC-003 | P1 | Webhook raw body not preserved for HMAC | ✅ FIXED |
| P8-SEC-004 | P1+P2 | Checkout missing UUID validation | ✅ FIXED |

---

## 13. Security Assessment

| Criterion | Rating | Notes |
|-----------|--------|-------|
| Authentication | ✅ Excellent | Hybrid Supabase+JWT, enforced secret standards |
| Authorization | ✅ Excellent | RLS + defense-in-depth tenantId |
| Input validation | ✅ Good | Global ValidationPipe + DTOs + manual validation |
| SQL injection | ✅ None | All parameterized via Prisma |
| Command injection | ✅ None | spawn/execFile, no shell |
| XSS | ✅ None | No dangerouslySetInnerHTML, comprehensive CSP |
| SSRF | ✅ Protected | Loopback/IP rejection in URL validators |
| Secrets management | ✅ Excellent | No secrets in code, production config enforced |
| HTTP headers | ✅ Excellent | Helmet + Next.js security headers |
| Rate limiting | ✅ Excellent | Local + postgres-shared with advisory locks |
| Webhook security | ✅ Excellent | Raw body, fail-closed, idempotent |
| Adversarial testing | ✅ Verified | 33/33 pass |
| Dependencies | ✅ Clean | 0 vulnerabilities |

**No outstanding P0/P1 security defects. One P2 fixed (Helmet).**

---

## Conclusion

The Cloud Play security posture is strong across all dimensions. Authentication uses a hybrid Supabase+JWT model with enforced secret standards. Authorization leverages PostgreSQL RLS with defense-in-depth tenantId validation. No injection vectors exist (SQL, command, or XSS). Rate limiting is available in both local and shared (postgres-backed) modes. The one defect found (missing Helmet) has been fixed. 123 security tests pass with zero failures.

**Security classification: PRODUCTION READY.**
