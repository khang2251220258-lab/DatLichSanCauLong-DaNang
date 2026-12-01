import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assertAvailability, assertAvailabilityHttp, assertBooking3Snapshot, assertTrustedProvenance, verifyBooking3,
} from '../scripts/verify-booking-v3-demo-booking3.js';
import { demoTarget } from '../scripts/booking-v3-demo-safety.js';

const env = Object.freeze({
  NODE_ENV: 'development',
  BOOKING_V3_DEMO_DATABASE_URL: 'postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/booking_v3_demo',
  BOOKING_V3_DEMO_EXPECTED_DATABASE_OID: '17552',
  BOOKING_V3_DEMO_TARGET_FINGERPRINT: '692edee3a38679452446790d',
});
const target = demoTarget(env);
const baseline = {
  operation:'owner_confirm',verification_status:'PASS',database_identity:{database:'booking_v3_demo',database_user:'booking_v3_demo_runner',oid:'17552',fingerprint:target.fingerprint},
  booking:{id:'2',status:'CONFIRMED',confirmed_by_user_id:'3'},exact_ids:{booking_slot_ids:['3','4'],reconciliation_event_ids:['3','4'],notification_ids:['3','4']},
  historical_baseline:{booking_id:'1',status:'CANCELLED',booking_slot_ids:['1','2'],active_locks:0},
  graph:{bookings:2,slots:4,locks:2,events:4,notifications:4,refunds:0},transaction:'REPEATABLE READ READ ONLY / ROLLBACK',database_writes:'NONE',
};
const emptyCreated = Object.fromEntries(['users','owner_requests','owner_profiles','facilities','courts','price_rules','cancellation_policies','payment_proofs','refunds'].map(key=>[key,[]]));
const manifest = {type:'BOOKING_V3_DEMO_MANUAL_SESSION',database_identity:{host:'127.0.0.1',port:5432,database:'booking_v3_demo',user:'booking_v3_demo_runner',oid:'17552',fingerprint:target.fingerprint},
  status:{preflight:'PASS',lock:'PASS',runtime:'RUNNING'},failures:[],baseline_records:{bookings:['1','2'],booking_slots:['1','2','3','4']},
  created_records:{...emptyCreated,bookings:['3'],booking_slots:['5','6'],booking_reconciliation_events:['5'],notifications:['5'],court_slot_locks:['16:2026-11-08 11:00:00+00','16:2026-11-08 11:30:00+00']}};
