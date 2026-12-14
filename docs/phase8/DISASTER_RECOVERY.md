# Phase 8 — Backup, Restore & Operations (Phase I)

**Date:** 2026-12-12  
**Evidence category:** static source

## Executive Summary

Backup and recovery procedures are documented based on static source inspection.
No destructive restore testing was performed (no production database to test
against). The staging server's embedded PostgreSQL provides a safe isolated
environment for procedure verification.

## Database Backup

### PostgreSQL Backup
```bash
# Logical backup
pg_dump "postgresql://user:pass@host:5432/db" > backup.sql

# Continuous WAL archiving (production)
# Configure in postgresql.conf:
# archive_mode = on
# archive_command = 'cp %p /backup/wal/%f'
```

### Staging Backup
- Embedded PostgreSQL: data stored in `/tmp/cloudplay-staging-*/data`
- Can be copied while server is stopped
- Not production-grade (no WAL archiving)

## Database Restore

### Procedure
```bash
# Stop API server
# Restore from logical backup
psql "postgresql://user:pass@host:5432/db" < backup.sql

# Or restore from WAL
# Configure recovery_target and start PostgreSQL
```

### Isolated Restore Test
- Staging server can be stopped and restarted with a fresh database
- `staging-deploy.mjs` creates a new embedded PostgreSQL instance each run
- Migrations are re-applied from scratch (24 migrations)
- This effectively tests "restore from schema" but not "restore from backup"

### Migration Rollback Strategy
- Prisma migrations support `migrate revert` (not used in production)
- Each migration has a corresponding rollback in some cases
- `20261110010000_backend_rls_default_deny/rollback.sql` exists
- **Recommendation:** Create rollback scripts for all migrations

## Persistent Volume Backup

### Docker Volumes
```bash
# Backup postgres_data
docker run --rm -v postgres_data:/data -v $(pwd):/backup alpine tar czf /backup/postgres.tar.gz /data

# Backup redis_data
docker run --rm -v redis_data:/data -v $(pwd):/backup alpine tar czf /backup/redis.tar.gz /data

# Backup minio_data
docker run --rm -v minio_data:/data -v $(pwd):/backup alpine tar czf /backup/minio.tar.gz /data
```

## Object Storage Backup

### MinIO/S3
```bash
# Mirror to backup destination
mc mirror local/cloudplay-video backup/cloudplay-video
mc mirror local/cloudplay-images backup/cloudplay-images
mc mirror local/cloudplay-subtitles backup/cloudplay-subtitles
```

## Recovery Procedures

### Database Failure
1. Health endpoint returns 503
2. `PrismaService.checkConnection()` attempts reconnect
3. If reconnect fails: API returns 503 on all requests
4. Recovery: restore from backup → start PostgreSQL → API reconnects

### Redis Failure
1. Worker cannot connect to BullMQ queue
2. Jobs remain in `TranscodeJob` table (durable)
3. API rate limiter falls back to in-memory
4. Recovery: restart Redis → worker reconnects → resumes queue

### MinIO Failure
1. Storage operations throw errors
2. Media upload/download fails with ServiceUnavailable
3. Recovery: restart MinIO → operations resume

## Secret Rotation Procedure

### JWT Secrets
1. Generate new secrets (≥32 chars, distinct)
2. Update environment variables
3. Restart all API instances
4. All existing JWTs become invalid (users must re-login)
5. Refresh tokens become invalid (revoked by new secret)

### XTREAM_ENCRYPTION_KEY
1. Generate new 64-char hex key
2. Re-encrypt all `XtreamServer` credentials with new key
3. Update environment variable
4. Restart API

### Storage Credentials
1. Create new MinIO access key/secret
2. Update `STORAGE_ACCESS_KEY` and `STORAGE_SECRET_KEY`
3. Restart API and worker

## Monitoring

### Health Checks
- API: `GET /health` (200 healthy, 503 unhealthy)
- Docker: healthcheck on each service
- External Monitor: periodic IPTV source checks (disabled by default)

### Alerting
- No external alerting configured
- **Recommendation:** Add Prometheus + Grafana or external monitoring

### Log Retention
- NestJS Logger: console output (no retention policy)
- Docker: default json-file driver with no rotation
- **Recommendation:** Configure log rotation in Docker

## Incident Response

### Service Restart
```bash
# Restart single service
docker compose restart api

# Restart all services
docker compose down && docker compose up -d
```

### Disaster Recovery
1. Restore database from backup
2. Restore object storage from backup
3. Restore Redis from AOF
4. Restart all services
5. Verify health endpoints
6. Verify Xtream API endpoints

## What Was NOT Tested

- Real backup/restore against production database
- Point-in-time recovery (PITR)
- Cross-region backup replication
- Automated backup scheduling
- Restore verification (data integrity check)
- Secret rotation in running production

## Conclusion

Backup and recovery procedures are documented and based on standard PostgreSQL/
MinIO/Redis practices. The staging environment provides a safe isolated test
for schema-level restore. Full backup/restore testing requires a production
environment with real data.
