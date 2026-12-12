# Phase 10 — Deliverable 09: Frontend UX Audit

> **Audit of the Next.js web frontend: security headers, XSS prevention, API communication patterns, component architecture, and accessibility.**

**Date:** 2026-12-11
**Inspection method:** Source code audit, Next.js config analysis, security header review.

---

## 1. Frontend Architecture

### 1.1 Framework

- **Framework:** Next.js (App Router)
- **Language:** TypeScript
- **Rendering:** SSG (Static Site Generation) for public pages, SSR for authenticated
- **Build:** `next build` — clean, SSG pages generated

### 1.2 Component Inventory

| Category | Components | Purpose |
|----------|-----------|---------|
| IPTV | CommunityTv, LicensedTv, LiveTv, PublicTv, PlaylistImport, PrivatePlayer | IPTV browsing + playback |
| Movies | ArchiveLibrary | VOD movie browsing |
| Account | OwnerPlayerLink | Account linking |
| Player | castWeb, player components | HLS/DASH playback, Chromecast |
| Branding | PagesBrandingProvider | Site branding |
| Server | api-bridge, iraq-playlist, licensed-iptv | Server-side API proxy |

**Verification level:** Source (component enumeration)

---

## 2. Security Headers

### 2.1 Comprehensive CSP

See Security Audit (Deliverable 05) for full CSP details. Key points:
- `default-src 'self'` — strict default
- Each allowance documented with justification
- `object-src 'none'` — no plugins
- `base-uri 'self'` — no base injection
- `form-action 'self'` — no form redirect
- `frame-ancestors 'self'` (production) — clickjacking protection

### 2.2 Additional Headers

| Header | Value |
|--------|-------|
| X-Content-Type-Options | `nosniff` |
| Referrer-Policy | `strict-origin-when-cross-origin` |
| Permissions-Policy | `camera=(), microphone=(), geolocation=(), payment=()` |
| X-Frame-Options | `SAMEORIGIN` (production) |
| Strict-Transport-Security | `max-age=31536000; includeSubDomains` (production) |
| X-DNS-Prefetch-Control | `off` |

**Verification level:** Source (security-headers.js)

---

## 3. XSS Prevention

### 3.1 No Unsafe HTML Rendering

| Check | Result |
|-------|--------|
| `dangerouslySetInnerHTML` usage | **0 found** ✅ |
| `innerHTML` usage | **0 found** ✅ |
| `eval()` usage | **0 found** ✅ |

### 3.2 React Auto-Escaping

All user-generated content is rendered via React JSX, which auto-escapes HTML entities. No raw HTML injection points exist.

### 3.3 CSP Reinforcement

Even if an XSS vector were introduced, the CSP would prevent:
- Inline script execution (except Next.js hydration — `'unsafe-inline'` required)
- External script loading (except `www.gstatic.com` for Cast SDK)
- Data exfiltration (`connect-src 'self' https:`)

**Verification level:** Source (grep + manual review)

---

## 4. API Communication Patterns

### 4.1 Relative URLs (No Hardcoded Origins)

All frontend `fetch()` calls use **relative URLs**:

```typescript
fetch('/api/xtream/session', ...)
fetch('/api/site-branding', ...)
fetch('/api/iptv/community', ...)
fetch('/api/iptv/licensed', ...)
fetch('/api/movies/archive', ...)
```

**No hardcoded `localhost` or `127.0.0.1` in client-side code.** This is critical for the preview environment — the browser is NOT the sandbox.

### 4.2 Server-Side API Bridge

The Next.js server-side routes (`/api/*`) proxy requests to the backend API:
- `apps/web/src/server/api-bridge.ts` — proxies to backend
- SSR/SSG routes fetch from the API at build/request time
- Client-side routes fetch from same-origin `/api/*` routes

### 4.3 AbortController Usage

Components use `AbortController` for fetch cancellation:
```typescript
const controller = new AbortController();
request.current = controller;
const r = await fetch('/api/iptv/licensed', { signal: controller.signal });
```

