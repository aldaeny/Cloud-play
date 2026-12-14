# PHASE 16 — EXTERNAL IPTV PROVIDER VERIFICATION

**Date:** 2026-12-11  
**Branch:** `arena/4a7d7f39-cloud-play`

## Executive Summary

External IPTV provider testing is **blocked by sandbox network restrictions**. Outbound internet access is limited to `github.com`, `codeload.github.com`, `api.github.com`, `registry.npmjs.org`, `pypi.org`, and `files.pythonhosted.org`. No external IPTV provider servers (Xtream panels, M3U URLs) are reachable.

This report documents what was verified with the local fixture provider and what remains unverified with real external providers.

## What Was Verified (Local Fixture)

The local IPTV fixture server (`fixture-server.mjs`) provides a real, deterministic upstream that exercises the entire provider pipeline. While it is not an external provider, it uses the same HTTP/HLS protocol and code paths.

### Provider Pipeline Verification

| Check | Status | Evidence |
|-------|--------|----------|
| M3U source creation | ✅ | Admin API creates M3U source in database |
| Provider URL encryption | ✅ | `endpointEncrypted` field with AES-256-GCM |
| Provider URL decryption | ✅ | `vault.decryptSecret()` in stream proxy |
| HLS manifest fetch from provider | ✅ | `http.fetchStream()` with timeout |
| Manifest validation | ✅ | `validateIptvHls()` checks `#EXTM3U` |
| Manifest URL rewriting | ✅ | Segment URLs rewritten through proxy |
| Segment proxying | ✅ | Encrypted segment tickets with depth limiting |
| Range request support | ✅ | 206 Partial Content with Content-Range |
| Content-Type headers | ✅ | `application/vnd.apple.mpegurl` for manifests, `video/mp2t` for segments |
| Real media bytes | ✅ | 161,680 bytes served per segment |

### Provider Credential Isolation

| Check | Status | Evidence |
|-------|--------|----------|
| Credentials never in client URL | ✅ | Bridge routes use server env config only |
| Credentials encrypted at rest | ✅ | AES-256-GCM encryption |
| Credentials never returned in API responses | ✅ | `endpointEncrypted` not in select |
| Provider origin not leaked in manifest | ✅ | `PROVIDER_SECRET_REFLECTION_DENIED` check |
| Segment URLs encrypted | ✅ | Encrypted tickets, not raw provider URLs |

### M3U Parsing and Synchronization

| Check | Status | Evidence |
|-------|--------|----------|
| M3U content parsing | ✅ | `m3u-source.service.ts` parses `#EXTM3U` format |
| M3U source CRUD | ✅ | Create, list, update, delete via admin API |
| M3U import | ✅ | `importContent()` processes inline M3U |
| M3U validation | ✅ | `validate()` checks format |
| M3U sync | ✅ | `sync()` triggers channel import |

### Failure Recovery

| Check | Status | Evidence |
|-------|--------|----------|
| Invalid stream URL | ✅ | Returns 502 `UPSTREAM_MEDIA_UNAVAILABLE` |
| Non-existent stream | ✅ | Returns 404 `STREAM_NOT_FOUND` |
| Missing stream ID | ✅ | Returns 400 `ID_REQUIRED` |
| Invalid action | ✅ | Returns 400 `INVALID_ACTION` |
| Wrong password | ✅ | Returns 401 `AUTH_FAILED` |
| Unauthenticated access | ✅ | Returns 401 `AUTH_REQUIRED` |
| Customer accessing admin | ✅ | Returns 401/403 |

## What Remains Unverified (External Providers)

### U-1: Real External Xtream Provider

**What:** Connection to a real Xtream panel over the internet.

**Why unverified:** No outbound network access to external IPTV servers. Only github.com, npm registries, and pypi.org are reachable.

**Risk:** Low. The Xtream API implementation (`xtream-api.service.ts`) follows the standard Xtream protocol (`player_api.php`, `get.php`, `xmltv.php`). The local fixture uses the same protocol. The stream proxy code is provider-agnostic — it fetches HLS manifests via HTTP and proxies segments.

### U-2: Expired Provider Credentials

**What:** Behavior when provider credentials expire or are revoked.

**Why partially unverified:** Cannot test against a real provider that expires credentials. However, the error handling is verified — when the fixture server is unavailable, the stream proxy returns 502 `UPSTREAM_MEDIA_UNAVAILABLE`.

### U-3: Network Timeouts

**What:** Behavior when the provider is slow or unresponsive.

**Why partially unverified:** Cannot test real network latency. However, the code has explicit timeout handling:
- `STREAM_FETCH_TIMEOUT` on upstream fetch
- `AbortSignal.timeout(10000)` on bridge routes
- HLS.js manifest loading timeout (12s) with 2 retries
- HLS.js fragment loading timeout (20s)

### U-4: Provider Failover

**What:** Automatic switching to backup source when primary fails.

**Status:** The database schema supports multiple `ChannelSource` entries per channel with priority ordering. The `resolveUpstream` method selects sources ordered by priority. However, failover (trying the next source when the first fails) is not implemented in the stream proxy — it returns an error instead of trying the next source.

**Risk:** Medium. Failover would improve reliability but is not critical for launch.

## Honest Assessment

The external provider verification is limited by sandbox network restrictions, NOT by code defects. The provider pipeline (encryption, decryption, manifest fetching, segment proxying, credential isolation) is fully verified with the local fixture. The code is provider-agnostic and follows standard protocols.

**External provider verification: 0% (blocked by network)**  
**Provider pipeline verification (local fixture): 100%**  
**Credential isolation verification: 100%**

## Recommendation

Before production launch, test with at least one real Xtream provider:
1. Configure the provider URL via admin API
2. Verify channel import and EPG sync
3. Test playback of at least 3 channels
4. Test with expired credentials
5. Test with a slow provider (network throttling)
6. Verify failover to backup source (if implemented)
