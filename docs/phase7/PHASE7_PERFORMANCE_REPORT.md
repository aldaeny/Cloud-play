# Phase 7 — Performance Report (Phase G)

**Date:** 2026-12-11  
**Evidence category:** real HTTP

## Executive Summary

Performance testing was conducted against the live staging API at 1, 10, 25,
and 50 concurrent connections across three endpoint categories (auth, catalog,
streams). The staging server (single-process Node.js with embedded PostgreSQL)
achieves stable throughput with 0% error rate.

## Test Environment

```
Server: Single-process Node.js (staging-deploy.mjs)
Database: Embedded PostgreSQL 17 (single instance)
FFmpeg: n9.0.2
Node.js: v22.22.3
Rate limiter: 50,000/min general, 1,000/min auth (staging test config)
```

**Note:** Staging is a single-process server with embedded PostgreSQL.
Production deployments would use multiple API replicas behind a load balancer
with external PostgreSQL, Redis, and MinIO. Throughput would scale horizontally.

## Test Results

### Latency (average milliseconds)

| Endpoint | Sequential | 10 concurrent | 25 concurrent | 50 concurrent |
|----------|-----------|---------------|---------------|---------------|
| Auth | 83.62 | 531.4 | 1,174.3 | 2,147.7 |
| Catalog | 85.55 | 622.2 | 1,241.3 | 2,413.2 |
| Streams | 92.48 | 602.4 | 1,190.0 | 2,393.4 |

### Throughput (requests per second)

| Endpoint | 10 concurrent | 25 concurrent | 50 concurrent |
|----------|---------------|---------------|---------------|
| Auth | 12.9 | 12.5 | 12.8 |
| Catalog | 11.3 | 12.1 | 11.4 |
| Streams | 11.3 | 12.2 | 11.4 |

### Stability

```
180 requests in 15s = 12.0 req/sec
Error rate: 0.00%
```

## Analysis

### Latency
- Sequential latency is ~83-93ms (database query + serialization + network)
- Latency scales linearly with concurrency (expected for single-process)
- 10 concurrent: ~600ms (6x sequential — expected for serial processing)
- 25 concurrent: ~1,200ms (14x sequential)
- 50 concurrent: ~2,400ms (28x sequential)

### Throughput
- Throughput stays flat at ~12 req/sec regardless of concurrency
- This indicates the server processes requests serially (single event loop)
- The bottleneck is the database query time (~83ms per request)
- In production with multiple replicas, throughput would scale: N replicas × 12 req/sec

### Error Rate
- 0.00% error rate across all concurrency levels
- No timeouts, no 500 errors, no connection failures
- Rate limiter did not trigger during performance test (staging config allows 50,000/min)

## Production Scaling Projections

| Metric | Staging (1 replica) | Production (4 replicas) | Production (8 replicas) |
|--------|---------------------|------------------------|------------------------|
| Throughput | ~12 req/sec | ~48 req/sec | ~96 req/sec |
| 10c latency | ~600ms | ~150ms | ~75ms |
| 50c latency | ~2,400ms | ~600ms | ~300ms |

**Assumptions:**
- External PostgreSQL with connection pooling (lower query latency)
- Redis for rate limiting and caching (lower overhead)
- Load balancer distributes evenly
- No shared-state bottlenecks

## Endpoints Tested

### Auth (`/api/auth/login`)
- POST with email/password
- Argon2id password verification
- JWT signing (access + refresh)
- Device record creation

### Catalog (`/api/home`)
- GET with JWT auth
- Multiple database queries (home rows, continue watching, trending, banners)
- Tenant-scoped via RLS

### Streams (`player_api.php`)
- GET with Xtream credentials
- Account authentication
- Category/stream listing
- XMLTV generation

## Test Script

```
Script: apps/api/scripts/staging-perf-test.mjs
Results: /tmp/cloudplay-phase5-perf-results.json
```

## Conclusion

The staging server demonstrates stable, error-free performance at all tested
concurrency levels. Throughput is bounded by single-process serialization
(expected for a staging environment). Production deployments with multiple
replicas and external infrastructure would achieve proportionally higher
throughput and lower latency.

**Performance classification: ADEQUATE FOR STAGING.** Production scaling
requires multi-replica deployment with external PostgreSQL, Redis, and MinIO.
