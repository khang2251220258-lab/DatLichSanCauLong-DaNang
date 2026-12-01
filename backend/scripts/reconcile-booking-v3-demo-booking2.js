import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { demoPgConfig, demoTarget, inspectDemoTarget, assertDemoMigrationSet } from './booking-v3-demo-safety.js';
import { writeDemoManifest } from './booking-v3-demo-manifest.js';

export const BOOKING2_RECONCILIATION_EXPECTED = Object.freeze({
  runId: 'booking_v3_demo_cc0bb34f-08fa-4e72-b5cb-86617a10ec92',
  database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d',
  bookingId: '2', customerId: '3', ownerId: '3', courtId: '1', facilityId: '1',
  priceRuleId: '1', policyId: '1', createRequestId: 'f5e125c2-07ba-497e-a0ef-f86f556ef88f',
  startAt: '2026-11-05T23:00:00.000Z', endAt: '2026-11-06T00:00:00.000Z',
  bookingSlotIds: Object.freeze(['3', '4']), historicalSlotIds: Object.freeze(['1', '2']),
  eventId: '3', notificationId: '3',
});

const runDirectory = resolve('../frontend/test-results', BOOKING2_RECONCILIATION_EXPECTED.runId);
export const booking2ReconciliationArtifactPath = resolve('.booking-v3-demo', `${BOOKING2_RECONCILIATION_EXPECTED.runId}_reconciliation.json`);
export const booking2PostConfirmArtifactPath = resolve('.booking-v3-demo', `${BOOKING2_RECONCILIATION_EXPECTED.runId}_post_confirm.json`);
const asId = value => String(value ?? '');
const iso = value => value instanceof Date ? value.toISOString() : null;
const time = value => String(value ?? '').slice(0, 5);

export function assertBooking2Checkpoint(checkpoint, expected = BOOKING2_RECONCILIATION_EXPECTED) {
  if (checkpoint?.run_id !== expected.runId || checkpoint?.phase !== 'SLOT_VERIFIED'
    || asId(checkpoint?.actor_user_id) !== expected.customerId
    || checkpoint?.database_identity?.database !== expected.database
    || asId(checkpoint?.database_identity?.oid) !== expected.oid
    || checkpoint?.database_identity?.fingerprint !== expected.fingerprint
    || asId(checkpoint?.exact_ids?.facility_id) !== expected.facilityId
    || asId(checkpoint?.exact_ids?.court_id) !== expected.courtId
    || checkpoint?.create_request_id !== expected.createRequestId
    || checkpoint?.selection?.start_at !== expected.startAt || checkpoint?.selection?.end_at !== expected.endAt
    || asId(checkpoint?.selection?.total_amount) !== '80000'
    || asId(checkpoint?.selection?.deposit_amount) !== '24000'
    || asId(checkpoint?.selection?.remaining_amount) !== '56000'
    || checkpoint?.operations?.booking_create?.status !== 'RESULT_UNKNOWN'
    || checkpoint?.operations?.owner_confirm?.status !== 'NOT_STARTED') {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_CHECKPOINT_INVALID');
  }
  return true;
}

