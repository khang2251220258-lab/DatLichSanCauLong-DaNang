import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { assertDemoMigrationSet, demoPgConfig, demoTarget, inspectDemoTarget } from './booking-v3-demo-safety.js';
import { writeDemoManifest } from './booking-v3-demo-manifest.js';

export const CREATE_RECONCILIATION_RUN_ID = 'booking_v3_demo_639da791-82f3-44f9-bacd-06e1d21a6098';
export const CREATE_RECONCILIATION_EXPECTED = Object.freeze({
  database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d',
  bookingId: '1', customerId: '3', courtId: '1', facilityId: '1', checkpointStartAt: '2026-11-05T06:00:00.000Z',
  checkpointEndAt: '2026-11-05T07:00:00.000Z', persistedStartAt: '2026-11-04T23:00:00.000Z',
  persistedEndAt: '2026-11-05T00:00:00.000Z', bookingSlotIds:['1','2'], eventIds:['1','2'], notificationIds:['1','2'],
  sourceRunId: CREATE_RECONCILIATION_RUN_ID,
});
const directory = resolve(fileURLToPath(new URL('.', import.meta.url)));
const runDirectory = resolve(directory, '../../frontend/test-results', CREATE_RECONCILIATION_RUN_ID);
export const createReconciliationArtifactPath = resolve(runDirectory, 'reconciliation.json');
const asId = value => String(value ?? '');
const decimalEquals = (value, expected) => {
  if (!/^-?\d+(?:\.\d+)?$/.test(String(value ?? '')) || !/^-?\d+(?:\.\d+)?$/.test(String(expected))) return false;
  const normalize = input => String(input).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return normalize(value) === normalize(expected);
};
const iso = value => value instanceof Date && !Number.isNaN(+value) ? value.toISOString() : null;
const localInstant = value => value instanceof Date && !Number.isNaN(+value)
  ? new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Ho_Chi_Minh', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' }).format(value).replace(' ', 'T') + '+07:00'
  : null;

export function assertCreateCheckpoint(checkpoint, expected = CREATE_RECONCILIATION_EXPECTED) {
  if (checkpoint?.run_id !== expected.sourceRunId || checkpoint?.actor_user_id !== expected.customerId
    || asId(checkpoint?.exact_ids?.court_id) !== expected.courtId
    || checkpoint?.database_identity?.database !== expected.database
    || asId(checkpoint?.database_identity?.oid) !== expected.oid
    || checkpoint?.database_identity?.fingerprint !== expected.fingerprint
    || checkpoint?.operations?.booking_create?.status !== 'RESULT_UNKNOWN'
    || checkpoint?.operations?.owner_confirm?.status !== 'NOT_STARTED'
    || checkpoint?.selection?.start_at !== expected.checkpointStartAt || checkpoint?.selection?.end_at !== expected.checkpointEndAt) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_CHECKPOINT_INVALID');
  }
  return true;
}

export function assertCreateReconciliationRows(rows, expected = CREATE_RECONCILIATION_EXPECTED) {
  const booking = rows.bookings?.[0];
  if (rows.bookings?.length !== 1 || !booking) throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_COUNT_INVALID');
  if (asId(booking.id) !== expected.bookingId || asId(booking.customer_id) !== expected.customerId
    || asId(booking.court_id) !== expected.courtId) throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_OWNERSHIP_INVALID');
  if (booking.start_at?.toISOString() !== expected.checkpointStartAt
    || booking.end_at?.toISOString() !== expected.checkpointEndAt) throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_INTERVAL_INVALID');
  if (booking.booking_flow_version !== 3 || booking.booking_flow_variant !== 'DIRECT_OWNER_CONTACT') {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_FLOW_INVALID');
  }
  if (booking.status !== 'PENDING_CONFIRMATION') throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_STATUS_INVALID');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(booking.create_request_id)) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_UUID_INVALID');
  }
  if (asId(booking.total_amount) !== '80000' || asId(booking.deposit_amount) !== '24000'
    || asId(booking.remaining_amount) !== '56000') throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_AMOUNT_INVALID');
  if (booking.expires_at !== null || booking.confirmation_expires_at !== null) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_DEADLINE_INVALID');
  }
  if (booking.confirmed_at !== null || booking.confirmed_by_user_id !== null) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_CONFIRMATION_INVALID');
  }
  if (rows.slots?.length !== 2) throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_SLOT_COUNT_INVALID');
  if (rows.slots.some(slot => asId(slot.booking_id) !== asId(booking.id))) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_SLOT_BOOKING_INVALID');
  }
  if (rows.slots.some(slot => asId(slot.court_id) !== expected.courtId)) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_SLOT_COURT_INVALID');
  }
  if (rows.slots[0].start_at?.toISOString() !== expected.checkpointStartAt
    || rows.slots[1].end_at?.toISOString() !== expected.checkpointEndAt) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_SLOT_BOUNDARY_INVALID');
  }
  if (rows.slots.some((slot, index) => !slot.start_at || !slot.end_at
    || +slot.end_at - +slot.start_at !== 1800000
    || (index > 0 && +slot.start_at !== +rows.slots[index - 1].end_at))) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_SLOT_GRANULARITY_INVALID');
  }
  if (rows.slots.some(slot => !decimalEquals(slot.slot_amount, '40000'))) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_SLOT_AMOUNT_INVALID');
  }
  if (rows.locks?.length !== 2 || rows.locks.some((lock, index) => asId(lock.court_id) !== expected.courtId
    || asId(lock.booking_slot_id) !== asId(rows.slots[index].id)
    || lock.start_at?.toISOString() !== rows.slots[index].start_at?.toISOString())) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_LOCKS_INVALID');
  }
  if (rows.events?.length !== 1 || rows.events[0].action !== 'CUSTOMER_DIRECT_BOOKING_CREATED'
    || asId(rows.events[0].booking_id) !== asId(booking.id)) throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_EVENTS_INVALID');
  if (rows.notifications?.length !== 1 || rows.notifications[0].event_type !== 'BOOKING_DIRECT_CREATED'
    || asId(rows.notifications[0].booking_id) !== asId(booking.id)) throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_NOTIFICATIONS_INVALID');
  return booking;
}

