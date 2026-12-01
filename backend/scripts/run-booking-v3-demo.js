import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { Prisma } from '@prisma/client';
import { pathToFileURL } from 'node:url';
import {
  DEMO_MANUAL_CONFIRMATION, acquireDemoLock, assertDemoLock, assertDemoMigrationSet,
  demoPgConfig, demoTarget, inspectDemoTarget, releaseDemoLock,
} from './booking-v3-demo-safety.js';
import { assertGeneratedClientDirect } from './booking-v3-rehearsal-safety.js';
import { demoManifestPath, updateDemoManifest, writeDemoManifest } from './booking-v3-demo-manifest.js';

const safe = error => String(error?.message || error || 'BOOKING_V3_DEMO_MANUAL_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 140);
export const DEMO_CLOUDINARY_CONFIRMATION = 'I_APPROVE_DEMO_ONLY_CLOUDINARY_FOR_BOOKING_V3_DEMO';
const DEMO_CLOUDINARY_VARIABLES = Object.freeze([
  ['BOOKING_V3_DEMO_CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_CLOUD_NAME'],
  ['BOOKING_V3_DEMO_CLOUDINARY_API_KEY', 'CLOUDINARY_API_KEY'],
  ['BOOKING_V3_DEMO_CLOUDINARY_API_SECRET', 'CLOUDINARY_API_SECRET'],
]);
const ID_TABLES = Object.freeze({
  users: 'id', auth_sessions: 'id', password_reset_tokens: 'id', owner_requests: 'id', owner_profiles: 'user_id',
  facilities: 'id', facility_images: 'id', courts: 'id', amenities: 'id', price_rules: 'id',
  cancellation_policies: 'id', bank_accounts: 'id', bookings: 'id', booking_reconciliation_events: 'id',
  booking_series: 'id', booking_slots: 'id', payment_proofs: 'id', refunds: 'id', court_blocks: 'id',
  reviews: 'id', review_images: 'id', notifications: 'id', content_pages: 'id',
});

export function assertDemoManualApproval(env) {
  demoTarget(env, { requireApproval: true });
  if (env.BOOKING_V3_DEMO_MANUAL_CONFIRM !== DEMO_MANUAL_CONFIRMATION) throw new Error('BOOKING_V3_DEMO_MANUAL_APPROVAL_REQUIRED');
}
export function demoCloudinaryEnv(env) {
  const configured = DEMO_CLOUDINARY_VARIABLES.map(([source]) => env[source]);
  const hasDemoConfiguration = configured.some(value => value !== undefined);
  const hasAcknowledgement = env.BOOKING_V3_DEMO_CLOUDINARY_CONFIRM !== undefined;
  if (!hasDemoConfiguration && !hasAcknowledgement) return {};
  if (env.BOOKING_V3_DEMO_CLOUDINARY_CONFIRM !== DEMO_CLOUDINARY_CONFIRMATION)
    throw new Error('BOOKING_V3_DEMO_CLOUDINARY_APPROVAL_REQUIRED');
  if (!configured.every(value => typeof value === 'string' && value.trim()))
    throw new Error('BOOKING_V3_DEMO_CLOUDINARY_MISSING_REQUIRED_CONFIG');
  return {
    ...Object.fromEntries(DEMO_CLOUDINARY_VARIABLES.map(([source, target]) => [target, env[source]])),
    // The approved demo product environment uses Cloudinary Dynamic Folders.
    // Keep the public_id path stable while placing assets in the permission-scoped Media Library folder.
    CLOUDINARY_FOLDER_MODE: 'dynamic',
  };
}
export function demoBackendEnv(env, target) {
  const inherited = ['SystemRoot', 'ComSpec', 'PATH', 'PATHEXT', 'TEMP', 'TMP']
    .reduce((value, name) => env[name] ? { ...value, [name]: env[name] } : value, {});
  return {
    ...inherited, NODE_ENV: 'development', PORT: '3000', BIND_HOST: '127.0.0.1',
    FRONTEND_URL: 'http://localhost:5173', BOOKING_FLOW_VERSION: '3',
    BOOKING_V3_FLOW_VARIANT: 'DIRECT_OWNER_CONTACT', BOOKING_DIRECT_PENDING_LIMIT: '2',
    BOOKING_V3_DEMO_MANUAL: '1', BOOKING_V3_DEMO_DATABASE_URL: target.rawUrl,
    BOOKING_V3_DEMO_EXPECTED_DATABASE_OID: target.expectedDatabaseOid,
    BOOKING_V3_DEMO_TARGET_FINGERPRINT: target.fingerprint, DATABASE_URL: target.rawUrl,
    ...demoCloudinaryEnv(env),
  };
}
export async function demoIdSnapshot(client) {
  const output = {};
  for (const [table, column] of Object.entries(ID_TABLES)) {
    const result = await client.query(`SELECT "${column}"::text AS id FROM public."${table}" ORDER BY "${column}"`);
    output[table] = result.rows.map(row => row.id);
  }
  const amenities = await client.query('SELECT facility_id::text||\':\'||amenity_id::text AS id FROM public.facility_amenities ORDER BY facility_id,amenity_id');
  output.facility_amenities = amenities.rows.map(row => row.id);
  const locks = await client.query("SELECT court_id::text||':'||start_at::text AS id FROM public.court_slot_locks ORDER BY court_id,start_at");
  output.court_slot_locks = locks.rows.map(row => row.id);
  const favorites = await client.query("SELECT user_id::text||':'||facility_id::text AS id FROM public.favorites ORDER BY user_id,facility_id");
  output.favorites = favorites.rows.map(row => row.id);
  return output;
}
export function createdSince(baseline, current) {
  return Object.fromEntries(Object.keys(current).map(table => {
    const before = new Set(baseline[table] || []);
    return [table, current[table].filter(id => !before.has(id))];
  }));
}
export function runDemoChild({ child, client, manifestPath, baseline, heartbeatMs = 1500 }) {
  let stopped = false; let checking = false; let active = Promise.resolve();
  return new Promise((resolvePromise, reject) => {
    const stop = error => { if (stopped) return; stopped = true; clearInterval(timer); if (error) child.kill(); error ? reject(error) : resolvePromise(); };
    const check = async () => {
      await assertDemoLock(client);
      const current = await demoIdSnapshot(client);
      await updateDemoManifest(manifestPath, value => {
        value.created_records = createdSince(baseline, current); value.status.runtime = 'RUNNING'; return value;
      });
    };
    const timer = setInterval(() => {
      if (stopped || checking) return;
      checking = true; active = check().catch(error => stop(error)).finally(() => { checking = false; });
    }, heartbeatMs);
    timer.unref?.();
    child.once('error', error => stop(new Error(`BOOKING_V3_DEMO_CHILD_START_${safe(error)}`)));
    child.once('exit', async (code, signal) => {
      clearInterval(timer); await active.catch(() => {});
      if (stopped) return;
      try { await check(); } catch (error) { stop(error); return; }
      stop(code === 0 || signal === 'SIGINT' ? null : new Error(`BOOKING_V3_DEMO_CHILD_EXIT_${code ?? signal}`));
    });
  });
}
export async function runDemoLauncher(env = process.env, deps = {}) {
  assertDemoManualApproval(env);
  assertGeneratedClientDirect(deps.dmmf || Prisma.dmmf);
  const target = demoTarget(env, { requireApproval: true });
  const client = new (deps.ClientClass || Client)(demoPgConfig(env, { requireApproval: true }));
  const runId = `demo_manual_${randomUUID()}`;
  const manifestPath = deps.manifestPath || demoManifestPath(runId);
  const manifest = { run_id: runId, type: 'BOOKING_V3_DEMO_MANUAL_SESSION',
    database_identity: { host: target.host, port: target.port, database: target.database,
      user: target.user, oid: target.expectedDatabaseOid, fingerprint: target.fingerprint },
    baseline_records: {}, created_records: {}, status: { preflight: 'NOT_RUN', lock: 'NOT_RUN', runtime: 'NOT_RUN' },
    failures: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  await writeDemoManifest(manifestPath, manifest);
  let locked = false; let child;
  try {
    await client.connect(); await inspectDemoTarget(client, target);
    const migrations = await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
    assertDemoMigrationSet(migrations.rows);
    await acquireDemoLock(client); locked = true;
    const baseline = await demoIdSnapshot(client);
    await updateDemoManifest(manifestPath, value => {
      value.baseline_records = baseline; value.status.preflight = 'PASS'; value.status.lock = 'PASS'; return value;
    });
    child = (deps.spawnImpl || spawn)(process.execPath, ['src/server.js'], {
      cwd: deps.cwd || process.cwd(), env: demoBackendEnv(env, target), stdio: 'inherit', windowsHide: true,
    });
    const forward = () => child?.kill('SIGINT');
    process.once('SIGINT', forward); process.once('SIGTERM', forward);
    try { await (deps.runChild || runDemoChild)({ child, client, manifestPath, baseline }); }
    finally { process.off('SIGINT', forward); process.off('SIGTERM', forward); }
    await updateDemoManifest(manifestPath, value => { value.status.runtime = 'STOPPED'; return value; });
    return Object.freeze({ ok: true, manifestPath });
  } catch (error) {
    child?.kill();
    await updateDemoManifest(manifestPath, value => { value.failures.push({ code: safe(error) }); value.status.runtime = 'FAIL'; return value; }).catch(() => {});
    return Object.freeze({ ok: false, manifestPath, error: safe(error) });
  } finally {
    if (locked) await releaseDemoLock(client).catch(() => {});
    await client.end().catch(() => {});
  }
}
async function main() {
  const result = await runDemoLauncher();
  console.log(result.ok ? 'BOOKING V3 DEMO BACKEND: STOPPED' : 'BOOKING V3 DEMO BACKEND: BLOCKED');
  if (!result.ok) console.error(`SAFE ERROR: ${result.error}`);
  console.log(`SESSION MANIFEST: ${result.manifestPath}`);
  if (!result.ok) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
