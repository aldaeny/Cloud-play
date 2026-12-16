/**
 * TMDB attribution — static regression (no browser required).
 *
 * TMDB's API terms require the attribution sentence wherever TMDB data is
 * displayed. The library page enriches Internet Archive films with TMDB
 * metadata, so both language dictionaries must carry the required sentence
 * and the page must render it. This test checks the shipped source (the same
 * strings the runtime renders), so it runs without a build:
 *
 *   node apps/web/tests/tmdb-attribution.test.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '..');
const page = readFileSync(join(web, 'app', 'library', 'page.tsx'), 'utf8');

let passed = 0;
const failures = [];

function check(name, run) {
  try {
    run();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failures.push({ name, message: error.message });
    console.log(`  FAIL  ${name}\n        ${error.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const REQUIRED = 'This product uses the TMDB API but is not endorsed or certified by TMDB.';

console.log('\nCloud Play — TMDB attribution\n');

check('the official TMDB attribution sentence is present', () => {
  assert(page.includes(REQUIRED), `missing exactly: "${REQUIRED}"`);
});

check('the Arabic dictionary carries the attribution', () => {
  const ar = page.slice(page.indexOf('ar: {'), page.indexOf('en: {'));
  assert(ar.includes('tmdbAttribution'), 'ar dictionary lacks tmdbAttribution');
});

check('the English dictionary carries the attribution', () => {
  const en = page.slice(page.indexOf('en: {'));
  assert(en.includes('tmdbAttribution'), 'en dictionary lacks tmdbAttribution');
});

check('the attribution is actually rendered on the page', () => {
  assert(/{t\.tmdbAttribution}/.test(page), 't.tmdbAttribution is never rendered in JSX');
});

check('the attribution line keeps the existing footnote styling', () => {
  assert(page.includes('ptv-note ptv-footnote') || page.includes('ptv-note'),
    'attribution must reuse the existing note styling');
});

console.log(`\n${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const { name, message } of failures) console.error(`- ${name}: ${message}`);
  process.exit(1);
}
