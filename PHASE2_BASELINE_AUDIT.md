# PHASE2_BASELINE_AUDIT.md

**Date:** 2026-12-11  
**Branch:** `arena/4a7d7f39-cloud-play`  
**Base commit:** `d2ca27f81b698a1bf5dba2373b03483bf519a5cc`  
**Working tree:** All previous session work present as uncommitted changes (26 entries).  
**Remote:** Not synced (previous commits did not persist; file content is intact).

---

## 1. Git State

| Item | Value |
|------|-------|
| Branch | `arena/4a7d7f39-cloud-play` |
| HEAD | `d2ca27f81b698a1bf5dba2373b03483bf519a5cc` (base commit) |
| Modified files | 10 |
| New untracked files | 16 |
| Stash | empty |
| Remote sync | NOT synced (previous commits lost; content preserved in working tree) |

**Finding:** The previous session's git commits did not persist to the branch. HEAD is at the base commit `d2ca27f`. All file changes from the previous session are present as uncommitted modifications and untracked files. No work was lost — the workspace persisted the file content independently.

---

## 2. Infrastructure Availability

| Tool | Available | Version |
|------|:---------:|---------|
| Node.js | ✅ | v22.22.3 |
| npm | ✅ | v12.2.3 |
| FFmpeg | ✅ (installed this session) | n9.0.2 (libx264, libx265, aac, HLS) |
| ffprobe | ✅ (wrapper created) | Python3 wrapper using ffmpeg -i |
| Prisma CLI | ✅ (installed this session) | 5.22.0 |
| PostgreSQL | ✅ (embedded) | 17 via embedded-postgres |
| Redis | ❌ | Not available |
| Docker | ❌ | Not available |
| MinIO/S3 | ❌ | Not available (local S3-compatible server used for tests) |

**Critical fix this session:** Prisma CLI was resolving to v8 RC (which removed `generate`). Installed `prisma@5.22.0` locally. The offline type-generation fallback in `generate-client.cjs` now works correctly (57 models generated).

---

## 3. Baseline Verification (Executed)

| Check | Result |
|-------|:------:|
| API build (`nest build`) | ✅ CLEAN |
| API lint (`eslint`) | ✅ CLEAN |
| API tests (`jest`) | ✅ 892 tests / 64 suites |
| Worker build (`tsc`) | ✅ CLEAN |
| IPTV DB integration (`test-iptv-db.mjs`) | ✅ 7/7 PASS |
| Worker profiles DB (`test-worker-profiles.mjs`) | ✅ 6/6 PASS |
| PostgreSQL integration (`test-postgres.mjs`) | ⚠️ 3/4 PASS (1 pre-existing FK drift) |

### IPTV test breakdown (16 spec files, 140 tests)
All 140 IPTV tests pass across 16 spec files.

---

## 4. Architecture Summary

### API (`apps/api/`)
- **Framework:** NestJS, 14 active modules including `IptvModule`
- **Database:** Prisma ORM, 57 models (8 new IPTV tenant-scoped models)
- **Migrations:** 21 directories including `20261211000100_iptv_consumer_api`
- **Auth:** Supabase auth (admin/staff) + IPTVAccount (consumer Xtream auth, argon2id)

### IPTV Module (`apps/api/src/modules/iptv/`)
- 32 files (16 source + 16 test)
- **Consumer API:** `player_api.php`, `get.php`, `xmltv.php` (Xtream-compatible)
- **Stream proxy:** `/iptv/stream/:token` (manifest rewrite), `/iptv/segment/:token/:enc` (segment bytes)
- **Source management:** M3U parser, XMLTV parser, source manager, EPG service
- **Admin API:** Source CRUD, sync, health, M3U import/validate, accounts, EPG

### Worker (`apps/worker-media/`)
- BullMQ + FFmpeg worker
- `TranscodingProfile` model wired (tenant-scoped quality ladders)
- Passthrough mode (`-c copy`), concurrency control, graceful shutdown
- Process supervision (activeProcesses Set, SIGTERM→SIGKILL)

### Streaming Pipeline
- **Live:** SSRF-safe fetcher → HLS manifest validation → URI rewriting → encrypted segment tickets → streaming pipe (no buffering) → Range forwarding
- **VOD:** StorageService → S3 GetObject → manifest rewrite → segment streaming with Range
- **Token security:** HMAC-signed tokens, AES-256-GCM encrypted segment tickets, per-request account re-authentication

---

## 5. Key Files

| Path | Purpose |
|------|---------|
| `apps/api/src/modules/iptv/iptv-stream-proxy.service.ts` | Core stream proxy (live + VOD) |
| `apps/api/src/modules/iptv/iptv-hls-policy.ts` | HLS validation (AES-128 allowed, DRM rejected) |
| `apps/api/src/modules/iptv/xtream-api.service.ts` | Xtream API logic |
| `apps/api/src/modules/iptv/xtream-api.controller.ts` | HTTP endpoints |
| `apps/api/src/common/proxy-http-client.ts` | Injectable HTTP client (DI seam) |
| `apps/api/src/common/pinned-provider-stream.ts` | Streaming SSRF-safe fetcher |
| `apps/api/src/common/storage.service.ts` | S3 integration + streamObject |
| `apps/worker-media/src/worker.ts` | FFmpeg worker |
| `apps/api/prisma/migrations/20261211000100_iptv_consumer_api/` | IPTV migration + rollback |

---

## 6. Pre-existing Issues

### ExternalChannel FK Drift (PRE-EXISTING, NOT FROM IPTV)
- `test-postgres.mjs` fails: `ExternalChannel` has 2 FK constraints but schema expects 1
- Caused by commented-out self-relation in `schema.prisma` lines 686/710
- The migration created the FK; the schema later commented out the relation
- **NOT caused by the IPTV migration** — confirmed by grep
- **Resolution needed:** Investigate in Phase E

### Prisma CLI Version Mismatch (FIXED THIS SESSION)
- `npx prisma` resolved to v8 RC which removed `generate` command
- Fixed by installing `prisma@5.22.0` locally
- Offline type-generation fallback now works correctly

---

## 7. Regressions Found

No regressions found. All 892 tests pass with the same results as the previous session's verified baseline.

---

## 8. Phase Plan

| Phase | Status | Notes |
|-------|:------:|-------|
| A — Baseline Audit | ✅ DONE | This document |
| B — Real FFmpeg | READY | FFmpeg 9.0.2 + ffprobe wrapper now available |
| C — Real Live Streaming | PARTIAL | Local HLS server tests exist; external source not available |
| D — Real VOD Pipeline | PARTIAL | Local S3 server tests exist; expand coverage |
| E — Database & Workers | READY | ExternalChannel FK drift investigation needed |
| F — Player & UX | BLOCKED | No frontend dev server / browser in sandbox |
| G — Security & Performance | PARTIAL | Code review + tests; no load testing tools |
| H — Automated Regression | READY | Run full suite after all changes |
