import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import {
  DEMO_ADMIN_CONFIRMATION, acquireDemoLock, assertDemoLock, assertDemoMigrationSet,
  demoPgConfig, demoTarget, inspectDemoTarget, releaseDemoLock,
} from './booking-v3-demo-safety.js';
import { demoManifestPath, updateDemoManifest, writeDemoManifest } from './booking-v3-demo-manifest.js';

export const DEMO_ADMIN_EMAIL = 'booking-v3-demo-admin@example.invalid';
const safe = error => String(error?.message || error || 'BOOKING_V3_DEMO_ADMIN_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 140);
export function assertDemoAdminInput(env) {
  const target = demoTarget(env, { requireApproval: true });
  if (env.BOOKING_V3_DEMO_ADMIN_CONFIRM !== DEMO_ADMIN_CONFIRMATION) throw new Error('BOOKING_V3_DEMO_ADMIN_APPROVAL_REQUIRED');
  const password = String(env.BOOKING_V3_DEMO_ADMIN_PASSWORD || '');
  if (password.length < 8 || password.length > 128 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error('BOOKING_V3_DEMO_ADMIN_PASSWORD_INVALID');
  }
  return { target, password };
}
export async function setupDemoAdmin(env = process.env, deps = {}) {
  const { target, password } = assertDemoAdminInput(env);
  delete env.BOOKING_V3_DEMO_ADMIN_PASSWORD;
  const client = new (deps.ClientClass || Client)(demoPgConfig(env, { requireApproval: true }));
  const runId = `demo_admin_${randomUUID()}`;
  const manifestPath = deps.manifestPath || demoManifestPath(runId);
  let locked = false; let prisma;
  try {
    await writeDemoManifest(manifestPath, {
      run_id: runId, type: 'BOOKING_V3_DEMO_ADMIN_SETUP',
      database_identity: { host: target.host, port: target.port, database: target.database,
        user: target.user, oid: target.expectedDatabaseOid, fingerprint: target.fingerprint },
      records: { users: [] }, pending_operation: 'CREATE_ADMIN', status: 'PENDING', failures: [],
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    await client.connect();
    await inspectDemoTarget(client, target);
    const migrations = await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
    assertDemoMigrationSet(migrations.rows);
    await acquireDemoLock(client); locked = true;
    const existing = await client.query('SELECT id::text AS id FROM public.users WHERE email_normalized=$1', [DEMO_ADMIN_EMAIL]);
    if (existing.rows.length) throw new Error('BOOKING_V3_DEMO_ADMIN_ALREADY_EXISTS');
    process.env.BOOKING_V3_DEMO_MANUAL = '1';
    process.env.DATABASE_URL = target.rawUrl;
    delete process.env.DIRECT_URL;
    ({ prisma } = await import('../src/config/prisma.js'));
    const { bootstrapAdmin } = await import('./admin-bootstrap-service.js');
    await (deps.bootstrapAdmin || bootstrapAdmin)(prisma, { full_name: 'Booking V3 Demo Admin', email: DEMO_ADMIN_EMAIL, password });
    await assertDemoLock(client);
    const created = await client.query('SELECT id::text AS id,role,status FROM public.users WHERE email_normalized=$1', [DEMO_ADMIN_EMAIL]);
    if (created.rows.length !== 1 || created.rows[0].role !== 'ADMIN' || created.rows[0].status !== 'ACTIVE') {
      throw new Error('BOOKING_V3_DEMO_ADMIN_POSTCHECK_FAILED');
    }
    await updateDemoManifest(manifestPath, value => {
      value.records.users = [created.rows[0].id]; value.pending_operation = null; value.status = 'VERIFIED'; return value;
    });
    return Object.freeze({ ok: true, adminId: created.rows[0].id, manifestPath });
  } catch (error) {
    await updateDemoManifest(manifestPath, value => {
      value.status = 'RECOVERY_INSPECTION_REQUIRED'; value.failures.push({ code: safe(error) }); return value;
    }).catch(() => {});
    throw error;
  } finally {
    if (prisma) await prisma.$disconnect().catch(() => {});
    if (locked) await releaseDemoLock(client).catch(() => {});
    await client.end().catch(() => {});
  }
}
async function main() {
  try {
    const result = await setupDemoAdmin();
    console.log('BOOKING V3 DEMO ADMIN SETUP: PASS');
    console.log(`ADMIN ID: ${result.adminId}`);
    console.log(`MANIFEST: ${result.manifestPath}`);
  } catch (error) {
    console.error('BOOKING V3 DEMO ADMIN SETUP: BLOCKED');
    console.error(`SAFE ERROR: ${safe(error)}`);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
