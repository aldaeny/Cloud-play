# Cloud Play IPTV — Security Report

**Branch:** `arena/4a7d7f39-cloud-play` · **Commit:** `134ed2c`

This report covers the security posture of the IPTV consumer surface
(`player_api.php`, `get.php`, `xmltv.php`, `/iptv/stream`, `/iptv/segment`) and
the admin REST surface added in this engagement, plus inherited controls.

## 1. Threat model summary

The IPTV surface exposes catalog + streaming to IPTV clients that authenticate
with username/password. The principal threats are: credential theft, account
sharing/connection abuse, upstream credential/URL leakage, SSRF/open-proxy via
arbitrary URLs, token replay, tenant cross-talk, and secret reflection in
rewritten manifests.

## 2. Controls implemented (evidence-based)

### 2.1 Credential security at rest
- **IPTVAccount passwords:** argon2id (`argon2.hash`, type `argon2id`). Verified
  by `iptv-account.service.spec.ts` (hash stored ≠ plaintext; `argon2.verify`
  round-trip).
- **M3U source URLs / upstream endpoints:** AES-256-GCM via the existing
  `XtreamServersService` vault (`encryptSecret`/`decryptSecret`, 12-byte IV +
  auth tag, key `XTREAM_ENCRYPTION_KEY` 64-hex). Tampered ciphertext throws
  opaque errors. Verified by `m3u-source.service.spec.ts` (stored URL ≠
  plaintext; decrypt round-trip).
- **Never echoed:** `user_info.password` is always `""`; account/source list
  responses exclude `passwordHash`/`passwordEncrypted`/`urlEncrypted`. Verified
  by `xtream-api.http.spec.ts` and shaper tests.

### 2.2 Authentication & authorization
- **XtreamAccountGuard:** reads `username`/`password` query params, calls
  `authenticate()` (argon2 verify + status + expiry), returns `401` before any
  catalog DB access. Verified by `xtream-api.http.spec.ts` (missing creds → 401,
  `iPTVAccount.findFirst` not called).
- **Stream proxy re-auth:** every `/iptv/stream/:token` and `/iptv/segment/:enc`
  request re-checks the account by id (`authenticateById`); a token issued for
  an account that is later disabled returns `403` (fail-closed on revoked
  rights). Verified by `iptv-stream-proxy.service.spec.ts` and the HTTP
  "account now inactive" test.

### 2.3 Signed playback tokens
- **HMAC-SHA256** stream tokens (`stream-token.ts`) bound to
  `accountId.tenantId.streamId.type.output.issuedAt.ttl`; secret ≥32 chars
  (`IPTV_STREAM_TOKEN_SECRET`, falls back to `JWT_SECRET`). Default TTL 4h.
- Tampered/expired/wrong-secret tokens rejected via `timingSafeEqual`.
  Verified by `stream-token.spec.ts` (8 cases: valid, tampered, expired,
  wrong-secret, malformed, bad type/output, short secret, playback path).
- Tokens carry **no upstream URL**; the origin is resolved server-side only on
  validation.

### 2.4 Concurrent stream / connection limits
- `IPTVConnection` rows enforce `IPTVAccount.maxConnections`.
  `registerConnection()` prunes expired, counts active, refuses when at limit.
  Verified by `iptv-account.service.spec.ts` and the HTTP
  `connection_error: max_connections_reached` test.

### 2.5 SSRF / open-proxy / path-traversal prevention
- **`pinnedProviderRequest`** (reused from `common/pinned-provider-request.ts`)
  validates scheme/host/port, disables redirects, enforces TLS unless
  `EXTERNAL_ALLOW_CLEARTEXT_MEDIA=true`, caps body, classifies transport errors.
- **M3U parser** drops non-`http(s)` URLs (`file:`, `data:` rejected) — verified
  by `m3u-parser.spec.ts`.
- **Segment same-origin containment:** `/iptv/segment` resolves the segment URL
  relative to the manifest base and rejects cross-origin segment hosts
  (`CROSS_ORIGIN_SEGMENT_DENIED`). Verified by the proxy spec contract.
- **Object-storage keys rejected** by the proxy
  (`VOD_OBJECT_STORAGE_NOT_CONFIGURED`) — no fake passthrough of non-HTTP
  upstreams. Verified by `iptv-stream-proxy.service.spec.ts`.
- **Manifest depth limit:** segment tickets carry `depth ≤ 3`.

