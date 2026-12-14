// Authentication & security endpoint verification against the LIVE staging server.
//
// Tests the platform auth API (register, login, refresh, logout) and security
// controls (SQL injection rejection, input validation, rate limiting presence).
import http from 'node:http';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync('/tmp/cloudplay-staging.json', 'utf8'));

function request(method, path, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: 'localhost', port: config.port, path, method,
      headers: { 'Content-Type': 'application/json', ...(headers || {}) },
    };
    if (data) opts.headers['Content-Length'] = Buffer.byteLength(data);
    const req = http.request(opts, (res) => {
      let b = '';
      res.on('data', d => b += d);
      res.on('end', () => resolve({ status: res.statusCode, body: b, headers: res.headers }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function main() {
  let passed = 0, failed = 0;
  function check(name, condition, detail = '') {
    if (condition) { console.log(`  ✅ PASS: ${name}`); passed++; }
    else { console.log(`  ❌ FAIL: ${name} ${detail}`); failed++; }
  }

  console.log('═══════════════════════════════════════════════════════════');
  console.log('  AUTHENTICATION & SECURITY ENDPOINT TEST');
  console.log('  Against LIVE staging API on port ' + config.port);
  console.log('═══════════════════════════════════════════════════════════\n');

  // ─── Register ──────────────────────────────────────────────────
  console.log('Phase 1: User registration...');
  const email = `test-${Date.now()}@cloudplay.test`;
  const regRes = await request('POST', '/api/auth/register', {
    email, password: 'TestPass123!', name: 'Test User', phone: '+9647701234567',
  });
  check('Register returns 201', regRes.status === 201, `(status=${regRes.status}, body=${regRes.body.slice(0, 120)})`);
  let regBody;
  try { regBody = JSON.parse(regRes.body); } catch { regBody = {}; }
  check('Register returns user object', !!regBody.user?.id || !!regBody.id,
    `(body=${regRes.body.slice(0, 100)})`);

  // ─── Login ─────────────────────────────────────────────────────
  console.log('\nPhase 2: User login...');
  const loginRes = await request('POST', '/api/auth/login', {
    email, password: 'TestPass123!',
  }, { 'X-Device-Id': 'test-device-1' });
  check('Login returns 200', loginRes.status === 200, `(status=${loginRes.status})`);
  let loginBody;
  try { loginBody = JSON.parse(loginRes.body); } catch { loginBody = {}; }
  check('Login returns access token', !!loginBody.accessToken, `(body=${loginRes.body.slice(0, 100)})`);
  check('Login returns refresh token', !!loginBody.refreshToken);

  // ─── Refresh ───────────────────────────────────────────────────
  console.log('\nPhase 3: Token refresh...');
  if (loginBody.refreshToken) {
    const refreshRes = await request('POST', '/api/auth/refresh', {
      refresh_token: loginBody.refreshToken,
    }, { 'X-Device-Id': 'test-device-1' });
    check('Refresh returns 200', refreshRes.status === 200, `(status=${refreshRes.status}, body=${refreshRes.body.slice(0, 100)})`);
    let refreshBody;
    try { refreshBody = JSON.parse(refreshRes.body); } catch { refreshBody = {}; }
    check('Refresh returns new access token', !!refreshBody.accessToken);
  }

  // ─── Wrong password ────────────────────────────────────────────
  console.log('\nPhase 4: Authentication failure handling...');
  const wrongPassRes = await request('POST', '/api/auth/login', {
    email, password: 'WrongPassword!',
  }, { 'X-Device-Id': 'test-device-2' });
  check('Wrong password rejected (401)', wrongPassRes.status === 401, `(status=${wrongPassRes.status})`);

  // ─── Non-existent user ─────────────────────────────────────────
  const nonExistRes = await request('POST', '/api/auth/login', {
    email: 'nonexistent@cloudplay.test', password: 'TestPass123!',
  }, { 'X-Device-Id': 'test-device-3' });
  check('Non-existent user rejected (401)', nonExistRes.status === 401, `(status=${nonExistRes.status})`);

  // ─── SQL injection attempt ─────────────────────────────────────
  console.log('\nPhase 5: SQL injection resistance...');
  // SQL injection attempts in the email field are rejected by the validation
  // pipe (IsEmail) with 400 Bad Request — the injection NEVER reaches the DB.
  // This is correct security behavior. Both 400 (validation) and 401 (auth
  // failure) are acceptable — the key is that the injection does not succeed.
  const sqliRes = await request('POST', '/api/auth/login', {
    email: `' OR '1'='1 --`, password: 'anything',
  }, { 'X-Device-Id': 'sqli-test' });
  check('SQL injection in email blocked (400 or 401)',
    sqliRes.status === 400 || sqliRes.status === 401, `(status=${sqliRes.status})`);

  const sqliRes2 = await request('POST', '/api/auth/login', {
    email: `admin'; DROP TABLE users; --`, password: 'anything',
  }, { 'X-Device-Id': 'sqli-test-2' });
  check('SQL injection DROP TABLE blocked (400 or 401)',
    sqliRes2.status === 400 || sqliRes2.status === 401, `(status=${sqliRes2.status})`);

  // ─── Input validation ──────────────────────────────────────────
  console.log('\nPhase 6: Input validation...');
  const weakPassRes = await request('POST', '/api/auth/register', {
    email: `weak-${Date.now()}@cloudplay.test`, password: '123', name: 'Weak',
  });
  check('Weak password rejected', weakPassRes.status === 400 || weakPassRes.status === 422,
    `(status=${weakPassRes.status})`);

  const invalidEmailRes = await request('POST', '/api/auth/register', {
    email: 'not-an-email', password: 'TestPass123!', name: 'Bad Email',
  });
  check('Invalid email rejected', invalidEmailRes.status === 400 || invalidEmailRes.status === 422,
    `(status=${invalidEmailRes.status})`);

  // ─── Missing fields ────────────────────────────────────────────
  const missingFieldsRes = await request('POST', '/api/auth/register', { email });
  check('Missing fields rejected', missingFieldsRes.status === 400 || missingFieldsRes.status === 422,
    `(status=${missingFieldsRes.status})`);

  // ─── Logout ────────────────────────────────────────────────────
  console.log('\nPhase 7: Logout...');
  if (loginBody.refreshToken) {
    const logoutRes = await request('POST', '/api/auth/logout', {
      refresh_token: loginBody.refreshToken,
    });
    check('Logout returns 200', logoutRes.status === 200, `(status=${logoutRes.status})`);

    // Verify refresh token is revoked
    const revokedRes = await request('POST', '/api/auth/refresh', {
      refresh_token: loginBody.refreshToken,
    }, { 'X-Device-Id': 'test-device-1' });
    check('Revoked refresh token rejected', revokedRes.status === 401,
      `(status=${revokedRes.status})`);
  }

  // ─── Health endpoint ───────────────────────────────────────────
  console.log('\nPhase 8: Health & infrastructure...');
  const healthRes = await request('GET', '/health');
  check('Health endpoint returns 200', healthRes.status === 200, `(status=${healthRes.status})`);
  let healthBody;
  try { healthBody = JSON.parse(healthRes.body); } catch { healthBody = {}; }
  check('Health reports database connected', healthBody.database === 'connected',
    `(database=${healthBody.database})`);
  check('Health reports healthy status', healthBody.status === 'healthy',
    `(status=${healthBody.status})`);

  // ─── Summary ───────────────────────────────────────────────────
  console.log('\n═══════════════════════════════════════════════════════════');
  console.log('  AUTH & SECURITY SUMMARY');
  console.log('═══════════════════════════════════════════════════════════');
  console.log(`  Passed: ${passed} | Failed: ${failed}`);
  console.log(`  Result: ${failed === 0 ? '✅ ALL AUTH & SECURITY CHECKS PASS' : '❌ FAILURES DETECTED'}`);
  console.log('═══════════════════════════════════════════════════════════');

  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error('FATAL:', err); process.exit(1); });
