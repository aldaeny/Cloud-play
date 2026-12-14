# Phase 7 — Streaming Test Results (Phase C)

**Date:** 2026-12-11  
**Evidence category:** real streaming, automated tests

## Test Execution

```
Script: apps/api/scripts/phase7-streaming-validation.mjs
Node.js: v22.22.3
FFmpeg: n9.0.2
Date: 2026-12-11
```

## Results Summary

```
Passed: 27 | Failed: 0 | Blocked: 3
Result: ✅ ALL ACHIEVABLE STREAMING CHECKS PASS
Blocked: 3 items honestly reported (sandbox limitations)
```

## Detailed Results

### FFmpeg Transcoding Tests

```
✓ FFmpeg generates valid live HLS manifest
  - Source: testsrc2 (640x360, 30fps, 10s) + sine (440Hz)
  - Output: H.264/AAC HLS with #EXTM3U, #EXTINF, .ts segments

✓ Live HLS segments are valid .ts files
  - MPEG-TS sync byte (0x47) verified on each segment
  - Minimum segment size (188 bytes) verified

✓ FFmpeg generates 720p VOD HLS
  - Source: testsrc2 (1280x720, 30fps, 8s)
  - Output: H.264/AAC HLS playlist

✓ FFmpeg generates 360p VOD HLS
  - Source: testsrc2 (640x360, 30fps, 8s)
  - Output: H.264/AAC HLS playlist

✓ Multi-bitrate master playlist has variant streams
  - 2 variants: 1280x720 (2Mbps) + 640x360 (800Kbps)
  - #EXT-X-STREAM-INF declarations verified
```

### HLS Policy Validator Tests

```
✓ HLS policy accepts real live manifest → reachable_and_hls_valid (media)
✓ HLS policy accepts master playlist → reachable_and_hls_valid (master)
✓ HLS policy accepts VOD media playlist → reachable_and_hls_valid (media)
✓ HLS policy rejects malformed playlist → malformed_playlist
✓ HLS policy rejects oversized playlist → too_large
```

### Stream Token Tests

```
✓ Token sign and verify lifecycle
  - Sign: signStreamToken('acc-001', 'tenant-001', 'stream-001', 'live', 'hls', 3600)
  - Verify: payload matches all fields (accountId, tenantId, streamId, type, output)
  
✓ Token rejects tampered signature (token + 'X' → null)
✓ Token rejects empty/null input ('' → null, 'garbage' → null)
✓ Token rejects verification with different secret
✓ Playback path: /iptv/stream/{token}.m3u8
```

### SSRF Defense Tests (12 cases)

```
✓ Rejects loopback IPv4: 127.0.0.1
✓ Rejects private 10.x: 10.0.0.1
✓ Rejects private 172.16.x: 172.16.0.1
✓ Rejects private 192.168.x: 192.168.1.1
✓ Rejects link-local: 169.254.1.1
✓ Rejects CGNAT: 100.64.0.1
✓ Rejects unspecified: 0.0.0.0
✓ Rejects loopback IPv6: ::1
✓ Rejects ULA IPv6: fc00::1
✓ Rejects multicast: 224.0.0.1
✓ Accepts public IPv4: 8.8.8.8
✓ Accepts public IPv4: 1.1.1.1
```

### Blocked Items

```
⊘ Browser E2E playback validation
  BLOCKED: No browser available in sandbox (Playwright CDN blocked, no display server)

⊘ External IPTV provider stream
  BLOCKED: No authorized IPTV source reachable (sandbox network limited)

⊘ MinIO/S3 VOD delivery via object storage
  BLOCKED: MinIO/S3 not available in sandbox
```

## Test Output File

Results JSON saved to `/tmp/phase7-streaming-results.json`

## Standalone Test Scripts (Prior Results, Re-Verified)

| Script | Tests | Result |
|--------|-------|--------|
| `test-ffmpeg-transcode.mjs` | 11 | ✅ ALL PASS |
| `test-vod-e2e-ffmpeg.mjs` | 6 | ✅ ALL PASS |

Total streaming-related test assertions: 27 (Phase 7) + 11 + 6 = 44