### 2.6 Secret-reflection denial
- Rewritten HLS manifests are scanned for the upstream origin and URL query
  secrets; if reflected, the response is rejected
  (`PROVIDER_SECRET_REFLECTION_DENIED`). (Inherited pattern from
  `external-playback.controller.ts`, applied in `iptv-stream-proxy.service.ts`.)

### 2.7 Tenant isolation
- Every catalog/proxy query scopes by the authenticated account's `tenantId`.
  Verified by `xtream-api.http.spec.ts` ("account A cannot see tenant B
  channels" — asserts the `findMany` where clause includes `tenantId`).
- RLS default-deny migration (`20261110010000_backend_rls_default_deny`) remains
  in force at the DB layer.

### 2.8 Rate limiting & headers
- Global rate limiter (100/min general, 10/min auth) installed in `main.ts`
  applies to the admin REST surface; the `.php` surface inherits Express
  middleware.
- `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff` on
  manifests and proxied bytes.

### 2.9 Input validation
- `ValidationPipe` (whitelist + transform) global; M3U/XMLTV parsers validate
  structure and reject malformed input (control chars, bad dates, oversized
  payloads, row caps). XMLTV date ranges validated (month ≤12, day ≤31, etc.).

## 3. Verified by test (executed)

| Control | Test file | Result |
|---|---|---|
| Missing/bad creds → 401 before DB | `xtream-api.http.spec.ts` | ✅ |
| argon2id password hashing | `iptv-account.service.spec.ts` | ✅ |
| AES-256-GCM URL encryption | `m3u-source.service.spec.ts` | ✅ |
| Token tamper/expiry/wrong-secret rejection | `stream-token.spec.ts` | ✅ |
| Connection limit enforcement | `iptv-account.service.spec.ts`, `xtream-api.http.spec.ts` | ✅ |
| Tenant isolation | `xtream-api.http.spec.ts` | ✅ |
| Proxy fail-closed on revoked account | `xtream-stream-proxy.service.spec.ts`, `xtream-api.http.spec.ts` | ✅ |
| Invalid token → 403 | `iptv-stream-proxy.service.spec.ts` | ✅ |
| VOD object-key rejection (no fake passthrough) | `iptv-stream-proxy.service.spec.ts` | ✅ |
| Admin routes protected (401) | `iptv-admin.http.spec.ts` | ✅ |
| M3U non-http URL rejection | `m3u-parser.spec.ts` | ✅ |
| XMLTV malformed-date dropping | `xmltv-parser.spec.ts` | ✅ |

## 4. Known limitations / residual risks (honest)

1. **Stateless tokens are replayable until expiry.** A stolen token is valid
   until its TTL (4h default) elapses, though account revocation still blocks the
   proxy (re-auth by id). A per-session DB lease (like the existing
   `ExternalPlaybackLease`) would tighten this; trade-off is DB load per
   segment. Recommended hardening: shorten TTL + add a revocation list.
2. **`XtreamAccountGuard` uses query-param credentials.** This is inherent to
   the Xtream protocol (clients send `?username=&password=`). TLS termination at
   the edge (nginx) is therefore mandatory so credentials are not on the wire in
   cleartext. Documented in the deployment guide.
3. **Single-tenant username lookup.** `authenticate` does `findFirst({username})`
   across tenants. For multi-tenant deployments, keep IPTV usernames globally
   unique or set `DEFAULT_TENANT_ID`. Documented.
4. **No VOD object-storage proxy.** The proxy handles HTTP(S) upstreams (live
   HLS) fully; VOD `.mp4` from object storage is rejected honestly rather than
   exposed via a presigned URL. The existing `/api/playback/*` VOD delivery path
   covers platform users.
5. **`StaffUser` has no disable/status field** (inherited gap noted in the
   existing auth matrix) — admin staff revocation is not implemented.
6. **Sandbox has no live DB/FFmpeg/Docker** — security controls are verified via
   mocked-Prisma unit/HTTP tests matching the existing baseline, not live
   integration. The crypto, token, and SSRF logic is exercised for real; the
   upstream fetch path is network-bound and validated by code review + the
   existing `pinned-provider-request.spec.ts`.

## 5. Recommendation: edge TLS + secrets

- Terminate TLS at nginx; redirect HTTP→HTTPS; do not log query strings.
- Generate dedicated `IPTV_STREAM_TOKEN_SECRET` (≥32 chars), distinct from
  `JWT_SECRET`.
- Rotate `XTREAM_ENCRYPTION_KEY` procedure documented (re-encrypt on rotation).
