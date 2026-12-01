import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { Prisma } from '@prisma/client';
import { pathToFileURL } from 'node:url';
import {
  EXPECTED_V3_MIGRATIONS, assertGeneratedClientDirect, assertMigrationSet,
  inspectRehearsalTarget, rehearsalPgConfig, rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import { acquireCoordinatorLock, assertCoordinatorLock, releaseCoordinatorLock } from './run-booking-v3-integration.js';
import { assertManualFixtureManifest, resolveManualFixtureManifest, verifyManualFixtureOnClient } from './booking-v3-manual-fixture.js';
import { readRehearsalManifest, rehearsalManifestPath, updateRehearsalManifest, writeRehearsalManifest } from './booking-v3-rehearsal-manifest.js';

export const MANUAL_REHEARSAL_CONFIRMATION = 'I_APPROVE_BOOKING_V3_MANUAL_SESSION';

const safeError = error => String(error?.message || error || 'UNKNOWN_FAILURE')
  .replace(/[^A-Z0-9_]/gi, '_').slice(0, 140);

export function assertManualRehearsalApproval(env) {
  if (env.BOOKING_V3_MANUAL_CONFIRM !== MANUAL_REHEARSAL_CONFIRMATION) {
    throw new Error('BOOKING_V3_MANUAL_CONFIRMATION_REQUIRED');
  }
}

export function manualBackendEnv(env, target) {
  const inherited = ['SystemRoot', 'ComSpec', 'PATH', 'PATHEXT', 'TEMP', 'TMP']
    .reduce((result, name) => env[name] ? { ...result, [name]: env[name] } : result, {});
  return {
    ...inherited,
    NODE_ENV: 'development',
    PORT: '3000',
    BIND_HOST: '127.0.0.1',
    FRONTEND_URL: 'http://localhost:5173',
    BOOKING_FLOW_VERSION: '3',
    BOOKING_V3_FLOW_VARIANT: 'DIRECT_OWNER_CONTACT',
    BOOKING_DIRECT_PENDING_LIMIT: '2',
    BOOKING_V3_MANUAL_REHEARSAL: '1',
    BOOKING_V3_REHEARSAL_DATABASE_URL: target.rawUrl,
    BOOKING_V3_REHEARSAL_EXPECTED_HOST: target.host,
    BOOKING_V3_REHEARSAL_EXPECTED_DATABASE: target.database,
    BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID: target.expectedDatabaseOid,
    BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT: target.fingerprint,
    DATABASE_URL: target.rawUrl,
  };
}

async function bookingIds(client) {
  const result = await client.query('SELECT id::text AS id FROM public.bookings ORDER BY id');
  return result.rows.map(row => row.id);
}

async function sessionIds(client, userIds) {
  const result = await client.query('SELECT id::text AS id FROM public.auth_sessions WHERE user_id=ANY($1::bigint[]) ORDER BY id', [userIds]);
  return result.rows.map(row => row.id);
}

async function fixtureContact(client, facilityId) {
  const result = await client.query('SELECT phone,zalo_contact FROM public.facilities WHERE id=$1', [facilityId]);
  if (result.rows.length !== 1) throw new Error('BOOKING_V3_MANUAL_FIXTURE_CONTACT_MISSING');
  return result.rows[0];
}

export function runManualChild({ child, lockClient, manifestPath, baselineBookingIds, baselineSessionIds = [],
  fixtureUserIds = [], heartbeatMs = 1000 }) {
  const baseline = new Set(baselineBookingIds);
  const sessionBaseline = new Set(baselineSessionIds);
  let checking = false;
  let stopped = false;
  let activeCheck = Promise.resolve();
  return new Promise((resolve, reject) => {
    const stop = error => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      if (error) child.kill();
      error ? reject(error) : resolve();
    };
    const check = async () => {
      await assertCoordinatorLock(lockClient);
      const current = await bookingIds(lockClient);
      const created = current.filter(id => !baseline.has(id));
      const currentSessions = await sessionIds(lockClient, fixtureUserIds);
      const createdSessions = currentSessions.filter(id => !sessionBaseline.has(id));
      await updateRehearsalManifest(manifestPath, manifest => {
        manifest.manual_booking_ids = created;
        manifest.manual_auth_session_ids = createdSessions;
        manifest.status.runtime = 'RUNNING';
        return manifest;
      });
    };
    const timer = setInterval(() => {
      if (stopped || checking) return;
      checking = true;
      activeCheck = check().catch(error => stop(new Error(`BOOKING_V3_MANUAL_GUARD_LOST_${safeError(error)}`)))
        .finally(() => { checking = false; });
    }, heartbeatMs);
    timer.unref?.();
    child.once('error', error => stop(new Error(`BOOKING_V3_MANUAL_CHILD_START_FAILED_${safeError(error)}`)));
    child.once('exit', async (code, signal) => {
      clearInterval(timer);
      await activeCheck.catch(() => {});
      if (stopped) return;
      try { await check(); } catch (error) { stop(new Error(`BOOKING_V3_MANUAL_GUARD_LOST_${safeError(error)}`)); return; }
      stop(code === 0 || signal === 'SIGINT' ? null : new Error(`BOOKING_V3_MANUAL_CHILD_EXIT_${code ?? signal}`));
    });
  });
}