export function assertBooking2Rows(rows, expected = BOOKING2_RECONCILIATION_EXPECTED) {
  const booking = rows.bookings?.[0];
  if (rows.bookings?.length !== 1 || !booking) throw new Error('BOOKING_V3_DEMO_BOOKING2_COUNT_INVALID');
  if (asId(booking.id) !== expected.bookingId || booking.create_request_id !== expected.createRequestId
    || asId(booking.customer_id) !== expected.customerId || asId(booking.court_id) !== expected.courtId) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_IDENTITY_INVALID');
  }
  if (booking.status !== 'PENDING_CONFIRMATION' || booking.booking_flow_version !== 3
    || booking.booking_flow_variant !== 'DIRECT_OWNER_CONTACT' || iso(booking.start_at) !== expected.startAt
    || iso(booking.end_at) !== expected.endAt) throw new Error('BOOKING_V3_DEMO_BOOKING2_STATE_INVALID');
  if (asId(booking.total_amount) !== '80000' || asId(booking.deposit_amount) !== '24000'
    || asId(booking.remaining_amount) !== '56000') throw new Error('BOOKING_V3_DEMO_BOOKING2_AMOUNT_INVALID');
  if (booking.expires_at !== null || booking.confirmation_expires_at !== null || booking.confirmed_at !== null
    || booking.confirmed_by_user_id !== null || booking.cancelled_at !== null || booking.cancelled_by !== null
    || booking.rejected_at !== null) throw new Error('BOOKING_V3_DEMO_BOOKING2_LIFECYCLE_INVALID');

  if (rows.slots?.length !== 2 || rows.slots.map(row => asId(row.id)).join(',') !== expected.bookingSlotIds.join(',')) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_SLOTS_INVALID');
  }
  const expectedStarts = [expected.startAt, '2026-11-05T23:30:00.000Z'];
  if (rows.slots.some((slot, index) => asId(slot.booking_id) !== expected.bookingId
    || asId(slot.court_id) !== expected.courtId || iso(slot.start_at) !== expectedStarts[index]
    || +slot.end_at - +slot.start_at !== 1_800_000 || asId(slot.slot_amount).replace(/\.0+$/, '') !== '40000'
    || (index > 0 && +slot.start_at !== +rows.slots[index - 1].end_at))) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_SLOT_CONTRACT_INVALID');
  }
  if (rows.locks?.length !== 2 || rows.locks.some((lock, index) => asId(lock.court_id) !== expected.courtId
    || asId(lock.booking_slot_id) !== expected.bookingSlotIds[index] || iso(lock.start_at) !== expectedStarts[index])) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_LOCKS_INVALID');
  }
  if (rows.overlappingLocks?.length !== 2 || rows.overlappingLocks.some((lock, index) => asId(lock.booking_slot_id) !== expected.bookingSlotIds[index])) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_OVERLAPPING_LOCK_INVALID');
  }
  const event = rows.events?.[0];
  if (rows.events?.length !== 1 || asId(event?.id) !== expected.eventId || asId(event?.booking_id) !== expected.bookingId
    || asId(event?.actor_user_id) !== expected.customerId || event?.action !== 'CUSTOMER_DIRECT_BOOKING_CREATED'
    || event?.previous_status !== 'PENDING_CONFIRMATION' || event?.next_status !== 'PENDING_CONFIRMATION') {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_EVENT_INVALID');
  }
  const notification = rows.notifications?.[0];
  if (rows.notifications?.length !== 1 || asId(notification?.id) !== expected.notificationId
    || asId(notification?.booking_id) !== expected.bookingId || asId(notification?.recipient_id) !== expected.ownerId
    || notification?.event_type !== 'BOOKING_DIRECT_CREATED' || notification?.event_key !== 'booking:2:direct-created') {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_NOTIFICATION_INVALID');
  }
  if (rows.booking2Refunds !== 0) throw new Error('BOOKING_V3_DEMO_BOOKING2_REFUND_INVALID');

  const historical = rows.historicalBooking;
  if (!historical || asId(historical.id) !== '1' || historical.status !== 'CANCELLED'
    || asId(historical.customer_id) !== expected.customerId || asId(historical.court_id) !== expected.courtId
    || historical.confirmed_at !== null || historical.confirmed_by_user_id !== null
    || rows.historicalSlots?.map(row => asId(row.id)).join(',') !== expected.historicalSlotIds.join(',')
    || rows.historicalSlots?.some(row => asId(row.booking_id) !== '1')
    || iso(rows.historicalSlots?.[0]?.start_at) !== '2026-11-04T23:00:00.000Z'
    || iso(rows.historicalSlots?.[1]?.end_at) !== '2026-11-05T00:00:00.000Z'
    || rows.historicalLocks !== 0
    || rows.historicalEvents?.map(row => `${asId(row.id)}:${row.action}`).join(',') !== '1:CUSTOMER_DIRECT_BOOKING_CREATED,2:CUSTOMER_DIRECT_BOOKING_CANCELLED'
    || rows.historicalNotifications?.map(row => `${asId(row.id)}:${row.event_type}`).join(',') !== '1:BOOKING_DIRECT_CREATED,2:BOOKING_DIRECT_CUSTOMER_CANCELLED'
    || rows.historicalRefunds !== 0) throw new Error('BOOKING_V3_DEMO_BOOKING1_BASELINE_INVALID');

  if (rows.graph?.bookings !== 2 || rows.graph?.slots !== 4 || rows.graph?.locks !== 2
    || rows.graph?.events !== 3 || rows.graph?.notifications !== 3 || rows.graph?.refunds !== 0
    || rows.graph?.facilities !== 1 || rows.graph?.courts !== 1 || rows.graph?.price_rules !== 1
    || rows.graph?.policies !== 1) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_GRAPH_INVALID');
  }
  const resource = rows.resource;
  if (!resource || asId(resource.facility_id) !== expected.facilityId || asId(resource.owner_id) !== expected.ownerId
    || resource.facility_name !== 'BOOKING_V3_DEMO_UI_FACILITY' || resource.facility_status !== 'ACTIVE'
    || asId(resource.court_id) !== expected.courtId || resource.court_name !== 'Sân Demo UI 01'
    || resource.court_status !== 'ACTIVE' || asId(resource.price_rule_id) !== expected.priceRuleId
    || time(resource.price_start) !== '06:00' || time(resource.price_end) !== '22:00'
    || asId(resource.hourly_rate) !== '80000' || asId(resource.policy_id) !== expected.policyId
    || resource.cutoff_hours !== 2) throw new Error('BOOKING_V3_DEMO_BOOKING2_RESOURCE_INVALID');
  return booking;
}

