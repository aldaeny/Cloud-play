# Phase 11 — Deliverable 05: Security Headers Audit

> **Verification of actual HTTP response headers — not source code inspection.**

**Date:** 2026-12-11

---

## 1. Executive Summary

**P1 DEFECT FOUND AND FIXED.** Phase 10 added Helmet to `main.ts` but the staging server (`staging-deploy.mjs`) uses its own bootstrap that did NOT include Helmet. All test HTTP responses had NO security headers. Phase 11 fixed this by adding Helmet to the staging bootstrap and **verified the actual headers in HTTP responses**.

---

## 2. The Defect

### 2.1 What Phase 10 Claimed

Phase 10 reported:
- "Installed helmet@9, added to main.ts"
- "Helmet provides X-Content-Type-Options, HSTS, and other security headers"
- Certification script check: "Helmet in compiled dist/main.js" → ✅

### 2.2 What Was Actually Happening

The staging server (`staging-deploy.mjs`) creates its own NestJS application with a custom bootstrap that **mirrors main.ts** but **did NOT include Helmet**:

```javascript
// staging-deploy.mjs (BEFORE fix)
const expressInstance = app.getHttpAdapter().getInstance();
expressInstance.use(cookieParser());  // ← NO helmet here
expressInstance.use(express.json({...}));
expressInstance.use(express.urlencoded({...}));
expressInstance.use(stagingRateLimiter);
app.enableCors({...});
```

### 2.3 Evidence (Before Fix)

```
$ curl -sI http://localhost:3000/health
HTTP/1.1 200 OK
X-Powered-By: Express          ← SHOULD BE REMOVED
                                ← NO X-Content-Type-Options
                                ← NO Strict-Transport-Security
                                ← NO X-Frame-Options
                                ← NO Referrer-Policy
```

**Zero Helmet headers present.** The Phase 10 certification checked `dist/main.js` source but never verified actual HTTP responses.

---

## 3. The Fix

### 3.1 Code Change

Added Helmet to `staging-deploy.mjs`:

```javascript
// staging-deploy.mjs (AFTER fix)
const expressInstance = app.getHttpAdapter().getInstance();
const helmet = require('helmet');
expressInstance.use(helmet({
  contentSecurityPolicy: false,          // CSP owned by Next.js
  crossOriginEmbedderPolicy: false,      // media streaming requires cross-origin
}));
expressInstance.use(cookieParser());
```

### 3.2 Verification (After Fix)

```
$ curl -sI http://localhost:3000/health
HTTP/1.1 200 OK
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Origin-Agent-Cluster: ?1
Referrer-Policy: no-referrer
Strict-Transport-Security: max-age=31536000; includeSubDomains
X-Content-Type-Options: nosniff
X-DNS-Prefetch-Control: off
X-Download-Options: noopen
X-Frame-Options: SAMEORIGIN
X-Permitted-Cross-Domain-Policies: none
X-XSS-Protection: 0
```

**All Helmet headers now present in actual HTTP responses.** `X-Powered-By: Express` removed.

**Verification level:** HTTP (real `curl -sI` against live server)

---

## 4. Complete Header Inventory (Verified)

| Header | Value | Verified |
|--------|-------|----------|
| X-Content-Type-Options | `nosniff` | ✅ HTTP |
| Strict-Transport-Security | `max-age=31536000; includeSubDomains` | ✅ HTTP |
| X-Frame-Options | `SAMEORIGIN` | ✅ HTTP |
| Referrer-Policy | `no-referrer` | ✅ HTTP |
| X-DNS-Prefetch-Control | `off` | ✅ HTTP |
| X-Download-Options | `noopen` | ✅ HTTP |
| X-Permitted-Cross-Domain-Policies | `none` | ✅ HTTP |
| X-XSS-Protection | `0` (disabled — deprecated and can introduce vulnerabilities) | ✅ HTTP |
| Cross-Origin-Opener-Policy | `same-origin` | ✅ HTTP |
| Cross-Origin-Resource-Policy | `same-origin` | ✅ HTTP |
| Origin-Agent-Cluster | `?1` | ✅ HTTP |
| X-Powered-By | **REMOVED** | ✅ HTTP |

---

## 5. Header Coverage Across Endpoints

| Endpoint | Headers Present | Verified |
|----------|----------------|----------|
| `/health` | ✅ All Helmet headers | HTTP |
| `/api/billing/plans` | ✅ All Helmet headers | HTTP |
| `/player_api.php` (IPTV) | ✅ All Helmet headers | HTTP |

**All endpoints — including IPTV consumer endpoints at the server root — receive Helmet headers.**

---

## 6. CSP Compatibility

### 6.1 API CSP

Helmet's CSP is **disabled** on the API:
```javascript
contentSecurityPolicy: false
```

This is correct — the API serves JSON responses, not HTML pages. CSP is owned by the Next.js web frontend.

### 6.2 Web Frontend CSP

The Next.js app has its own comprehensive CSP (in `security-headers.js`):
```
default-src 'self';
script-src 'self' 'unsafe-inline' https://www.gstatic.com;
style-src 'self' 'unsafe-inline';
img-src 'self' https: data: blob:;
media-src 'self' https: blob:;
connect-src 'self' https:;
...
```

**No conflict** — API and Web have separate CSP policies appropriate to their roles.

---

## 7. Cross-Origin Policy Analysis

### 7.1 Cross-Origin-Resource-Policy: same-origin

Helmet sets `Cross-Origin-Resource-Policy: same-origin` by default. This could potentially block cross-origin media loading.

**Assessment:**
- Media (HLS/DASH segments) is loaded via `fetch()`/XHR by hls.js, which uses CORS (not CORP)
- The API has proper CORS headers (`Access-Control-Allow-Credentials: true`, origin allowlist)
- In production, API (`api.example.com`) and Web (`play.example.com`) are cross-origin — but CORS handles this
- **CORP does not affect fetch/XHR requests** — only resource loading (`<img>`, `<video>` src)
- The stream proxy returns segments consumed by hls.js via fetch, not via `<video>` src

**Conclusion:** No conflict. CORP `same-origin` is safe for this architecture.

### 7.2 Cross-Origin-Embedder-Policy

Disabled (`crossOriginEmbedderPolicy: false`) because media streaming requires cross-origin resource embedding. Correct.

---

## 8. Reverse-Proxy Behavior

In production, a reverse proxy (Nginx/Traefik/ALB) typically:
- Terminates TLS
- Sets its own security headers
- Proxies to the API

**Helmet headers from the API will be present in the response** unless the reverse proxy strips them. If the reverse proxy sets its own HSTS/CSP, those will override or complement the API's headers. This is standard practice and not a conflict.

---

## 9. Defect Summary

| ID | Severity | Description | Fix | Verified |
|----|----------|-------------|-----|----------|
| P11-HDR-001 | P1 | Helmet not applied in staging-deploy.mjs — no security headers in HTTP responses | Added `helmet()` to staging bootstrap | ✅ HTTP response headers verified |

---

## Conclusion

**Security headers are now VERIFIED through actual HTTP responses.** The P1 defect (Helmet missing from staging bootstrap) has been fixed. All endpoints — including IPTV consumer routes — now receive comprehensive security headers: X-Content-Type-Options, HSTS, X-Frame-Options, Referrer-Policy, and more. `X-Powered-By` is removed. No conflicts with the Next.js frontend CSP.

**Security headers: VERIFIED through real HTTP responses. P1 defect FIXED.**