export function assertCreatePostCancellationRows(rows, expected = CREATE_RECONCILIATION_EXPECTED) {
  const booking = rows.bookings?.[0];
  if (rows.bookings?.length !== 1 || !booking) throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_BOOKING_COUNT_INVALID');
  if (asId(booking.id) !== expected.bookingId || asId(booking.customer_id) !== expected.customerId
    || asId(booking.court_id) !== expected.courtId || booking.booking_flow_version !== 3
    || booking.booking_flow_variant !== 'DIRECT_OWNER_CONTACT') throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_OWNERSHIP_INVALID');
  if (booking.status !== 'CANCELLED' || booking.cancelled_by !== 'CUSTOMER' || !booking.cancelled_at
    || booking.confirmed_at !== null || booking.confirmed_by_user_id !== null) {
    throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_STATE_INVALID');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(booking.create_request_id)) {
    throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_UUID_INVALID');
  }
  if (booking.start_at?.toISOString() !== expected.persistedStartAt
    || booking.end_at?.toISOString() !== expected.persistedEndAt) throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_INTERVAL_INVALID');
  if (asId(booking.total_amount) !== '80000' || asId(booking.deposit_amount) !== '24000'
    || asId(booking.remaining_amount) !== '56000') throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_AMOUNT_INVALID');
  if (rows.slots?.length !== 2 || rows.slots.map(slot=>asId(slot.id)).join(',')!==expected.bookingSlotIds.join(',')
    || rows.slots.some((slot, index) => asId(slot.booking_id) !== expected.bookingId
    || asId(slot.court_id) !== expected.courtId || +slot.end_at - +slot.start_at !== 1_800_000
    || (index > 0 && +slot.start_at !== +rows.slots[index - 1].end_at))) {
    throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_SLOTS_INVALID');
  }
  if (rows.slots[0].start_at?.toISOString() !== expected.persistedStartAt
    || rows.slots[1].end_at?.toISOString() !== expected.persistedEndAt
    || rows.slots.some(slot => !decimalEquals(slot.slot_amount, '40000'))) {
    throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_SLOT_CONTRACT_INVALID');
  }
  if (rows.locks?.length !== 0) throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_LOCKS_INVALID');
  if (rows.events?.length !== 2 || rows.events.map(event=>asId(event.id)).join(',')!==expected.eventIds.join(',')
    || rows.events[0]?.action !== 'CUSTOMER_DIRECT_BOOKING_CREATED'
    || rows.events[1]?.action !== 'CUSTOMER_DIRECT_BOOKING_CANCELLED'
    || rows.events.some(event => asId(event.booking_id) !== expected.bookingId)) {
    throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_EVENTS_INVALID');
  }
  if (rows.notifications?.length !== 2 || rows.notifications.map(notification=>asId(notification.id)).join(',')!==expected.notificationIds.join(',')
    || rows.notifications[0]?.event_type !== 'BOOKING_DIRECT_CREATED'
    || rows.notifications[1]?.event_type !== 'BOOKING_DIRECT_CUSTOMER_CANCELLED'
    || rows.notifications.some(notification => asId(notification.booking_id) !== expected.bookingId)) {
    throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_NOTIFICATIONS_INVALID');
  }
  if (rows.refundCount !== 0 || rows.bookingCount !== 1) throw new Error('BOOKING_V3_DEMO_CREATE_POST_CANCEL_GRAPH_INVALID');
  return booking;
}