export function assertBooking2PostConfirmRows(rows, expected = BOOKING2_RECONCILIATION_EXPECTED) {
  const booking=rows.bookings?.[0];
  if(rows.bookings?.length!==1||!booking||asId(booking.id)!==expected.bookingId
    ||booking.create_request_id!==expected.createRequestId||asId(booking.customer_id)!==expected.customerId
    ||asId(booking.court_id)!==expected.courtId)throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_IDENTITY_INVALID');
  if(booking.status!=='CONFIRMED'||booking.booking_flow_version!==3||booking.booking_flow_variant!=='DIRECT_OWNER_CONTACT'
    ||iso(booking.start_at)!==expected.startAt||iso(booking.end_at)!==expected.endAt||iso(booking.confirmed_at)===null
    ||asId(booking.confirmed_by_user_id)!==expected.ownerId||booking.cancelled_at!==null||booking.cancelled_by!==null
    ||booking.rejected_at!==null||booking.expires_at!==null||booking.confirmation_expires_at!==null)
    throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_STATE_INVALID');
  if(asId(booking.total_amount)!=='80000'||asId(booking.deposit_amount)!=='24000'||asId(booking.remaining_amount)!=='56000')
    throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_AMOUNT_INVALID');
  if(rows.slots?.length!==2||rows.slots.map(row=>asId(row.id)).join(',')!==expected.bookingSlotIds.join(',')
    ||rows.slots.some((slot,index)=>asId(slot.booking_id)!==expected.bookingId||asId(slot.court_id)!==expected.courtId
      ||iso(slot.start_at)!==[expected.startAt,'2026-11-05T23:30:00.000Z'][index]
      ||+slot.end_at-+slot.start_at!==1_800_000||asId(slot.slot_amount).replace(/\.0+$/,'')!=='40000'))
    throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_SLOTS_INVALID');
  if(rows.locks?.length!==2||rows.locks.some((lock,index)=>asId(lock.court_id)!==expected.courtId
    ||asId(lock.booking_slot_id)!==expected.bookingSlotIds[index]||iso(lock.start_at)!==[expected.startAt,'2026-11-05T23:30:00.000Z'][index])
    ||rows.overlappingLocks?.length!==2
    ||rows.overlappingLocks.some((lock,index)=>asId(lock.court_id)!==expected.courtId
      ||asId(lock.booking_slot_id)!==expected.bookingSlotIds[index]
      ||iso(lock.start_at)!==[expected.startAt,'2026-11-05T23:30:00.000Z'][index]))
    throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_LOCKS_INVALID');
  if(rows.events?.length!==2||rows.events.map(row=>`${asId(row.id)}:${row.action}`).join(',')
    !=='3:CUSTOMER_DIRECT_BOOKING_CREATED,4:OWNER_DIRECT_DEPOSIT_CONFIRMED'
    ||rows.events.some(row=>asId(row.booking_id)!==expected.bookingId)
    ||asId(rows.events[1]?.actor_user_id)!==expected.ownerId
    ||rows.events[1]?.previous_status!=='PENDING_CONFIRMATION'||rows.events[1]?.next_status!=='CONFIRMED')
    throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_EVENTS_INVALID');
  if(rows.notifications?.length!==2||rows.notifications.map(row=>`${asId(row.id)}:${row.event_type}`).join(',')
    !=='3:BOOKING_DIRECT_CREATED,4:BOOKING_DIRECT_CONFIRMED'
    ||rows.notifications.some(row=>asId(row.booking_id)!==expected.bookingId)
    ||asId(rows.notifications[1]?.recipient_id)!==expected.customerId
    ||rows.notifications[1]?.event_key!=='booking:2:direct-owner-confirm')
    throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_NOTIFICATIONS_INVALID');
  if(rows.booking2Refunds!==0)throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_REFUND_INVALID');
  const historical=rows.historicalBooking;
  if(!historical||historical.status!=='CANCELLED'||asId(historical.id)!=='1'
    ||asId(historical.customer_id)!==expected.customerId||asId(historical.court_id)!==expected.courtId
    ||historical.confirmed_at!==null||historical.confirmed_by_user_id!==null
    ||rows.historicalSlots?.map(row=>asId(row.id)).join(',')!=='1,2'
    ||rows.historicalSlots?.some(row=>asId(row.booking_id)!=='1')
    ||iso(rows.historicalSlots?.[0]?.start_at)!=='2026-11-04T23:00:00.000Z'
    ||iso(rows.historicalSlots?.[1]?.end_at)!=='2026-11-05T00:00:00.000Z'
    ||rows.historicalLocks!==0
    ||rows.historicalEvents?.map(row=>`${asId(row.id)}:${row.action}`).join(',')
      !=='1:CUSTOMER_DIRECT_BOOKING_CREATED,2:CUSTOMER_DIRECT_BOOKING_CANCELLED'
    ||rows.historicalNotifications?.map(row=>`${asId(row.id)}:${row.event_type}`).join(',')
      !=='1:BOOKING_DIRECT_CREATED,2:BOOKING_DIRECT_CUSTOMER_CANCELLED'
    ||rows.historicalRefunds!==0)throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_BASELINE_INVALID');
  if(rows.graph?.bookings!==2||rows.graph?.slots!==4||rows.graph?.locks!==2||rows.graph?.events!==4
    ||rows.graph?.notifications!==4||rows.graph?.refunds!==0||rows.graph?.facilities!==1||rows.graph?.courts!==1
    ||rows.graph?.price_rules!==1||rows.graph?.policies!==1)throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_GRAPH_INVALID');
  const resource=rows.resource;
  if(!resource||asId(resource.facility_id)!==expected.facilityId||asId(resource.owner_id)!==expected.ownerId
    ||resource.facility_name!=='BOOKING_V3_DEMO_UI_FACILITY'||resource.facility_status!=='ACTIVE'
    ||asId(resource.court_id)!==expected.courtId||resource.court_name!=='Sân Demo UI 01'||resource.court_status!=='ACTIVE'
    ||asId(resource.price_rule_id)!==expected.priceRuleId||time(resource.price_start)!=='06:00'||time(resource.price_end)!=='22:00'
    ||asId(resource.hourly_rate)!=='80000'||asId(resource.policy_id)!==expected.policyId||resource.cutoff_hours!==2)
    throw new Error('BOOKING_V3_DEMO_BOOKING2_POST_CONFIRM_RESOURCE_INVALID');
  return booking;
}

