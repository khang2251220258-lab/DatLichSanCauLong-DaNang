import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { assertDemoMigrationSet, demoPgConfig, demoTarget } from './booking-v3-demo-safety.js';

export const RUN_ID = 'booking_v3_facility6_5b7198bb-0eb6-4e1f-8c4b-a5589533506c';
export const RESULT_PATH = resolve(process.cwd(), '..', 'frontend', 'test-results', RUN_ID, 'result.json');
export const EXPECTED = Object.freeze({
  bookingId: '4', customerId: '3', facilityId: '6', courtId: '16', ownerId: '3',
  status: 'CONFIRMED', startAt: '2026-11-10T23:00:00.000Z', endAt: '2026-11-11T00:00:00.000Z',
  total: '60000', deposit: '18000', remaining: '42000', slots: ['7', '8'], events: ['6', '7'],
  notifications: ['6', '7'], locks: ['16:2026-11-10T23:00:00.000Z', '16:2026-11-10T23:30:00.000Z'],
});

const fail = code => { throw new Error(code); };
const iso = value => value == null ? null : new Date(value).toISOString();
const money = value => String(value).replace(/\.0+$/, '');
const list = rows => rows.map(row => String(row.id));
const same = (actual, expected) => actual.length === expected.length && actual.every((value, index) => value === expected[index]);

export function assertRunEvidence(result) {
  if (result?.run_id !== RUN_ID || result?.result !== 'PASS'
    || result?.target?.facility_id !== '6' || result?.target?.court_id !== '16' || result?.target?.customer_id !== '3'
    || result?.exact_ids?.booking_id !== '4' || !same(result?.exact_ids?.booking_slot_ids || [], EXPECTED.slots)
    || !same(result?.exact_ids?.reconciliation_event_ids || [], EXPECTED.events)
    || !same(result?.exact_ids?.notification_ids || [], EXPECTED.notifications)
    || result?.deposit?.mode !== 'DEMO_ONLY' || result?.deposit?.real_transfer !== false) fail('BOOKING4_RUN_EVIDENCE_INVALID');
  return true;
}

export function assertBooking4Snapshot(rows) {
  const { booking, slots, locks, overlaps, events, notifications, historical, resources, graph } = rows;
  if (!booking || booking.id !== '4' || booking.customer_id !== '3' || booking.facility_id !== '6'
    || booking.court_id !== '16' || booking.owner_id !== '3' || booking.status !== 'CONFIRMED'
    || Number(booking.booking_flow_version) !== 3 || booking.booking_flow_variant !== 'DIRECT_OWNER_CONTACT'
    || iso(booking.start_at) !== EXPECTED.startAt || iso(booking.end_at) !== EXPECTED.endAt
    || money(booking.total_amount) !== EXPECTED.total || money(booking.deposit_amount) !== EXPECTED.deposit
    || money(booking.remaining_amount) !== EXPECTED.remaining || booking.confirmed_by_user_id !== '3'
    || booking.confirmed_at == null || booking.cancelled_at != null || booking.rejected_at != null
    || Number(booking.payment_proofs) !== 0 || Number(booking.refunds) !== 0) fail('BOOKING4_ROW_INVALID');
  if (!same(list(slots), EXPECTED.slots) || slots.some(row => row.booking_id !== '4'
    || money(row.hourly_rate_snapshot) !== '60000' || money(row.slot_amount) !== '30000')
    || iso(slots[0]?.start_at) !== EXPECTED.startAt || iso(slots[0]?.end_at) !== EXPECTED.locks[1].slice(3)
    || iso(slots[1]?.start_at) !== EXPECTED.locks[1].slice(3) || iso(slots[1]?.end_at) !== EXPECTED.endAt) fail('BOOKING4_SLOTS_INVALID');
  const lockKeys = locks.map(row => `${row.court_id}:${iso(row.start_at)}`);
  if (!same(lockKeys, EXPECTED.locks) || !same(locks.map(row => row.booking_slot_id), EXPECTED.slots)
    || locks.some(row => row.booking_id !== '4')) fail('BOOKING4_LOCKS_INVALID');
  if (overlaps.length !== 2 || overlaps.some(row => row.booking_id !== '4')) fail('BOOKING4_OVERLAP_INVALID');
  if (!same(list(events), EXPECTED.events)
    || events.map(row => row.action).join(',') !== 'CUSTOMER_DIRECT_BOOKING_CREATED,OWNER_DIRECT_DEPOSIT_CONFIRMED'
    || events.some(row => row.booking_id !== '4' || row.actor_user_id !== '3')) fail('BOOKING4_AUDIT_INVALID');
  if (!same(list(notifications), EXPECTED.notifications)
    || notifications.map(row => row.event_type).join(',') !== 'BOOKING_DIRECT_CREATED,BOOKING_DIRECT_CONFIRMED'
    || notifications.some(row => row.booking_id !== '4' || row.recipient_id !== '3' || row.facility_id !== '6')) fail('BOOKING4_NOTIFICATION_INVALID');
  const expectedHistory = ['1:CANCELLED:0', '2:CONFIRMED:2', '3:PENDING_CONFIRMATION:2'];
  if (!same(historical.map(row => `${row.id}:${row.status}:${row.active_locks}`), expectedHistory)
    || historical.some(row => row.customer_id !== '3') || historical[0]?.court_id !== '1'
    || historical[1]?.court_id !== '1' || historical[2]?.court_id !== '16') fail('BOOKING4_HISTORICAL_GRAPH_DRIFT');
  if (resources?.facility_status !== 'ACTIVE' || resources?.court_status !== 'ACTIVE'
    || resources?.facility_owner_id !== '3' || resources?.court_facility_id !== '6') fail('BOOKING4_RESOURCE_DRIFT');
  if (Number(graph.bookings) !== 4 || Number(graph.slots) !== 8 || Number(graph.locks) !== 6
    || Number(graph.events) !== 7 || Number(graph.notifications) !== 7 || Number(graph.refunds) !== 0) fail('BOOKING4_GLOBAL_GRAPH_INVALID');
  return true;
}