export async function collectCreateReconciliation(client, expected = CREATE_RECONCILIATION_EXPECTED, options = {}) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const migrations = (await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at')).rows;
    assertDemoMigrationSet(migrations);
    const params = [expected.bookingId];
    const bookings = (await client.query(`SELECT id::text,customer_id::text,court_id::text,status,booking_flow_version,
      booking_flow_variant,create_request_id,start_at,end_at,total_amount::text,deposit_amount::text,remaining_amount::text,
      expires_at,confirmation_expires_at,confirmed_at,confirmed_by_user_id::text,cancelled_at,cancelled_by
      FROM public.bookings WHERE id=$1`, params)).rows;
    const bookingId = bookings[0]?.id ?? '-1';
    const slots = (await client.query(`SELECT bs.id::text,bs.booking_id::text,b.court_id::text,bs.start_at,bs.end_at,
      bs.hourly_rate_snapshot::text,bs.slot_amount::text
      FROM public.booking_slots bs JOIN public.bookings b ON b.id=bs.booking_id
      WHERE bs.booking_id=$1 ORDER BY bs.start_at,bs.id`, [bookingId])).rows;
    const locks = (await client.query(`SELECT court_id::text,start_at,booking_slot_id::text FROM public.court_slot_locks
      WHERE booking_slot_id=ANY($1::bigint[]) ORDER BY start_at,booking_slot_id`, [slots.map(slot => slot.id)])).rows;
    const events = (await client.query(`SELECT id::text,booking_id::text,action FROM public.booking_reconciliation_events
      WHERE booking_id=$1 ORDER BY id`, [bookingId])).rows;
    const notifications = (await client.query(`SELECT id::text,booking_id::text,event_type FROM public.notifications
      WHERE booking_id=$1 ORDER BY id`, [bookingId])).rows;
    const session = options.diagnostic ? (await client.query(`SELECT current_setting('TimeZone') AS session_timezone,
      current_setting('transaction_read_only') AS transaction_read_only`)).rows[0] : null;
    const columnTypes = options.diagnostic ? (await client.query(`SELECT table_name,column_name,data_type,udt_name
      FROM information_schema.columns WHERE table_schema='public'
      AND ((table_name='bookings' AND column_name IN ('start_at','end_at'))
        OR (table_name='booking_slots' AND column_name IN ('start_at','end_at'))
        OR (table_name='court_slot_locks' AND column_name='start_at'))
      ORDER BY table_name,column_name`)).rows : [];
    const bookingCount = options.diagnostic || options.postCancel
      ? Number((await client.query('SELECT COUNT(*)::int AS count FROM public.bookings')).rows[0]?.count ?? 0) : null;
    const refundCount = options.postCancel
      ? Number((await client.query('SELECT COUNT(*)::int AS count FROM public.refunds WHERE booking_id=$1', [bookingId])).rows[0]?.count ?? 0) : null;
    const rows = { bookings, slots, locks, events, notifications, session, columnTypes, bookingCount, refundCount };
    const booking = options.validate === false ? bookings[0] ?? null
      : options.postCancel ? assertCreatePostCancellationRows(rows, expected) : assertCreateReconciliationRows(rows, expected);
    return { rows, booking, migrationCount: migrations.length };
  } finally { await client.query('ROLLBACK'); }
}

