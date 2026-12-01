import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { EXPECTED_V3_MIGRATIONS } from '../scripts/booking-v3-rehearsal-safety.js';
import { demoTargetFingerprint } from '../scripts/booking-v3-demo-safety.js';
import { BOOKING2_RECONCILIATION_EXPECTED as expected, assertBooking2Checkpoint, assertBooking2Rows,
  assertBooking2PostConfirmRows,collectBooking2Reconciliation, createBooking2ReconciliationEvidence,
  createBooking2PostConfirmEvidence,reconcileBooking2 } from '../scripts/reconcile-booking-v3-demo-booking2.js';

const url = 'postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/booking_v3_demo';
const env = overrides => ({ NODE_ENV:'development', BOOKING_V3_DEMO_DATABASE_URL:url,
  BOOKING_V3_DEMO_EXPECTED_DATABASE_OID:'17552', BOOKING_V3_DEMO_TARGET_FINGERPRINT:demoTargetFingerprint(url), ...overrides });
const date = value => new Date(value);
const checkpoint = { run_id:expected.runId, phase:'SLOT_VERIFIED', actor_user_id:'3',
  database_identity:{database:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d'},
  exact_ids:{facility_id:'1',court_id:'1'},create_request_id:expected.createRequestId,
  selection:{start_at:expected.startAt,end_at:expected.endAt,total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000'},
  operations:{booking_create:{status:'RESULT_UNKNOWN'},owner_confirm:{status:'NOT_STARTED'}} };
const baseRows = overrides => ({
  bookings:[{id:'2',customer_id:'3',court_id:'1',status:'PENDING_CONFIRMATION',booking_flow_version:3,
    booking_flow_variant:'DIRECT_OWNER_CONTACT',create_request_id:expected.createRequestId,start_at:date(expected.startAt),end_at:date(expected.endAt),
    total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',expires_at:null,confirmation_expires_at:null,
    confirmed_at:null,confirmed_by_user_id:null,cancelled_at:null,cancelled_by:null,rejected_at:null}],
  slots:[{id:'3',booking_id:'2',court_id:'1',start_at:date(expected.startAt),end_at:date('2026-11-05T23:30:00.000Z'),slot_amount:'40000.00'},
    {id:'4',booking_id:'2',court_id:'1',start_at:date('2026-11-05T23:30:00.000Z'),end_at:date(expected.endAt),slot_amount:'40000.00'}],
  locks:[{court_id:'1',start_at:date(expected.startAt),booking_slot_id:'3'},
    {court_id:'1',start_at:date('2026-11-05T23:30:00.000Z'),booking_slot_id:'4'}],
  overlappingLocks:[{court_id:'1',start_at:date(expected.startAt),booking_slot_id:'3'},
    {court_id:'1',start_at:date('2026-11-05T23:30:00.000Z'),booking_slot_id:'4'}],
  events:[{id:'3',booking_id:'2',actor_user_id:'3',action:'CUSTOMER_DIRECT_BOOKING_CREATED',previous_status:'PENDING_CONFIRMATION',next_status:'PENDING_CONFIRMATION'}],
  notifications:[{id:'3',booking_id:'2',recipient_id:'3',event_type:'BOOKING_DIRECT_CREATED',event_key:'booking:2:direct-created'}],booking2Refunds:0,
  historicalBooking:{id:'1',customer_id:'3',court_id:'1',status:'CANCELLED',confirmed_at:null,confirmed_by_user_id:null},
  historicalSlots:[{id:'1',booking_id:'1',start_at:date('2026-11-04T23:00:00.000Z'),end_at:date('2026-11-04T23:30:00.000Z')},
    {id:'2',booking_id:'1',start_at:date('2026-11-04T23:30:00.000Z'),end_at:date('2026-11-05T00:00:00.000Z')}],historicalLocks:0,
  historicalEvents:[{id:'1',action:'CUSTOMER_DIRECT_BOOKING_CREATED'},{id:'2',action:'CUSTOMER_DIRECT_BOOKING_CANCELLED'}],
  historicalNotifications:[{id:'1',event_type:'BOOKING_DIRECT_CREATED'},{id:'2',event_type:'BOOKING_DIRECT_CUSTOMER_CANCELLED'}],historicalRefunds:0,
  graph:{bookings:2,slots:4,locks:2,events:3,notifications:3,refunds:0,facilities:1,courts:1,price_rules:1,policies:1},
  resource:{facility_id:'1',owner_id:'3',facility_name:'BOOKING_V3_DEMO_UI_FACILITY',facility_status:'ACTIVE',court_id:'1',court_name:'Sân Demo UI 01',court_status:'ACTIVE',
    price_rule_id:'1',price_start:'06:00:00',price_end:'22:00:00',hourly_rate:'80000',policy_id:'1',cutoff_hours:2},...overrides });
const confirmedRows=overrides=>{const base=baseRows();return baseRows({
  bookings:[{...base.bookings[0],status:'CONFIRMED',confirmed_at:date('2026-11-05T09:00:00.000Z'),confirmed_by_user_id:'3'}],
  events:[...base.events,{id:'4',booking_id:'2',actor_user_id:'3',action:'OWNER_DIRECT_DEPOSIT_CONFIRMED',previous_status:'PENDING_CONFIRMATION',next_status:'CONFIRMED'}],
  notifications:[...base.notifications,{id:'4',booking_id:'2',recipient_id:'3',event_type:'BOOKING_DIRECT_CONFIRMED',event_key:'booking:2:direct-owner-confirm'}],
  graph:{...base.graph,events:4,notifications:4},...overrides});};

function clientFor(state = baseRows(), oid='17552') {
  const calls=[]; return {calls,async connect(){},async end(){},async query(sql){const text=String(sql);calls.push(text);
    if(text.includes('SELECT current_database'))return{rows:[{database_name:'booking_v3_demo',database_user:'booking_v3_demo_runner',schema_name:'public',read_only:'on',server_address:'127.0.0.1/32',server_port:5432,database_oid:oid}]};
    if(text.includes('_prisma_migrations'))return{rows:EXPECTED_V3_MIGRATIONS.map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}))};
    if(text.includes('WHERE create_request_id='))return{rows:state.bookings};
    if(text.includes('FROM public.booking_slots bs'))return{rows:state.slots};
    if(text.includes('booking_slot_id=ANY'))return{rows:state.locks};
    if(text.includes('start_at >= $2'))return{rows:state.overlappingLocks};
    if(text.includes('actor_user_id::text'))return{rows:state.events};
    if(text.includes('recipient_id::text'))return{rows:state.notifications};
    if(text.includes('refunds WHERE booking_id=$1'))return{rows:[{count:state.booking2Refunds}]};
    if(text.includes('FROM public.bookings WHERE id=1'))return{rows:[state.historicalBooking]};
    if(text.includes('booking_slots WHERE booking_id=1'))return{rows:state.historicalSlots};
    if(text.includes('JOIN public.booking_slots s'))return{rows:[{count:state.historicalLocks}]};
    if(text.includes('booking_reconciliation_events WHERE booking_id=1'))return{rows:state.historicalEvents};
    if(text.includes('notifications WHERE booking_id=1'))return{rows:state.historicalNotifications};
    if(text.includes('refunds WHERE booking_id=1'))return{rows:[{count:state.historicalRefunds}]};
    if(text.includes('(SELECT COUNT(*)::int FROM public.bookings)'))return{rows:[state.graph]};
    if(text.includes('FROM public.facilities f'))return{rows:[state.resource]}; return{rows:[]};}};
}

