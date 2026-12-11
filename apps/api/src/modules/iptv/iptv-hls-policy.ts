/**
 * IPTV-specific HLS manifest validation.
 *
 * The existing `parseHls` (external-policy.ts) rejects every `#EXT-X-KEY` as
 * "drm_protected" — appropriate for the operator-side reverse proxy, but too
 * strict for the consumer IPTV proxy: AES-128 envelope encryption (METHOD=
 * AES-128 with a URI-delivered key) is standard HLS, NOT DRM. The key is plain
 * bytes served over HTTP and can be safely rewritten through the segment proxy.
 *
 * This validator allows AES-128/AES-128-CTR envelope encryption (rewriting the
 * key URI through the proxy) while still failing closed for actual DRM key
 * formats (FairPlay `com.apple.streamingkeydelivery`, Widevine
 * `com.widevine.alpha`, PlayReady `com.microsoft.playready`) and SAMPLE-AES.
 *
 * Also enforces: well-formed #EXTM3U, http(s) refs, same-origin segments,
 * no `URI=` without quotes, size/row caps.
 */

/** DRM key formats that require a license server + CDM — never proxied. */
const DRM_KEYFORMATS = [
  'com.apple.streamingkeydelivery',
  'com.apple.streamingkeydelivery.v1',
  'com.widevine.alpha',
  'com.microsoft.playready',
  'com.microsoft.playready.recommendation',
  'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed', // Widevine UUID
];

export type HlsValidationResult =
  | { result: 'reachable_and_hls_valid'; kind: 'master' | 'media' }
  | { result: 'malformed_playlist' | 'drm_protected' | 'unsupported_codec' | 'too_large' };

export function validateIptvHls(text: string, base: URL): HlsValidationResult {
  if (typeof text !== 'string' || !text.trimStart().startsWith('#EXTM3U')) return { result: 'malformed_playlist' };
  if (text.length > 2 * 1024 * 1024) return { result: 'too_large' };

  const lines = text.split(/\r?\n/);
  // Reject URI= without quotes (ambiguous/injection vector).
  if (lines.some(line => /URI=(?!")/.test(line))) return { result: 'malformed_playlist' };

  // Check encryption: allow AES-128 envelope; reject DRM key formats + SAMPLE-AES.
  for (const line of lines) {
    const trimmed = line.trim();
    const keyMatch = /^#EXT-X-(?:SESSION-)?KEY:/i.exec(trimmed);
    if (!keyMatch) continue;
    // METHOD=NONE is a reset — always allowed.
    if (/METHOD=NONE/i.test(trimmed)) continue;
    // Reject SAMPLE-AES (Apple DRM).
    if (/METHOD=SAMPLE-AES/i.test(trimmed)) return { result: 'drm_protected' };
    // Reject DRM key formats.
    if (DRM_KEYFORMATS.some(fmt => trimmed.includes(`KEYFORMAT="${fmt}"`) || trimmed.includes(`KEYFORMAT='${fmt}'`))) {
      return { result: 'drm_protected' };
    }
    // AES-128 and AES-128-CTR are standard envelope encryption — allowed.
    // The key URI will be rewritten through the segment proxy.
    if (!/METHOD=AES-128/i.test(trimmed)) {
      // Unknown method — fail closed.
      return { result: 'drm_protected' };
    }
    // AES-128 MUST have a URI (the key delivery URL). Without it, the stream
    // is not playable and likely malformed.
    if (!/URI="/.test(trimmed)) return { result: 'malformed_playlist' };
  }

  // Codec check (same allowlist as the existing policy).
  const codecs = [...text.matchAll(/\bCODECS="([^"]+)"/g)].flatMap((m) => m[1].split(','));
  if (codecs.some((c) => !/^(?:avc1\.[a-f0-9]{6}|mp4a\.40\.2|wvtt|av01\.[a-f0-9.]+|hev1\.[a-f0-9.]+|hvc1\.[a-f0-9.]+|mp4a\.40\.[0-9]+)$/i.test(c.trim()))) {
    return { result: 'unsupported_codec' };
  }

  const trimmedLines = lines.map((l) => l.trim()).filter(Boolean);
  const refs = trimmedLines.filter((l) => !l.startsWith('#'));
  if (refs.length === 0 || refs.length > 10000) return { result: 'malformed_playlist' };

  // Validate refs resolve to http(s) same-origin.
  try {
    for (const ref of refs) {
      const url = new URL(ref, base);
      if (!['https:', 'http:'].includes(url.protocol) || url.origin !== base.origin || url.username || url.password || url.hash) {
        return { result: 'malformed_playlist' };
      }
    }
  } catch {
    return { result: 'malformed_playlist' };
  }

  const master = trimmedLines.some((l) => l.startsWith('#EXT-X-STREAM-INF:'));
  if (!master && (!trimmedLines.some((l) => l.startsWith('#EXTINF:')) || !trimmedLines.some((l) => /^#EXT-X-TARGETDURATION:[1-9][0-9]*$/.test(l)))) {
    return { result: 'malformed_playlist' };
  }
  return { result: 'reachable_and_hls_valid', kind: master ? 'master' : 'media' };
}
