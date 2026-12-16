/**
 * Regression guard for the two production audit findings on the media worker:
 *   - bullmq  5.66.1 - 6.7.0            (moderate, direct production dependency)
 *   - semver  7.0.0  - 7.8.5  GHSA-rfgr-cjwv-66j6 (ReDoS, pinned by bullmq)
 *
 * It reads the installed package metadata and checks the API surface the worker
 * actually uses (Queue, Worker, add/close/on). No Redis connection is opened
 * and no job is dispatched.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const workerRoot = path.resolve(here, '..');
const root = path.resolve(workerRoot, '../..');

// npm may hoist bullmq to the repo root or keep it beside the workspace.
const candidates = [
  path.join(workerRoot, 'node_modules/bullmq/package.json'),
  path.join(root, 'node_modules/bullmq/package.json'),
];
const pkgPath = candidates.find(file => existsSync(file));
assert.ok(pkgPath, 'bullmq is not installed');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const [major, minor, patch] = pkg.version.split('-')[0].split('.').map(Number);

assert.ok(
  major > 6 || (major === 6 && (minor > 7 || (minor === 7 && patch > 0))),
  `bullmq ${pkg.version} is inside the 5.66.1 - 6.7.0 advisory range`,
);

const semverDep = String(pkg.dependencies?.semver ?? '');
const [sMajor, sMinor, sPatch] = semverDep.replace(/^[~^]/, '').split('.').map(Number);
assert.ok(
  sMajor > 7 || (sMajor === 7 && (sMinor > 8 || (sMinor === 8 && sPatch > 5))),
  `bullmq pins semver ${semverDep}, inside the 7.0.0 - 7.8.5 ReDoS range`,
);

const require = createRequire(path.join(workerRoot, 'noop.js'));
const bull = require('bullmq');
assert.equal(typeof bull.Queue, 'function', 'Queue export missing');
assert.equal(typeof bull.Worker, 'function', 'Worker export missing');
for (const method of ['add', 'close', 'on']) {
  assert.equal(typeof bull.Queue.prototype[method], 'function', `Queue#${method} missing`);
}
for (const method of ['close', 'on', 'run']) {
  assert.equal(typeof bull.Worker.prototype[method], 'function', `Worker#${method} missing`);
}

console.log(`PASS bullmq ${pkg.version} (semver ${semverDep}) is outside both production advisory ranges; Queue/Worker API present`);