async function collect(client, target) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  let rollbackError;
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    const migrations = (await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at')).rows;
    assertDemoMigrationSet(migrations);
    const identity = (await client.query(`SELECT current_database() database_name,current_user database_user,current_schema() schema_name,
      current_setting('transaction_read_only') read_only,current_setting('TimeZone') timezone,host(inet_server_addr()) server_address,
      inet_server_port() server_port,(SELECT oid::text FROM pg_database WHERE datname=current_database()) database_oid`)).rows[0];
    if (identity?.database_name !== 'booking_v3_demo' || identity?.database_user !== 'booking_v3_demo_runner'
      || identity?.schema_name !== 'public' || identity?.read_only !== 'on' || identity?.timezone?.toUpperCase() !== 'UTC'
      || !['127.0.0.1', '::1'].includes(String(identity?.server_address).toLowerCase())
      || Number(identity?.server_port) !== 5432 || String(identity?.database_oid) !== target.expectedDatabaseOid) fail('BOOKING4_DATABASE_IDENTITY_MISMATCH');
    const booking = (await client.query(`SELECT b.id::text,b.customer_id::text,b.court_id::text,c.facility_id::text,f.owner_id::text,b.status,
      b.booking_flow_version,b.booking_flow_variant,b.start_at,b.end_at,b.total_amount::text,b.deposit_amount::text,b.remaining_amount::text,
      b.confirmed_at,b.confirmed_by_user_id::text,b.cancelled_at,b.rejected_at,
      (SELECT count(*)::int FROM payment_proofs p WHERE p.booking_id=b.id) payment_proofs,
      (SELECT count(*)::int FROM refunds r WHERE r.booking_id=b.id) refunds
      FROM bookings b JOIN courts c ON c.id=b.court_id JOIN facilities f ON f.id=c.facility_id WHERE b.id=4`)).rows[0] || null;
    const slots = (await client.query(`SELECT id::text,booking_id::text,start_at,end_at,hourly_rate_snapshot::text,slot_amount::text
      FROM booking_slots WHERE booking_id=4 ORDER BY start_at,id`)).rows;
    const locks = (await client.query(`SELECT l.court_id::text,l.start_at,l.booking_slot_id::text,s.booking_id::text FROM court_slot_locks l
      JOIN booking_slots s ON s.id=l.booking_slot_id WHERE s.booking_id=4 ORDER BY l.start_at`)).rows;
    const overlaps = booking ? (await client.query(`SELECT s.booking_id::text,l.booking_slot_id::text FROM court_slot_locks l
      JOIN booking_slots s ON s.id=l.booking_slot_id WHERE l.court_id=16 AND s.start_at < $1 AND s.end_at > $2 ORDER BY l.start_at`, [booking.end_at, booking.start_at])).rows : [];
    const events = (await client.query(`SELECT id::text,booking_id::text,actor_user_id::text,action FROM booking_reconciliation_events WHERE booking_id=4 ORDER BY id`)).rows;
    const notifications = (await client.query(`SELECT id::text,booking_id::text,recipient_id::text,facility_id::text,event_type FROM notifications WHERE booking_id=4 ORDER BY id`)).rows;
    const historical = (await client.query(`SELECT b.id::text,b.customer_id::text,b.court_id::text,b.status,
      (SELECT count(*)::int FROM court_slot_locks l JOIN booking_slots s ON s.id=l.booking_slot_id WHERE s.booking_id=b.id) active_locks
      FROM bookings b WHERE b.id IN (1,2,3) ORDER BY b.id`)).rows;
    const resources = (await client.query(`SELECT f.status facility_status,f.owner_id::text facility_owner_id,c.status court_status,c.facility_id::text court_facility_id
      FROM facilities f JOIN courts c ON c.facility_id=f.id WHERE f.id=6 AND c.id=16`)).rows[0];
    const graph = (await client.query(`SELECT (SELECT count(*)::int FROM bookings) bookings,(SELECT count(*)::int FROM booking_slots) slots,
      (SELECT count(*)::int FROM court_slot_locks) locks,(SELECT count(*)::int FROM booking_reconciliation_events) events,
      (SELECT count(*)::int FROM notifications) notifications,(SELECT count(*)::int FROM refunds) refunds`)).rows[0];
    const rows = { booking, slots, locks, overlaps, events, notifications, historical, resources, graph };
    assertBooking4Snapshot(rows);
    return { identity, migrations: migrations.length };
  } finally {
    try { await client.query('ROLLBACK'); } catch (error) { rollbackError = error; }
    if (rollbackError) fail('BOOKING4_ROLLBACK_FAILED');
  }
}

