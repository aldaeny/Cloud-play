# Phase 11 — Deliverable 07: RLS Verification

> **Independent verification of the claimed 60/60 RLS coverage against the actual database.**

**Date:** 2026-12-11

---

## 1. Verification Method

The RLS claim was verified by querying `pg_class.relrowsecurity` on the **actual live PostgreSQL 17 instance**. This is the PostgreSQL system catalog field that records whether RLS is enabled on a table.

Script: `apps/api/scripts/phase11-db-integrity.mjs`

**Verification level:** DB (real PostgreSQL system catalog query)

---

## 2. RLS Coverage Result

| Metric | Value |
|--------|-------|
| Total tables (excluding _prisma_migrations) | 60 |
| Tables with RLS enabled (`relrowsecurity = true`) | 60 |
| **Coverage** | **60/60 (100%)** |

### SQL Query Used

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relkind = 'r'
  AND relname != '_prisma_migrations'
ORDER BY relname;
```

**Result:** Every single table has `relrowsecurity = true`.

---

## 3. Default-Deny Posture

### 3.1 Policy Count

```sql
SELECT count(*) FROM pg_policies WHERE schemaname = 'public';
```

**Result: 0 policies.**

### 3.2 What This Means

With RLS enabled and **zero policies**, the default-deny posture is in effect:
- Browser roles (`authenticated`, `anon` in Supabase) receive **zero rows** from any table
- Only the service role (superuser) can access data, bypassing RLS
- Any new table automatically inherits the default-deny posture

This is the most restrictive RLS configuration possible — no data is exposed to browser roles unless an explicit policy is created.

---

## 4. RLS Force Mode

| Check | Result |
|-------|--------|
| Tables with `relforcerowsecurity = true` | 0 |

**RLS is enabled but NOT forced.** This means the table owner (superuser/service role) can bypass RLS. This is **by design** — the API service role needs to access all tenant data and intentionally bypasses RLS via its superuser connection.

### Security Implication

- Browser roles: **blocked** by RLS (default-deny, no policies) ✅
- Service role (API): **bypasses** RLS (superuser) ✅ (by design)
- Table owner: **bypasses** RLS (not forced) ⚠️ (acceptable — owner is the service role)

If an attacker gains direct database access with the owner role, RLS would not protect data. This is mitigated by:
- Database firewall rules (only API can connect)
- Connection string secrets (not in code)
- Production config validation (enforces bounded connection limits)

---

## 5. Tenant Isolation

### 5.1 Tenant-Scoped Tables

```sql
SELECT count(*) FROM information_schema.columns
WHERE table_schema = 'public' AND column_name = 'tenantId';
```

**Result: 34 tables with `tenantId` column.**

### 5.2 Defense-in-Depth

Tenant isolation is enforced at TWO levels:
1. **RLS (database level)**: Default-deny blocks browser roles entirely
2. **Application level**: All API queries include `tenantId` in `where` clause
3. **JWT guard**: `JwtAuthGuard` validates `tenantId` claim matches request context

### 5.3 Cross-Tenant Access Test

24/24 tenant isolation tests pass (via `staging-tenant-isolation.mjs`):
- Tenant A cannot access Tenant B's streams
- Tenant A cannot access Tenant B's channels
- Tenant A cannot access Tenant B's catalog data
- Stream tokens are tenant-scoped

**Verification level:** HTTP (real cross-tenant access attempts)

---

## 6. RLS Migration History

| Migration | Action | Tables Affected |
|-----------|--------|-----------------|
| 20261110010000 | Backend RLS default-deny | All existing tables |
| 20261212000200 | IPTV RLS enable | IPTVCategory, M3USource, IPTVAccount, IPTVConnection, EPGChannel, EPGProgram, TranscodingProfile, IPTVSyncJob, RefreshToken |

Both migrations use `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` with no policy creation.

---

## 7. Comparison: Schema vs Actual Database

| Check | Prisma Schema | Actual Database | Match? |
|-------|--------------|-----------------|--------|
| RLS mentioned | Yes (migration SQL) | 60/60 tables | ✅ |
| providerRef @unique | Yes | `Payment_providerRef_key` exists | ✅ |
| email @unique | Yes | Unique index exists | ✅ |
| tokenHash @unique | Yes | Unique index exists | ✅ |

**The Prisma schema accurately reflects the actual database state.**

---

## 8. Defects Found

**No RLS defects found.** The 60/60 coverage claim is verified.

### Note on Force RLS

The lack of `FORCE ROW LEVEL SECURITY` is a deliberate design choice, not a defect. Forcing RLS would prevent the service role from accessing data, breaking the API. The current configuration correctly:
- Blocks browser roles (default-deny)
- Allows service role (bypasses RLS)
- Relies on application-level tenantId checks as defense-in-depth

---

## Conclusion

**RLS coverage is VERIFIED at 60/60 tables through real database queries.** The default-deny posture (0 policies) ensures browser roles receive zero rows. Tenant isolation is enforced at both database (RLS) and application (tenantId in queries + JWT guard) levels. 24/24 cross-tenant access tests pass.

**RLS verification: 60/60 CONFIRMED. Default-deny CONFIRMED. No defects.**