export async function collectBooking2Reconciliation(client, expected = BOOKING2_RECONCILIATION_EXPECTED, options = {}) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const migrations = (await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at')).rows;
    assertDemoMigrationSet(migrations);
    const bookings = (await client.query(`SELECT id::text,customer_id::text,court_id::text,status,booking_flow_version,booking_flow_variant,
      create_request_id,start_at,end_at,total_amount::text,deposit_amount::text,remaining_amount::text,expires_at,
      confirmation_expires_at,confirmed_at,confirmed_by_user_id::text,cancelled_at,cancelled_by,rejected_at
      FROM public.bookings WHERE create_request_id=$1::uuid ORDER BY id`, [expected.createRequestId])).rows;
    const slots = (await client.query(`SELECT bs.id::text,bs.booking_id::text,b.court_id::text,bs.start_at,bs.end_at,bs.slot_amount::text
      FROM public.booking_slots bs JOIN public.bookings b ON b.id=bs.booking_id WHERE bs.booking_id=$1 ORDER BY bs.start_at,bs.id`, [expected.bookingId])).rows;
    const locks = (await client.query(`SELECT court_id::text,start_at,booking_slot_id::text FROM public.court_slot_locks
      WHERE booking_slot_id=ANY($1::bigint[]) ORDER BY start_at,booking_slot_id`, [expected.bookingSlotIds])).rows;
    const overlappingLocks = (await client.query(`SELECT court_id::text,start_at,booking_slot_id::text FROM public.court_slot_locks
      WHERE court_id=$1 AND start_at >= $2::timestamptz AND start_at < $3::timestamptz ORDER BY start_at,booking_slot_id`,
      [expected.courtId, expected.startAt, expected.endAt])).rows;
    const events = (await client.query(`SELECT id::text,booking_id::text,actor_user_id::text,action,previous_status,next_status
      FROM public.booking_reconciliation_events WHERE booking_id=$1 ORDER BY id`, [expected.bookingId])).rows;
    const notifications = (await client.query(`SELECT id::text,booking_id::text,recipient_id::text,event_type,event_key
      FROM public.notifications WHERE booking_id=$1 ORDER BY id`, [expected.bookingId])).rows;
    const booking2Refunds = Number((await client.query('SELECT COUNT(*)::int AS count FROM public.refunds WHERE booking_id=$1', [expected.bookingId])).rows[0]?.count ?? 0);
    const historicalBooking = (await client.query(`SELECT id::text,customer_id::text,court_id::text,status,confirmed_at,confirmed_by_user_id::text
      FROM public.bookings WHERE id=1`)).rows[0];
    const historicalSlots = (await client.query('SELECT id::text,booking_id::text,start_at,end_at FROM public.booking_slots WHERE booking_id=1 ORDER BY id')).rows;
    const historicalLocks = Number((await client.query(`SELECT COUNT(*)::int AS count FROM public.court_slot_locks l
      JOIN public.booking_slots s ON s.id=l.booking_slot_id WHERE s.booking_id=1`)).rows[0]?.count ?? 0);
    const historicalEvents = (await client.query('SELECT id::text,action FROM public.booking_reconciliation_events WHERE booking_id=1 ORDER BY id')).rows;
    const historicalNotifications = (await client.query('SELECT id::text,event_type FROM public.notifications WHERE booking_id=1 ORDER BY id')).rows;
    const historicalRefunds = Number((await client.query('SELECT COUNT(*)::int AS count FROM public.refunds WHERE booking_id=1')).rows[0]?.count ?? 0);
    const graphRow = (await client.query(`SELECT
      (SELECT COUNT(*)::int FROM public.bookings) AS bookings,
      (SELECT COUNT(*)::int FROM public.booking_slots) AS slots,
      (SELECT COUNT(*)::int FROM public.court_slot_locks) AS locks,
      (SELECT COUNT(*)::int FROM public.booking_reconciliation_events) AS events,
      (SELECT COUNT(*)::int FROM public.notifications) AS notifications,
      (SELECT COUNT(*)::int FROM public.refunds) AS refunds,
      (SELECT COUNT(*)::int FROM public.facilities) AS facilities,
      (SELECT COUNT(*)::int FROM public.courts) AS courts,
      (SELECT COUNT(*)::int FROM public.price_rules) AS price_rules,
      (SELECT COUNT(*)::int FROM public.cancellation_policies) AS policies`)).rows[0];
    const graph = Object.fromEntries(Object.entries(graphRow || {}).map(([key, value]) => [key, Number(value)]));
    const resource = (await client.query(`SELECT f.id::text AS facility_id,f.owner_id::text,f.name AS facility_name,f.status AS facility_status,
      c.id::text AS court_id,c.name AS court_name,c.status AS court_status,p.id::text AS price_rule_id,p.start_time::text AS price_start,
      p.end_time::text AS price_end,p.hourly_rate::text,cp.id::text AS policy_id,cp.cutoff_hours
      FROM public.facilities f JOIN public.courts c ON c.facility_id=f.id
      JOIN public.price_rules p ON p.facility_id=f.id JOIN public.cancellation_policies cp ON cp.facility_id=f.id
      WHERE f.id=$1 AND c.id=$2 AND p.id=$3 AND cp.id=$4`,
      [expected.facilityId, expected.courtId, expected.priceRuleId, expected.policyId])).rows[0];
    const rows = { bookings, slots, locks, overlappingLocks, events, notifications, booking2Refunds,
      historicalBooking, historicalSlots, historicalLocks, historicalEvents, historicalNotifications,
      historicalRefunds, graph, resource };
    const booking = options.postConfirm?assertBooking2PostConfirmRows(rows,expected):assertBooking2Rows(rows, expected);
    return { booking, rows, migrationCount: migrations.length };
  } finally { await client.query('ROLLBACK'); }
}

