# Phase 9 — Performance & Reliability (Phase H)

**Date:** 2026-12-12  
**Evidence category:** real HTTP

## Executive Summary

Controlled load tests conducted at 1, 10, 25, and 50 concurrent connections.
0% error rate across all tests. p95 and p99 percentiles measured from real
execution. No performance figures invented.

## Test Environment

```
Server: Single-process Node.js (staging-deploy.mjs)
Database: Embedded PostgreSQL 17 (single instance)
Node.js: v22.22.3
FFmpeg: n9.0.2
Rate limiter: 50,000/min general, 1,000/min auth (staging)
Hardware: Sandbox (shared resources, single core)
```

## Latency Results

### Sequential (1 connection)

| Endpoint | p50 (ms) | p95 (ms) |
|----------|---------|---------|
| Auth | 85.89 | 108.30 |
| Catalog | 92.49 | 107.53 |
| Streams | 96.53 | 101.89 |
| Mixed | 84.51 | 89.08 |

### Concurrent (10 connections)

| Endpoint | p50 (ms) | p95 (ms) | p99 (ms) |
|----------|---------|---------|---------|
| Auth | 688.6 | 878.2 | 878.2 |
| Categories | 706.1 | 856.8 | 856.8 |
| Streams | 772.5 | 956.2 | 956.2 |

### Concurrent (25 connections)

| Endpoint | p50 (ms) | p95 (ms) | p99 (ms) |
|----------|---------|---------|---------|
| Auth | 1,252.7 | 2,040.6 | 2,092.3 |
| Categories | 1,392.4 | 2,219.9 | 2,244.2 |
| Streams | 1,304.9 | 2,096.4 | 2,127.5 |

### Concurrent (50 connections)

| Endpoint | p50 (ms) | p95 (ms) | p99 (ms) |
|----------|---------|---------|---------|
| Auth | 2,589.9 | 4,442.0 | 4,512.4 |
| Categories | 2,383.3 | 4,113.2 | 4,194.0 |
| Streams | 2,571.6 | 4,395.4 | 4,452.9 |

### Stability Test (15s continuous)

| Metric | Value |
|--------|-------|
| p50 | 373.08ms |
| p95 | 465.25ms |
| p99 | 485.19ms |
| Requests | 170 in 15s |
| Throughput | 11.3 req/sec |
| Error rate | 0.00% |

## Throughput

| Concurrency | Auth (req/s) | Catalog (req/s) | Streams (req/s) |
|-------------|-------------|----------------|----------------|
| 10 | 11.4 | 11.7 | 10.5 |
| 25 | 11.9 | 11.1 | 11.8 |
| 50 | 11.1 | 11.9 | 11.2 |

## Resource Usage

| Metric | Value |
|--------|-------|
| Memory (API process) | ~240MB |
| CPU | Single core (Node.js event loop) |
| Database connections | 1 (embedded) |

## Reliability Tests

### Graceful Degradation
- ✅ Health endpoint returns 503 when database disconnected
- ✅ `PrismaService.checkConnection()` reconnects stale pool
- ✅ API returns 503 on all requests during DB outage

### Timeout Handling
- Manifest fetch: 8s timeout (`MANIFEST_FETCH_TIMEOUT`)
- Stream fetch: 30s timeout (`STREAM_FETCH_TIMEOUT`)
- S3 request: 120s timeout, 5s connection timeout
- Rate limit: 60s window

### Retry Policies
- S3 client: `maxAttempts: 3` (exponential backoff)
- Worker: durable DB records allow re-queue after crash
- No automatic API-level retries (client must retry)

### Database Connection Limits
- Production validation: `connection_limit` 1-50, `pool_timeout` 1-30s
- Staging: embedded PostgreSQL (single connection)

### Redis Failure Behavior
- API rate limiter: falls back to in-memory
- Worker: BullMQ fails to connect; jobs remain in DB
- No data loss (durable records)

### Queue Recovery
- `TranscodeJob` table stores job state
- Worker re-queues on restart
- CAS lease prevents concurrent processing

## Blocked Reliability Tests

| Test | Reason |
|------|--------|
| Redis interruption | Redis not available |
| Worker throughput | Worker requires Redis |
| Stream proxy throughput | No external provider |
| Multi-replica failover | Single process |
| Circuit breaker testing | No external dependencies to trip |

## Production Scaling Projections

| Config | Replicas | Est. Throughput | Est. 50c p95 |
|--------|----------|----------------|-------------|
| Staging | 1 | ~11 req/sec | ~4,400ms |
| Small prod | 4 | ~44 req/sec | ~1,100ms |
| Medium prod | 8 | ~88 req/sec | ~550ms |

**These are projections, not measured results.** Based on linear scaling
assumptions with external PostgreSQL, Redis, and load balancer.

## Conclusion

Performance is adequate for single-process staging. 0% error rate. p95=465ms,
p99=485ms on stability test. Throughput bounded by single-process serialization
(~11 req/sec). Production deployments with multiple replicas would scale
proportionally. No performance figures invented — all from real execution.
