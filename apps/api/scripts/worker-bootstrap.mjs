/**
 * Worker-Media Bootstrap with WASM Prisma + Redis
 *
 * Starts the REAL BullMQ worker connected to the staging PostgreSQL via the
 * WASM Prisma client (same approach as staging-deploy.mjs). Redis is running
 * locally (built from source).
 *
 * Tests the COMPLETE worker pipeline:
 * DB poll → BullMQ dispatch → worker processes job → FFmpeg transcode →
 * storage upload → DB update
 */
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const api = path.join(root, 'apps/api');
const workerDir = path.join(root, 'apps/worker-media');

const ready = JSON.parse(readFileSync('/tmp/cloudplay-staging.json', 'utf-8'));

console.log('[worker] Booting worker-media with WASM Prisma + Redis...');

// ─── Generate WASM Prisma client (mirrors staging-deploy.mjs) ─────────────
const schemaPath = path.join(api, 'prisma/schema.prisma');
const productionSchema = await readFile(schemaPath, 'utf8');
const datamodel = productionSchema.replace(
  'provider = "prisma-client-js"', 'provider = "prisma-client-js"\n  previewFeatures = ["driverAdapters"]',
);
const { getDMMF } = require('@prisma/internals');
const { GeneratorProcess } = require('@prisma/generator-helper');
const dmmf = await getDMMF({ datamodel });
const generator = new GeneratorProcess(require.resolve('@prisma/client/generator-build/index.js'), { isNode: true });

const output = mkdtempSync(path.join(root, 'node_modules/.cloudplay-worker-client-'));

await generator.init();
await generator.generate({
  generator: { name: 'client', provider: { value: 'prisma-client-js' }, output: { value: output },
    config: { engineType: 'library' }, binaryTargets: [], previewFeatures: ['driverAdapters'], isCustomOutput: true },
  otherGenerators: [], schemaPath, datamodel, dmmf,
  datasources: [{ name: 'db', provider: 'postgresql', activeProvider: 'postgresql',
    url: { fromEnvVar: 'DATABASE_URL', value: null }, sourceFilePath: schemaPath }],
  version: '5.22.0', clientVersion: '5.22.0', engineVersion: require('@prisma/engines-version').enginesVersion,
  binaryPaths: { libqueryEngine: {} }, envPaths: { rootEnvPath: null, schemaEnvPath: null },
  activeProvider: 'postgresql', postinstall: false, noEngine: false, noHints: true, allowNoModels: false, copyEngine: false,
});
generator.stop();

// Patch the WASM loader for Node 22
const wasmPath = path.join(output, 'wasm.js');
const wasmSource = await readFile(wasmPath, 'utf8');
const loaderStart = wasmSource.indexOf("    const loader = (await import('#wasm-engine-loader')).default");
const loaderEnd = wasmSource.indexOf('    return engine', loaderStart) + '    return engine'.length;
await writeFile(wasmPath, wasmSource.slice(0, loaderStart) +
  "    return WebAssembly.compile(require('node:fs').readFileSync(require('node:path').join(__dirname, 'query_engine_bg.wasm')))" +
  wasmSource.slice(loaderEnd));
console.log('[worker] WASM Prisma client generated');

// ─── Connect to staging PostgreSQL ────────────────────────────────────────
const pool = new pg.Pool({
  host: '127.0.0.1', port: ready.pgPort,
  user: 'cloudplay_staging', password: ready.pgPassword, database: 'postgres',
  connectionTimeoutMillis: 5000,
});
pool.on('error', () => {});

const { PrismaClient } = require(wasmPath);
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
console.log('[worker] Prisma connected to PostgreSQL on port', ready.pgPort);

// ─── Set environment for the worker ──────────────────────────────────────
process.env.STORAGE_MODE = 'local';
process.env.STORAGE_LOCAL_DIR = '/tmp/cloudplay-storage';
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.FFMPEG_PATH = 'ffmpeg';
process.env.MEDIA_WORKER_CONCURRENCY = '1';
process.env.TRANSCODE_PASSTHROUGH = 'false';

// ─── Boot the worker with overridden PrismaService ────────────────────────
const { Test } = require('@nestjs/testing');
const { WorkerMediaModule } = require(path.join(workerDir, 'dist/worker.js'));
const { PrismaService } = require(path.join(workerDir, 'dist/prisma.service.js'));

const modRef = await Test.createTestingModule({ imports: [WorkerMediaModule] })
  .overrideProvider(PrismaService)
  .useValue(prisma)
  .compile();

const app = modRef; // INestApplicationContext — worker doesn't need HTTP
await app.init();
console.log('[worker] Worker-media initialized. Listening for jobs on Redis queue "media-transcode"...');

process.on('SIGTERM', async () => { await app.close(); process.exit(0); });
process.on('SIGINT', async () => { await app.close(); process.exit(0); });