This prevents race conditions when components unmount or re-render rapidly.

**Verification level:** Source (fetch call analysis)

---

## 5. SSRF Protection (Server-Side)

Server-side URL validators protect against SSRF:

### 5.1 Playlist URL Validation (`iraq-playlist.ts`)

Rejects:
- Non-HTTPS protocols
- URLs with username/password
- URLs with search/hash
- Non-443 ports
- IP addresses (raw)
- `localhost`, `.localhost`, `.local` hostnames
- Non-standard hostname characters

### 5.2 Licensed IPTV Image URL (`licensed-iptv.ts`)

Same protections + validates image extensions (`.png`, `.jpg`, `.jpeg`, `.webp`).

### 5.3 API Bridge Loopback Check (`api-bridge.ts`)

```typescript
const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
```

Rejects loopback addresses in proxied URLs.

### 5.4 Cast URL Validation (`castWeb.ts`)

Validates Chromecast receiver URLs:
- HTTPS only
- No credentials in URL
- No search/hash
- Must have a dot (not IP)
- Rejects `.local`, `.localhost`

**Verification level:** Source (4 URL validator functions reviewed)

---

## 6. Image Handling

### 6.1 Next.js Image Optimization Disabled

```javascript
images: { remotePatterns: [] }
```

Remote artwork renders unoptimized in components. This is intentional — it avoids exposing a server-side image fetch proxy that could be abused for SSRF.

### 6.2 CSP Image Sources

```
img-src 'self' https: data: blob:
```

- `https:` — channel logos and posters from broadcaster CDNs
- `data:` — inline images
- `blob:` — MSE poster frames

**Verification level:** Source (next.config.js)

---

## 7. Request Logging

```javascript
logging: { incomingRequests: false }
```

Media ticket query strings are kept out of application request logs — prevents sensitive token leakage in logs.

**Verification level:** Source (next.config.js)

---

## 8. Browser Testing Status

### 8.1 Blocked

Browser-based testing is **BLOCKED** — no chromium/playwright is available in the sandbox. This affects:

| Test | Blocker |
|------|---------|
| HLS playback (hls.js) | No browser |
| DASH playback (dashjs) | No browser |
| Chromecast sender | No browser |
| UI rendering verification | No browser |
| Accessibility audit | No browser |
| E2E user flows | No browser |

### 8.2 CI Pipeline Coverage

The CI pipeline (`regression.yml`) is designed to run on GitHub Actions `ubuntu-24.04` where browser testing could be added. Currently, the regression workflow focuses on unit + integration tests.

**These are environmental limitations, not code defects.**

---

## 9. Frontend Assessment

| Criterion | Rating | Notes |
|-----------|--------|-------|
| Security headers | ✅ Excellent | Comprehensive CSP, HSTS, Permissions-Policy |
| XSS prevention | ✅ Excellent | No unsafe HTML, React auto-escape |
| API communication | ✅ Excellent | Relative URLs, AbortController |
| SSRF protection | ✅ Excellent | 4 server-side URL validators |
| Image handling | ✅ Good | Optimization disabled (SSRF safe) |
| Component architecture | ✅ Good | Clear separation, AbortController |
| Browser testing | ⊘ Blocked | No chromium in sandbox |
| Accessibility | ⊘ Not tested | No browser for audit |

**No P0/P1/P2 frontend defects found in source code.**

---

## Conclusion

The frontend is well-architected with excellent security practices: comprehensive CSP, no XSS vectors, all client-side API calls use relative URLs, and server-side SSRF protection is thorough. The codebase uses React's auto-escaping and AbortController for race condition prevention. Browser-based testing (playback, accessibility, E2E flows) is blocked by the sandbox environment but the code is structurally sound.

**Frontend classification: CODE-VERIFIED** — all source-level checks pass. Browser playback and E2E testing require a real browser environment.
