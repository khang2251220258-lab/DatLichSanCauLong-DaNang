import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from 'pg';
import {
  DEMO_MIGRATION_CONFIRMATION, acquireDemoLock, assertDemoLock, assertDemoMigrationSet,
  demoPgConfig, demoTarget, inspectDemoTarget, releaseDemoLock,
} from './booking-v3-demo-safety.js';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const prismaCli = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url));
const safe = error => String(error?.message || error || 'BOOKING_V3_DEMO_MIGRATION_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 140);

export function assertDemoMigrationApproval(env) {
  demoTarget(env, { requireApproval: true });
  if (env.BOOKING_V3_DEMO_MIGRATION_CONFIRM !== DEMO_MIGRATION_CONFIRMATION) throw new Error('BOOKING_V3_DEMO_MIGRATION_APPROVAL_REQUIRED');
}
export async function assertEmptyDemoSchema(client) {
  const result = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
  if (result.rows.length) throw new Error('BOOKING_V3_DEMO_SCHEMA_NOT_EMPTY');
}
function isolatedChildEnv(env, target) {
  const inherited = ['SystemRoot', 'ComSpec', 'PATH', 'PATHEXT', 'TEMP', 'TMP']
    .reduce((value, name) => env[name] ? { ...value, [name]: env[name] } : value, {});
  return { ...inherited, NODE_ENV: 'development', BOOKING_V3_DEMO_DATABASE_URL: target.rawUrl,
    DATABASE_URL: '', DIRECT_URL: '' };
}
export function runMigrationChild({ target, env, configPath, lockClient, spawnImpl = spawn, heartbeatMs = 1000 }) {
  return new Promise((resolvePromise, reject) => {
    const child = spawnImpl(process.execPath, [prismaCli, 'migrate', 'deploy', '--config', configPath], {
      cwd: backendRoot, env: isolatedChildEnv(env, target), stdio: 'inherit', windowsHide: true,
    });
    let done = false; let checking = false; let active = Promise.resolve();
    const finish = error => { if (done) return; done = true; clearInterval(timer); error ? reject(error) : resolvePromise(); };
    const timer = setInterval(() => {
      if (done || checking) return;
      checking = true;
      active = assertDemoLock(lockClient).catch(() => { child.kill(); finish(new Error('BOOKING_V3_DEMO_LOCK_LOST')); })
        .finally(() => { checking = false; });
    }, heartbeatMs);
    timer.unref?.();
    child.once('error', error => finish(new Error(`BOOKING_V3_DEMO_MIGRATION_CHILD_${safe(error)}`)));
    child.once('exit', async code => {
      clearInterval(timer); await active.catch(() => {});
      finish(code === 0 ? null : new Error(`BOOKING_V3_DEMO_MIGRATION_EXIT_${code}`));
    });
  });
}
export async function migrateDemo(env = process.env, deps = {}) {
  assertDemoMigrationApproval(env);
  const target = demoTarget(env, { requireApproval: true });
  const client = new (deps.ClientClass || Client)(demoPgConfig(env, { requireApproval: true }));
  let locked = false; let temporary;
  try {
    await client.connect();
    await inspectDemoTarget(client, target);
    await acquireDemoLock(client); locked = true;
    await assertEmptyDemoSchema(client);
    temporary = await (deps.mkdtemp || mkdtemp)(join(tmpdir(), 'booking-v3-demo-'));
    const configPath = join(temporary, 'prisma.config.js');
    const schemaPath = resolve(backendRoot, 'prisma/schema.prisma').replace(/\\/g, '/');
    const config = `import { defineConfig } from '${resolve(backendRoot, 'node_modules/prisma/config.js').replace(/\\/g, '/')}';\n`
      + `const url=process.env.BOOKING_V3_DEMO_DATABASE_URL;if(!url)throw new Error('BOOKING_V3_DEMO_CREDENTIAL_MISSING');\n`
      + `export default defineConfig({schema:'${schemaPath}',datasource:{url}});\n`;
    await (deps.writeFile || writeFile)(configPath, config, { mode: 0o600 });
    await (deps.runChild || runMigrationChild)({ target, env, configPath, lockClient: client });
    await assertDemoLock(client);
    const migrations = await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
    assertDemoMigrationSet(migrations.rows);
    return Object.freeze({ ok: true, migrationCount: migrations.rows.length });
  } finally {
    if (locked) await releaseDemoLock(client).catch(() => {});
    await client.end().catch(() => {});
    if (temporary) await (deps.rm || rm)(temporary, { recursive: true, force: true });
  }
}
async function main() {
  try {
    const result = await migrateDemo();
    console.log('BOOKING V3 DEMO MIGRATION: PASS');
    console.log(`MIGRATIONS: ${result.migrationCount}/7`);
  } catch (error) {
    console.error('BOOKING V3 DEMO MIGRATION: BLOCKED');
    console.error(`SAFE ERROR: ${safe(error)}`);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
