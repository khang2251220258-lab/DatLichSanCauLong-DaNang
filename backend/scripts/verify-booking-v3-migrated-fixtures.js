import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import {
  EXPECTED_V3_MIGRATIONS,
  assertLiveRehearsalIdentity,
  assertMigrationSet,
  inspectRehearsalTarget,
  rehearsalPgConfig,
  rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import { applicationTables } from './booking-test-database-safety.js';
import { EXPECTED_FIXTURE_COUNTS, FIXTURE_MARKER } from './prepare-booking-v3-baseline-fixtures.js';

export const EXPECTED_PRE_DIRECT_V3_COLUMNS = Object.freeze([
  ['bookings', 'transfer_claimed_at', 'timestamptz', null],
  ['bookings', 'payment_issue_reported_at', 'timestamptz', null],
  ['bookings', 'payment_issue_reason', 'text', null],
  ['bookings', 'payment_recheck_requested_at', 'timestamptz', null],
  ['bookings', 'payment_issue_closed_at', 'timestamptz', null],
  ['bookings', 'payment_issue_close_reason', 'text', null],
  ['bookings', 'facility_phone_snapshot', 'varchar', 30],
  ['bookings', 'bank_bin_snapshot', 'varchar', 6],
  ['bookings', 'transfer_reference_snapshot', 'varchar', 25],
  ['bank_accounts', 'bank_bin', 'varchar', 6],
]);

export const EXPECTED_V3_COLUMNS = Object.freeze([
  ...EXPECTED_PRE_DIRECT_V3_COLUMNS,
  ['facilities', 'zalo_contact', 'varchar', 30],
  ['bookings', 'booking_flow_variant', 'varchar', 32],
  ['bookings', 'facility_zalo_snapshot', 'varchar', 30],
  ['bookings', 'create_request_id', 'uuid', null],
  ['bookings', 'expires_at', 'timestamptz', null],
  ['bookings', 'bank_name_snapshot', 'varchar', 150],
  ['bookings', 'account_number_snapshot', 'varchar', 50],
  ['bookings', 'account_holder_snapshot', 'varchar', 150],
]);

export const EXPECTED_V3_CONSTRAINTS = Object.freeze([
  'm16_bookings_flow_version_check',
  'm16_bookings_status_check',
  'booking_reconciliation_events_action_check',
  'booking_reconciliation_events_reason_check',
  'm17_bank_accounts_vietqr_check',
  'm18_bookings_flow_variant_check',
  'm18_bookings_deadline_by_variant_check',
  'm18_facilities_zalo_contact_check',
  'm18_bookings_snapshots_by_variant_check',
  'm18_bookings_reconciliation_by_variant_check',
  'm18_bookings_direct_state_check',
  'm18_bookings_create_request_check',
  'm18_bookings_cancelled_by_check',
  'm18_bookings_privileged_cancel_reason_check',
  'm02_notifications_event_type_check',
]);

export const REMOVED_PRE_DIRECT_CONSTRAINTS = Object.freeze([
  'm16_bookings_confirmation_deadline_check',
  'm16_bookings_v3_reconciliation_check',
  'm17_bookings_v3_vietqr_check',
  'm02_bookings_cancelled_by_check',
  'm09_bookings_owner_cancel_reason_check',
]);

const CONSTRAINT_DEFINITION_MARKERS = Object.freeze({
  m18_bookings_flow_variant_check:['booking_flow_variant','vietqr_reconciliation','direct_owner_contact'],
  m18_bookings_deadline_by_variant_check:['booking_flow_variant','expires_at','confirmation_expires_at'],
  m18_facilities_zalo_contact_check:['zalo_contact'],
  m18_bookings_snapshots_by_variant_check:['facility_zalo_snapshot','bank_bin_snapshot','transfer_reference_snapshot'],
  m18_bookings_reconciliation_by_variant_check:['transfer_claimed_at','payment_issue_reported_at','payment_issue_closed_at'],
  m18_bookings_direct_state_check:['pending_confirmation','confirmed','completed','cancelled'],
  m18_bookings_create_request_check:['create_request_id','direct_owner_contact'],
  m18_bookings_cancelled_by_check:['customer','owner','admin'],
  m18_bookings_privileged_cancel_reason_check:['cancellation_reason','owner','admin'],
  booking_reconciliation_events_action_check:['customer_direct_booking_created','owner_direct_deposit_confirmed','admin_direct_resolution_recorded'],
  m02_notifications_event_type_check:['booking_direct_created','booking_direct_confirmed','booking_direct_admin_resolution'],
});

function fail(code) { throw new Error(`BOOKING_V3_FIXTURE_VERIFY_${code}`); }

export function assertV3SchemaReport(report) {
  const expectedTables = new Set([...applicationTables, 'booking_reconciliation_events']);
  if (report.tables.length !== expectedTables.size || report.tables.some(name => !expectedTables.has(name))) fail('TABLE_SET_MISMATCH');
  assertMigrationSet(report.migrations, EXPECTED_V3_MIGRATIONS);
  const columns = new Map(report.columns.map(row => [`${row.table_name}.${row.column_name}`, row]));
  for (const [table, column, udtName, length] of EXPECTED_V3_COLUMNS) {
    const actual = columns.get(`${table}.${column}`);
    if (!actual || actual.udt_name !== udtName || actual.is_nullable !== 'YES'
      || actual.column_default !== null
      || (length !== null && Number(actual.character_maximum_length) !== length)) {
      fail(`COLUMN_MISMATCH_${table}_${column}`.toUpperCase());
    }
  }
  const constraints = new Map(report.constraints.map(row => [row.name, String(row.definition || '').toLowerCase()]));
  if (EXPECTED_V3_CONSTRAINTS.some(name => !constraints.has(name))
    || REMOVED_PRE_DIRECT_CONSTRAINTS.some(name => constraints.has(name))) fail('CONSTRAINT_MISMATCH');
  for (const [name, markers] of Object.entries(CONSTRAINT_DEFINITION_MARKERS)) {
    const definition = constraints.get(name) || '';
    if (markers.some(marker => !definition.includes(marker))) fail('CONSTRAINT_DEFINITION_MISMATCH');
  }
  const indexes = new Map(report.indexes.map(row => [row.name, String(row.definition || '').toLowerCase()]));
  if (!indexes.get('bookings_customer_create_request_key')?.includes('create_request_id')
    || !indexes.get('bookings_customer_create_request_key')?.includes('unique')
    || !indexes.get('bookings_direct_pending_customer_idx')?.includes('direct_owner_contact')) fail('INDEX_MISMATCH');
  if (report.variantTrigger?.name !== 'booking_reconciliation_events_variant_guard'
    || report.variantTrigger?.function_name !== 'm18_enforce_booking_event_variant'
    || report.variantTrigger?.enabled !== 'O') fail('TRIGGER_MISMATCH');
  if (Number(report.variantViolations) !== 0) fail('FLOW_VARIANT_BACKFILL_MISMATCH');
  return true;
}

export function assertV3FixtureReport(report) {
  for (const [table, expected] of Object.entries(EXPECTED_FIXTURE_COUNTS)) {
    if (Number(report.counts[table]) !== expected) fail(`COUNT_MISMATCH_${table.toUpperCase()}`);
  }
  if (Number(report.reconciliationEventCount) !== 0) fail('UNEXPECTED_RECONCILIATION_EVENTS');
  if (report.bookings.length !== 3) fail('BOOKING_COUNT_MISMATCH');
  const find = (flow, status) => report.bookings.find(row => Number(row.booking_flow_version) === flow && row.status === status);
  const v1Confirmed = find(1, 'CONFIRMED');
  const v1Cancelled = find(1, 'CANCELLED');
  const v2Confirmed = find(2, 'CONFIRMED');
  if (!v1Confirmed || !v1Cancelled || !v2Confirmed) fail('BOOKING_MATRIX_MISMATCH');

  const orderedStarts = [...report.bookings].map(row => +new Date(row.start_at)).sort((a, b) => a - b);
  if (orderedStarts.some(value => !Number.isFinite(value))
    || orderedStarts[1] - orderedStarts[0] !== 60 * 60 * 1000
    || orderedStarts[2] - orderedStarts[1] !== 60 * 60 * 1000
    || new Set(report.bookings.map(row => row.customer_id)).size !== 1
    || new Set(report.bookings.map(row => row.court_id)).size !== 1
    || new Set(report.bookings.map(row => row.facility_id)).size !== 1) fail('BOOKING_RELATIONSHIP_MISMATCH');

  for (const row of report.bookings) {
    if (!row.id || !row.customer_id || !row.court_id || !row.facility_id
      || Number(row.duration_seconds) !== 1800 || Number(row.slot_count) !== 1
      || row.total_amount !== '80000' || row.deposit_amount !== '24000' || row.remaining_amount !== '56000'
      || Number(row.cancellation_cutoff_hours_snapshot) !== 0
      || row.bank_name_snapshot !== 'Fixture Bank' || row.account_number_snapshot !== '1234567890'
      || row.account_holder_snapshot !== 'FIXTURE OWNER' || row.facility_name_snapshot !== FIXTURE_MARKER
      || row.facility_address_snapshot !== 'Isolated rehearsal only'
      || row.court_name_snapshot !== `${FIXTURE_MARKER}_COURT`
      || Number(row.invalid_slot_relationships) !== 0
      || row.transfer_claimed_at !== null || row.payment_issue_reported_at !== null
      || row.payment_issue_reason !== null || row.payment_recheck_requested_at !== null
      || row.payment_issue_closed_at !== null || row.payment_issue_close_reason !== null
      || row.facility_phone_snapshot !== null || row.bank_bin_snapshot !== null
      || row.transfer_reference_snapshot !== null) fail('BOOKING_DATA_MISMATCH');
  }
  if (Number(v1Confirmed.lock_count) !== 1 || v1Confirmed.proof_status !== 'APPROVED' || v1Confirmed.refund_status !== null) fail('V1_CONFIRMED_MISMATCH');
  if (Number(v1Cancelled.lock_count) !== 0 || v1Cancelled.proof_status !== 'APPROVED'
    || v1Cancelled.refund_status !== 'PENDING' || v1Cancelled.refund_amount !== '24000'
    || v1Cancelled.cancelled_by !== 'CUSTOMER' || v1Cancelled.cancelled_at === null) fail('V1_CANCELLED_MISMATCH');
  if (Number(v2Confirmed.lock_count) !== 1 || v2Confirmed.proof_status !== null
    || v2Confirmed.refund_status !== null || v2Confirmed.confirmed_at === null
    || v2Confirmed.confirmed_by_user_id === null || v2Confirmed.confirmation_expires_at === null) fail('V2_CONFIRMED_MISMATCH');
  if (v1Confirmed.proof_reviewed_by_user_id !== v1Confirmed.confirmed_by_user_id
    || v1Cancelled.proof_reviewed_by_user_id !== v1Cancelled.confirmed_by_user_id
    || v1Confirmed.confirmed_by_user_id !== v2Confirmed.confirmed_by_user_id) fail('OWNER_RELATIONSHIP_MISMATCH');
  if (report.bankBin !== null) fail('LEGACY_BANK_BIN_NOT_NULL');
  return true;
}

export async function collectV12FixtureReport(client) {
  const countTables = Object.keys(EXPECTED_FIXTURE_COUNTS);
  const counts = (await client.query(`SELECT ${countTables.map(table => `(SELECT count(*)::int FROM public."${table}") AS "${table}"`).join(', ')}`)).rows[0];
  const reconciliationEventCount = (await client.query('SELECT count(*)::int AS count FROM public.booking_reconciliation_events')).rows[0].count;
  const bankBin = (await client.query('SELECT bank_bin FROM public.bank_accounts WHERE facility_id=(SELECT id FROM public.facilities WHERE name=$1)', [FIXTURE_MARKER])).rows[0]?.bank_bin ?? null;
  const bookings = (await client.query(`
    SELECT b.id::text,b.customer_id::text,b.court_id::text,c.facility_id::text,
      b.booking_flow_version,b.status,b.start_at,b.end_at,
      extract(epoch FROM (b.end_at-b.start_at))::int AS duration_seconds,
      b.expires_at,b.confirmation_expires_at,
      b.total_amount::text,b.deposit_amount::text,b.remaining_amount::text,
      b.cancellation_cutoff_hours_snapshot,b.bank_name_snapshot,b.account_number_snapshot,
      b.account_holder_snapshot,b.facility_name_snapshot,b.facility_address_snapshot,b.court_name_snapshot,
      b.confirmed_at,b.confirmed_by_user_id::text,b.cancelled_at,b.cancelled_by,b.cancellation_reason,
      b.transfer_claimed_at,b.payment_issue_reported_at,b.payment_issue_reason,
      b.payment_recheck_requested_at,b.payment_issue_closed_at,b.payment_issue_close_reason,
      b.facility_phone_snapshot,b.bank_bin_snapshot,b.transfer_reference_snapshot,
      (SELECT count(*)::int FROM booking_slots s WHERE s.booking_id=b.id) slot_count,
      (SELECT count(*)::int FROM booking_slots s WHERE s.booking_id=b.id AND (s.start_at<>b.start_at OR s.end_at<>b.end_at OR s.end_at<>s.start_at+interval '30 minutes')) invalid_slot_relationships,
      (SELECT count(*)::int FROM court_slot_locks l JOIN booking_slots s ON s.id=l.booking_slot_id WHERE s.booking_id=b.id AND l.court_id=b.court_id AND l.start_at=s.start_at) lock_count,
      (SELECT status FROM payment_proofs p WHERE p.booking_id=b.id) proof_status,
      (SELECT reviewed_by::text FROM payment_proofs p WHERE p.booking_id=b.id) proof_reviewed_by_user_id,
      (SELECT status FROM refunds r WHERE r.booking_id=b.id) refund_status,
      (SELECT amount::text FROM refunds r WHERE r.booking_id=b.id) refund_amount
    FROM bookings b JOIN courts c ON c.id=b.court_id
    JOIN facilities f ON f.id=c.facility_id
    JOIN users u ON u.id=b.customer_id
    WHERE f.name=$1 AND u.full_name LIKE $2
    ORDER BY b.booking_flow_version,b.status,b.id
  `, [FIXTURE_MARKER, `${FIXTURE_MARKER}%`])).rows;
  return { counts, reconciliationEventCount, bankBin, bookings };
}

async function collectReport(client) {
  const tables = (await client.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> '_prisma_migrations'
    ORDER BY table_name
  `)).rows.map(row => row.table_name);
  const migrations = (await client.query(`
    SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY started_at
  `)).rows;
  const columns = (await client.query(`
    SELECT table_name,column_name,udt_name,is_nullable,character_maximum_length,column_default
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN ('bookings','bank_accounts','facilities')
  `)).rows;
  const constraints = (await client.query(`
    SELECT conname AS name,pg_get_constraintdef(oid,true) AS definition FROM pg_constraint
    WHERE connamespace='public'::regnamespace AND conname = ANY($1::text[])
    ORDER BY conname
  `, [[...EXPECTED_V3_CONSTRAINTS,...REMOVED_PRE_DIRECT_CONSTRAINTS]])).rows;
  const indexes = (await client.query(`
    SELECT indexname AS name,indexdef AS definition FROM pg_indexes
    WHERE schemaname='public' AND indexname IN ('bookings_customer_create_request_key','bookings_direct_pending_customer_idx')
    ORDER BY indexname
  `)).rows;
  const variantTrigger = (await client.query(`
    SELECT t.tgname AS name,p.proname AS function_name,t.tgenabled AS enabled
    FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='booking_reconciliation_events'
      AND t.tgname='booking_reconciliation_events_variant_guard' AND NOT t.tgisinternal
  `)).rows[0] || null;
  const variantViolations = (await client.query(`
    SELECT count(*)::int AS count FROM bookings
    WHERE (booking_flow_version IN (1,2) AND booking_flow_variant IS NOT NULL)
       OR (booking_flow_version = 3 AND booking_flow_variant <> 'VIETQR_RECONCILIATION')
       OR (booking_flow_version = 3 AND booking_flow_variant IS NULL)
  `)).rows[0].count;
  return { tables, migrations, columns, constraints, indexes, variantTrigger, variantViolations,
    ...await collectV12FixtureReport(client) };
}

export async function verifyMigratedFixtures(env = process.env, ClientClass = Client) {
  const target = rehearsalTarget(env);
  const client = new ClientClass(rehearsalPgConfig(env));
  try {
    await client.connect();
    const identity = await inspectRehearsalTarget(client, target);
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      await client.query("SET LOCAL statement_timeout = '15s'");
      await client.query("SET LOCAL lock_timeout = '3s'");
      const report = await collectReport(client);
      assertV3SchemaReport(report);
      assertV3FixtureReport(report);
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
    const { identity, report } = await verifyMigratedFixtures();
    console.log('BOOKING V3 MIGRATED FIXTURE VERIFICATION: PASS');
    console.log(`DATABASE: ${identity.database}`);
    console.log(`DATABASE OID: ${identity.databaseOid}`);
    console.log(`APPLICATION TABLES: ${report.tables.length}`);
    console.log(`MIGRATIONS: ${report.migrations.length}/${EXPECTED_V3_MIGRATIONS.length} PASS`);
    for (const [table, count] of Object.entries(report.counts)) console.log(`${table.toUpperCase()}: ${count}`);
    for (const row of report.bookings) console.log(`BOOKING ${row.id}: V${row.booking_flow_version} ${row.status} PASS`);
    console.log('RECONCILIATION EVENTS: 0');
    console.log('DATA PRESERVATION: PASS');
    console.log('V3 SCHEMA INTEGRITY: PASS');
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('BOOKING V3 MIGRATED FIXTURE VERIFICATION: BLOCKED');
    console.error(`SAFE ERROR: ${String(error?.message || 'BOOKING_V3_FIXTURE_VERIFY_FAILED').replace(/[^A-Z0-9_]/g, '_').slice(0, 140)}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
