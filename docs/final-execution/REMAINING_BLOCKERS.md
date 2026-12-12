# Final Execution — Remaining Blockers

**Date:** 2026-12-11  
**Branch:** `arena/4a7d7f39-cloud-play`

## Hard Blockers (Infrastructure Not Available)

### 1. Docker — NOT AVAILABLE
- **Affected functionality:** Production Docker image build, containerized deployment, CI workflows requiring Docker (`docker-runtime.yml`, `auth-recovery.yml`)
- **Why it could not be verified:** Docker binary not installed, no root access to install
- **What is implemented:** Dockerfile exists at `apps/api/Dockerfile`, CI workflows configured. Application regression CI workflow runs without Docker.
- **Next action:** Run CI in GitHub Actions (Docker available on runners)

### 2. Browser Automation — NOT AVAILABLE
- **Affected functionality:** End-to-end frontend user journey testing (Playwright/Chromium)
- **Why it could not be verified:** No Chromium binary, no Playwright installed
- **What is implemented:** Frontend builds clean (`next build` succeeds), 18+ web test scripts exist, component logic is tested via Node scripts
- **Next action:** Install Playwright in deployment environment, run browser E2E tests

### 3. External IPTV Provider — NOT AVAILABLE
- **Affected functionality:** Live IPTV streaming against a real provider
- **Why it could not be verified:** Sandbox network limited to GitHub/npm/PyPI/hosts
- **What is implemented:** Complete IPTV proxy with HLS rewriting, encrypted segment tickets, SSRF protection, provider credential vault. **Verified with local fixture provider** (real HTTP, real media bytes, real proxy chain).
- **Next action:** Configure a real Xtream provider endpoint in `ExternalServer.endpointEncrypted` (encrypted with production `XTREAM_ENCRYPTION_KEY`)

### 4. Real Payment Provider — NOT AVAILABLE
- **Affected functionality:** Checkout, subscription activation via real payment, webhook delivery from provider
- **Why it could not be verified:** No payment gateway credentials available
- **What is implemented:** Complete webhook pipeline (idempotent processing, signature verification, atomic transactions), checkout/cancel/invoice endpoints, subscription lifecycle. Billing service honestly returns `ServiceUnavailableException` for unconfigured operations.
- **Next action:** Configure Stripe/PayPal sandbox credentials, test webhook signature verification with documented test fixtures

### 5. S3/MinIO — NOT AVAILABLE
- **Affected functionality:** S3 storage mode testing against real object storage
- **Why it could not be verified:** No MinIO/S3 service available
- **What is implemented:** `StorageService` dual-mode (S3 + local), S3 code preserved from original, local mode fully tested
- **Next action:** Deploy MinIO or configure S3 credentials, test S3 mode

## Soft Blockers (Configuration Dependencies)

### 6. Production Prisma Client — Data Proxy Mode
- **Affected functionality:** Worker-media cannot connect to PostgreSQL with standard connection string (requires WASM Prisma approach)
- **Why it exists:** Prisma native engine binary cannot be downloaded (binaries.prisma.sh not in allowed hosts)
- **What is implemented:** `worker-bootstrap.mjs` generates WASM Prisma client (same approach as staging), worker processes real jobs
- **Next action:** In production, run `npx prisma generate` with network access to download native engine, or use the WASM approach in production with `@prisma/adapter-pg`

### 7. Supabase Auth Integration
- **Affected functionality:** `VodDeliveryService` requires Supabase auth (`API_END_USER_AUTHORITY=supabase`)
- **Why it exists:** Production configuration dependency
- **What is implemented:** IPTV proxy path provides VOD playback without platform auth (fully tested). VOD delivery service code is complete.
- **Next action:** Configure Supabase in production to enable the platform VOD delivery path

### 8. Frontend VOD API Route
- **Affected functionality:** `pages/api/vod/[action].ts` requires HTTPS `VOD_PUBLIC_ORIGIN` and `API_INTERNAL_URL`
- **Why it exists:** Production deployment configuration
- **What is implemented:** Route logic correct, frontend builds clean
- **Next action:** Configure HTTPS origins in production deployment
