import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { assertDemoMigrationSet, demoPgConfig, demoTarget, inspectDemoTarget } from './booking-v3-demo-safety.js';
import { writeDemoManifest } from './booking-v3-demo-manifest.js';

export const BOOKING1_CANCELLATION_EXPECTED = Object.freeze({
  database:'booking_v3_demo', oid:'17552', fingerprint:'692edee3a38679452446790d',
  bookingId:'1', customerId:'3', ownerId:'3', courtId:'1', facilityId:'1',
  bookingSlotIds:['1','2'], status:'PENDING_CONFIRMATION',
});
export const booking1CancellationArtifactPath = resolve('.booking-v3-demo/booking_v3_booking_1_cancellation_readiness.json');
const id = value => String(value ?? '');

export function assertBooking1CancellationRows(rows, expected = BOOKING1_CANCELLATION_EXPECTED) {
  const booking = rows.booking;
  if (rows.sessionTimezone !== 'UTC' || rows.transactionReadOnly !== 'on') throw new Error('BOOKING_V3_DEMO_RUNTIME_TIMEZONE_NOT_UTC');
  if (!booking || id(booking.id) !== expected.bookingId || id(booking.customer_id) !== expected.customerId
    || id(booking.court_id) !== expected.courtId || id(booking.facility_id) !== expected.facilityId
    || id(booking.owner_id) !== expected.ownerId || booking.status !== expected.status
    || booking.booking_flow_version !== 3 || booking.booking_flow_variant !== 'DIRECT_OWNER_CONTACT') {
    throw new Error('BOOKING_V3_DEMO_BOOKING1_STATE_INVALID');
  }
  if (!rows.user || id(rows.user.id) !== expected.customerId || rows.user.role !== 'CUSTOMER' || rows.user.status !== 'ACTIVE'
    || !rows.ownerProfile || id(rows.ownerProfile.user_id) !== expected.ownerId
    || !rows.ownerRequest || id(rows.ownerRequest.user_id) !== expected.ownerId || rows.ownerRequest.status !== 'APPROVED') {
    throw new Error('BOOKING_V3_DEMO_OWNER3_PROVENANCE_INVALID');
  }
  if (booking.confirmed_at !== null || booking.confirmed_by_user_id !== null || booking.cancelled_at !== null
    || booking.cancelled_by !== null || booking.rejected_at !== null) throw new Error('BOOKING_V3_DEMO_BOOKING1_TERMINAL_METADATA_INVALID');
  if (id(booking.total_amount) !== '80000' || id(booking.deposit_amount) !== '24000' || id(booking.remaining_amount) !== '56000') {
    throw new Error('BOOKING_V3_DEMO_BOOKING1_AMOUNT_INVALID');
  }
  if (rows.slots.length !== 2 || rows.slots.map(row => id(row.id)).join(',') !== expected.bookingSlotIds.join(',')
    || rows.slots.some(row => id(row.booking_id) !== expected.bookingId || id(row.court_id) !== expected.courtId)
    || rows.slots.some((row, index) => +row.end_at - +row.start_at !== 1_800_000
      || (index && +row.start_at !== +rows.slots[index - 1].end_at))) throw new Error('BOOKING_V3_DEMO_BOOKING1_SLOTS_INVALID');
  if (rows.locks.length !== 2 || rows.locks.some((row, index) => id(row.booking_slot_id) !== id(rows.slots[index].id)
    || id(row.court_id) !== expected.courtId || +row.start_at !== +rows.slots[index].start_at)) throw new Error('BOOKING_V3_DEMO_BOOKING1_LOCKS_INVALID');
  if (rows.paymentProofCount !== 0 || rows.refundCount !== 0) throw new Error('BOOKING_V3_DEMO_BOOKING1_PAYMENT_DEPENDENCY_INVALID');
  if (!rows.events.some(row => row.action === 'CUSTOMER_DIRECT_BOOKING_CREATED')
    || rows.events.some(row => row.action.includes('CONFIRM') || row.action.includes('CANCEL'))) throw new Error('BOOKING_V3_DEMO_BOOKING1_EVENTS_INVALID');
  if (!rows.notifications.some(row => row.event_type === 'BOOKING_DIRECT_CREATED')
    || rows.notifications.some(row => row.event_type.includes('CONFIRM') || row.event_type.includes('CANCEL'))) throw new Error('BOOKING_V3_DEMO_BOOKING1_NOTIFICATIONS_INVALID');
  return true;
}

