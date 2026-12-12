import pg from 'pg';
import argon2 from 'argon2';
import { readFileSync } from 'fs';

const ready = JSON.parse(readFileSync('/tmp/cloudplay-staging.json', 'utf-8'));
const client = new pg.Client({
  host: '127.0.0.1', port: ready.pgPort,
  user: 'cloudplay_staging', password: ready.pgPassword, database: 'postgres',
});
await client.connect();

const tenantId = ready.tenantId;
const roleId = crypto.randomUUID();
const staffId = crypto.randomUUID();
const passwordHash = await argon2.hash('Admin123!@#');

await client.query(
  `INSERT INTO "Role" (id, "tenantId", name, permissions, "createdAt") VALUES ($1, $2, $3, $4, NOW())`,
  [roleId, tenantId, 'Super Admin', JSON.stringify(['titles:create','titles:edit','titles:delete','media:upload','media:delete','catalog:manage','users:manage'])]
);
await client.query(
  `INSERT INTO "StaffUser" (id, "tenantId", email, "passwordHash", "roleId", "createdAt") VALUES ($1, $2, $3, $4, $5, NOW())`,
  [staffId, tenantId, 'admin@cloudplay.test', passwordHash, roleId]
);

console.log(JSON.stringify({ staffId, roleId, email: 'admin@cloudplay.test', password: 'Admin123!@#' }));
await client.end();