export function createBooking2ReconciliationEvidence(identity, result, checkpoint, verifiedAt = new Date().toISOString()) {
  return {
    run_id: BOOKING2_RECONCILIATION_EXPECTED.runId, operation: 'booking_create', reconciliation_status: 'APPLIED_VERIFIED',
    verified_at: verifiedAt, original_checkpoint_status: checkpoint.operations.booking_create.status,
    original_checkpoint_preserved: true,
    database_identity: { database: identity.database, database_user: identity.user, oid: identity.databaseOid, fingerprint: identity.fingerprint },
    request: { create_request_id: result.booking.create_request_id, customer_id: result.booking.customer_id,
      court_id: result.booking.court_id, start_at: iso(result.booking.start_at), end_at: iso(result.booking.end_at) },
    booking: { id: result.booking.id, status: result.booking.status, owner_confirmed: false },
    exact_ids: { booking_slot_ids: result.rows.slots.map(row => row.id),
      court_slot_locks: result.rows.locks.map(row => `${row.court_id}:${iso(row.start_at)}`),
      reconciliation_event_ids: result.rows.events.map(row => row.id), notification_ids: result.rows.notifications.map(row => row.id) },
    historical_baseline: { booking_id: '1', status: result.rows.historicalBooking.status,
      booking_slot_ids: result.rows.historicalSlots.map(row => row.id), active_locks: result.rows.historicalLocks, refunds: result.rows.historicalRefunds },
    transaction: 'REPEATABLE READ READ ONLY / ROLLBACK', database_writes: 'NONE',
  };
}

