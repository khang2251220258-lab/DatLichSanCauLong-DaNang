import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { assertDemoMigrationSet, demoPgConfig, demoTarget } from './booking-v3-demo-safety.js';
import { writeDemoManifest } from './booking-v3-demo-manifest.js';

export const BOOKING3_EXPECTED = Object.freeze({
  bookingId: '3', customerId: '3', facilityId: '6', courtId: '16', ownerId: '3',
  status: 'PENDING_CONFIRMATION', flowVersion: 3, flowVariant: 'DIRECT_OWNER_CONTACT',
  startAt: '2026-11-08T11:00:00.000Z', endAt: '2026-11-08T12:00:00.000Z',
  total: '60000', deposit: '18000', remaining: '42000',
  slotIds: ['5', '6'], eventIds: ['5'], notificationIds: ['5'],
  locks: ['16:2026-11-08T11:00:00.000Z', '16:2026-11-08T11:30:00.000Z'],
});
const BOOKING3_LOCAL_DATE = '2026-11-08';
export const BASELINE_ARTIFACT = 'booking_v3_demo_cc0bb34f-08fa-4e72-b5cb-86617a10ec92_post_confirm.json';
export const SOURCE_MANIFEST = 'demo_manual_38d55d3e-b8f7-481c-8924-4b50a92c1659.json';
const PRIVATE_DIR = resolve(process.cwd(), '.booking-v3-demo');
export const BOOKING3_E2E_READINESS_PATH = resolve(PRIVATE_DIR, 'booking_v3_facility6_e2e_readiness.json');
const CONTACT = /^\+?[0-9]{8,15}$/;

const fail = code => { throw new Error(code); };
const ids = rows => rows.map(row => String(row.id));
const iso = value => {
  const date = value == null ? null : new Date(value);
  return date && Number.isFinite(+date) ? date.toISOString() : null;
};
const money = value => String(value).replace(/\.0+$/, '');
const same = (actual, expected) => actual.length === expected.length && actual.every((value, index) => value === expected[index]);

export function privateArtifactPath(value, expectedName) {
  const requested = String(value || expectedName).trim();
  const path = resolve(isAbsolute(requested) ? requested : resolve(PRIVATE_DIR, requested));
  const rel = relative(PRIVATE_DIR, path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || !path.endsWith(expectedName)) fail('BOOKING3_ARTIFACT_PATH_INVALID');
  return path;
}

export function assertTrustedProvenance(baseline, manifest, target) {
  const db = baseline?.database_identity;
  if (baseline?.operation !== 'owner_confirm' || baseline?.verification_status !== 'PASS'
    || db?.database !== 'booking_v3_demo' || db?.database_user !== 'booking_v3_demo_runner'
    || String(db?.oid) !== target.expectedDatabaseOid || db?.fingerprint !== target.fingerprint
    || baseline?.booking?.id !== '2' || baseline?.booking?.status !== 'CONFIRMED'
    || baseline?.booking?.confirmed_by_user_id !== '3'
    || !same(baseline?.exact_ids?.booking_slot_ids || [], ['3', '4'])
    || !same(baseline?.exact_ids?.reconciliation_event_ids || [], ['3', '4'])
    || !same(baseline?.exact_ids?.notification_ids || [], ['3', '4'])
    || baseline?.historical_baseline?.booking_id !== '1'
    || baseline?.historical_baseline?.status !== 'CANCELLED'
    || !same(baseline?.historical_baseline?.booking_slot_ids || [], ['1', '2'])
    || baseline?.historical_baseline?.active_locks !== 0
    || baseline?.graph?.bookings !== 2 || baseline?.graph?.slots !== 4 || baseline?.graph?.locks !== 2
    || baseline?.graph?.events !== 4 || baseline?.graph?.notifications !== 4 || baseline?.graph?.refunds !== 0
    || baseline?.transaction !== 'REPEATABLE READ READ ONLY / ROLLBACK' || baseline?.database_writes !== 'NONE') {
    fail('BOOKING3_TRUSTED_BASELINE_INVALID');
  }
  const identity = manifest?.database_identity;
  const created = manifest?.created_records;
  if (manifest?.type !== 'BOOKING_V3_DEMO_MANUAL_SESSION'
    || identity?.host !== '127.0.0.1' || Number(identity?.port) !== 5432
    || identity?.database !== 'booking_v3_demo' || identity?.user !== 'booking_v3_demo_runner'
    || String(identity?.oid) !== target.expectedDatabaseOid || identity?.fingerprint !== target.fingerprint
    || manifest?.status?.preflight !== 'PASS' || manifest?.status?.lock !== 'PASS'
    || (manifest?.failures || []).length !== 0
    || !same(manifest?.baseline_records?.bookings || [], ['1', '2'])
    || !same(manifest?.baseline_records?.booking_slots || [], ['1', '2', '3', '4'])
    || !same(created?.bookings || [], ['3']) || !same(created?.booking_slots || [], ['5', '6'])
    || !same(created?.booking_reconciliation_events || [], ['5'])
    || !same(created?.notifications || [], ['5'])
    || !same(created?.court_slot_locks || [], ['16:2026-11-08 11:00:00+00', '16:2026-11-08 11:30:00+00'])
    || ['users','owner_requests','owner_profiles','facilities','courts','price_rules','cancellation_policies','payment_proofs','refunds']
      .some(key => (created?.[key] || []).length !== 0)) {
    fail('BOOKING3_SOURCE_MANIFEST_INVALID');
  }
  return true;
}

