import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { EXPECTED_V3_MIGRATIONS } from '../scripts/booking-v3-rehearsal-safety.js';
import { demoTargetFingerprint } from '../scripts/booking-v3-demo-safety.js';
import { BOOKING_READINESS_EXPECTED,assertBookingReadinessRows,assertBookingReadinessSource,
  assertNoUnreconciledBookingArtifacts,bookingReadinessEvidence,collectBookingReadinessRows,verifyBookingReadiness } from '../scripts/verify-booking-v3-demo-booking-readiness.js';

const url='postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/booking_v3_demo';
const env=overrides=>({NODE_ENV:'development',BOOKING_V3_DEMO_DATABASE_URL:url,
  BOOKING_V3_DEMO_EXPECTED_DATABASE_OID:'17552',BOOKING_V3_DEMO_TARGET_FINGERPRINT:demoTargetFingerprint(url),...overrides});
const checkpoint={run_id:BOOKING_READINESS_EXPECTED.sourceRunId,phase:'COMPLETE',database_identity:{database:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d'},owner_user_id:'3',exact_ids:{facility_id:'1',court_id:'1'},operations:{facility_create:{status:'VERIFIED'},court_create:{status:'VERIFIED'},contact_save:{status:'VERIFIED'},pricing_save:{status:'VERIFIED'},policy_save:{status:'VERIFIED'},facility_submit:{status:'VERIFIED'},facility_approve:{status:'VERIFIED'}}};
const sourceResult={run_id:BOOKING_READINESS_EXPECTED.sourceRunId,result:'PASS'};
const validRows=overrides=>({sessionTimezone:'UTC',user:{id:'3',role:'CUSTOMER',status:'ACTIVE'},ownerRequest:{id:'1',user_id:'3',status:'APPROVED',reviewed_by:'1',reviewed_at:new Date()},ownerProfile:{user_id:'3',approved_request_id:'1'},facility:{id:'1',owner_id:'3',name:'BOOKING_V3_DEMO_UI_FACILITY',status:'ACTIVE',phone:'0900000036',zalo_contact:'0900000036',description:'DỮ LIỆU MÔ PHỎNG',opening_time:'06:00',closing_time:'22:00',submitted_at:new Date(),reviewed_by:'1',reviewed_at:new Date(),rejection_reason:null,suspended_at:null,suspension_reason:null},court:{id:'1',facility_id:'1',name:'Sân Demo UI 01',status:'ACTIVE'},priceRule:{id:'1',facility_id:'1',start_time:'06:00',end_time:'22:00',hourly_rate:'80000'},policy:{id:'1',facility_id:'1',cutoff_hours:2},priceRuleCount:1,policyCount:1,
  historicalBooking:{id:'1',customer_id:'3',court_id:'1',status:'CANCELLED',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',confirmed_at:null,confirmed_by_user_id:null,cancelled_at:new Date(),cancelled_by:'CUSTOMER'},
  historicalSlots:[{id:'1',booking_id:'1'},{id:'2',booking_id:'1'}],historicalLocks:[],
  historicalEvents:[{id:'1',action:'CUSTOMER_DIRECT_BOOKING_CREATED',previous_status:'PENDING_CONFIRMATION',next_status:'PENDING_CONFIRMATION'},{id:'2',action:'CUSTOMER_DIRECT_BOOKING_CANCELLED',previous_status:'PENDING_CONFIRMATION',next_status:'CANCELLED'}],
  historicalNotifications:[{id:'1',event_type:'BOOKING_DIRECT_CREATED'},{id:'2',event_type:'BOOKING_DIRECT_CUSTOMER_CANCELLED'}],historicalRefunds:[],
  graph:{bookings:1,booking_slots:2,court_slot_locks:0,reconciliation_events:2,notifications:2,refunds:0,pending_for_user:0,create_request_ids:1},...overrides});

function clientFor(state=validRows(),oid='17552'){
  const calls=[];return{calls,async connect(){},async end(){},async query(sql){const text=String(sql);calls.push(text);
    if(text.includes('SELECT current_database'))return{rows:[{database_name:'booking_v3_demo',database_user:'booking_v3_demo_runner',schema_name:'public',read_only:'on',server_address:'127.0.0.1/32',server_port:5432,database_oid:oid}]};
    if(text.includes('_prisma_migrations'))return{rows:EXPECTED_V3_MIGRATIONS.map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}))};
    if(text.includes("current_setting('TimeZone')"))return{rows:[{session_timezone:state.sessionTimezone}]};
    if(text.includes('FROM public.users'))return{rows:state.user?[state.user]:[]};
    if(text.includes('FROM public.owner_requests'))return{rows:state.ownerRequest?[state.ownerRequest]:[]};
    if(text.includes('FROM public.owner_profiles'))return{rows:state.ownerProfile?[state.ownerProfile]:[]};
    if(text.includes('FROM public.facilities'))return{rows:state.facility?[state.facility]:[]};
    if(text.includes('FROM public.courts'))return{rows:state.court?[state.court]:[]};
    if(text.includes('count(*)::int AS count FROM public.price_rules'))return{rows:[{count:state.priceRuleCount}]};
    if(text.includes('count(*)::int AS count FROM public.cancellation_policies'))return{rows:[{count:state.policyCount}]};
    if(text.includes('FROM public.price_rules WHERE id'))return{rows:state.priceRule?[state.priceRule]:[]};
    if(text.includes('FROM public.cancellation_policies WHERE id'))return{rows:state.policy?[state.policy]:[]};
    if(text.includes('FROM public.bookings WHERE id=$1'))return{rows:state.historicalBooking?[state.historicalBooking]:[]};
    if(text.includes('FROM public.booking_slots WHERE booking_id=$1'))return{rows:state.historicalSlots};
    if(text.includes('FROM public.court_slot_locks l'))return{rows:state.historicalLocks};
    if(text.includes('FROM public.booking_reconciliation_events WHERE booking_id=$1'))return{rows:state.historicalEvents};
    if(text.includes('FROM public.notifications WHERE booking_id=$1'))return{rows:state.historicalNotifications};
    if(text.includes('FROM public.refunds WHERE booking_id=$1'))return{rows:state.historicalRefunds};
    if(text.includes('(SELECT count(*)::int FROM public.bookings)'))return{rows:[state.graph]};
    return{rows:[]};}};
}
const readSource=async path=>JSON.stringify(path.endsWith('checkpoint.json')?checkpoint:sourceResult);

