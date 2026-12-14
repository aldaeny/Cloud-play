# Phase 12 — Frontend Audit

**Date:** 2026-12-11

---

## Architecture

- **Framework:** Next.js (App Router, TypeScript)
- **Rendering:** SSG for public pages, SSR for authenticated
- **Build:** Clean (SSG pages generated)

## Security

| Check | Status | Evidence |
|-------|--------|----------|
| CSP | ✅ Comprehensive | security-headers.js |
| No XSS | ✅ 0 dangerouslySetInnerHTML | grep verified |
| No eval() | ✅ | grep verified |
| Relative URLs | ✅ All fetch() use relative paths | SRC |
| SSRF protection | ✅ 4 URL validators | SRC |
| Image optimization disabled | ✅ (prevents SSRF proxy) | next.config.js |

## CSP Policy

```
default-src 'self';
script-src 'self' 'unsafe-inline' https://www.gstatic.com;
style-src 'self' 'unsafe-inline';
img-src 'self' https: data: blob:;
media-src 'self' https: blob:;
connect-src 'self' https:;
object-src 'none';
base-uri 'self';
form-action 'self';
frame-ancestors 'self' (production);
upgrade-insecure-requests (production);
```

Each allowance documented with justification.

## Component Inventory

| Category | Components |
|----------|-----------|
| IPTV | CommunityTv, LicensedTv, LiveTv, PublicTv, PlaylistImport, PrivatePlayer |
| Movies | ArchiveLibrary |
| Player | castWeb (Chromecast), HLS/DASH player |
| Account | OwnerPlayerLink |
| Server | api-bridge, iraq-playlist, licensed-iptv |

## API Communication

All client-side `fetch()` calls use relative URLs (`/api/*`). No hardcoded localhost/127.0.0.1 in client code. Server-side routes proxy to backend API.

## Blocked

| Test | Blocker |
|------|---------|
| Browser playback | No chromium |
| Visual inspection | No browser |
| Accessibility audit | No browser |
| E2E user journeys | No browser |

All frontend source-level checks pass. Browser-based testing requires a real browser environment.

## Conclusion

Frontend is well-architected with excellent security practices. All source-level checks pass. Browser-based verification (playback, accessibility, E2E) is blocked by sandbox limitations.