export function createSlotDiagnostic(rows, expected = CREATE_RECONCILIATION_EXPECTED) {
  const booking = rows.bookings?.[0] ?? null;
  let exactFailedAssertion = 'NONE';
  try { assertCreateReconciliationRows(rows, expected); } catch (error) { exactFailedAssertion = String(error.message); }
  const checkpointDiffMs = booking?.start_at instanceof Date ? +booking.start_at - Date.parse(expected.checkpointStartAt) : null;
  return {
    booking_id: booking?.id ?? null,
    booking_status: booking?.status ?? null,
    actual_create_request_id: booking?.create_request_id ?? null,
    booking_interval_utc: booking ? `${iso(booking.start_at)}/${iso(booking.end_at)}` : null,
    booking_interval_asia_ho_chi_minh: booking ? `${localInstant(booking.start_at)}/${localInstant(booking.end_at)}` : null,
    slots: (rows.slots || []).map(slot => ({ id:slot.id, booking_id:slot.booking_id, court_id:slot.court_id,
      interval_utc:`${iso(slot.start_at)}/${iso(slot.end_at)}`,
      interval_asia_ho_chi_minh:`${localInstant(slot.start_at)}/${localInstant(slot.end_at)}`,
      hourly_rate_snapshot:slot.hourly_rate_snapshot, slot_amount:slot.slot_amount })),
    locks: (rows.locks || []).map(lock => ({ court_id:lock.court_id, booking_slot_id:lock.booking_slot_id,
      start_at_utc:iso(lock.start_at), start_at_asia_ho_chi_minh:localInstant(lock.start_at) })),
    checkpoint_interval_utc: `${expected.checkpointStartAt}/${expected.checkpointEndAt}`,
    expected_vs_actual: checkpointDiffMs === null ? 'UNKNOWN' : checkpointDiffMs === 0 ? 'MATCH' : `MISMATCH_${checkpointDiffMs}_MS`,
    exact_failed_assertion: exactFailedAssertion,
    timezone_mismatch: checkpointDiffMs === null ? 'UNKNOWN' : checkpointDiffMs === 0 ? 'NO' : 'YES',
    owner_confirm_status: booking?.confirmed_at === null && booking?.confirmed_by_user_id === null ? 'NOT_APPLIED_VERIFIED' : 'APPLIED_OR_INCONSISTENT',
    session_timezone: rows.session?.session_timezone ?? null,
    transaction_read_only: rows.session?.transaction_read_only ?? null,
    column_types: rows.columnTypes || [],
    booking_count: rows.bookingCount ?? null,
  };
}

export async function diagnoseBookingSlots(env = process.env, deps = {}) {
  const checkpoint = JSON.parse(await (deps.readFile || readFile)(deps.checkpointPath || resolve(runDirectory, 'checkpoint.json'), 'utf8'));
  assertCreateCheckpoint(checkpoint);
  const target = demoTarget(env);
  if (target.database !== CREATE_RECONCILIATION_EXPECTED.database || target.expectedDatabaseOid !== CREATE_RECONCILIATION_EXPECTED.oid
    || target.fingerprint !== CREATE_RECONCILIATION_EXPECTED.fingerprint) throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_PIN_MISMATCH');
  const ClientClass = deps.ClientClass || Client; const client = new ClientClass(demoPgConfig(env));
  try {
    await client.connect(); const identity = await inspectDemoTarget(client, target);
    const result = await collectCreateReconciliation(client, CREATE_RECONCILIATION_EXPECTED, { validate:false, diagnostic:true });
    return { identity, ...result, diagnostic:createSlotDiagnostic(result.rows) };
  } finally { await client.end().catch(() => {}); }
}

export function createReconciliationEvidence(identity, result, checkpoint, verifiedAt = new Date().toISOString()) {
  return {
    run_id: CREATE_RECONCILIATION_RUN_ID, operation: 'booking_create', reconciliation_status: 'APPLIED_VERIFIED', verified_at: verifiedAt,
    original_checkpoint_status: checkpoint.operations.booking_create.status, original_checkpoint_preserved: true,
    database_identity: { database: identity.database, database_user: identity.user, oid: identity.databaseOid, fingerprint: identity.fingerprint },
    request: { checkpoint_create_request_id: checkpoint.create_request_id, actual_create_request_id: result.booking.create_request_id,
      customer_id: result.booking.customer_id, court_id: result.booking.court_id,
      checkpoint_start_at: checkpoint.selection.start_at, checkpoint_end_at: checkpoint.selection.end_at,
      persisted_start_at: result.booking.start_at, persisted_end_at: result.booking.end_at },
    booking: { id: result.booking.id, status: result.booking.status, owner_confirmed: false },
    exact_ids: { booking_slot_ids: result.rows.slots.map(row => row.id),
      court_slot_locks: result.rows.locks.map(row => `${row.court_id}:${row.start_at.toISOString()}`),
      reconciliation_event_ids: result.rows.events.map(row => row.id), notification_ids: result.rows.notifications.map(row => row.id) },
    transaction: 'REPEATABLE READ READ ONLY / ROLLBACK', database_writes: 'NONE',
  };
}

