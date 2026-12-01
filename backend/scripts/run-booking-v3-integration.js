import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { Prisma } from '@prisma/client';
import { pathToFileURL } from 'node:url';
import {
  EXPECTED_V3_MIGRATIONS, assertGeneratedClientV3, assertLiveTestApproval, assertMigrationSet,
  inspectRehearsalTarget, rehearsalPgConfig, rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import {
  readRehearsalManifest, rehearsalManifestPath, removeRehearsalManifest,
  updateRehearsalManifest, writeRehearsalManifest,
} from './booking-v3-rehearsal-manifest.js';

export const REHEARSAL_ADVISORY_LOCK_KEY = 2026102803;

export function serializeCoordinatorClient(client) {
  let queryTail = Promise.resolve();
  return new Proxy(client, {
    get(target, property, receiver) {
      if (property === 'query') {
        return (...args) => {
          const query = queryTail.then(() => target.query(...args));
          queryTail = query.catch(() => {});
          return query;
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

const safeError = error => String(error?.message || error || 'UNKNOWN_FAILURE').replace(/[^A-Z0-9_]/gi, '_').slice(0, 140);
const childEnv = (env, manifestPath, runId, prefix) => ({ ...env, DATABASE_URL: '', DIRECT_URL: '',
  BOOKING_V3_REHEARSAL_MANIFEST_PATH: manifestPath, BOOKING_V3_REHEARSAL_RUN_ID: runId,
  BOOKING_V3_REHEARSAL_FIXTURE_PREFIX: prefix });

export async function assertCoordinatorLock(client) {
  const result = await client.query(`SELECT EXISTS (
    SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()
      AND classid=0 AND objid=$1 AND granted
  ) AS held`, [REHEARSAL_ADVISORY_LOCK_KEY]);
  if (result.rows[0]?.held !== true) throw new Error('BOOKING_V3_REHEARSAL_LOCK_LOST');
}

export async function acquireCoordinatorLock(client) {
  const result = await client.query('SELECT pg_try_advisory_lock($1) AS acquired', [REHEARSAL_ADVISORY_LOCK_KEY]);
  if (result.rows[0]?.acquired !== true) throw new Error('BOOKING_V3_REHEARSAL_LOCK_UNAVAILABLE');
  await assertCoordinatorLock(client);
}

export async function releaseCoordinatorLock(client) {
  const result = await client.query('SELECT pg_advisory_unlock($1) AS released', [REHEARSAL_ADVISORY_LOCK_KEY]);
  if (result.rows[0]?.released !== true) throw new Error('BOOKING_V3_REHEARSAL_LOCK_RELEASE_FAILED');
}

export function runGuardedChild({ command, args, cwd, env, lockClient, spawnImpl = spawn, heartbeatMs = 1000 }) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(command, args, { cwd, env, stdio: 'inherit', windowsHide: true });
    let settled = false; let checking = false; let activeCheck = Promise.resolve();
    const settle = error => { if (settled) return; settled = true; clearInterval(timer); error ? reject(error) : resolve(); };
    const finishChild = async error => {
      clearInterval(timer);
      await activeCheck.catch(() => {});
      settle(error);
    };
    const timer = setInterval(async () => {
      if (settled || checking) return;
      checking = true;
      activeCheck = assertCoordinatorLock(lockClient)
        .catch(() => { child.kill(); settle(new Error('BOOKING_V3_REHEARSAL_LOCK_LOST')); })
        .finally(() => { checking = false; });
      await activeCheck;
    }, heartbeatMs);
    timer.unref?.();
    child.once('error', error => { void finishChild(new Error(`BOOKING_V3_CHILD_START_FAILED_${safeError(error)}`)); });
    child.once('exit', code => { void finishChild(code === 0 ? null : new Error(`BOOKING_V3_CHILD_EXIT_${code}`)); });
  });
}

export const coordinatorExitCode = result => result?.ok === true ? 0 : 1;

export async function runCoordinator(env = process.env, deps = {}) {
  const suite = deps.suite || Object.freeze({
    testFile: 'test/booking-v3.integration.js',
    fixturePrefix: 'TEST_V3',
    assertApproval: assertLiveTestApproval,
    assertGeneratedClient: assertGeneratedClientV3,
  });
  if (!/^test\/[a-z0-9-]+\.integration\.js$/.test(suite.testFile)
    || !/^TEST_V3(?:_[A-Z]+)*$/.test(suite.fixturePrefix)
    || typeof suite.assertApproval !== 'function'
    || typeof suite.assertGeneratedClient !== 'function') throw new Error('BOOKING_V3_REHEARSAL_SUITE_INVALID');
  suite.assertApproval(env);
  suite.assertGeneratedClient(deps.dmmf || Prisma.dmmf);
  const target = rehearsalTarget(env, { requireApproval: true });
  const client = serializeCoordinatorClient(new (deps.ClientClass || Client)(rehearsalPgConfig(env, { requireApproval: true })));
  const runId = `v3_${randomUUID()}`;
  const prefix = `${suite.fixturePrefix}_${runId}`;
  const path = deps.manifestPath || rehearsalManifestPath(runId);
  const failures = [];
  const markFailure = async (category, error) => {
    failures.push({ category, code: safeError(error) });
    await updateRehearsalManifest(path, manifest => { manifest.failures.push(failures.at(-1)); manifest.status[category] = 'FAIL'; return manifest; });
  };
  await writeRehearsalManifest(path, { run_id: runId, fixture_prefix: prefix,
    database_identity: { host: target.host, port: target.port, database: target.database, user: target.user, oid: target.expectedDatabaseOid, fingerprint: target.fingerprint },
    records: {}, pending_operations: [], failures: [], status: { PREFLIGHT_FAILURE:'NOT_RUN', PRE_VERIFY_FAILURE:'NOT_RUN', TEST_FAILURE:'NOT_RUN', CLEANUP_FAILURE:'NOT_RUN', POST_VERIFY_FAILURE:'NOT_RUN', LOCK_FAILURE:'NOT_RUN' },
    created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  let lockAcquired = false;
  const run = deps.runChild || runGuardedChild;
  const cwd = deps.cwd || process.cwd();
  const envForChild = childEnv(env, path, runId, prefix);
  try {
    try {
      await client.connect();
      const identity = await inspectRehearsalTarget(client, target);
      const migrations = await client.query('SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
      assertMigrationSet(migrations.rows, EXPECTED_V3_MIGRATIONS);
      await acquireCoordinatorLock(client); lockAcquired = true;
      await updateRehearsalManifest(path, m => { m.status.PREFLIGHT_FAILURE='PASS'; m.status.LOCK_FAILURE='PASS'; m.database_identity.server_address=identity.serverAddress; return m; });
    } catch (error) { await markFailure(error.message?.includes('LOCK') ? 'LOCK_FAILURE' : 'PREFLIGHT_FAILURE', error); return { ok:false, path, failures }; }
    try { await run({ command:process.execPath, args:['scripts/verify-booking-v3-migrated-fixtures.js'], cwd, env:envForChild, lockClient:client });
      await updateRehearsalManifest(path,m=>{m.status.PRE_VERIFY_FAILURE='PASS';return m;}); }
    catch(error){ await markFailure(error.message?.includes('LOCK')?'LOCK_FAILURE':'PRE_VERIFY_FAILURE',error); return {ok:false,path,failures}; }
    try { await run({ command:process.execPath, args:['--test',suite.testFile], cwd, env:envForChild, lockClient:client });
      await updateRehearsalManifest(path,m=>{m.status.TEST_FAILURE='PASS';m.status.CLEANUP_FAILURE='PASS';return m;}); }
    catch(error){
      const afterTest = await readRehearsalManifest(path);
      if (error.message?.includes('LOCK')) await markFailure('LOCK_FAILURE',error);
      else if (afterTest.status.TEST_FAILURE !== 'PASS') await markFailure('TEST_FAILURE',error);
      if (afterTest.status.CLEANUP_FAILURE === 'FAIL' && !failures.some(row=>row.category==='CLEANUP_FAILURE')) {
        await markFailure('CLEANUP_FAILURE', new Error('BOOKING_V3_REHEARSAL_CLEANUP_FAILED'));
      }
    }
    try { await assertCoordinatorLock(client); await run({ command:process.execPath, args:['scripts/verify-booking-v3-migrated-fixtures.js'], cwd, env:envForChild, lockClient:client });
      await updateRehearsalManifest(path,m=>{m.status.POST_VERIFY_FAILURE='PASS';return m;}); }
    catch(error){ await markFailure(error.message?.includes('LOCK')?'LOCK_FAILURE':'POST_VERIFY_FAILURE',error); }
  } finally {
    if (lockAcquired) { try { await releaseCoordinatorLock(client); } catch(error) { await markFailure('LOCK_FAILURE',error); } }
    await client.end().catch(async error => { await markFailure('LOCK_FAILURE',error); });
  }
  const manifest = await readRehearsalManifest(path);
  const complete = failures.length===0 && manifest.status.CLEANUP_FAILURE==='PASS' && manifest.status.POST_VERIFY_FAILURE==='PASS' && manifest.pending_operations.length===0;
  if (complete) await removeRehearsalManifest(path);
  return { ok:complete, path:complete?null:path, failures };
}

async function main(){ const result=await runCoordinator(); if(!result.ok){ for(const failure of result.failures) console.error(`${failure.category}: ${failure.code}`); console.error(`RECOVERY MANIFEST: ${result.path}`); } process.exitCode=coordinatorExitCode(result); }
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
