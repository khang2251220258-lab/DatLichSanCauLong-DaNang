import { spawn } from 'node:child_process';
import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import {
  REHEARSAL_CONFIRMATION,
  assertMigrationSet,
  inspectRehearsalTarget,
  rehearsalPgConfig,
  rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import { EXPECTED_PRE_DIRECT_MIGRATIONS, verifyDirectPremigration } from './verify-booking-v3-direct-premigration.js';
import { verifyMigratedFixtures } from './verify-booking-v3-migrated-fixtures.js';
import {
  acquireCoordinatorLock,
  assertCoordinatorLock,
  releaseCoordinatorLock,
  runGuardedChild,
} from './run-booking-v3-integration.js';

const safeError = error => String(error?.message || error || 'BOOKING_V3_DIRECT_MIGRATION_FAILED')
  .replace(/[^A-Z0-9_]/gi, '_').slice(0, 160);

export function assertDirectMigrationApproval(argv, env) {
  if (argv.length !== 1 || argv[0] !== `--confirm=${REHEARSAL_CONFIRMATION}`
    || env.BOOKING_V3_REHEARSAL_CONFIRM !== REHEARSAL_CONFIRMATION) {
    throw new Error('BOOKING_V3_DIRECT_MIGRATION_APPROVAL_REQUIRED');
  }
}

export function migrationChildEnv(env) {
  return {
    ...env,
    DATABASE_URL: '',
    DIRECT_URL: '',
    BOOKING_V3_MIGRATION_COORDINATOR: 'DIRECT_CONTACT_V1',
  };
}

export async function runDirectMigration(env = process.env, deps = {}) {
  assertDirectMigrationApproval(deps.argv || process.argv.slice(2), env);
  const target = rehearsalTarget(env, { requireApproval: true });
  const client = new (deps.ClientClass || Client)(rehearsalPgConfig(env, { requireApproval: true }));
  const preVerify = deps.preVerify || verifyDirectPremigration;
  const postVerify = deps.postVerify || verifyMigratedFixtures;
  const runChild = deps.runChild || runGuardedChild;
  const cwd = deps.cwd || process.cwd();
  let lockAcquired = false;
  try {
    await client.connect();
    await inspectRehearsalTarget(client, target);
    const migrations = await client.query(`
      SELECT migration_name, finished_at, rolled_back_at
      FROM public._prisma_migrations ORDER BY started_at
    `);
    assertMigrationSet(migrations.rows, EXPECTED_PRE_DIRECT_MIGRATIONS);
    await acquireCoordinatorLock(client);
    lockAcquired = true;

    await preVerify(env, deps.VerifierClientClass);
    await assertCoordinatorLock(client);
    await runChild({
      command: 'powershell.exe',
      args: ['-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/booking-v3-rehearsal.ps1',
        '-Mode','ApplyV3','-ConfirmApply',REHEARSAL_CONFIRMATION],
      cwd,
      env: migrationChildEnv(env),
      lockClient: client,
      spawnImpl: deps.spawnImpl || spawn,
    });
    await assertCoordinatorLock(client);
    await postVerify(env, deps.VerifierClientClass);
    return { ok:true, target:{ database:target.database, user:target.user, oid:target.expectedDatabaseOid } };
  } finally {
    if (lockAcquired) await releaseCoordinatorLock(client);
    await client.end().catch(() => {});
  }
}

async function main() {
  try {
    const result = await runDirectMigration();
    console.log('BOOKING V3 DIRECT MIGRATION: PASS');
    console.log(`DATABASE: ${result.target.database}`);
    console.log(`DATABASE USER: ${result.target.user}`);
    console.log(`DATABASE OID: ${result.target.oid}`);
    console.log('MIGRATIONS: 7/7 PASS');
    console.log('BASELINE PRESERVATION: PASS');
    console.log('HISTORICAL V3 BACKFILL: PASS');
  } catch (error) {
    console.error('BOOKING V3 DIRECT MIGRATION: BLOCKED');
    console.error(`SAFE ERROR: ${safeError(error)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