export function createBooking2PostConfirmEvidence(identity,result,verifiedAt=new Date().toISOString()){
  return {run_id:BOOKING2_RECONCILIATION_EXPECTED.runId,operation:'owner_confirm',verification_status:'PASS',verified_at:verifiedAt,
    database_identity:{database:identity.database,database_user:identity.user,oid:identity.databaseOid,fingerprint:identity.fingerprint},
    booking:{id:result.booking.id,status:'CONFIRMED',confirmed_by_user_id:result.booking.confirmed_by_user_id,
      confirmed_at:iso(result.booking.confirmed_at),create_request_id:result.booking.create_request_id},
    exact_ids:{booking_slot_ids:result.rows.slots.map(row=>row.id),court_slot_locks:result.rows.locks.map(row=>`${row.court_id}:${iso(row.start_at)}`),
      reconciliation_event_ids:result.rows.events.map(row=>row.id),notification_ids:result.rows.notifications.map(row=>row.id)},
    historical_baseline:{booking_id:'1',status:'CANCELLED',booking_slot_ids:result.rows.historicalSlots.map(row=>row.id),active_locks:0},
    graph:result.rows.graph,simulated_deposit:{scope:'DEMO_ONLY',real_transfer:false,declaration_verified:true},
    transaction:'REPEATABLE READ READ ONLY / ROLLBACK',database_writes:'NONE'};
}

