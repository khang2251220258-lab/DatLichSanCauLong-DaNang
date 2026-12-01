import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import {
  EXPECTED_V3_MIGRATIONS,
  assertMigrationSet,
  inspectRehearsalTarget,
  rehearsalPgConfig,
  rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import { applicationTables } from './booking-test-database-safety.js';
import {
  EXPECTED_PRE_DIRECT_V3_COLUMNS,
  assertV3FixtureReport,
  collectV12FixtureReport,
} from './verify-booking-v3-migrated-fixtures.js';

export const DIRECT_MIGRATION = '20261030000000_booking_v3_direct_contact';
export const EXPECTED_PRE_DIRECT_MIGRATIONS = Object.freeze(EXPECTED_V3_MIGRATIONS.slice(0, -1));

const REQUIRED_PRE_DIRECT_CONSTRAINTS = Object.freeze([
  'm16_bookings_confirmation_deadline_check',
  'm16_bookings_v3_reconciliation_check',
  'm17_bookings_v3_vietqr_check',
  'm02_bookings_cancelled_by_check',
  'm09_bookings_owner_cancel_reason_check',
  'm02_notifications_event_type_check',
]);
const DIRECT_COLUMNS = Object.freeze([
  'facilities.zalo_contact',
  'bookings.booking_flow_variant',
  'bookings.facility_zalo_snapshot',
  'bookings.create_request_id',
]);
const DIRECT_CONSTRAINTS = Object.freeze([
  'm18_bookings_flow_variant_check',
  'm18_bookings_deadline_by_variant_check',
  'm18_facilities_zalo_contact_check',
  'm18_bookings_snapshots_by_variant_check',
  'm18_bookings_reconciliation_by_variant_check',
  'm18_bookings_direct_state_check',
  'm18_bookings_create_request_check',
  'm18_bookings_cancelled_by_check',
  'm18_bookings_privileged_cancel_reason_check',
]);

function fail(code) { throw new Error(`BOOKING_V3_DIRECT_PREMIGRATION_${code}`); }

export function assertPreDirectReport(report) {
  if (report.migrations.some(row => row.migration_name === DIRECT_MIGRATION)) fail('DIRECT_MIGRATION_ALREADY_APPLIED');
  assertMigrationSet(report.migrations, EXPECTED_PRE_DIRECT_MIGRATIONS);

  const expectedTables = new Set([...applicationTables, 'booking_reconciliation_events']);
  if (report.tables.length !== expectedTables.size || report.tables.some(name => !expectedTables.has(name))) {
    fail('TABLE_SET_DRIFT');
  }
  if (report.directColumns.length !== 0) fail('PARTIAL_DIRECT_COLUMNS');
  if (report.directConstraints.length !== 0) fail('PARTIAL_DIRECT_CONSTRAINTS');
  if (report.directIndexes.length !== 0) fail('PARTIAL_DIRECT_INDEXES');
  if (report.directFunctions.length !== 0 || report.directTriggers.length !== 0) fail('PARTIAL_DIRECT_GUARDS');

  const constraints = new Set(report.preDirectConstraints);
  if (REQUIRED_PRE_DIRECT_CONSTRAINTS.some(name => !constraints.has(name))) fail('PRE_DIRECT_CONSTRAINT_MISSING');
  const columns = new Map(report.preV3Columns.map(row => [`${row.table_name}.${row.column_name}`, row]));
  for (const [table, column, udtName, length] of EXPECTED_PRE_DIRECT_V3_COLUMNS) {
    const actual = columns.get(`${table}.${column}`);
    if (!actual || actual.udt_name !== udtName || actual.is_nullable !== 'YES'
      || (length !== null && Number(actual.character_maximum_length) !== length)) fail('PRE_V3_COLUMN_DRIFT');
  }
  if (report.expiresNullable !== 'NO' || report.bankSnapshotsNullable.some(value => value !== 'NO')) {
    fail('PRE_DIRECT_NULLABILITY_DRIFT');
  }
  if (Number(report.historicalV3Violations) !== 0) fail('HISTORICAL_V3_DATA_INVALID');
  if (Number(report.historicalEventViolations) !== 0) fail('HISTORICAL_V3_EVENT_INVALID');
  assertV3FixtureReport(report.fixture);
  return true;
}

export async function collectPreDirectReport(client) {
  const tables = (await client.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> '_prisma_migrations'
    ORDER BY table_name
  `)).rows.map(row => row.table_name);
  const migrations = (await client.query(`
    SELECT migration_name, finished_at, rolled_back_at
    FROM public._prisma_migrations ORDER BY started_at
  `)).rows;
  const directColumns = (await client.query(`
    SELECT table_name || '.' || column_name AS name
    FROM information_schema.columns
    WHERE table_schema='public' AND (table_name || '.' || column_name) = ANY($1::text[])
    ORDER BY name
  `, [DIRECT_COLUMNS])).rows.map(row => row.name);
  const directConstraints = (await client.query(`
    SELECT conname FROM pg_constraint
    WHERE connamespace='public'::regnamespace AND conname = ANY($1::text[])
    ORDER BY conname
  `, [DIRECT_CONSTRAINTS])).rows.map(row => row.conname);
  const preDirectConstraints = (await client.query(`
    SELECT conname FROM pg_constraint
    WHERE connamespace='public'::regnamespace AND conname = ANY($1::text[])
    ORDER BY conname
  `, [REQUIRED_PRE_DIRECT_CONSTRAINTS])).rows.map(row => row.conname);
  const preV3Columns = (await client.query(`
    SELECT table_name,column_name,udt_name,is_nullable,character_maximum_length
    FROM information_schema.columns
    WHERE table_schema='public' AND (table_name || '.' || column_name) = ANY($1::text[])
    ORDER BY table_name,column_name
  `, [EXPECTED_PRE_DIRECT_V3_COLUMNS.map(([table,column]) => `${table}.${column}`)])).rows;
  const directIndexes = (await client.query(`
    SELECT indexname FROM pg_indexes WHERE schemaname='public'
      AND indexname IN ('bookings_customer_create_request_key','bookings_direct_pending_customer_idx')
    ORDER BY indexname
  `)).rows.map(row => row.indexname);
  const directFunctions = (await client.query(`
    SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='m18_enforce_booking_event_variant'
  `)).rows.map(row => row.proname);
  const directTriggers = (await client.query(`
    SELECT tgname FROM pg_trigger
    WHERE NOT tgisinternal AND tgname='booking_reconciliation_events_variant_guard'
  `)).rows.map(row => row.tgname);
  const nullability = (await client.query(`
    SELECT column_name,is_nullable FROM information_schema.columns
    WHERE table_schema='public' AND table_name='bookings'
      AND column_name IN ('expires_at','bank_name_snapshot','account_number_snapshot','account_holder_snapshot')
  `)).rows;
  const nullabilityMap = new Map(nullability.map(row => [row.column_name, row.is_nullable]));
  const historical = (await client.query(`
    SELECT
      count(*) FILTER (WHERE booking_flow_version = 3 AND (
        confirmation_expires_at IS NOT NULL OR expires_at IS NULL
        OR bank_name_snapshot IS NULL OR account_number_snapshot IS NULL OR account_holder_snapshot IS NULL
        OR bank_bin_snapshot IS NULL OR transfer_reference_snapshot IS NULL
        OR bank_bin_snapshot !~ '^[0-9]{6}$'
        OR account_number_snapshot !~ '^[0-9]{6,19}$'
        OR transfer_reference_snapshot !~ '^[A-Z0-9 ]{1,25}$'
        OR (status IN ('PENDING_CONFIRMATION','PAYMENT_ISSUE','CONFIRMED','COMPLETED','CANCELLED') AND transfer_claimed_at IS NULL)
        OR (status = 'PAYMENT_ISSUE' AND (payment_issue_reported_at IS NULL OR payment_issue_reason IS NULL))
        OR (payment_issue_closed_at IS NOT NULL AND payment_issue_close_reason IS NULL)
      ))::int AS v3_violations,
      (SELECT count(*)::int FROM booking_reconciliation_events e JOIN bookings b ON b.id=e.booking_id
       WHERE b.booking_flow_version <> 3) AS event_violations
    FROM bookings
  `)).rows[0];
  return {
    tables, migrations, directColumns, directConstraints, preDirectConstraints, preV3Columns,
    directIndexes, directFunctions, directTriggers,
    expiresNullable: nullabilityMap.get('expires_at'),
    bankSnapshotsNullable: ['bank_name_snapshot','account_number_snapshot','account_holder_snapshot']
      .map(name => nullabilityMap.get(name)),
    historicalV3Violations: historical.v3_violations,
    historicalEventViolations: historical.event_violations,
    fixture: await collectV12FixtureReport(client),
  };
}

export async function verifyDirectPremigration(env = process.env, ClientClass = Client) {
  const target = rehearsalTarget(env);
  const client = new ClientClass(rehearsalPgConfig(env));
  try {
    await client.connect();
    const identity = await inspectRehearsalTarget(client, target);
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      await client.query("SET LOCAL statement_timeout = '20s'");
      await client.query("SET LOCAL lock_timeout = '3s'");
      const report = await collectPreDirectReport(client);
      assertPreDirectReport(report);
      return { identity, report };
    } finally {
      await client.query('ROLLBACK');
    }
  } finally {
    await client.end().catch(() => {});
  }
}

async function main() {
  try {
    const { identity, report } = await verifyDirectPremigration();
    console.log('BOOKING V3 DIRECT PRE-MIGRATION VERIFICATION: PASS');
    console.log(`DATABASE: ${identity.database}`);
    console.log(`DATABASE USER: ${identity.user}`);
    console.log(`DATABASE OID: ${identity.databaseOid}`);
    console.log(`MIGRATIONS: ${report.migrations.length}/${EXPECTED_PRE_DIRECT_MIGRATIONS.length} PASS`);
    console.log('DIRECT MIGRATION APPLIED: NO');
    console.log('BASELINE V1/V2 PRESERVATION: PASS');
    console.log('HISTORICAL V3 BACKFILL READINESS: PASS');
    console.log('PRE-DIRECT SCHEMA INTEGRITY: PASS');
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('BOOKING V3 DIRECT PRE-MIGRATION VERIFICATION: BLOCKED');
    console.error(`SAFE ERROR: ${String(error?.message || 'BOOKING_V3_DIRECT_PREMIGRATION_FAILED').replace(/[^A-Z0-9_]/g, '_').slice(0, 160)}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
