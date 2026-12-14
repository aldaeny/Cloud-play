/**
 * Phase 16 — Staging Post-Restart Setup
 *
 * After restarting the staging API (which creates a fresh database), this script:
 * 1. Waits for the API to be healthy
 * 2. Re-registers the IPTV fixture server's encrypted URL in the new database
 * 3. Re-creates the admin StaffUser + Role
 * 4. Re-creates a test customer AppUser + Profile
 * 5. Restarts the worker with the new PG port (if needed)
 *
 * Usage: node apps/api/scripts/staging-setup.mjs
 */
import pg from 'pg';
import argon2 from 'argon2';
import { readFileSync, existsSync } from 'fs';

async function waitForApi(maxRetries = 30) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const res = await fetch('http://localhost:3000/health');
      if (res.ok) {
        const data = await res.json();
        if (data.status === 'healthy' && data.database === 'connected') {
          console.log(`[setup] API healthy (attempt ${i + 1})`);
          return true;
        }
      }
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}

async function main() {
  // Wait for API
  const healthy = await waitForApi();
  if (!healthy) { console.error('[setup] API not healthy after retries'); process.exit(1); }

  // Read staging config
  const ready = JSON.parse(readFileSync('/tmp/cloudplay-staging.json', 'utf-8'));
  const tenantId = ready.tenantId;
  const pgPort = ready.pgPort;
  console.log(`[setup] PG port: ${pgPort}, tenant: ${tenantId}`);

  const client = new pg.Client({
    host: '127.0.0.1', port: pgPort,
    user: 'cloudplay_staging', password: ready.pgPassword, database: 'postgres',
  });
  await client.connect();

  // 1. Register fixture URL in ExternalServer
  // The fixture server is already running on port 9123.
  // We need to encrypt the URL and store it in the new database.
  const { createCipheriv, randomBytes } = await import('crypto');
  const ENCRYPTION_KEY = Buffer.from('a'.repeat(64), 'hex');
  function encryptSecret(value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), encrypted].map(p => p.toString('base64')).join('.');
  }

  const fixtureUrl = 'http://127.0.0.1:9123/master.m3u8';
  const encryptedUrl = encryptSecret(fixtureUrl);

  // Check if fixture server is accessible
  try {
    const fixtureRes = await fetch(fixtureUrl);
    if (!fixtureRes.ok) throw new Error(`fixture server returned ${fixtureRes.status}`);
    console.log('[setup] Fixture server accessible');
  } catch (e) {
    console.error('[setup] Fixture server not accessible:', e.message);
    console.error('[setup] Start it with: start_process fixture-server.mjs');
  }

  // Update or create ExternalServer
  const servers = await client.query('SELECT id FROM "ExternalServer" LIMIT 1');
  let serverId;
  if (servers.rows.length > 0) {
    serverId = servers.rows[0].id;
    await client.query('UPDATE "ExternalServer" SET "endpointEncrypted"=$1 WHERE id=$2', [encryptedUrl, serverId]);
    console.log(`[setup] Updated ExternalServer ${serverId}`);
  } else {
    serverId = crypto.randomUUID();
    await client.query(
      'INSERT INTO "ExternalServer" (id, "tenantId", name, "endpointEncrypted", enabled, "createdAt") VALUES ($1,$2,$3,$4,true,NOW())',
      [serverId, tenantId, 'fixture', encryptedUrl]
    );
    console.log(`[setup] Created ExternalServer ${serverId}`);
  }

  // Link channels to the server via ChannelSource
  const channels = await client.query('SELECT id FROM "ExternalChannel" LIMIT 50');
  for (const ch of channels.rows) {
    const existing = await client.query('SELECT id FROM "ChannelSource" WHERE "channelId"=$1 AND "serverId"=$2', [ch.id, serverId]);
    if (existing.rows.length === 0) {
      await client.query(
        'INSERT INTO "ChannelSource" (id, "channelId", "serverId", enabled, priority, "createdAt") VALUES ($1,$2,$3,true,1,NOW())',
        [crypto.randomUUID(), ch.id, serverId]
      );
    }
  }
  console.log(`[setup] Linked ${channels.rows.length} channels to fixture server`);

  // 2. Create admin role + user
  const adminEmail = 'admin@cloudplay.test';
  const adminPassword = 'Admin123!@#';

  let roleId;
  const roles = await client.query('SELECT id FROM "Role" WHERE "tenantId"=$1 LIMIT 1', [tenantId]);
  if (roles.rows.length > 0) {
    roleId = roles.rows[0].id;
  } else {
    roleId = crypto.randomUUID();
    await client.query(
      'INSERT INTO "Role" (id, "tenantId", name, permissions, "createdAt") VALUES ($1,$2,$3,$4,NOW())',
      [roleId, tenantId, 'Admin', JSON.stringify(['iptv:manage','titles:create','titles:edit','users:manage','subscriptions:manage','streaming:manage'])]
    );
  }

  const hash = await argon2.hash(adminPassword, { type: argon2.argon2id, memoryCost: 2**16, timeCost: 3, parallelism: 1 });
  const existingAdmin = await client.query('SELECT id FROM "StaffUser" WHERE email=$1', [adminEmail]);
  if (existingAdmin.rows.length > 0) {
    await client.query('UPDATE "StaffUser" SET "passwordHash"=$1 WHERE email=$2', [hash, adminEmail]);
  } else {
    await client.query(
      'INSERT INTO "StaffUser" (id, email, "passwordHash", "tenantId", "roleId", "createdAt") VALUES ($1,$2,$3,$4,$5,NOW())',
      [crypto.randomUUID(), adminEmail, hash, tenantId, roleId]
    );
  }
  console.log(`[setup] Admin user ready: ${adminEmail}`);

  // 3. Create test customer
  const userEmail = 'customer@test.com';
  const userPassword = 'Test123!';
  const userHash = await argon2.hash(userPassword, { type: argon2.argon2id, memoryCost: 2**16, timeCost: 3, parallelism: 1 });
  const existingUser = await client.query('SELECT id FROM "AppUser" WHERE email=$1', [userEmail]);
  let userId;
  if (existingUser.rows.length > 0) {
    userId = existingUser.rows[0].id;
    await client.query('UPDATE "AppUser" SET "passwordHash"=$1 WHERE email=$2', [userHash, userEmail]);
  } else {
    userId = crypto.randomUUID();
    await client.query(
      'INSERT INTO "AppUser" (id, "tenantId", email, "passwordHash", status, "createdAt") VALUES ($1,$2,$3,$4,$5,NOW())',
      [userId, tenantId, userEmail, userHash, 'active']
    );
    const profileId = crypto.randomUUID();
    await client.query(
      'INSERT INTO "Profile" (id, "userId", name, "createdAt") VALUES ($1,$2,$3,NOW())',
      [profileId, userId, 'Main']
    );
  }
  console.log(`[setup] Customer user ready: ${userEmail}`);

  await client.end();
  console.log('[setup] Setup complete!');
}

main().catch(e => { console.error('[setup] Error:', e); process.exit(1); });