export function createPostCancellationReconciliationEvidence(identity, result, checkpoint, verifiedAt = new Date().toISOString()) {
  return {
    run_id: CREATE_RECONCILIATION_RUN_ID, operation: 'booking_create', reconciliation_status: 'APPLIED_VERIFIED',
    verified_at: verifiedAt, original_checkpoint_status: checkpoint.operations.booking_create.status,
    original_checkpoint_preserved: true,
    database_identity: { database:identity.database, database_user:identity.user, oid:identity.databaseOid, fingerprint:identity.fingerprint },
    request: { checkpoint_create_request_id:checkpoint.create_request_id, actual_create_request_id:result.booking.create_request_id,
      customer_id:result.booking.customer_id, court_id:result.booking.court_id,
      checkpoint_start_at:checkpoint.selection.start_at, checkpoint_end_at:checkpoint.selection.end_at,
      persisted_start_at:result.booking.start_at, persisted_end_at:result.booking.end_at },
    booking: { id:result.booking.id, status:'CANCELLED', owner_confirmed:false, cancelled_by:'CUSTOMER' },
    exact_ids: { booking_slot_ids:result.rows.slots.map(row=>row.id), court_slot_locks:[],
      reconciliation_event_ids:result.rows.events.map(row=>row.id), notification_ids:result.rows.notifications.map(row=>row.id) },
    lifecycle_resolution: { cancellation_verified:true, active_locks:0, refunds:0 },
    transaction:'REPEATABLE READ READ ONLY / ROLLBACK', database_writes:'NONE',
  };
}

export async function reconcileBookingCreate(env = process.env, deps = {}) {
  const checkpoint = JSON.parse(await (deps.readFile || readFile)(deps.checkpointPath || resolve(runDirectory, 'checkpoint.json'), 'utf8'));
  assertCreateCheckpoint(checkpoint);
  const target = demoTarget(env);
  if (target.database !== CREATE_RECONCILIATION_EXPECTED.database || target.expectedDatabaseOid !== CREATE_RECONCILIATION_EXPECTED.oid
    || target.fingerprint !== CREATE_RECONCILIATION_EXPECTED.fingerprint) throw new Error('BOOKING_V3_DEMO_CREATE_RECONCILIATION_PIN_MISMATCH');
  const ClientClass = deps.ClientClass || Client; const client = new ClientClass(demoPgConfig(env));
  try {
    await client.connect(); const identity = await inspectDemoTarget(client, target);
    const postCancel = deps.postCancel === true;
    const result = await collectCreateReconciliation(client, CREATE_RECONCILIATION_EXPECTED, { postCancel });
    const evidence = postCancel
      ? createPostCancellationReconciliationEvidence(identity, result, checkpoint, deps.now?.() || new Date().toISOString())
      : createReconciliationEvidence(identity, result, checkpoint, deps.now?.() || new Date().toISOString());
    await (deps.writeEvidence || writeDemoManifest)(deps.artifactPath || createReconciliationArtifactPath, evidence);
    return { identity, ...result, evidence };
  } finally { await client.end().catch(() => {}); }
}

const safe = error => String(error?.message || 'BOOKING_V3_DEMO_CREATE_RECONCILIATION_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 160);
async function main() {
  if (process.argv.includes('--diagnostic')) {
    try {
      const result = await diagnoseBookingSlots();
      console.log('BOOKING V3 DEMO SLOT DIAGNOSTIC: PASS');
      console.log(`DATABASE IDENTITY VERIFIED: ${result.identity.database} / OID ${result.identity.databaseOid}`);
      console.log(JSON.stringify(result.diagnostic, null, 2));
      console.log('DATABASE WRITES: NONE');
    } catch (error) {
      console.error('BOOKING V3 DEMO SLOT DIAGNOSTIC: BLOCKED'); console.error(`SAFE ERROR: ${safe(error)}`);
      console.error('DATABASE WRITES: NONE'); process.exitCode = 1;
    }
    return;
  }
  const postCancel=process.argv.includes('--post-cancel');
  try { const result = await reconcileBookingCreate(process.env,{postCancel}); console.log('BOOKING V3 DEMO CREATE RECONCILIATION: PASS');
    console.log('RECONCILIATION: APPLIED_VERIFIED'); console.log(`BOOKING: #${result.booking.id} / ${result.booking.status}`);
    console.log(`SLOTS: ${result.rows.slots.map(row => row.id).join(', ')}`); console.log(`LOCKS: ${result.rows.locks.length}`);
    console.log('OWNER CONFIRM: NOT_APPLIED_VERIFIED');
    if(postCancel) console.log('FINAL LIFECYCLE: CANCELLED / LOCKS 0 / REFUNDS 0');
    console.log('DATABASE WRITES: NONE');
    console.log(`RECONCILIATION ARTIFACT: ${createReconciliationArtifactPath}`);
  } catch (error) { console.error('BOOKING V3 DEMO CREATE RECONCILIATION: BLOCKED'); console.error(`SAFE ERROR: ${safe(error)}`);
    console.error('DATABASE WRITES: NONE'); process.exitCode = 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
