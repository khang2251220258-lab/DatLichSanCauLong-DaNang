import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import { EXPECTED_V3_MIGRATIONS } from './booking-v3-rehearsal-safety.js';
import { assertDemoMigrationSet, demoPgConfig, demoTarget, inspectDemoTarget } from './booking-v3-demo-safety.js';

const safe = error => String(error?.message || 'BOOKING_V3_DEMO_PREFLIGHT_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 120);
export async function checkDemo(env = process.env, ClientClass = Client) {
  const target = demoTarget(env);
  const client = new ClientClass(demoPgConfig(env));
  try {
    await client.connect();
    const identity = await inspectDemoTarget(client, target);
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      await client.query("SET LOCAL statement_timeout = '12s'");
      await client.query("SET LOCAL lock_timeout = '3s'");
      const tables = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name");
      const hasMigrationTable = tables.rows.some(row => row.table_name === '_prisma_migrations');
      const migrations = hasMigrationTable
        ? await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at') : { rows: [] };
      const appTables = tables.rows.filter(row => row.table_name !== '_prisma_migrations');
      let state;
      if (!tables.rows.length) state = 'EMPTY';
      else {
        assertDemoMigrationSet(migrations.rows);
        state = 'V3_DIRECT_READY';
      }
      return Object.freeze({ identity, state, migrationCount: migrations.rows.length,
        expectedMigrationCount: EXPECTED_V3_MIGRATIONS.length, applicationTableCount: appTables.length });
    } finally { await client.query('ROLLBACK'); }
  } finally { await client.end().catch(() => {}); }
}
async function main() {
  try {
    const result = await checkDemo();
    console.log('BOOKING V3 DEMO PREFLIGHT: PASS');
    console.log(`DATABASE: ${result.identity.database}`);
    console.log(`DATABASE USER: ${result.identity.user}`);
    console.log(`DATABASE OID: ${result.identity.databaseOid}`);
    console.log(`SCHEMA STATE: ${result.state}`);
    console.log(`MIGRATIONS: ${result.migrationCount}/${result.expectedMigrationCount}`);
    console.log(`APPLICATION TABLES: ${result.applicationTableCount}`);
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('BOOKING V3 DEMO PREFLIGHT: BLOCKED');
    console.error(`SAFE ERROR: ${safe(error)}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