test('source provenance requires completed exact facility evidence',()=>{assert.equal(assertBookingReadinessSource(checkpoint,sourceResult),true);assert.throws(()=>assertBookingReadinessSource({...checkpoint,phase:'PENDING'},sourceResult),/SOURCE_INVALID/);assert.throws(()=>assertBookingReadinessSource({...checkpoint,database_identity:{...checkpoint.database_identity,fingerprint:'bad'}},sourceResult),/SOURCE_INVALID/)});
test('exact rows require UTC, active resources and the verified cancelled baseline',()=>{assert.equal(assertBookingReadinessRows(validRows()),true);assert.throws(()=>assertBookingReadinessRows(validRows({sessionTimezone:'Asia/Ho_Chi_Minh'})),/TIMEZONE_INVALID/);assert.throws(()=>assertBookingReadinessRows(validRows({user:{id:'3',role:'ADMIN',status:'ACTIVE'}})),/USER_INVALID/);assert.throws(()=>assertBookingReadinessRows(validRows({facility:{...validRows().facility,status:'DRAFT'}})),/FACILITY_INVALID/);assert.throws(()=>assertBookingReadinessRows(validRows({historicalBooking:{...validRows().historicalBooking,status:'PENDING_CONFIRMATION'}})),/HISTORICAL_BOOKING_INVALID/);assert.throws(()=>assertBookingReadinessRows(validRows({historicalSlots:[{id:'1',booking_id:'1'}]})),/HISTORICAL_SLOTS_INVALID/);assert.throws(()=>assertBookingReadinessRows(validRows({historicalLocks:[{booking_slot_id:'1'}]})),/HISTORICAL_LOCKS_INVALID/);assert.throws(()=>assertBookingReadinessRows(validRows({historicalRefunds:[{id:'1'}]})),/HISTORICAL_REFUND_INVALID/);assert.throws(()=>assertBookingReadinessRows(validRows({graph:{...validRows().graph,bookings:2}})),/GRAPH_UNEXPECTED/)});
test('collector is repeatable-read read-only and always rolls back',async()=>{const client=clientFor();const result=await collectBookingReadinessRows(client);assert.equal(result.migrationCount,7);assert.equal(client.calls[0],'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(client.calls.at(-1),'ROLLBACK');assert.ok(client.calls.some(value=>value.includes('statement_timeout')));assert.ok(client.calls.some(value=>value.includes('lock_timeout')));assert.ok(client.calls.every(value=>!/^\s*(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i.test(value)))});
test('collector rolls back on unexpected graph',async()=>{const client=clientFor(validRows({graph:{...validRows().graph,bookings:2}}));await assert.rejects(collectBookingReadinessRows(client),/GRAPH_UNEXPECTED/);assert.equal(client.calls.at(-1),'ROLLBACK')});
test('verification fails closed for identity mismatch and writes only sanitized evidence',async()=>{const bad=clientFor(validRows(),'999');await assert.rejects(verifyBookingReadiness(env(),{ClientClass:class{constructor(){return bad}},readFile:readSource,bookingArtifacts:[],writeEvidence:async()=>{throw new Error('SHOULD_NOT_WRITE')}}),/OID_MISMATCH/);const client=clientFor(),writes=[];const result=await verifyBookingReadiness(env(),{ClientClass:class{constructor(){return client}},readFile:readSource,bookingArtifacts:[],writeEvidence:async(path,value)=>writes.push({path,value}),now:()=> '2030-01-01T00:00:00.000Z'});assert.equal(result.evidence.verification_status,'PASS');assert.equal(writes.length,1);const serialized=JSON.stringify(writes[0]);assert.doesNotMatch(serialized,/secret|postgresql:\/\//i);assert.deepEqual(result.evidence.historical_baseline.booking_slot_ids,['1','2']);assert.equal(result.evidence.historical_baseline.active_locks,0);assert.deepEqual(result.evidence.booking_graph,validRows().graph)});
test('missing config and production or rehearsal targets are rejected',async()=>{await assert.rejects(verifyBookingReadiness({},{}),/MISSING_REQUIRED_CONFIG/);await assert.rejects(verifyBookingReadiness(env({BOOKING_V3_DEMO_DATABASE_URL:'postgresql://booking_v3_demo_runner:secret@host.example:5432/sanCauLong'}),{}),/TARGET_INVALID/)});
test('unreconciled booking mutation requires provenance-bound read-only evidence before database construction',async()=>{
  const unresolvedCheckpoint={run_id:'booking_v3_demo_exact',database_identity:{database:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d'},operations:{booking_create:{status:'RESULT_UNKNOWN'}}};
  const reconciliation={run_id:'booking_v3_demo_exact',operation:'booking_create',reconciliation_status:'APPLIED_VERIFIED',
    original_checkpoint_status:'RESULT_UNKNOWN',original_checkpoint_preserved:true,
    database_identity:{database:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d'},
    transaction:'REPEATABLE READ READ ONLY / ROLLBACK',database_writes:'NONE'};
  assert.throws(()=>assertNoUnreconciledBookingArtifacts([{checkpoint:unresolvedCheckpoint,reconciliation:null}]),/UNRECONCILED_MUTATION/);
  assert.equal(assertNoUnreconciledBookingArtifacts([{checkpoint:unresolvedCheckpoint,reconciliation}]),true);
  assert.throws(()=>assertNoUnreconciledBookingArtifacts([{checkpoint:unresolvedCheckpoint,reconciliation:{...reconciliation,run_id:'wrong'}}]),/UNRECONCILED_MUTATION/);
  assert.throws(()=>assertNoUnreconciledBookingArtifacts([{checkpoint:unresolvedCheckpoint,reconciliation:{reconciliation_status:'APPLIED_VERIFIED'}}]),/UNRECONCILED_MUTATION/);
  assert.throws(()=>assertNoUnreconciledBookingArtifacts([{checkpoint:{...unresolvedCheckpoint,operations:{owner_confirm:{status:'RESULT_UNKNOWN'}}},reconciliation}]),/UNRECONCILED_MUTATION/);
  let constructed=false;await assert.rejects(verifyBookingReadiness(env(),{readFile:readSource,bookingArtifacts:[{checkpoint:{operations:{owner_confirm:{status:'RESULT_UNKNOWN'}}}}],ClientClass:class{constructor(){constructed=true}}}),/UNRECONCILED_MUTATION/);assert.equal(constructed,false)
});
test('evidence contract contains exact source and no secrets',()=>{const identity={database:'booking_v3_demo',user:'booking_v3_demo_runner',databaseOid:'17552',fingerprint:'692edee3a38679452446790d'};const value=bookingReadinessEvidence(identity,validRows(),'2030-01-01T00:00:00.000Z');assert.equal(value.source_run_id,BOOKING_READINESS_EXPECTED.sourceRunId);assert.equal(value.resources.contact.demo_only,true);assert.equal(value.transaction,'REPEATABLE READ READ ONLY / ROLLBACK');assert.doesNotMatch(JSON.stringify(value),/password|database_url|token|hash/i)});
test('verifier source has no production fallback or mutation SQL',async()=>{const source=await readFile(new URL('../scripts/verify-booking-v3-demo-booking-readiness.js',import.meta.url),'utf8');assert.doesNotMatch(source,/dotenv|process\.env\.DATABASE_URL|process\.env\.DIRECT_URL|config\/env/);assert.match(source,/REPEATABLE READ READ ONLY/);assert.match(source,/finally\{await client\.query\('ROLLBACK'\)/);assert.doesNotMatch(source,/client\.query\(\s*['`]\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i)});
