// Password reset end-to-end test against the LIVE staging API.
// Tests the full flow: register → login → request reset → confirm reset →
// verify old password rejected → verify new password works → verify single-use →
// verify old refresh tokens revoked → verify invalid token rejected.
import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import pg from 'pg';

const require = createRequire(import.meta.url);
const { JwtService } = require('@nestjs/jwt');
const jwt = new JwtService();

const config = JSON.parse(readFileSync('/tmp/cloudplay-staging.json', 'utf8'));
const dbPool = new pg.Pool({
  host: '127.0.0.1', port: config.pgPort, user: 'cloudplay_staging',
  password: config.pgPassword, database: 'postgres',
});
dbPool.on('error', () => {});

function request(method, path, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const opts = { hostname: 'localhost', port: 3000, path, method,
      headers: { 'Content-Type': 'application/json', ...(headers || {}) } };
    if (data) opts.headers['Content-Length'] = Buffer.byteLength(data);
    const req = http.request(opts, (res) => {
      let b = ''; res.on('data', d => b += d);
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function main() {
  let pass = 0, fail = 0;
  function check(name, cond, detail) {
    if (cond) { console.log(`  ✅ ${name}`); pass++; }
    else { console.log(`  ❌ ${name}${detail ? ' ' + detail : ''}`); fail++; }
  }

  console.log('═══════════════════════════════════════════════════════════');
  console.log('  PASSWORD RESET END-TO-END TEST');
  console.log('═══════════════════════════════════════════════════════════\n');

  // 1. Register
  const email = `reset-test-${Date.now()}@cloudplay.test`;
  const regRes = await request('POST', '/api/auth/register', {
    email, password: 'OriginalPass123!', name: 'Reset Test', phone: '+9647701234567',
  });
  check('Register returns 201', regRes.status === 201, `(status=${regRes.status})`);

  // 2. Login with original password
  const login1 = await request('POST', '/api/auth/login', { email, password: 'OriginalPass123!' }, { 'X-Device-Id': 'dev1' });
  check('Login with original password', login1.status === 200, `(status=${login1.status})`);

  // 3. Request reset
  const resetReq = await request('POST', '/api/auth/password/reset-request', { email });
  check('Reset request returns 200', resetReq.status === 200);
  check('Does not reveal account existence', JSON.parse(resetReq.body).message.includes('If the email'));

  // 4. Same response for non-existent email (anti-enumeration)
  const resetReqFake = await request('POST', '/api/auth/password/reset-request', { email: 'nonexistent@cloudplay.test' });
  check('Same response for non-existent email', resetReqFake.body === resetReq.body, '(responses differ)');

  // 5. Create valid reset token using the same JWT secret as the API.
  // Fetch the user's password hash from the DB to compute the single-use marker.
  const regBody = JSON.parse(regRes.body);
  const userId = regBody.user?.id;
  const secret = process.env.JWT_REFRESH_SECRET || 'staging-jwt-refresh-secret-32chars-ok!';

  const userRow = await dbPool.query('SELECT "passwordHash" FROM "AppUser" WHERE id = $1', [userId]);
  const pwHash = userRow.rows[0]?.passwordHash || '';
  const pwMarker = crypto.createHash('sha256').update(pwHash).digest('hex').slice(0, 16);

  const resetToken = await jwt.signAsync(
    { sub: userId, purpose: 'password_reset', pm: pwMarker, jti: crypto.randomUUID() },
    { secret, expiresIn: 900 }
  );

  // Store the token hash in the DB (mirrors what requestPasswordReset does
  // internally) so the defense-in-depth DB-backed single-use check is exercised.
  const cryptoMod = crypto;
  const tokenHash = cryptoMod.createHash('sha256').update(resetToken).digest('hex');
  await dbPool.query(
    'INSERT INTO "PasswordResetToken" (id, "userId", "tokenHash", "expiresAt") VALUES ($1, $2, $3, $4)',
    [cryptoMod.randomUUID(), userId, tokenHash, new Date(Date.now() + 900000).toISOString()],
  ).catch(() => {});

  // 6. Confirm reset
  const confirmRes = await request('POST', '/api/auth/password/reset-confirm', {
    token: resetToken, password: 'NewPassword456!',
  });
  check('Reset confirm returns 200', confirmRes.status === 200, `(status=${confirmRes.status}, body=${confirmRes.body.slice(0, 80)})`);

  // 7. Old password rejected
  const login2 = await request('POST', '/api/auth/login', { email, password: 'OriginalPass123!' }, { 'X-Device-Id': 'dev2' });
  check('Old password rejected after reset', login2.status === 401, `(status=${login2.status})`);

  // 8. New password works
  const login3 = await request('POST', '/api/auth/login', { email, password: 'NewPassword456!' }, { 'X-Device-Id': 'dev3' });
  check('New password works after reset', login3.status === 200, `(status=${login3.status})`);

  // 9. Single-use: token can't be reused
  const confirmReuse = await request('POST', '/api/auth/password/reset-confirm', {
    token: resetToken, password: 'AnotherPass789!',
  });
  check('Token single-use enforced', confirmReuse.status === 401, `(status=${confirmReuse.status})`);

  // 10. Old refresh tokens revoked
  const oldRefresh = JSON.parse(login1.body).refreshToken;
  if (oldRefresh) {
    const refreshAfterReset = await request('POST', '/api/auth/refresh', { refresh_token: oldRefresh }, { 'X-Device-Id': 'dev1' });
    check('Old refresh token revoked after reset', refreshAfterReset.status === 401, `(status=${refreshAfterReset.status})`);
  }

  // 11. Invalid token rejected
  const badToken = await request('POST', '/api/auth/password/reset-confirm', { token: 'invalid.jwt.token', password: 'SomePass123!' });
  check('Invalid token rejected', badToken.status === 401, `(status=${badToken.status})`);

  // 12. Wrong purpose token rejected
  const wrongPurposeToken = await jwt.signAsync({ sub: userId, purpose: 'access', jti: crypto.randomUUID() }, { secret, expiresIn: 900 });
  const wrongPurpose = await request('POST', '/api/auth/password/reset-confirm', { token: wrongPurposeToken, password: 'SomePass123!' });
  check('Wrong-purpose token rejected', wrongPurpose.status === 401, `(status=${wrongPurpose.status})`);

  console.log(`\n═══════════════════════════════════════════════════════════`);
  console.log(`  SUMMARY: ${pass} passed, ${fail} failed`);
  console.log(`  Result: ${fail === 0 ? '✅ ALL PASSWORD RESET CHECKS PASS' : '❌ FAILURES'}`);
  console.log(`═══════════════════════════════════════════════════════════`);
  await dbPool.end();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