export function assertBooking3Snapshot(rows) {
  const { booking, slots, locks, overlaps, events, notifications, historical, historicalEvents, historicalNotifications, resources, graph } = rows;
  if (!booking || booking.id !== '3' || booking.customer_id !== '3' || booking.facility_id !== '6'
    || booking.court_id !== '16' || booking.owner_id !== '3' || booking.status !== 'PENDING_CONFIRMATION'
    || Number(booking.booking_flow_version) !== 3 || booking.booking_flow_variant !== 'DIRECT_OWNER_CONTACT'
    || iso(booking.start_at) !== BOOKING3_EXPECTED.startAt || iso(booking.end_at) !== BOOKING3_EXPECTED.endAt
    || money(booking.total_amount) !== '60000' || money(booking.deposit_amount) !== '18000'
    || money(booking.remaining_amount) !== '42000' || booking.expires_at !== null || booking.confirmation_expires_at !== null
    || booking.confirmed_at !== null || booking.confirmed_by_user_id !== null || booking.cancelled_at !== null
    || booking.rejected_at !== null || booking.transfer_claimed_at !== null || !booking.create_request_id
    || !CONTACT.test(booking.facility_phone_snapshot || '') || !CONTACT.test(booking.facility_zalo_snapshot || '')
    || Number(booking.payment_proofs) !== 0 || Number(booking.refunds) !== 0) fail('BOOKING3_ROW_INVALID');

  if (!same(ids(slots), ['5', '6']) || slots.some(row => row.booking_id !== '3'
    || money(row.hourly_rate_snapshot) !== '60000' || money(row.slot_amount) !== '30000')
    || iso(slots[0]?.start_at) !== BOOKING3_EXPECTED.startAt
    || iso(slots[0]?.end_at) !== '2026-11-08T11:30:00.000Z'
    || iso(slots[1]?.start_at) !== '2026-11-08T11:30:00.000Z'
    || iso(slots[1]?.end_at) !== BOOKING3_EXPECTED.endAt) fail('BOOKING3_SLOTS_INVALID');

  const lockKeys = locks.map(row => `${row.court_id}:${iso(row.start_at)}`);
  if (!same(lockKeys, BOOKING3_EXPECTED.locks) || !same(locks.map(row => row.booking_slot_id), ['5', '6'])
    || locks.some(row => row.booking_id !== '3')) fail('BOOKING3_LOCKS_INVALID');
  if (overlaps.length !== 2 || overlaps.some(row => row.booking_id !== '3')
    || !same(overlaps.map(row => row.booking_slot_id), ['5', '6'])) fail('BOOKING3_OVERLAP_INVALID');
  if (!same(ids(events), ['5']) || events[0]?.booking_id !== '3' || events[0]?.actor_user_id !== '3'
    || events[0]?.action !== 'CUSTOMER_DIRECT_BOOKING_CREATED'
    || events[0]?.previous_status !== 'PENDING_CONFIRMATION' || events[0]?.next_status !== 'PENDING_CONFIRMATION') {
    fail('BOOKING3_AUDIT_INVALID');
  }
  if (!same(ids(notifications), ['5']) || notifications[0]?.booking_id !== '3'
    || notifications[0]?.recipient_id !== '3' || notifications[0]?.facility_id !== '6'
    || notifications[0]?.event_type !== 'BOOKING_DIRECT_CREATED') fail('BOOKING3_NOTIFICATION_INVALID');

  const one = historical.find(row => row.id === '1'), two = historical.find(row => row.id === '2');
  if (historical.length !== 2 || one?.status !== 'CANCELLED' || one?.customer_id !== '3' || one?.court_id !== '1'
    || one?.slot_ids !== '1,2' || Number(one?.active_locks) !== 0 || Number(one?.refunds) !== 0
    || two?.status !== 'CONFIRMED' || two?.customer_id !== '3' || two?.court_id !== '1'
    || two?.confirmed_by_user_id !== '3' || two?.slot_ids !== '3,4' || Number(two?.active_locks) !== 2
    || Number(two?.refunds) !== 0) fail('BOOKING3_HISTORICAL_GRAPH_DRIFT');
  if (!same(ids(historicalEvents), ['1','2','3','4'])
    || !same(historicalEvents.map(row => row.booking_id), ['1','1','2','2'])
    || !same(ids(historicalNotifications), ['1','2','3','4'])
    || !same(historicalNotifications.map(row => row.booking_id), ['1','1','2','2'])) {
    fail('BOOKING3_HISTORICAL_RELATION_DRIFT');
  }
  const facility1 = resources.find(row => row.kind === 'FACILITY' && row.id === '1');
  const court1 = resources.find(row => row.kind === 'COURT' && row.id === '1');
  const facility6 = resources.find(row => row.kind === 'FACILITY' && row.id === '6');
  const court16 = resources.find(row => row.kind === 'COURT' && row.id === '16');
  const owner3 = resources.find(row => row.kind === 'OWNER' && row.id === '3');
  if (!facility1 || facility1.owner_id !== '3' || !court1 || court1.parent_id !== '1'
    || !facility6 || facility6.owner_id !== '3' || facility6.status !== 'ACTIVE'
    || !court16 || court16.parent_id !== '6' || court16.status !== 'ACTIVE'
    || !owner3 || owner3.status !== 'ACTIVE' || owner3.role !== 'CUSTOMER' || owner3.has_owner_profile !== true) {
    fail('BOOKING3_PROTECTED_RESOURCE_DRIFT');
  }
  if (Number(graph.bookings) !== 3 || Number(graph.slots) !== 6 || Number(graph.locks) !== 4
    || Number(graph.events) !== 5 || Number(graph.notifications) !== 5 || Number(graph.refunds) !== 0) {
    fail('BOOKING3_GLOBAL_GRAPH_INVALID');
  }
  return true;
}

