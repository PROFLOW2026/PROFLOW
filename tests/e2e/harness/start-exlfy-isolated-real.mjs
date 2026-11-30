/**
 * Isolated Next for EXLFY MASTER live paths.
 * Real StoragePort (isolated Supabase 55421) + W5 Postgres + isolated Worker 8766.
 * Does not start or replace Production Worker on 8765.
 * Does not use E2E_INMEMORY_STORAGE.
 */
import { spawn, execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';

const APP_PORT = process.env.PLAYWRIGHT_APP_PORT ?? '3100';
const AUTH_HEALTH = process.env.E2E_AUTH_HEALTH_URL ?? 'http://127.0.0.1:55321/health';
const DATABASE_URL =
  process.env.DATABASE_URL?.trim() ||
  'postgres://postgres:postgres@127.0.0.1:5432/projectflow_exlfy_w5';
const STORAGE_URL = process.env.SUPABASE_STORAGE_URL?.trim() || 'http://127.0.0.1:55421';
const STORAGE_CONTAINER = 'supabase_storage_exlfy-external-tools-test';

function envFrom(container) {
  const raw = execFileSync('docker', ['inspect', container], { encoding: 'utf8' });
  const env = JSON.parse(raw)[0]?.Config?.Env ?? [];
  const map = {};
  for (const item of env) {
    const idx = item.indexOf('=');
    if (idx > 0) map[item.slice(0, idx)] = item.slice(idx + 1);
  }
  return map;
}

function assertLoopback(label, raw) {
  const host = new URL(raw).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`${label} is not loopback (${host}). Isolated real Next will not start.`);
  }
}

const storageEnv = envFrom(STORAGE_CONTAINER);
const storageServiceRole =
  process.env.SUPABASE_STORAGE_SERVICE_ROLE_KEY?.trim() ||
  storageEnv.SERVICE_KEY ||
  storageEnv.SERVICE_ROLE_KEY ||
  storageEnv.SUPABASE_SERVICE_ROLE_KEY;
if (!storageServiceRole) throw new Error('isolated storage service role missing');

const localEnv = {
  APP_ENV: 'local',
  E2E_DATABASE_MODE: 'postgres',
  DATABASE_URL,
  DIRECT_DATABASE_URL: process.env.DIRECT_DATABASE_URL?.trim() || DATABASE_URL,
  DATABASE_POOL_MAX: '5',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:55321',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'e2e-anon-key',
  APP_URL: `http://127.0.0.1:${APP_PORT}`,
  TAKEOFF_WORKER_FILE_ORIGIN: `http://host.docker.internal:${APP_PORT}`,
  NEXT_PUBLIC_APP_URL: `http://127.0.0.1:${APP_PORT}`,
  SUPABASE_SERVICE_ROLE_KEY: 'e2e-supabase-service-role-key',
  SUPABASE_STORAGE_URL: STORAGE_URL,
  SUPABASE_STORAGE_SERVICE_ROLE_KEY: storageServiceRole,
  SUPABASE_STORAGE_BUCKET: 'documents',
  STORAGE_TOKEN_ENCRYPTION_KEY: 'e2e'.padEnd(64, '0'),
  EMPLOYEE_AUTH_PASSWORD_PEPPER: 'projectflow-e2e-employee-auth-pepper-v1',
  OCR_E2E_MOCK_PROVIDER: 'true',
  E2E_INMEMORY_STORAGE: 'false',
  PF_EXTERNAL_TOOLS: '1',
  PF_EXTERNAL_TOOLS_SCHEMA: '1',
  PF_EXTERNAL_WASM: '1',
  TAKEOFF_USE_FAKE_WORKER: '0',
  TAKEOFF_E2E_REAL: '1',
  TAKEOFF_WORKER_URL: process.env.TAKEOFF_WORKER_URL ?? 'http://127.0.0.1:8766',
  TAKEOFF_WORKER_SECRET: process.env.TAKEOFF_WORKER_SECRET ?? 'e2e-takeoff-worker-secret-32chars!!',
  TAKEOFF_PERSISTENT_STORAGE_PORT: '1',
  NEXT_DIST_DIR: process.env.NEXT_DIST_DIR ?? '.next-exlfy-isolated-real',
};

delete process.env.E2E_INMEMORY_STORAGE;
delete process.env.TAKEOFF_FILE_STORE;
delete process.env.TAKEOFF_FORCE_EPHEMERAL;
delete process.env.TAKEOFF_EPHEMERAL_DIR;
delete localEnv.E2E_INMEMORY_STORAGE;

for (const [key, value] of Object.entries(localEnv)) {
  process.env[key] = value;
}

assertLoopback('DATABASE_URL', DATABASE_URL);
assertLoopback('NEXT_PUBLIC_SUPABASE_URL', localEnv.NEXT_PUBLIC_SUPABASE_URL);
assertLoopback('SUPABASE_STORAGE_URL', STORAGE_URL);
if (DATABASE_URL.includes(':55432/')) {
  throw new Error('Isolated real harness uses W5 Postgres, not isolated storage DB 55432');
}

const deadline = Date.now() + Number(process.env.E2E_HARNESS_WAIT_MS ?? 240_000);
let authReady = false;
while (Date.now() < deadline) {
  try {
    const response = await fetch(AUTH_HEALTH, { signal: AbortSignal.timeout(5_000) });
    if (response.ok) {
      authReady = true;
      break;
    }
  } catch {
    /* still booting */
  }
  await new Promise((resolve) => setTimeout(resolve, 1_000));
}
if (!authReady) throw new Error(`Local auth harness not ready at ${AUTH_HEALTH}`);

const storageHealth = await fetch(`${STORAGE_URL}/storage/v1/bucket`, { signal: AbortSignal.timeout(5_000) }).catch(
  () => null,
);
if (!storageHealth) throw new Error(`Isolated storage not reachable at ${STORAGE_URL}`);

const workerHealth = await fetch(`${localEnv.TAKEOFF_WORKER_URL}/healthz`, { signal: AbortSignal.timeout(5_000) }).catch(
  () => null,
);
if (!workerHealth?.ok) throw new Error(`Isolated worker not ready at ${localEnv.TAKEOFF_WORKER_URL}/healthz`);

const distDir = localEnv.NEXT_DIST_DIR;
if (process.env.SKIP_DEV_CACHE_CLEAR !== '1') {
  rmSync(path.resolve(distDir, 'dev', 'cache'), { recursive: true, force: true });
}

const child = spawn('npx', ['next', 'dev', '--webpack', '-p', APP_PORT, '-H', '127.0.0.1'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, ...localEnv },
});

child.on('exit', (code) => process.exit(code ?? 1));