test('exact Booking #2 graph passes and checkpoint provenance is required',()=>{
  assert.equal(assertBooking2Checkpoint(checkpoint),true);assert.equal(assertBooking2Rows(baseRows()).id,'2');
  assert.throws(()=>assertBooking2Checkpoint({...checkpoint,create_request_id:crypto.randomUUID()}),/CHECKPOINT_INVALID/);
  assert.throws(()=>assertBooking2Checkpoint({...checkpoint,exact_ids:{...checkpoint.exact_ids,court_id:'2'}}),/CHECKPOINT_INVALID/);
});
test('UUID, Booking ID, amount and interval mismatches block',()=>{
  assert.throws(()=>assertBooking2Rows(baseRows({bookings:[{...baseRows().bookings[0],create_request_id:crypto.randomUUID()}]})),/IDENTITY_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({bookings:[{...baseRows().bookings[0],id:'9'}]})),/IDENTITY_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({bookings:[{...baseRows().bookings[0],total_amount:'1'}]})),/AMOUNT_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({bookings:[{...baseRows().bookings[0],start_at:date('2026-11-06T00:00:00Z')}]})),/STATE_INVALID/);
});
test('missing or extra slots and locks block',()=>{
  assert.throws(()=>assertBooking2Rows(baseRows({slots:baseRows().slots.slice(0,1)})),/SLOTS_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({slots:[...baseRows().slots,{...baseRows().slots[1],id:'5'}]})),/SLOTS_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({locks:[]})),/LOCKS_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({locks:[...baseRows().locks,{...baseRows().locks[1],booking_slot_id:'5'}]})),/LOCKS_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({overlappingLocks:[...baseRows().overlappingLocks,{...baseRows().locks[1],booking_slot_id:'5'}]})),/OVERLAPPING_LOCK_INVALID/);
});
test('unexpected Owner confirm, cancellation, refund, event or notification block',()=>{
  assert.throws(()=>assertBooking2Rows(baseRows({bookings:[{...baseRows().bookings[0],status:'CONFIRMED',confirmed_at:new Date(),confirmed_by_user_id:'3'}]})),/STATE_INVALID|LIFECYCLE_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({booking2Refunds:1})),/REFUND_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({events:[{...baseRows().events[0],action:'OWNER_DIRECT_DEPOSIT_CONFIRMED'}]})),/EVENT_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({notifications:[]})),/NOTIFICATION_INVALID/);
});
test('historical Booking #1 or resource changes block',()=>{
  assert.throws(()=>assertBooking2Rows(baseRows({historicalBooking:{...baseRows().historicalBooking,status:'CONFIRMED'}})),/BOOKING1_BASELINE_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({historicalLocks:1})),/BOOKING1_BASELINE_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({resource:{...baseRows().resource,court_status:'INACTIVE'}})),/RESOURCE_INVALID/);
  assert.throws(()=>assertBooking2Rows(baseRows({graph:{...baseRows().graph,bookings:3}})),/GRAPH_INVALID/);
});
test('collector is REPEATABLE READ READ ONLY and always rolls back',async()=>{
  const client=clientFor();const result=await collectBooking2Reconciliation(client);assert.equal(result.booking.id,'2');
  assert.equal(client.calls[0],'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(client.calls.at(-1),'ROLLBACK');
  assert.ok(client.calls.every(value=>!/^(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i.test(value.trim())));
  const bad=clientFor(baseRows({bookings:[]}));await assert.rejects(collectBooking2Reconciliation(bad),/COUNT_INVALID/);assert.equal(bad.calls.at(-1),'ROLLBACK');
});
test('reconcile writes sanitized evidence only after authoritative PASS',async()=>{
  const client=clientFor();const writes=[];const result=await reconcileBooking2(env(),{ClientClass:class{constructor(){return client}},
    readFile:async()=>JSON.stringify(checkpoint),writeEvidence:async(path,value)=>writes.push({path,value}),now:()=> '2030-01-01T00:00:00.000Z'});
  assert.equal(result.evidence.reconciliation_status,'APPLIED_VERIFIED');assert.equal(result.evidence.original_checkpoint_status,'RESULT_UNKNOWN');
  assert.deepEqual(result.evidence.exact_ids.booking_slot_ids,['3','4']);assert.equal(writes.length,1);
  assert.doesNotMatch(JSON.stringify(result.evidence),/secret|postgresql:\/\//i);
});
test('wrong identity, connection failure and invalid provenance fail before artifact write',async()=>{
  let written=false;const wrong=clientFor(baseRows(),'999');
  await assert.rejects(reconcileBooking2(env(),{ClientClass:class{constructor(){return wrong}},readFile:async()=>JSON.stringify(checkpoint),writeEvidence:async()=>{written=true}}),/OID_MISMATCH/);
  assert.equal(written,false);
  await assert.rejects(reconcileBooking2(env(),{ClientClass:class{async connect(){throw new Error('CONNECTION_FAILED')}async end(){}},readFile:async()=>JSON.stringify(checkpoint)}),/CONNECTION_FAILED/);
  await assert.rejects(reconcileBooking2(env(),{ClientClass:class{constructor(){return clientFor()}},readFile:async()=>JSON.stringify({...checkpoint,run_id:'wrong'}),writeEvidence:async()=>{written=true}}),/CHECKPOINT_INVALID/);
  assert.equal(written,false);
});
test('source has no production fallback or mutation SQL',async()=>{
  const source=await readFile(new URL('../scripts/reconcile-booking-v3-demo-booking2.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/dotenv|process\.env\.DATABASE_URL|process\.env\.DIRECT_URL|sanCauLong|booking_v3_rehearsal/);
  assert.match(source,/REPEATABLE READ READ ONLY/);assert.match(source,/finally \{ await client\.query\('ROLLBACK'\)/);
  assert.doesNotMatch(source,/client\.query\(\s*['`]\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i);
});
test('post-confirm graph requires exact confirmer, preserved locks, audit and notification',()=>{
  assert.equal(assertBooking2PostConfirmRows(confirmedRows()).id,'2');
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({bookings:[{...confirmedRows().bookings[0],confirmed_by_user_id:'1'}]})),/STATE_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({locks:confirmedRows().locks.slice(0,1)})),/LOCKS_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({overlappingLocks:[
    {...confirmedRows().overlappingLocks[0],booking_slot_id:'4'},confirmedRows().overlappingLocks[1]]})),/LOCKS_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({slots:confirmedRows().slots.slice(0,1)})),/SLOTS_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({events:confirmedRows().events.slice(0,1)})),/EVENTS_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({notifications:[...confirmedRows().notifications,{...confirmedRows().notifications[1],id:'5'}]})),/NOTIFICATIONS_INVALID/);
});
test('post-confirm graph blocks historical drift, refunds, duplicate booking and resource changes',()=>{
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({historicalBooking:{...confirmedRows().historicalBooking,status:'CONFIRMED'}})),/BASELINE_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({historicalSlots:[
    {...confirmedRows().historicalSlots[0],start_at:new Date('2026-11-04T23:30:00.000Z')},confirmedRows().historicalSlots[1]]})),/BASELINE_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({historicalEvents:confirmedRows().historicalEvents.slice(0,1)})),/BASELINE_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({historicalNotifications:[
    {...confirmedRows().historicalNotifications[0],event_type:'BOOKING_DIRECT_CONFIRMED'},confirmedRows().historicalNotifications[1]]})),/BASELINE_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({booking2Refunds:1})),/REFUND_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({graph:{...confirmedRows().graph,bookings:3}})),/GRAPH_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({resource:{...confirmedRows().resource,facility_status:'SUSPENDED'}})),/RESOURCE_INVALID/);
  assert.throws(()=>assertBooking2PostConfirmRows(confirmedRows({bookings:[{...confirmedRows().bookings[0],id:'3'}]})),/IDENTITY_INVALID/);
});
test('post-confirm collector stays read-only and writes sanitized DEMO_ONLY evidence',async()=>{
  const state=confirmedRows(),client=clientFor(state),writes=[];
  const result=await reconcileBooking2(env(),{postConfirm:true,ClientClass:class{constructor(){return client}},readFile:async()=>JSON.stringify(checkpoint),
    writeEvidence:async(path,value)=>writes.push({path,value}),now:()=> '2030-01-01T00:00:00.000Z'});
  assert.equal(result.evidence.operation,'owner_confirm');assert.equal(result.evidence.booking.status,'CONFIRMED');
  assert.deepEqual(result.evidence.simulated_deposit,{scope:'DEMO_ONLY',real_transfer:false,declaration_verified:true});
  assert.equal(result.evidence.graph.refunds,0);assert.equal(writes.length,1);assert.equal(client.calls.at(-1),'ROLLBACK');
  assert.doesNotMatch(JSON.stringify(result.evidence),/secret|postgresql:\/\//i);
});