export function assertAvailability(payload) {
  if (payload?.data?.court_id !== '16' || payload?.data?.date !== BOOKING3_LOCAL_DATE
    || payload?.data?.timezone !== 'Asia/Ho_Chi_Minh') fail('BOOKING3_AVAILABILITY_INVALID');
  const held = (payload.data.slots || []).filter(slot => slot.state === 'HELD');
  if (held.length !== 2 || iso(held[0]?.start_at) !== BOOKING3_EXPECTED.startAt
    || iso(held[0]?.end_at) !== '2026-11-08T11:30:00.000Z'
    || iso(held[1]?.start_at) !== '2026-11-08T11:30:00.000Z'
    || iso(held[1]?.end_at) !== BOOKING3_EXPECTED.endAt
    || held.some(slot => money(slot.slot_amount) !== '30000')) fail('BOOKING3_AVAILABILITY_HELD_INVALID');
  return true;
}

export function assertAvailabilityHttp(response, payload, databaseToday) {
  if (BOOKING3_LOCAL_DATE < databaseToday) {
    if (response?.status !== 422 || payload?.error?.code !== 'INVALID_DATE') {
      fail('BOOKING3_AVAILABILITY_PAST_DATE_REJECTION_INVALID');
    }
    return 'PAST_DATE_REJECTION_VERIFIED';
  }
  if (!response?.ok) fail('BOOKING3_AVAILABILITY_HTTP_FAILED');
  assertAvailability(payload);
  return 'HELD_VERIFIED';
}