export function assertBooking1CancellationPostRows(rows, expected = BOOKING1_CANCELLATION_EXPECTED) {
  if (rows.sessionTimezone !== 'UTC' || rows.transactionReadOnly !== 'on') throw new Error('BOOKING_V3_DEMO_RUNTIME_TIMEZONE_NOT_UTC');
  const booking=rows.booking;
  if (!rows.user || id(rows.user.id)!==expected.customerId || rows.user.role!=='CUSTOMER' || rows.user.status!=='ACTIVE'
    || !rows.ownerProfile || id(rows.ownerProfile.user_id)!==expected.ownerId
    || !rows.ownerRequest || rows.ownerRequest.status!=='APPROVED') throw new Error('BOOKING_V3_DEMO_OWNER3_PROVENANCE_INVALID');
  if (!booking || id(booking.id)!==expected.bookingId || id(booking.customer_id)!==expected.customerId
    || id(booking.court_id)!==expected.courtId || booking.status!=='CANCELLED' || booking.cancelled_by!=='CUSTOMER'
    || !booking.cancelled_at || booking.confirmed_at!==null || booking.confirmed_by_user_id!==null) throw new Error('BOOKING_V3_DEMO_BOOKING1_POST_CANCEL_STATE_INVALID');
  if (rows.slots.length!==2 || rows.slots.map(row=>id(row.id)).join(',')!==expected.bookingSlotIds.join(',') || rows.locks.length!==0) {
    throw new Error('BOOKING_V3_DEMO_BOOKING1_POST_CANCEL_LOCKS_INVALID');
  }
  const cancellationEvents=rows.events.filter(row=>['CUSTOMER_DIRECT_BOOKING_CANCELLED','CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED'].includes(row.action));
  if (cancellationEvents.length!==1 || rows.notifications.filter(row=>row.event_type==='BOOKING_DIRECT_CUSTOMER_CANCELLED').length!==1
    || rows.refundCount!==0) throw new Error('BOOKING_V3_DEMO_BOOKING1_POST_CANCEL_AUDIT_INVALID');
  return true;
}

export function booking1CancellationEvidence(identity, rows, now = new Date()) {
  const start = rows.booking.start_at;
  const cutoff = new Date(+start - Number(rows.booking.cancellation_cutoff_hours_snapshot) * 3_600_000);
  return {
    verification_status:'PASS', verified_at:now.toISOString(),
    database_identity:{ database:identity.database, oid:identity.databaseOid, fingerprint:identity.fingerprint },
    runtime:{ session_timezone:rows.sessionTimezone, transaction:'REPEATABLE READ READ ONLY / ROLLBACK' },
    booking:{ id:id(rows.booking.id), status:rows.booking.status, customer_id:id(rows.booking.customer_id), court_id:id(rows.booking.court_id),
      start_at_utc:start.toISOString(), end_at_utc:rows.booking.end_at.toISOString(), cutoff_at_utc:cutoff.toISOString(),
      cutoff_relation_to_verification_time:now < cutoff ? 'BEFORE' : 'AT_OR_AFTER', owner_confirmed:false },
    exact_ids:{ booking_slot_ids:rows.slots.map(row => id(row.id)), court_slot_locks:rows.locks.map(row => `${row.court_id}:${row.start_at.toISOString()}`),
      reconciliation_event_ids:rows.events.map(row => id(row.id)), notification_ids:rows.notifications.map(row => id(row.id)) },
    cancellation_contract:{ actor:'CUSTOMER', direct_pending_cancellation_allowed_without_confirmed_cutoff:true,
      deposit_transfer_status:'REQUIRED_USER_DECLARATION', accepted_values:['NOT_TRANSFERRED','TRANSFERRED_UNCONFIRMED'],
      default_or_inference_forbidden:true, expected_lock_count_after_cancel:0, refund_expected:false },
    database_writes:'NONE',
  };
}

export async function collectBooking1CancellationRows(client, expected = BOOKING1_CANCELLATION_EXPECTED, options = {}) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const migrations = (await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at')).rows;
    assertDemoMigrationSet(migrations);
    const one = async (sql, params = []) => (await client.query(sql, params)).rows[0] || null;
    const setting = await one("SELECT current_setting('TimeZone') AS timezone,current_setting('transaction_read_only') AS read_only");
    const booking = await one(`SELECT b.id::text,b.customer_id::text,b.court_id::text,c.facility_id::text,f.owner_id::text,b.status,
      b.booking_flow_version,b.booking_flow_variant,b.start_at,b.end_at,b.total_amount::text,b.deposit_amount::text,b.remaining_amount::text,
      b.cancellation_cutoff_hours_snapshot,b.confirmed_at,b.confirmed_by_user_id::text,b.cancelled_at,b.cancelled_by,b.rejected_at,b.transfer_claimed_at
      FROM public.bookings b JOIN public.courts c ON c.id=b.court_id JOIN public.facilities f ON f.id=c.facility_id WHERE b.id=$1`, [expected.bookingId]);
    const user = await one('SELECT id::text,role,status FROM public.users WHERE id=$1', [expected.customerId]);
    const ownerProfile = await one('SELECT user_id::text,approved_request_id::text FROM public.owner_profiles WHERE user_id=$1', [expected.ownerId]);
    const ownerRequest = await one(`SELECT id::text,user_id::text,status FROM public.owner_requests
      WHERE id=(SELECT approved_request_id FROM public.owner_profiles WHERE user_id=$1)`, [expected.ownerId]);
    const slots = (await client.query(`SELECT bs.id::text,bs.booking_id::text,b.court_id::text,bs.start_at,bs.end_at
      FROM public.booking_slots bs JOIN public.bookings b ON b.id=bs.booking_id WHERE bs.booking_id=$1 ORDER BY bs.start_at,bs.id`, [expected.bookingId])).rows;
    const locks = (await client.query(`SELECT court_id::text,start_at,booking_slot_id::text FROM public.court_slot_locks
      WHERE booking_slot_id=ANY($1::bigint[]) ORDER BY start_at,booking_slot_id`, [slots.map(row => row.id)])).rows;
    const events = (await client.query('SELECT id::text,action FROM public.booking_reconciliation_events WHERE booking_id=$1 ORDER BY id', [expected.bookingId])).rows;
    const notifications = (await client.query('SELECT id::text,event_type FROM public.notifications WHERE booking_id=$1 ORDER BY id', [expected.bookingId])).rows;
    const paymentProofCount = Number((await one('SELECT count(*)::int AS count FROM public.payment_proofs WHERE booking_id=$1', [expected.bookingId])).count);
    const refundCount = Number((await one('SELECT count(*)::int AS count FROM public.refunds WHERE booking_id=$1', [expected.bookingId])).count);
    const rows = { booking, user, ownerProfile, ownerRequest, slots, locks, events, notifications, paymentProofCount, refundCount,
      sessionTimezone:setting?.timezone, transactionReadOnly:setting?.read_only };
    (options.postCancel ? assertBooking1CancellationPostRows : assertBooking1CancellationRows)(rows, expected);
    return { rows, migrationCount:migrations.length };
  } finally { await client.query('ROLLBACK'); }
}