export async function verifyBooking4({ env = process.env, ClientClass = Client, readJson = path => JSON.parse(readFileSync(path, 'utf8')) } = {}) {
  const target = demoTarget(env);
  assertRunEvidence(readJson(RESULT_PATH));
  const client = new ClientClass(demoPgConfig(env));
  let snapshot;
  try { await client.connect(); snapshot = await collect(client, target); } finally { await client.end().catch(() => {}); }
  return { status: 'PASS', booking: { id: '4', status: 'CONFIRMED', customer_id: '3', facility_id: '6', court_id: '16',
    start_at: EXPECTED.startAt, end_at: EXPECTED.endAt, total_amount: '60000', deposit_amount: '18000', remaining_amount: '42000' },
  exact_ids: { booking_slot_ids: EXPECTED.slots, court_slot_locks: EXPECTED.locks, reconciliation_event_ids: EXPECTED.events, notification_ids: EXPECTED.notifications },
  historical_baseline: { booking_1: 'CANCELLED', booking_2: 'CONFIRMED', booking_3: 'PENDING_CONFIRMATION' },
  database_identity: { database: target.database, oid: target.expectedDatabaseOid, fingerprint: target.fingerprint }, migration_count: snapshot.migrations,
  transaction: 'REPEATABLE READ READ ONLY / ROLLBACK', database_writes: 'NONE' };
}

const safe = error => String(error?.message || 'UNKNOWN').replace(/[^A-Z0-9_]/gi, '_').slice(0, 120);
async function main() {
  try { console.log('BOOKING V3 DEMO BOOKING #4 POST-E2E: PASS'); console.log(JSON.stringify(await verifyBooking4(), null, 2)); }
  catch (error) { console.error('BOOKING V3 DEMO BOOKING #4 POST-E2E: BLOCKED'); console.error(`SAFE ERROR: ${safe(error)}`); console.error('DATABASE WRITES: NONE'); process.exitCode = 1; }
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
