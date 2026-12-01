import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { EXPECTED_V3_MIGRATIONS } from '../scripts/booking-v3-rehearsal-safety.js';
import { demoTargetFingerprint } from '../scripts/booking-v3-demo-safety.js';
import { CREATE_RECONCILIATION_EXPECTED, assertCreateCheckpoint, assertCreatePostCancellationRows, assertCreateReconciliationRows,
  collectCreateReconciliation, createPostCancellationReconciliationEvidence, createReconciliationEvidence, createSlotDiagnostic, diagnoseBookingSlots,
  reconcileBookingCreate } from '../scripts/reconcile-booking-v3-demo-create.js';

const url = 'postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/booking_v3_demo';
const env = overrides => ({ NODE_ENV: 'development', BOOKING_V3_DEMO_DATABASE_URL: url,
  BOOKING_V3_DEMO_EXPECTED_DATABASE_OID: '17552', BOOKING_V3_DEMO_TARGET_FINGERPRINT: demoTargetFingerprint(url), ...overrides });
const checkpoint = { run_id: CREATE_RECONCILIATION_EXPECTED.sourceRunId, actor_user_id: '3',
  database_identity: { database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d' },
  exact_ids: { facility_id: '1', court_id: '1' }, create_request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  selection: { start_at: CREATE_RECONCILIATION_EXPECTED.checkpointStartAt, end_at: CREATE_RECONCILIATION_EXPECTED.checkpointEndAt },
  operations: { booking_create: { status: 'RESULT_UNKNOWN' }, owner_confirm: { status: 'NOT_STARTED' } } };
const date = value => new Date(value);
const rows = overrides => ({ bookings: [{ id: '1', customer_id: '3', court_id: '1', status: 'PENDING_CONFIRMATION',
  booking_flow_version: 3, booking_flow_variant: 'DIRECT_OWNER_CONTACT', create_request_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  start_at: date(CREATE_RECONCILIATION_EXPECTED.checkpointStartAt), end_at: date(CREATE_RECONCILIATION_EXPECTED.checkpointEndAt),
  total_amount: '80000', deposit_amount: '24000', remaining_amount: '56000', expires_at: null,
  confirmation_expires_at: null, confirmed_at: null, confirmed_by_user_id: null }],
  slots: [{ id: '1', booking_id: '1', court_id: '1', start_at: date('2026-11-05T06:00:00.000Z'), end_at: date('2026-11-05T06:30:00.000Z'), hourly_rate_snapshot:'80000', slot_amount: '40000.00' },
    { id: '2', booking_id: '1', court_id: '1', start_at: date('2026-11-05T06:30:00.000Z'), end_at: date('2026-11-05T07:00:00.000Z'), hourly_rate_snapshot:'80000', slot_amount: '40000.00' }],
  locks: [{ court_id: '1', start_at: date('2026-11-05T06:00:00.000Z'), booking_slot_id: '1' },
    { court_id: '1', start_at: date('2026-11-05T06:30:00.000Z'), booking_slot_id: '2' }],
  events: [{ id: '1', booking_id: '1', action: 'CUSTOMER_DIRECT_BOOKING_CREATED' }],
  notifications: [{ id: '1', booking_id: '1', event_type: 'BOOKING_DIRECT_CREATED' }], ...overrides });

function clientFor(state = rows(), oid = '17552') {
  const calls = []; return { calls, async connect() {}, async end() {}, async query(sql) { const text = String(sql); calls.push(text);
    if (text.includes('SELECT current_database')) return { rows: [{ database_name: 'booking_v3_demo', database_user: 'booking_v3_demo_runner', schema_name: 'public', read_only: 'on', server_address: '127.0.0.1/32', server_port: 5432, database_oid: oid }] };
    if (text.includes('_prisma_migrations')) return { rows: EXPECTED_V3_MIGRATIONS.map(migration_name => ({ migration_name, finished_at: new Date(), rolled_back_at: null })) };
    if (text.includes('FROM public.bookings WHERE')) return { rows: state.bookings };
    if (text.includes('FROM public.booking_slots')) return { rows: state.slots };
    if (text.includes('FROM public.court_slot_locks')) return { rows: state.locks };
    if (text.includes('FROM public.booking_reconciliation_events')) return { rows: state.events };
    if (text.includes('FROM public.notifications')) return { rows: state.notifications };
    if (text.includes("current_setting('TimeZone')")) return { rows: [{ session_timezone:'Asia/Ho_Chi_Minh', transaction_read_only:'on' }] };
    if (text.includes('FROM information_schema.columns')) return { rows: [
      { table_name:'booking_slots', column_name:'start_at', data_type:'timestamp with time zone', udt_name:'timestamptz' }] };
    if (text.includes('COUNT(*)::int AS count FROM public.bookings')) return { rows: [{ count:1 }] };
    if (text.includes('COUNT(*)::int AS count FROM public.refunds')) return { rows: [{ count:state.refundCount ?? 0 }] };
    return { rows: [] }; } };
}

const postCancelRows = overrides => {
  const base=rows();
  return rows({
    bookings:[{...base.bookings[0],status:'CANCELLED',start_at:date(CREATE_RECONCILIATION_EXPECTED.persistedStartAt),
      end_at:date(CREATE_RECONCILIATION_EXPECTED.persistedEndAt),cancelled_at:date('2026-11-05T01:15:00.000Z'),cancelled_by:'CUSTOMER'}],
    slots:base.slots.map(slot=>({...slot,start_at:new Date(+slot.start_at-7*3_600_000),end_at:new Date(+slot.end_at-7*3_600_000)})),
    locks:[],
    events:[...base.events,{id:'2',booking_id:'1',action:'CUSTOMER_DIRECT_BOOKING_CANCELLED'}],
    notifications:[...base.notifications,{id:'2',booking_id:'1',event_type:'BOOKING_DIRECT_CUSTOMER_CANCELLED'}],
    bookingCount:1,refundCount:0,...overrides,
  });
};

test('checkpoint must preserve RESULT_UNKNOWN create and NOT_STARTED confirm', () => {
  assert.equal(assertCreateCheckpoint(checkpoint), true);
  assert.throws(() => assertCreateCheckpoint({ ...checkpoint, operations: { ...checkpoint.operations,
    owner_confirm: { status: 'VERIFIED' } } }), /CHECKPOINT_INVALID/);
});
test('exact graph proves one pending Direct booking and no Owner confirmation', () => {
  assert.equal(assertCreateReconciliationRows(rows()).id, '1');
  assert.throws(() => assertCreateReconciliationRows(rows({ bookings: [] })), /BOOKING_COUNT_INVALID/);
  assert.throws(() => assertCreateReconciliationRows(rows({ bookings: [{ ...rows().bookings[0], customer_id: '4' }] })), /BOOKING_OWNERSHIP_INVALID/);
  assert.throws(() => assertCreateReconciliationRows(rows({ bookings: [{ ...rows().bookings[0], start_at: date('2026-11-04T23:00:00.000Z') }] })), /BOOKING_INTERVAL_INVALID/);
  assert.throws(() => assertCreateReconciliationRows(rows({ bookings: [{ ...rows().bookings[0], create_request_id: 'bad' }] })), /BOOKING_UUID_INVALID/);
  assert.throws(() => assertCreateReconciliationRows(rows({ slots: rows().slots.slice(0, 1) })), /SLOT_COUNT_INVALID/);
  assert.throws(() => assertCreateReconciliationRows(rows({ slots: rows().slots.map(slot => ({ ...slot, court_id:'2' })) })), /SLOT_COURT_INVALID/);
  assert.throws(() => assertCreateReconciliationRows(rows({ slots: rows().slots.map(slot => ({ ...slot, slot_amount:'39000.00' })) })), /SLOT_AMOUNT_INVALID/);
  assert.throws(() => assertCreateReconciliationRows(rows({ locks: [] })), /LOCKS_INVALID/);
  assert.throws(() => assertCreateReconciliationRows(rows({ events: [] })), /EVENTS_INVALID/);
});
test('post-cancellation reconciliation proves applied create through exact preserved history',()=>{
  assert.equal(assertCreatePostCancellationRows(postCancelRows()).id,'1');
  assert.throws(()=>assertCreatePostCancellationRows(postCancelRows({locks:[{booking_slot_id:'1'}]})),/LOCKS_INVALID/);
  assert.throws(()=>assertCreatePostCancellationRows(postCancelRows({refundCount:1})),/GRAPH_INVALID/);
  assert.throws(()=>assertCreatePostCancellationRows(postCancelRows({events:postCancelRows().events.slice(0,1)})),/EVENTS_INVALID/);
  assert.throws(()=>assertCreatePostCancellationRows(postCancelRows({bookings:[{...postCancelRows().bookings[0],status:'PENDING_CONFIRMATION'}]})),/STATE_INVALID/);
});
test('post-cancellation collector remains read-only and writes bound APPLIED evidence',async()=>{
  const state=postCancelRows();const client=clientFor(state);const writes=[];
  const result=await reconcileBookingCreate(env(),{postCancel:true,ClientClass:class{constructor(){return client}},
    readFile:async()=>JSON.stringify(checkpoint),writeEvidence:async(path,value)=>writes.push({path,value}),now:()=> '2030-01-01T00:00:00.000Z'});
  assert.equal(result.evidence.booking.status,'CANCELLED');assert.equal(result.evidence.operation,'booking_create');
  assert.deepEqual(result.evidence.exact_ids.booking_slot_ids,['1','2']);assert.deepEqual(result.evidence.exact_ids.court_slot_locks,[]);
  assert.equal(result.evidence.lifecycle_resolution.refunds,0);assert.equal(writes.length,1);
  assert.equal(client.calls[0],'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(client.calls.at(-1),'ROLLBACK');
  assert.ok(client.calls.every(value=>!/^\s*(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i.test(value)));
});
test('PostgreSQL decimal scale is canonicalized without weakening slot amount checks', () => {
  assert.equal(assertCreateReconciliationRows(rows()).id, '1');
  const integerScale = rows({ slots:rows().slots.map(slot => ({ ...slot, slot_amount:'40000' })) });
  assert.equal(assertCreateReconciliationRows(integerScale).id, '1');
});
test('seven-hour persisted offset is diagnosed and never accepted as the selected instant', () => {
  const shifted = rows({ bookings:[{ ...rows().bookings[0], start_at:date('2026-11-04T23:00:00.000Z'), end_at:date('2026-11-05T00:00:00.000Z') }],
    slots:rows().slots.map(slot => ({ ...slot, start_at:new Date(+slot.start_at - 7*3600000), end_at:new Date(+slot.end_at - 7*3600000) })),
    locks:rows().locks.map(lock => ({ ...lock, start_at:new Date(+lock.start_at - 7*3600000) })) });
  assert.throws(() => assertCreateReconciliationRows(shifted), /BOOKING_INTERVAL_INVALID/);
  const diagnostic = createSlotDiagnostic(shifted);
  assert.equal(diagnostic.timezone_mismatch, 'YES');
  assert.equal(diagnostic.expected_vs_actual, 'MISMATCH_-25200000_MS');
  assert.equal(diagnostic.exact_failed_assertion, 'BOOKING_V3_DEMO_CREATE_RECONCILIATION_BOOKING_INTERVAL_INVALID');
  assert.match(diagnostic.booking_interval_asia_ho_chi_minh, /2026-11-05T06:00:00\+07:00/);
});
test('slot duration, contiguity, ownership and lock mapping remain fail-closed', () => {
  const gap = rows(); gap.slots[1] = { ...gap.slots[1], start_at:date('2026-11-05T06:45:00.000Z') };
  assert.throws(() => assertCreateReconciliationRows(gap), /SLOT_GRANULARITY_INVALID/);
  const wrongBooking = rows(); wrongBooking.slots[0] = { ...wrongBooking.slots[0], booking_id:'2' };
  assert.throws(() => assertCreateReconciliationRows(wrongBooking), /SLOT_BOOKING_INVALID/);
  const wrongLock = rows(); wrongLock.locks[0] = { ...wrongLock.locks[0], booking_slot_id:'2' };
  assert.throws(() => assertCreateReconciliationRows(wrongLock), /LOCKS_INVALID/);
});
test('collector uses repeatable-read read-only and rolls back', async () => {
  const client = clientFor(); const result = await collectCreateReconciliation(client);
  assert.equal(result.booking.id, '1'); assert.equal(client.calls[0], 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.equal(client.calls.at(-1), 'ROLLBACK');
  assert.ok(client.calls.every(value => !/^\s*(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i.test(value)));
});
test('collector rolls back when result is absent or inconsistent', async () => {
  const client = clientFor(rows({ bookings: [] })); await assert.rejects(collectCreateReconciliation(client), /BOOKING_COUNT_INVALID/);
  assert.equal(client.calls.at(-1), 'ROLLBACK');
});
test('diagnostic uses guarded read-only collection and does not write reconciliation evidence', async () => {
  const client = clientFor();
  const result = await diagnoseBookingSlots(env(), { ClientClass:class { constructor() { return client; } },
    readFile:async () => JSON.stringify(checkpoint) });
  assert.equal(result.diagnostic.transaction_read_only, 'on');
  assert.equal(result.diagnostic.booking_id, '1');
  assert.equal(client.calls.at(-1), 'ROLLBACK');
  assert.ok(client.calls.every(value => !/^\s*(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i.test(value)));
});
test('evidence preserves original UUID and records authoritative actual UUID without secrets', () => {
  const state = rows(); const result = { rows: state, booking: state.bookings[0] };
  const evidence = createReconciliationEvidence({ database: 'booking_v3_demo', user: 'booking_v3_demo_runner', databaseOid: '17552', fingerprint: '692edee3a38679452446790d' }, result, checkpoint, '2030-01-01T00:00:00Z');
  assert.equal(evidence.reconciliation_status, 'APPLIED_VERIFIED');
  assert.notEqual(evidence.request.checkpoint_create_request_id, evidence.request.actual_create_request_id);
  assert.equal(evidence.booking.owner_confirmed, false); assert.doesNotMatch(JSON.stringify(evidence), /secret|postgresql:\/\//i);
});
test('post-cancellation evidence is provenance-bound and sanitized',()=>{
  const state=postCancelRows();const evidence=createPostCancellationReconciliationEvidence(
    {database:'booking_v3_demo',user:'booking_v3_demo_runner',databaseOid:'17552',fingerprint:'692edee3a38679452446790d'},
    {rows:state,booking:state.bookings[0]},checkpoint,'2030-01-01T00:00:00.000Z');
  assert.equal(evidence.run_id,checkpoint.run_id);assert.equal(evidence.original_checkpoint_status,'RESULT_UNKNOWN');
  assert.equal(evidence.original_checkpoint_preserved,true);assert.equal(evidence.booking.status,'CANCELLED');
  assert.doesNotMatch(JSON.stringify(evidence),/secret|postgresql:\/\//i);
});
test('verification fails closed on identity mismatch before evidence write', async () => {
  const client = clientFor(rows(), '999'); let written = false;
  await assert.rejects(reconcileBookingCreate(env(), { ClientClass: class { constructor() { return client; } },
    readFile: async () => JSON.stringify(checkpoint), writeEvidence: async () => { written = true; } }), /OID_MISMATCH/);
  assert.equal(written, false);
});
test('verifier has no production fallback or mutation SQL', async () => {
  const source = await readFile(new URL('../scripts/reconcile-booking-v3-demo-create.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /dotenv|process\.env\.DATABASE_URL|process\.env\.DIRECT_URL|config\/env/);
  assert.match(source, /REPEATABLE READ READ ONLY/); assert.match(source, /finally \{ await client\.query\('ROLLBACK'\)/);
  assert.doesNotMatch(source, /client\.query\(\s*['`]\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i);
});