export async function runManualLauncher(env = process.env, deps = {}) {
  assertManualRehearsalApproval(env);
  assertGeneratedClientDirect(deps.dmmf || Prisma.dmmf);
  const target = rehearsalTarget(env, { requireApproval: true });
  const fixtureManifestPath = deps.fixtureManifestPath
    || resolveManualFixtureManifest(env.BOOKING_V3_MANUAL_FIXTURE_MANIFEST);
  const fixtureManifest = assertManualFixtureManifest(
    await (deps.readManifest || readRehearsalManifest)(fixtureManifestPath), target,
  );
  const ClientClass = deps.ClientClass || Client;
  const client = new ClientClass(rehearsalPgConfig(env));
  const runId = `manual_${randomUUID()}`;
  const manifestPath = deps.manifestPath || rehearsalManifestPath(runId);
  const manifest = {
    run_id: runId,
    type: 'BOOKING_V3_MANUAL_SESSION',
    database_identity: { host: target.host, port: target.port, database: target.database,
      user: target.user, oid: target.expectedDatabaseOid, fingerprint: target.fingerprint },
    fixture_manifest: fixtureManifestPath, baseline_booking_ids: [], manual_booking_ids: [],
    baseline_auth_session_ids: [], manual_auth_session_ids: [], fixture_contact_before: null,
    cleanup_preview: null,
    status: { preflight: 'NOT_RUN', fixture_verification: 'NOT_RUN', lock: 'NOT_RUN', runtime: 'NOT_RUN' },
    failures: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  };
  await writeRehearsalManifest(manifestPath, manifest);
  let lockAcquired = false;
  let child;
  let outcome;
  try {
    await client.connect();
    await inspectRehearsalTarget(client, target);
    const migrations = await client.query('SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
    assertMigrationSet(migrations.rows, EXPECTED_V3_MIGRATIONS);
    await acquireCoordinatorLock(client);
    lockAcquired = true;
    await updateRehearsalManifest(manifestPath, value => {
      value.status.preflight = 'PASS'; value.status.lock = 'PASS'; return value;
    });
    await (deps.verifyFixtures || verifyManualFixtureOnClient)(client, fixtureManifest, target);
    const baselineBookingIds = await bookingIds(client);
    const baselineSessionIds = await sessionIds(client, fixtureManifest.records.users);
    const contactBefore = await fixtureContact(client, fixtureManifest.records.facilities[0]);
    await updateRehearsalManifest(manifestPath, value => {
      value.baseline_booking_ids = baselineBookingIds;
      value.baseline_auth_session_ids = baselineSessionIds;
      value.fixture_contact_before = contactBefore;
      value.status.fixture_verification = 'PASS'; return value;
    });
    const spawnImpl = deps.spawnImpl || spawn;
    child = spawnImpl(process.execPath, ['src/server.js'], {
      cwd: deps.cwd || process.cwd(), env: manualBackendEnv(env, target), stdio: 'inherit', windowsHide: true,
    });
    const forwardSignal = () => child?.kill('SIGINT');
    process.once('SIGINT', forwardSignal);
    process.once('SIGTERM', forwardSignal);
    try {
      await (deps.runChild || runManualChild)({ child, lockClient: client, manifestPath, baselineBookingIds,
        baselineSessionIds, fixtureUserIds:fixtureManifest.records.users,
        heartbeatMs: deps.heartbeatMs || 1000 });
      await updateRehearsalManifest(manifestPath, value => { value.status.runtime = 'STOPPED'; return value; });
    } finally {
      process.off('SIGINT', forwardSignal);
      process.off('SIGTERM', forwardSignal);
    }
    outcome = { ok: true, manifestPath };
  } catch (error) {
    child?.kill();
    await updateRehearsalManifest(manifestPath, value => {
      value.failures.push({ code: safeError(error) }); value.status.runtime = 'FAIL'; return value;
    }).catch(() => {});
    outcome = { ok: false, manifestPath, error: safeError(error) };
  } finally {
    if (lockAcquired) {
      try { await releaseCoordinatorLock(client); }
      catch (error) {
        const code = safeError(error);
        outcome = { ok: false, manifestPath, error: code };
        await updateRehearsalManifest(manifestPath, value => {
          value.failures.push({ code }); value.status.lock = 'FAIL'; return value;
        }).catch(() => {});
      }
    }
    try { await client.end(); }
    catch (error) {
      const code = safeError(error);
      outcome = { ok: false, manifestPath, error: code };
      await updateRehearsalManifest(manifestPath, value => {
        value.failures.push({ code }); value.status.lock = 'FAIL'; return value;
      }).catch(() => {});
    }
  }
  return outcome;
}

async function main() {
  let result;
  try { result = await runManualLauncher(); }
  catch (error) {
    console.error('BOOKING V3 MANUAL BACKEND: BLOCKED');
    console.error(`SAFE ERROR: ${safeError(error)}`);
    process.exitCode = 1;
    return;
  }
  if (!result.ok) {
    console.error('BOOKING V3 MANUAL BACKEND: BLOCKED');
    console.error(`SAFE ERROR: ${result.error}`);
    console.error(`SESSION MANIFEST: ${result.manifestPath}`);
    process.exitCode = 1;
    return;
  }
  console.log('BOOKING V3 MANUAL BACKEND: STOPPED');
  console.log(`SESSION MANIFEST: ${result.manifestPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