export async function reconcileBooking2(env = process.env, deps = {}) {
  const checkpoint = JSON.parse(await (deps.readFile || readFile)(deps.checkpointPath || resolve(runDirectory, 'checkpoint.json'), 'utf8'));
  assertBooking2Checkpoint(checkpoint);
  const target = demoTarget(env);
  if (target.database !== BOOKING2_RECONCILIATION_EXPECTED.database
    || target.expectedDatabaseOid !== BOOKING2_RECONCILIATION_EXPECTED.oid
    || target.fingerprint !== BOOKING2_RECONCILIATION_EXPECTED.fingerprint) throw new Error('BOOKING_V3_DEMO_BOOKING2_PIN_MISMATCH');
  const ClientClass = deps.ClientClass || Client; const client = new ClientClass(demoPgConfig(env));
  try {
    await client.connect();
    const identity = await inspectDemoTarget(client, target);
    const postConfirm=deps.postConfirm===true;
    const result = await collectBooking2Reconciliation(client,BOOKING2_RECONCILIATION_EXPECTED,{postConfirm});
    const evidence = postConfirm?createBooking2PostConfirmEvidence(identity,result,deps.now?.()||new Date().toISOString())
      :createBooking2ReconciliationEvidence(identity, result, checkpoint, deps.now?.() || new Date().toISOString());
    await (deps.writeEvidence || writeDemoManifest)(deps.artifactPath || (postConfirm?booking2PostConfirmArtifactPath:booking2ReconciliationArtifactPath), evidence);
    return { identity, ...result, evidence };
  } finally { await client.end().catch(() => {}); }
}

const safe = error => String(error?.message || 'BOOKING_V3_DEMO_BOOKING2_RECONCILIATION_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 160);
async function main() {
  const postConfirm=process.argv.includes('--post-confirm');
  try {
    const result = await reconcileBooking2(process.env,{postConfirm});
    console.log(postConfirm?'BOOKING V3 DEMO BOOKING #2 POST-CONFIRM: PASS':'BOOKING V3 DEMO BOOKING #2 RECONCILIATION: PASS');
    console.log(`DATABASE IDENTITY VERIFIED: ${result.identity.database} / OID ${result.identity.databaseOid}`);
    console.log(`BOOKING #2: ${result.booking.status}`);
    console.log(`SLOTS: ${result.rows.slots.map(row => row.id).join(', ')}`);
    console.log(`LOCKS: ${result.rows.locks.length}`);
    console.log(postConfirm?'OWNER CONFIRM: APPLIED_VERIFIED':'OWNER CONFIRM: NOT_APPLIED_VERIFIED');
    console.log('DATABASE WRITES: NONE');
    console.log(`RECONCILIATION ARTIFACT: ${postConfirm?booking2PostConfirmArtifactPath:booking2ReconciliationArtifactPath}`);
  } catch (error) {
    console.error(postConfirm?'BOOKING V3 DEMO BOOKING #2 POST-CONFIRM: BLOCKED':'BOOKING V3 DEMO BOOKING #2 RECONCILIATION: BLOCKED');
    console.error(`SAFE ERROR: ${safe(error)}`);
    console.error('DATABASE WRITES: NONE'); process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