async function collect(client, target) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  let rollbackError;
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    const migrations = (await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at')).rows;
    assertDemoMigrationSet(migrations);
    const identity = (await client.query(`SELECT current_database() AS database_name, current_user AS database_user,
      current_schema() AS schema_name, current_setting('transaction_read_only') AS read_only,
      current_setting('TimeZone') AS timezone, host(inet_server_addr()) AS server_address,
      inet_server_port() AS server_port, (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid,
      to_char(clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS today_local`)).rows[0];
    if (identity?.database_name !== 'booking_v3_demo' || identity?.database_user !== 'booking_v3_demo_runner'
      || identity?.schema_name !== 'public' || identity?.read_only !== 'on' || identity?.timezone?.toUpperCase() !== 'UTC'
      || !['127.0.0.1','::1'].includes(String(identity?.server_address).toLowerCase())
      || Number(identity?.server_port) !== 5432 || String(identity?.database_oid) !== target.expectedDatabaseOid) {
      fail('BOOKING3_DATABASE_IDENTITY_MISMATCH');
    }
    const booking = (await client.query(`SELECT b.id::text,b.customer_id::text,b.court_id::text,c.facility_id::text,f.owner_id::text,
      b.status,b.booking_flow_version,b.booking_flow_variant,b.create_request_id::text,b.start_at,b.end_at,
      b.expires_at,b.confirmation_expires_at,b.total_amount::text,b.deposit_amount::text,b.remaining_amount::text,
      b.facility_phone_snapshot,b.facility_zalo_snapshot,b.confirmed_at,b.confirmed_by_user_id::text,
      b.cancelled_at,b.rejected_at,b.transfer_claimed_at,
      (SELECT count(*)::int FROM payment_proofs p WHERE p.booking_id=b.id) AS payment_proofs,
      (SELECT count(*)::int FROM refunds r WHERE r.booking_id=b.id) AS refunds
      FROM bookings b JOIN courts c ON c.id=b.court_id JOIN facilities f ON f.id=c.facility_id WHERE b.id=3`)).rows[0] || null;
    const slots = (await client.query(`SELECT id::text,booking_id::text,start_at,end_at,hourly_rate_snapshot::text,slot_amount::text
      FROM booking_slots WHERE booking_id=3 ORDER BY start_at,id`)).rows;
    const locks = (await client.query(`SELECT l.court_id::text,l.start_at,l.booking_slot_id::text,s.booking_id::text
      FROM court_slot_locks l JOIN booking_slots s ON s.id=l.booking_slot_id WHERE s.booking_id=3 ORDER BY l.start_at`)).rows;
    const overlaps = booking ? (await client.query(`SELECT l.court_id::text,l.start_at,l.booking_slot_id::text,s.booking_id::text
      FROM court_slot_locks l JOIN booking_slots s ON s.id=l.booking_slot_id
      WHERE l.court_id=16 AND s.start_at < $1::timestamptz AND s.end_at > $2::timestamptz ORDER BY l.start_at`,
    [booking.end_at, booking.start_at])).rows : [];
    const events = (await client.query(`SELECT id::text,booking_id::text,actor_user_id::text,action,previous_status,next_status
      FROM booking_reconciliation_events WHERE booking_id=3 ORDER BY id`)).rows;
    const notifications = (await client.query(`SELECT id::text,recipient_id::text,booking_id::text,facility_id::text,event_type
      FROM notifications WHERE booking_id=3 ORDER BY id`)).rows;
    const historical = (await client.query(`SELECT b.id::text,b.customer_id::text,b.court_id::text,b.status,b.confirmed_by_user_id::text,
      (SELECT string_agg(s.id::text,',' ORDER BY s.id) FROM booking_slots s WHERE s.booking_id=b.id) AS slot_ids,
      (SELECT count(*)::int FROM court_slot_locks l JOIN booking_slots s ON s.id=l.booking_slot_id WHERE s.booking_id=b.id) AS active_locks,
      (SELECT count(*)::int FROM refunds r WHERE r.booking_id=b.id) AS refunds
      FROM bookings b WHERE b.id IN (1,2) ORDER BY b.id`)).rows;
    const historicalEvents = (await client.query(`SELECT id::text,booking_id::text FROM booking_reconciliation_events
      WHERE id IN (1,2,3,4) ORDER BY id`)).rows;
    const historicalNotifications = (await client.query(`SELECT id::text,booking_id::text FROM notifications
      WHERE id IN (1,2,3,4) ORDER BY id`)).rows;
    const resources = (await client.query(`SELECT 'FACILITY' kind,id::text,owner_id::text,NULL::text parent_id,status,NULL::text role,false has_owner_profile FROM facilities WHERE id IN (1,6)
      UNION ALL SELECT 'COURT',id::text,NULL,facility_id::text,status,NULL,false FROM courts WHERE id IN (1,16)
      UNION ALL SELECT 'OWNER',u.id::text,NULL,NULL,u.status,u.role,EXISTS(SELECT 1 FROM owner_profiles op WHERE op.user_id=u.id) FROM users u WHERE u.id=3`)).rows;
    const graph = (await client.query(`SELECT (SELECT count(*)::int FROM bookings) bookings,
      (SELECT count(*)::int FROM booking_slots) slots,(SELECT count(*)::int FROM court_slot_locks) locks,
      (SELECT count(*)::int FROM booking_reconciliation_events) events,(SELECT count(*)::int FROM notifications) notifications,
      (SELECT count(*)::int FROM refunds) refunds`)).rows[0];
    const rows = { booking, slots, locks, overlaps, events, notifications, historical, historicalEvents, historicalNotifications, resources, graph };
    assertBooking3Snapshot(rows);
    return { identity, rows, migrationCount: migrations.length };
  } finally {
    try { await client.query('ROLLBACK'); } catch (error) { rollbackError = error; }
    if (rollbackError) throw new Error('BOOKING3_ROLLBACK_FAILED');
  }
}