export async function verifyBooking1Cancellation(env = process.env, deps = {}) {
  const expected = deps.expected || BOOKING1_CANCELLATION_EXPECTED;
  const target = demoTarget(env);
  if (target.database !== expected.database || target.expectedDatabaseOid !== expected.oid || target.fingerprint !== expected.fingerprint) {
    throw new Error('BOOKING_V3_DEMO_BOOKING1_PIN_MISMATCH');
  }
  const ClientClass = deps.ClientClass || Client; const client = new ClientClass(demoPgConfig(env));
  try {
    await client.connect(); const identity = await inspectDemoTarget(client, target);
    const result = await collectBooking1CancellationRows(client, expected, { postCancel:deps.postCancel===true });
    if (deps.postCancel) return { identity, ...result, evidence:{ verification_status:'PASS', verified_at:(deps.now?.()||new Date()).toISOString(),
      database_identity:{database:identity.database,oid:identity.databaseOid,fingerprint:identity.fingerprint},booking:{id:'1',status:'CANCELLED'},
      exact_ids:{booking_slot_ids:result.rows.slots.map(row=>id(row.id)),court_slot_locks:[],reconciliation_event_ids:result.rows.events.map(row=>id(row.id)),notification_ids:result.rows.notifications.map(row=>id(row.id))},
      transaction:'REPEATABLE READ READ ONLY / ROLLBACK',database_writes:'NONE'} };
    const evidence = booking1CancellationEvidence(identity, result.rows, deps.now?.() || new Date());
    await (deps.writeEvidence || writeDemoManifest)(deps.artifactPath || booking1CancellationArtifactPath, evidence);
    return { identity, ...result, evidence };
  } finally { await client.end().catch(() => {}); }
}

const safe = error => String(error?.message || 'BOOKING_V3_DEMO_BOOKING1_VERIFY_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 160);
async function main() {
  try {
    const postCancel=process.argv.includes('--post-cancel');
    const result = await verifyBooking1Cancellation(process.env,{postCancel});
    if(postCancel){console.log('BOOKING V3 DEMO BOOKING #1 POST-CANCELLATION: PASS');console.log(`DATABASE IDENTITY VERIFIED: ${result.identity.database} / OID ${result.identity.databaseOid}`);console.log('BOOKING #1: CANCELLED / LOCKS: 0 / AUDIT: VERIFIED');console.log('DATABASE WRITES: NONE');return;}
    console.log('BOOKING V3 DEMO BOOKING #1 CANCELLATION READINESS: PASS');
    console.log(`DATABASE IDENTITY VERIFIED: ${result.identity.database} / OID ${result.identity.databaseOid}`);
    console.log('RUNTIME TIMEZONE: UTC'); console.log('BOOKING #1: PENDING_CONFIRMATION / OWNER NOT CONFIRMED');
    console.log('SLOTS / LOCKS: 2 / 2'); console.log('DEPOSIT TRANSFER STATUS: USER DECLARATION REQUIRED');
    console.log('DATABASE WRITES: NONE'); console.log(`READINESS ARTIFACT: ${booking1CancellationArtifactPath}`);
  } catch (error) {
    console.error('BOOKING V3 DEMO BOOKING #1 CANCELLATION READINESS: BLOCKED');
    console.error(`SAFE ERROR: ${safe(error)}`); console.error('DATABASE WRITES: NONE'); process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