const at = value => new Date(value);
const goodRows = () => ({
  booking:{id:'3',customer_id:'3',facility_id:'6',court_id:'16',owner_id:'3',status:'PENDING_CONFIRMATION',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',create_request_id:'11111111-1111-4111-8111-111111111111',start_at:at('2026-11-08T11:00:00Z'),end_at:at('2026-11-08T12:00:00Z'),expires_at:null,confirmation_expires_at:null,total_amount:'60000',deposit_amount:'18000',remaining_amount:'42000',facility_phone_snapshot:'0888888888',facility_zalo_snapshot:'0888888888',confirmed_at:null,confirmed_by_user_id:null,cancelled_at:null,rejected_at:null,transfer_claimed_at:null,payment_proofs:0,refunds:0},
  slots:[{id:'5',booking_id:'3',start_at:at('2026-11-08T11:00:00Z'),end_at:at('2026-11-08T11:30:00Z'),hourly_rate_snapshot:'60000',slot_amount:'30000.00'},{id:'6',booking_id:'3',start_at:at('2026-11-08T11:30:00Z'),end_at:at('2026-11-08T12:00:00Z'),hourly_rate_snapshot:'60000',slot_amount:'30000.00'}],
  locks:[{court_id:'16',start_at:at('2026-11-08T11:00:00Z'),booking_slot_id:'5',booking_id:'3'},{court_id:'16',start_at:at('2026-11-08T11:30:00Z'),booking_slot_id:'6',booking_id:'3'}],
  overlaps:[{court_id:'16',start_at:at('2026-11-08T11:00:00Z'),booking_slot_id:'5',booking_id:'3'},{court_id:'16',start_at:at('2026-11-08T11:30:00Z'),booking_slot_id:'6',booking_id:'3'}],
  events:[{id:'5',booking_id:'3',actor_user_id:'3',action:'CUSTOMER_DIRECT_BOOKING_CREATED',previous_status:'PENDING_CONFIRMATION',next_status:'PENDING_CONFIRMATION'}],
  notifications:[{id:'5',recipient_id:'3',booking_id:'3',facility_id:'6',event_type:'BOOKING_DIRECT_CREATED'}],
  historical:[{id:'1',customer_id:'3',court_id:'1',status:'CANCELLED',confirmed_by_user_id:null,slot_ids:'1,2',active_locks:0,refunds:0},{id:'2',customer_id:'3',court_id:'1',status:'CONFIRMED',confirmed_by_user_id:'3',slot_ids:'3,4',active_locks:2,refunds:0}],
  historicalEvents:[{id:'1',booking_id:'1'},{id:'2',booking_id:'1'},{id:'3',booking_id:'2'},{id:'4',booking_id:'2'}],
  historicalNotifications:[{id:'1',booking_id:'1'},{id:'2',booking_id:'1'},{id:'3',booking_id:'2'},{id:'4',booking_id:'2'}],
  resources:[{kind:'FACILITY',id:'1',owner_id:'3',parent_id:null,status:'ACTIVE',role:null,has_owner_profile:false},{kind:'COURT',id:'1',owner_id:null,parent_id:'1',status:'ACTIVE',role:null,has_owner_profile:false},{kind:'FACILITY',id:'6',owner_id:'3',parent_id:null,status:'ACTIVE',role:null,has_owner_profile:false},{kind:'COURT',id:'16',owner_id:null,parent_id:'6',status:'ACTIVE',role:null,has_owner_profile:false},{kind:'OWNER',id:'3',owner_id:null,parent_id:null,status:'ACTIVE',role:'CUSTOMER',has_owner_profile:true}],
  graph:{bookings:3,slots:6,locks:4,events:5,notifications:5,refunds:0},
});
const availability = {data:{court_id:'16',date:'2026-11-08',timezone:'Asia/Ho_Chi_Minh',slots:[
  {start_at:'2026-11-08T11:00:00Z',end_at:'2026-11-08T11:30:00Z',state:'HELD',slot_amount:'30000'},
  {start_at:'2026-11-08T11:30:00Z',end_at:'2026-11-08T12:00:00Z',state:'HELD',slot_amount:'30000'},
]}};

function MockClient() {
  const rows=goodRows(); this.statements=[]; this.connect=async()=>{}; this.end=async()=>{};
  this.query=async(sql)=>{const text=String(sql).replace(/\s+/g,' ').trim();this.statements.push(text);
    if(text.startsWith('BEGIN')||text.startsWith('SET LOCAL')||text==='ROLLBACK')return{rows:[]};
    if(text.includes('FROM public._prisma_migrations'))return{rows:['20260922000000_init','20261015000000_booking_v2_foundation','20261017000000_recurring_booking_foundation','20261027000000_booking_v3_reconciliation','20261028000000_booking_v3_vietqr_notification','20261029000000_booking_v3_notification_events','20261030000000_booking_v3_direct_contact'].map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}))};
    if(text.includes('current_database()'))return{rows:[{database_name:'booking_v3_demo',database_user:'booking_v3_demo_runner',schema_name:'public',read_only:'on',timezone:'UTC',server_address:'127.0.0.1',server_port:5432,database_oid:'17552',today_local:'2026-11-07'}]};
    if(text.includes('FROM bookings b JOIN courts')&&text.includes('WHERE b.id=3'))return{rows:[rows.booking]};
    if(text.includes('FROM booking_slots WHERE booking_id=3'))return{rows:rows.slots};
    if(text.includes('WHERE s.booking_id=3'))return{rows:rows.locks};
    if(text.includes('l.court_id=16'))return{rows:rows.overlaps};
    if(text.includes('FROM booking_reconciliation_events WHERE booking_id=3'))return{rows:rows.events};
    if(text.includes('FROM notifications WHERE booking_id=3'))return{rows:rows.notifications};
    if(text.includes('FROM bookings b WHERE b.id IN (1,2)'))return{rows:rows.historical};
    if(text.includes('FROM booking_reconciliation_events')&&text.includes('id IN (1,2,3,4)'))return{rows:rows.historicalEvents};
    if(text.includes('FROM notifications')&&text.includes('id IN (1,2,3,4)'))return{rows:rows.historicalNotifications};
    if(text.includes("SELECT 'FACILITY'"))return{rows:rows.resources};
    if(text.includes('(SELECT count(*)::int FROM bookings)'))return{rows:[rows.graph]};
    throw new Error(`UNEXPECTED_QUERY:${text}`);};
}

