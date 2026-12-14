# Phase 13 Implementation Report

**Date:** 2026-12-11  
**Branch:** `arena/4a7d7f39-cloud-play`

## 1. Storage Abstraction (Phase B/H) — COMPLETE

### `apps/api/src/common/storage.service.ts` — REWRITTEN

Dual-mode storage backend that dispatches to S3 or local filesystem based on configuration:

- **`useLocal` getter:** Returns `true` when `STORAGE_MODE=local` OR when S3 credentials (`STORAGE_ACCESS_KEY`/`STORAGE_SECRET_KEY`) are absent. Auto-detection enables local mode without explicit configuration.
- **`localPath(objectKey)`:** Resolves a safe filesystem path under `STORAGE_LOCAL_DIR` (default `/tmp/cloudplay-storage`). Path traversal prevention: resolved path must start with the base directory.
- **`uploadFile(objectKey, data, contentType)`:** Writes buffer to local filesystem (creates parent dirs) or S3 `PutObjectCommand`.
- **`downloadFile(objectKey)`:** Reads file from local filesystem (throws `OBJECT_NOT_FOUND`) or S3 `GetObjectCommand`.
- **`downloadBounded(objectKey, maxBytes)`:** Size-limited download. Local mode checks `statSync().size` before reading. S3 mode streams with byte counting.
- **`objectExists(objectKey)`:** `existsSync` (local) or `HeadObjectCommand` (S3).
- **`streamObject(objectKey, range)`:** Streaming read with Range support. Local mode uses `createReadStream({ start, end })` and returns 206 Partial Content with `Content-Range`. S3 mode forwards Range to `GetObjectCommand`.
- **`deleteObject(objectKey)`:** `unlinkSync` (local) or `DeleteObjectCommand` (S3).
- **`checkConnectivity()`:** Creates/verifies local directory (local) or `HeadBucketCommand` (S3).
- **`getPresignedUploadUrl` / `getPresignedDownloadUrl`:** In local mode, returns relative API paths (`/api/media/local-upload/:key`, `/api/media/local-download/:key`) instead of S3 presigned URLs.
- **`isLocalMode()`:** Diagnostic method exposing the active backend.

### `apps/api/src/modules/media/media.controller.ts` — ADDED CONTROLLERS

- **`LocalUploadController`** (`POST /api/media/local-upload/:objectKey`):
  - Admin-guarded (`AdminJwtGuard` + `RequirePermissions('titles:edit')`)
  - Binary body (raw buffer, 500MB max)
  - Namespace validation: object key must start with `source/{tenantId}/{adminId}/`
  - UUID + extension validation: key suffix must be `{uuid}.mp4` or `{uuid}.mov`
  - Only active in local storage mode

- **`LocalDownloadController`** (`GET /api/media/local-download/:objectKey`):
  - Public (no auth) — serves files for HLS playback
  - Returns proper content types (m3u8, mp4, ts)
  - Only active in local storage mode

### `apps/api/src/main.ts` + `apps/api/scripts/staging-deploy.mjs`

Added `express.raw({ type: '*/*', limit: '500mb' })` middleware scoped to `/api/media/local-upload/` path, running before the JSON parser. This ensures binary upload bodies are not consumed by `express.json()`.

### `apps/worker-media/src/worker.ts` — LOCAL MODE SUPPORT

- Source download: branches between S3 (`GetObjectCommand` + pipeline) and local (`copyFileSync` with path traversal prevention).
- HLS output upload: branches between S3 (`PutObjectCommand` per file) and local (`copyFileSync` per file with path traversal prevention).
- `useLocalStorage` determined once per job and reused for both download and upload.

## 2. VOD HLS Extension Fix (Phase C) — COMPLETE

### `apps/api/src/modules/iptv/xtream-api.service.ts`

**Bug:** `handleGet()` determined the stream extension as:
```ts
const ext = output === 'ts' ? 'ts' : type === 'vod' ? 'mp4' : 'm3u8';
```
This gave VOD streams `.mp4` even when `output=hls`, causing the proxy to serve raw manifest bytes instead of rewriting the HLS playlist.

**Fix:**
```ts
const ext = output === 'ts' ? 'ts' : 'm3u8';
```
HLS output always serves a manifest (`.m3u8`) for both live and VOD. TS output serves `.ts`.

### Test updated: `xtream-compatibility.spec.ts`

Test expectation changed from `.mp4` to `.m3u8` for VOD with HLS output, matching the corrected behavior.

## 3. Live Proxy Crash Fix (Phase C) — COMPLETE

### `apps/api/src/modules/iptv/iptv-stream-proxy.service.ts`

**Bug:** `new URL(upstream.url)` was called without error handling. Invalid URLs (e.g., undecryptable credentials returning garbage) caused unhandled `TypeError` → HTTP 500.

**Fix:** Wrapped in try/catch:
```ts
let url: URL;
try {
  url = new URL(upstream.url);
} catch {
  res.status(502).json({ error: 'UPSTREAM_MEDIA_UNAVAILABLE' });
  return;
}
```

## 4. Upstream Resolution Graceful Degradation (Phase C) — COMPLETE

### `apps/api/src/modules/iptv/xtream-api.service.ts`

**Bug:** `resolveUpstream()` called `this.vault.decryptSecret()` without error handling. Malformed encrypted endpoints (e.g., `"encrypted:placeholder"`) caused `InternalServerErrorException` → HTTP 500.

**Fix:** Wrapped in try/catch:
```ts
try {
  return { url: this.vault.decryptSecret(src.server.endpointEncrypted), kind: 'live' };
} catch {
  return null;  // Maps to NotFoundException('STREAM_NOT_FOUND') in proxy
}
```

## 5. Billing Tenant Isolation Fix (Phase E) — COMPLETE

### `apps/api/src/modules/billing/billing.service.ts`

**Bug:** `handleSubscriptionUpdated()` looked up plans without tenant scoping:
```ts
const plan = await tx.plan.findFirst({ where: { id: event.planId, active: true } });
```

**Fix:**
```ts
const plan = await tx.plan.findFirst({ where: { id: event.planId, tenantId: user.tenantId, active: true } });
```

This matches the already-correct pattern in `handlePaymentSucceeded()`.

## 6. Storage Integration Test (Phase B) — COMPLETE

### `apps/api/src/common/storage.service.spec.ts` — NEW (17 tests)

Real I/O integration test against temp directories:
- Mode detection (local, auto-detect, S3)
- Upload/download round-trip with binary buffers
- Nested directory creation
- Object existence detection
- Object deletion
- `OBJECT_NOT_FOUND` errors for missing objects
- Path traversal prevention (upload, download, delete)
- Full file streaming (200)
- Range request streaming (206 Partial Content with correct Content-Range)
- Suffix range streaming
- `downloadBounded` size limit enforcement
- Presigned URL format in local mode (relative API paths)
- Connectivity check
- Content type guessing from extensions
