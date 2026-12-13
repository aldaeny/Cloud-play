/**
 * Security response headers.
 *
 * Kept in its own module so the policy is reviewable and unit-testable rather
 * than buried in next.config.js.
 *
 * CSP notes — every allowance below exists because the app genuinely needs it:
 *   • script-src 'unsafe-inline'  — Next.js emits inline bootstrap/hydration
 *     scripts. Removing this without a nonce pipeline breaks hydration, so it
 *     stays until nonces are wired through the document.
 *   • script-src www.gstatic.com  — the player's Chromecast sender loads
 *     Google's Cast SDK from this exact origin (see player/castWeb.ts). Without
 *     it the existing cast button silently stops working.
 *   • style-src 'unsafe-inline'   — React `style={{…}}` props and the appearance
 *     layer set CSS custom properties at runtime.
 *   • img-src https: data: blob:  — channel logos and film posters come from
 *     arbitrary broadcaster CDNs; MSE poster frames use blob:.
 *   • media-src https: blob:      — HLS/DASH segments plus MediaSource blobs.
 *   • connect-src https:          — Supabase auth/sync, the same-origin API
 *     routes, and hls.js/dash.js segment + manifest fetches.
 *
 * `frame-ancestors 'self'` is the modern replacement for X-Frame-Options and is
 * relaxed outside production so Arena previews can still iframe the app.
 */

/** @param {boolean} isProduction */
function contentSecurityPolicy(isProduction) {
  // In development, the API and stream proxy run on localhost over HTTP.
  // In production, streams are served over HTTPS from the configured domain.
  // When the API itself is on localhost (local/staging even in production mode),
  // we must allow localhost media/connect and skip upgrade-insecure-requests
  // or the browser will upgrade HTTP to HTTPS and break all local requests.
  // API_INTERNAL_URL defaults to http://localhost:3000 in play.ts when unset.
  const apiUrl = process.env.API_INTERNAL_URL || 'http://localhost:3000';
  const apiIsLocalhost = /https?:\/\/(localhost|127\.0\.0\.1)/.test(apiUrl);
  const allowLocalhost = !isProduction || apiIsLocalhost;
  const mediaAndConnectExtra = allowLocalhost ? ' http://localhost:* http://127.0.0.1:*' : '';
  const directives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data: blob:",
    `media-src 'self' https: blob:${mediaAndConnectExtra}`,
    `connect-src 'self' https:${mediaAndConnectExtra}`,
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    isProduction ? "frame-ancestors 'self'" : 'frame-ancestors *',
    ...(isProduction && !apiIsLocalhost ? ['upgrade-insecure-requests'] : []),
  ];
  return directives.join('; ');
}

/** @param {boolean} isProduction */
function securityHeaders(isProduction) {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(isProduction) },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-DNS-Prefetch-Control', value: 'off' },
    // Camera/mic/geolocation are never used; keep them denied. PiP and
    // fullscreen are required by the player.
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), fullscreen=(self), picture-in-picture=(self)' },
    ...(isProduction
      ? [
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
      ]
      : []),
  ];
}

module.exports = { securityHeaders, contentSecurityPolicy };