test('trusted provenance requires exact pre-Booking #3 baseline and exact launcher delta',()=>{
  assert.equal(assertTrustedProvenance(baseline,manifest,target),true);
  assert.throws(()=>assertTrustedProvenance({...baseline,verification_status:'FAIL'},manifest,target),/TRUSTED_BASELINE_INVALID/);
  assert.throws(()=>assertTrustedProvenance(baseline,{...manifest,created_records:{...manifest.created_records,bookings:['3','4']}},target),/SOURCE_MANIFEST_INVALID/);
});
test('exact Booking #3, slots, locks, history and resources pass',()=>assert.equal(assertBooking3Snapshot(goodRows()),true));
test('missing Booking #3 and wrong customer/facility/court/status/time/money fail closed',()=>{
  assert.throws(()=>assertBooking3Snapshot({...goodRows(),booking:null}),/BOOKING3_ROW_INVALID/);
  for(const change of [{customer_id:'4'},{facility_id:'5'},{court_id:'17'},{status:'CONFIRMED'},{start_at:at('2026-11-08T12:00:00Z')},{total_amount:'1'}]){
    const rows=goodRows();rows.booking={...rows.booking,...change};assert.throws(()=>assertBooking3Snapshot(rows),/BOOKING3_ROW_INVALID/);
  }
});
test('missing or extra slots fail closed',()=>{
  for(const slots of [goodRows().slots.slice(0,1),[...goodRows().slots,{...goodRows().slots[1],id:'7'}]]){const rows=goodRows();rows.slots=slots;assert.throws(()=>assertBooking3Snapshot(rows));}
});
test('missing, extra or overlapping foreign locks fail closed',()=>{
  let rows=goodRows();rows.locks=rows.locks.slice(0,1);assert.throws(()=>assertBooking3Snapshot(rows),/LOCKS_INVALID/);
  rows=goodRows();rows.overlaps=[...rows.overlaps,{court_id:'16',start_at:at('2026-11-08T11:15:00Z'),booking_slot_id:'99',booking_id:'9'}];assert.throws(()=>assertBooking3Snapshot(rows),/OVERLAP_INVALID/);
});
test('historical graph drift and missing trusted baseline block',()=>{
  const rows=goodRows();rows.historical[0]={...rows.historical[0],status:'CONFIRMED'};assert.throws(()=>assertBooking3Snapshot(rows),/HISTORICAL_GRAPH_DRIFT/);
  const relationDrift=goodRows();relationDrift.historicalEvents[1]={id:'2',booking_id:'2'};
  assert.throws(()=>assertBooking3Snapshot(relationDrift),/HISTORICAL_RELATION_DRIFT/);
  assert.throws(()=>assertTrustedProvenance(null,manifest,target),/TRUSTED_BASELINE_INVALID/);
});
test('availability requires exactly the two expected HELD slots',()=>{
  assert.equal(assertAvailability(availability),true);
  assert.equal(assertAvailabilityHttp({ok:true,status:200},availability,'2026-11-07'),'HELD_VERIFIED');
  assert.throws(()=>assertAvailability({data:{...availability.data,slots:[]}}),/HELD_INVALID/);
});
test('historical Booking date requires the public API to reject the past date explicitly',()=>{
  const rejected={error:{code:'INVALID_DATE'}};
  assert.equal(assertAvailabilityHttp({ok:false,status:422},rejected,'2026-11-10'),'PAST_DATE_REJECTION_VERIFIED');
  assert.throws(()=>assertAvailabilityHttp({ok:false,status:500},{error:{code:'INTERNAL_ERROR'}},'2026-11-10'),/PAST_DATE_REJECTION_INVALID/);
});
test('live verifier is read only, explicitly rolls back and does not request launcher advisory lock',async()=>{
  let instance; class ClientClass extends MockClient{constructor(){super();instance=this;}}
  const result=await verifyBooking3({env,ClientClass,readJson:path=>path.endsWith('post_confirm.json')?baseline:manifest,
    fetchImpl:async()=>({ok:true,json:async()=>availability})});
  assert.equal(result.status,'PASS');assert.equal(result.database_writes,'NONE');
  assert.match(instance.statements[0],/REPEATABLE READ READ ONLY/);assert.equal(instance.statements.at(-1),'ROLLBACK');
  const source=readFileSync(new URL('../scripts/verify-booking-v3-demo-booking3.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/pg_advisory|\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i);
});
test('identity mismatch rolls back and rollback failure is never hidden',async()=>{
  let instance; class BadIdentity extends MockClient{constructor(){super();instance=this;const query=this.query;this.query=async(sql,...args)=>String(sql).includes('current_database()')?{rows:[{database_name:'wrong'}]}:query(sql,...args);}}
  await assert.rejects(verifyBooking3({env,ClientClass:BadIdentity,readJson:path=>path.endsWith('post_confirm.json')?baseline:manifest,fetchImpl:async()=>({ok:true,json:async()=>availability})}),/IDENTITY_MISMATCH/);
  assert.equal(instance.statements.at(-1),'ROLLBACK');
  class BadRollback extends MockClient{constructor(){super();const query=this.query;this.query=async(sql,...args)=>String(sql)==='ROLLBACK'?Promise.reject(new Error('lost')):query(sql,...args);}}
  await assert.rejects(verifyBooking3({env,ClientClass:BadRollback,readJson:path=>path.endsWith('post_confirm.json')?baseline:manifest,fetchImpl:async()=>({ok:true,json:async()=>availability})}),/ROLLBACK_FAILED/);
});
test('live verifier accepts the authoritative past-date Availability contract after exact DB verification',async()=>{
  class HistoricalClient extends MockClient{constructor(){super();const query=this.query;this.query=async(sql,...args)=>{
    const result=await query(sql,...args);if(String(sql).includes('current_database()'))result.rows[0].today_local='2026-11-10';return result;
  };}}
  const result=await verifyBooking3({env,ClientClass:HistoricalClient,readJson:path=>path.endsWith('post_confirm.json')?baseline:manifest,
    fetchImpl:async()=>({ok:false,status:422,json:async()=>({error:{code:'INVALID_DATE'}})})});
  assert.equal(result.public_availability,'PAST_DATE_REJECTION_VERIFIED');
});
