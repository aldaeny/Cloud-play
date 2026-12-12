# BACKUP AND RECOVERY

**Date:** 2026-12-11  
**Status:** IMPLEMENTED (procedures documented) — BLOCKED (not runtime verified)

---

## Backup Strategy

### PostgreSQL
| Method | Command | Frequency |
|--------|---------|-----------|
| Full dump | `pg_dump -U $POSTGRES_USER $POSTGRES_DB > backup.sql` | Daily |
| Compressed | `pg_dump -Fc -U $POSTGRES_USER $POSTGRES_DB > backup.dump` | Daily |
| Continuous WAL | PostgreSQL WAL archiving | Continuous |

### Recovery
```bash
# Restore from dump
pg_restore -U $POSTGRES_USER -d $POSTGRES_DB < backup.dump

# Restore from SQL
psql -U $POSTGRES_USER -d $POSTGRES_DB < backup.sql
```

### Docker Volume Backup
```bash
# Backup postgres volume
docker run --rm -v cloudplay_postgres_data:/data -v $(pwd):/backup alpine tar czf /backup/postgres_data.tar.gz /data

# Restore postgres volume
docker run --rm -v cloudplay_postgres_data:/data -v $(pwd):/backup alpine tar xzf /backup/postgres_data.tar.gz /data
```

---

## MinIO/S3 Backup

### Bucket Mirror
```bash
# Backup all buckets to a backup target
mc alias set backup https://backup-endpoint ACCESS_KEY SECRET_KEY
mc mirror minio/cloudplay-video backup/cloudplay-video
mc mirror minio/cloudplay-images backup/cloudplay-images
mc mirror minio/cloudplay-subtitles backup/cloudplay-subtitles
```

### Recovery
```bash
mc mirror backup/cloudplay-video minio/cloudplay-video
```

---

## Redis Backup

### RDB Snapshot
```bash
redis-cli BGSAVE
cp /data/dump.rdb /backup/dump-$(date +%Y%m%d).rdb
```

### AOF (Already configured)
```yaml
redis:
  command: ["redis-server", "--appendonly", "yes", "--appendfsync", "everysec"]
```

### Recovery
```bash
# Stop Redis, replace dump.rdb, restart
docker compose stop redis
cp /backup/dump.rdb /var/lib/redis/dump.rdb
docker compose start redis
```

---

## Application-Level Recovery

### Token Revocation (Security Recovery)
```bash
# Revoke all refresh tokens for a user
curl -X POST https://api.example.com/api/auth/revoke-all -H "Content-Type: application/json" -d '{"user_id":"UUID"}'
```

### Password Reset (Account Recovery)
```bash
# Request reset (does not reveal if email exists)
curl -X POST https://api.example.com/api/auth/password/reset-request -H "Content-Type: application/json" -d '{"email":"user@example.com"}'

# Confirm reset with token
curl -X POST https://api.example.com/api/auth/password/reset-confirm -H "Content-Type: application/json" -d '{"token":"RESET_TOKEN","password":"NewPassword123!"}'
```

---

## Migration Recovery

### Forward Migrations (Standard)
```bash
npx prisma migrate deploy
```

### Rollback Strategy
- Prisma migrations are forward-only (no automatic rollback)
- Application rollback: redeploy previous Docker image
- Database rollback: restore from backup (pg_dump)
- Schema rollback: create a new forward migration that reverses the change

---

## Disaster Recovery

### RTO (Recovery Time Objective)
- PostgreSQL restore: ~15 minutes (depends on DB size)
- MinIO restore: ~30 minutes (depends on data volume)
- Application redeploy: ~5 minutes (Docker image pull + restart)

### RPO (Recovery Point Objective)
- PostgreSQL: Up to 24 hours (daily dump) or near-zero (WAL streaming)
- MinIO: Up to 24 hours (daily mirror)
- Redis: Up to 1 second (AOF everysec)

---

## Verified This Session

| Check | Status |
|-------|--------|
| Migrations apply from clean DB | ✅ VERIFIED (23 migrations from empty PostgreSQL) |
| Password reset recovery | ✅ VERIFIED (12/12 checks pass) |
| Token revocation | ✅ VERIFIED (revoke-all endpoint works) |
| Old tokens invalidated after password change | ✅ VERIFIED |
| Graceful shutdown | ✅ VERIFIED (staging server SIGTERM cleanup) |

## Cannot Verify

| Check | Status |
|-------|--------|
| Actual pg_dump backup | BLOCKED (no production database) |
| Docker volume backup/restore | BLOCKED (no Docker) |
| MinIO mirror | BLOCKED (no MinIO) |
| Redis BGSAVE | BLOCKED (no Redis) |
| Cross-region replication | BLOCKED |

---

## Score: 50%

Backup and recovery procedures are documented and the application-level recovery (password reset, token revocation) is verified. Infrastructure-level backup (pg_dump, MinIO mirror, Redis BGSAVE) cannot be verified without the actual infrastructure.