export async function verifyBooking3({ env = process.env, ClientClass = Client, readJson, fetchImpl = fetch } = {}) {
  const target = demoTarget(env);
  const baselinePath = privateArtifactPath(env.BOOKING_V3_DEMO_BOOKING3_BASELINE_PATH, BASELINE_ARTIFACT);
  const manifestPath = privateArtifactPath(env.BOOKING_V3_DEMO_BOOKING3_SOURCE_MANIFEST_PATH, SOURCE_MANIFEST);
  const load = readJson || (path => JSON.parse(readFileSync(path, 'utf8')));
  assertTrustedProvenance(load(baselinePath), load(manifestPath), target);
  const client = new ClientClass(demoPgConfig(env));
  let snapshot;
  try { await client.connect(); snapshot = await collect(client, target); }
  finally { await client.end().catch(() => {}); }
  const response = await fetchImpl(`http://localhost:3000/api/v1/courts/16/availability?date=${BOOKING3_LOCAL_DATE}`, { method: 'GET' });
  let availabilityPayload;
  try { availabilityPayload = await response.json(); } catch { fail('BOOKING3_AVAILABILITY_RESPONSE_INVALID'); }
  const publicAvailability = assertAvailabilityHttp(response, availabilityPayload, snapshot.identity.today_local);
  return Object.freeze({
    status: 'PASS', verification_status: 'PASS', verified_at: new Date().toISOString(),
    database: target.database, database_oid: target.expectedDatabaseOid,
    database_identity: { database: target.database, oid: target.expectedDatabaseOid, fingerprint: target.fingerprint },
    migration_count: snapshot.migrationCount,
    booking: { id: '3', status: 'PENDING_CONFIRMATION', customer_id: '3', facility_id: '6', court_id: '16',
      start_at_utc: BOOKING3_EXPECTED.startAt, end_at_utc: BOOKING3_EXPECTED.endAt,
      total_amount: '60000', deposit_amount: '18000', remaining_amount: '42000',
      phone_present: true, zalo_present: true, payment_success_claim: false },
    exact_ids: { booking_slot_ids: ['5','6'], court_slot_locks: BOOKING3_EXPECTED.locks,
      reconciliation_event_ids: ['5'], notification_ids: ['5'] },
    historical_baseline: { booking_1: 'CANCELLED', booking_2: 'CONFIRMED', protected: true },
    booking_graph: { bookings: 3, booking_slots: 6, court_slot_locks: 4, reconciliation_events: 5, notifications: 5, refunds: 0, pending_for_user: 1 },
    public_availability: publicAvailability, transaction: 'REPEATABLE READ READ ONLY / ROLLBACK', database_writes: 'NONE',
  });
}

const safe = error => String(error?.message || 'UNKNOWN').replace(/[^A-Z0-9_]/gi, '_').slice(0, 120);
async function main() {
  try {
    const result = await verifyBooking3();
    await writeDemoManifest(BOOKING3_E2E_READINESS_PATH, result);
    console.log('BOOKING V3 DEMO BOOKING #3 VERIFICATION: PASS');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('BOOKING V3 DEMO BOOKING #3 VERIFICATION: BLOCKED');
    console.error(`SAFE ERROR: ${safe(error)}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
