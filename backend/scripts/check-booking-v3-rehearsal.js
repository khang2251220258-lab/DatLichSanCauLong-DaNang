import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import {
  EXPECTED_V3_MIGRATIONS,
  inspectRehearsalTarget,
  rehearsalPgConfig,
  rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import { applicationTables } from './booking-test-database-safety.js';

export async function checkRehearsal(env = process.env, ClientClass = Client) {
  const target = rehearsalTarget(env);
  const client = new ClientClass(rehearsalPgConfig(env));
  try {
    await client.connect();
    const identity = await inspectRehearsalTarget(client, target);
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      await client.query("SET LOCAL statement_timeout = '12s'");
      const tables = await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`);
      const migrationTable = tables.rows.some(row => row.table_name === '_prisma_migrations');
      const migrations = migrationTable
        ? await client.query(`SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY started_at`)
        : { rows: [] };
      const applicationTableCount = tables.rows.filter(row => row.table_name !== '_prisma_migrations').length;
      const present = new Set(tables.rows.map(row => row.table_name));
      const countable = applicationTables.filter(table => present.has(table));
      const counts = countable.length ? await client.query(`SELECT ${countable.map(table => `(SELECT count(*)::int FROM public."${table}") AS "${table}"`).join(', ')}`) : { rows:[{}] };
      const nonEmptyTables = countable.filter(table => Number(counts.rows[0]?.[table] || 0) !== 0);
      const appliedNames = migrations.rows.map(row => row.migration_name);
      const exactExpectedPrefix = appliedNames.every((name, index) => name === EXPECTED_V3_MIGRATIONS[index]);
      const healthy = migrations.rows.every(row => row.finished_at && !row.rolled_back_at);
      const state = migrations.rows.length === 0 ? 'EMPTY'
        : exactExpectedPrefix && migrations.rows.length === 3 ? 'BASELINE'
          : exactExpectedPrefix && migrations.rows.length === EXPECTED_V3_MIGRATIONS.length - 1 ? 'V3_DIRECT_CONTACT_MIGRATION_PENDING'
            : exactExpectedPrefix && migrations.rows.length === EXPECTED_V3_MIGRATIONS.length ? 'V3_MIGRATED' : 'UNEXPECTED';
      if (!healthy || state === 'UNEXPECTED') throw new Error('BOOKING_V3_REHEARSAL_MIGRATION_HISTORY_UNEXPECTED');
      return Object.freeze({ identity, applicationTableCount, migrationCount:migrations.rows.length, state,
        nonEmptyTables, healthy });
    } finally { await client.query('ROLLBACK'); }
  } finally { await client.end().catch(()=>{}); }
}

async function main() {
  try {
    const result=await checkRehearsal();
    console.log('BOOKING V3 REHEARSAL PREFLIGHT: PASS');
    console.log(`TARGET MODE: ${result.identity.local ? 'LOCAL' : 'REMOTE'}`);
    console.log(`DATABASE: ${result.identity.database}`);
    console.log(`DATABASE USER: ${result.identity.user}`);
    console.log(`DATABASE OID: ${result.identity.databaseOid}`);
    console.log(`SERVER ADDRESS: ${result.identity.serverAddress}`);
    console.log(`SERVER PORT: ${result.identity.port}`);
    console.log(`SCHEMA STATE: ${result.state}`);
    console.log(`APPLICATION TABLE COUNT: ${result.applicationTableCount}`);
    console.log(`NONEMPTY APPLICATION TABLES: ${result.nonEmptyTables.length}`);
    console.log(`MIGRATION COUNT: ${result.migrationCount}`);
    console.log(`MIGRATION HISTORY HEALTHY: ${result.healthy ? 'YES' : 'NO'}`);
    console.log('DATABASE WRITES: NONE');
  } catch(error) {
    console.error('BOOKING V3 REHEARSAL PREFLIGHT: BLOCKED');
    console.error(`SAFE ERROR: ${String(error?.message || 'BOOKING_V3_REHEARSAL_PREFLIGHT_FAILED').replace(/[^A-Z0-9_]/g,'_').slice(0,100)}`);
    if (error?.message === 'BOOKING_V3_REHEARSAL_LOOPBACK_ADDRESS_MISMATCH' && error.safeDiagnostic) {
      console.error(`FAILED FIELD: ${error.safeDiagnostic.field}`);
      console.error(`OBSERVED ADDRESS: ${error.safeDiagnostic.address}`);
    }
    console.error('DATABASE WRITES: NONE');
    process.exitCode=1;
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
