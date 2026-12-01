import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { EXPECTED_V3_MIGRATIONS } from '../scripts/booking-v3-rehearsal-safety.js';
import { demoTargetFingerprint } from '../scripts/booking-v3-demo-safety.js';
import {
  CONTINUATION_EXPECTED, assertContinuationArtifacts, assertContinuationRows,
  collectContinuationRows, verifyDemoFacilityContinuation,
} from '../scripts/verify-booking-v3-demo-facility-continuation.js';

const url = 'postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/booking_v3_demo';
const env = overrides => ({
  NODE_ENV: 'development',
  BOOKING_V3_DEMO_DATABASE_URL: url,
  BOOKING_V3_DEMO_EXPECTED_DATABASE_OID: '17552',
  BOOKING_V3_DEMO_TARGET_FINGERPRINT: demoTargetFingerprint(url),
  ...overrides,
});

const rows = overrides => ({
  ownerRequest: { id:'1', user_id:'3', status:'APPROVED', reviewed_by:'1', reviewed_at:new Date(), rejection_reason:null },
  ownerProfile: { user_id:'3', approved_request_id:'1' },
  facility: { id:'1', owner_id:'3', name:'BOOKING_V3_DEMO_UI_FACILITY', phone:'0900000036',
    zalo_contact:null, status:'DRAFT', submitted_at:null, reviewed_by:null, reviewed_at:null,
    rejection_reason:null, suspended_at:null, suspension_reason:null },
  court: { id:'1', facility_id:'1', name:'Sân Demo UI 01', status:'ACTIVE' },
  priceRuleCount: 0,
  policyCount: 0,
  ...overrides,
});

const checkpoint = {
  run_id:CONTINUATION_EXPECTED.sourceRunId,
  database_identity:{database:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d'},
  owner_user_id:'3',owner_request_id:'1',exact_ids:{facility_id:'1',court_id:'1'},
  operations:{facility_create:{status:'VERIFIED'},court_create:{status:'VERIFIED'},contact_save:{status:'RESULT_UNKNOWN'},
    pricing_save:{status:'NOT_STARTED'},policy_save:{status:'NOT_STARTED'},facility_submit:{status:'NOT_STARTED'},facility_approve:{status:'NOT_STARTED'}},
};
const reconciliation = {run_id:CONTINUATION_EXPECTED.sourceRunId,reconciliation_status:'NOT_APPLIED_VERIFIED',
  original_checkpoint_status:'RESULT_UNKNOWN',original_checkpoint_preserved:true,
  authoritative_evidence:{contact_put_sent:false,facility_id:'1',court_id:'1'},database_writes_performed_by_reconciliation:false};

function clientFor(state = rows(), identityOid = '17552') {
  const calls=[];
  return {calls,async connect(){},async end(){},async query(sql) {
    calls.push(String(sql));
    if (String(sql).includes('SELECT current_database')) return {rows:[{database_name:'booking_v3_demo',database_user:'booking_v3_demo_runner',
      schema_name:'public',read_only:'on',server_address:'127.0.0.1/32',server_port:5432,database_oid:identityOid}]};
    if (String(sql).includes('_prisma_migrations')) return {rows:EXPECTED_V3_MIGRATIONS.map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}))};
    if (String(sql).includes('FROM public.owner_requests')) return {rows:state.ownerRequest?[state.ownerRequest]:[]};
    if (String(sql).includes('FROM public.owner_profiles')) return {rows:state.ownerProfile?[state.ownerProfile]:[]};
    if (String(sql).includes('FROM public.facilities')) return {rows:state.facility?[state.facility]:[]};
    if (String(sql).includes('FROM public.courts')) return {rows:state.court?[state.court]:[]};
    if (String(sql).includes('FROM public.price_rules')) return {rows:[{count:state.priceRuleCount}]};
    if (String(sql).includes('FROM public.cancellation_policies')) return {rows:[{count:state.policyCount}]};
    return {rows:[]};
  }};
}

test('exact artifacts and exact current rows pass', () => {
  assert.equal(assertContinuationArtifacts(checkpoint,reconciliation),true);
  assert.equal(assertContinuationRows(rows()),true);
});

test('missing row, wrong ownership, status, contact and configuration fail closed', async t => {
  const cases=[
    ['request missing',rows({ownerRequest:null}),/OWNER_REQUEST_MISMATCH/],
    ['request status',rows({ownerRequest:{...rows().ownerRequest,status:'PENDING'}}),/OWNER_REQUEST_MISMATCH/],
    ['profile missing',rows({ownerProfile:null}),/OWNER_PROFILE_MISMATCH/],
    ['facility owner',rows({facility:{...rows().facility,owner_id:'4'}}),/FACILITY_MISMATCH/],
    ['facility status',rows({facility:{...rows().facility,status:'PENDING'}}),/FACILITY_MISMATCH/],
    ['submitted',rows({facility:{...rows().facility,submitted_at:new Date()}}),/LIFECYCLE_MISMATCH/],
    ['contact',rows({facility:{...rows().facility,zalo_contact:'0900000036'}}),/CONTACT_PRECONDITION_MISMATCH/],
    ['court facility',rows({court:{...rows().court,facility_id:'2'}}),/COURT_MISMATCH/],
    ['court status',rows({court:{...rows().court,status:'INACTIVE'}}),/COURT_MISMATCH/],
    ['price rule',rows({priceRuleCount:1}),/PRICE_RULE_ALREADY_EXISTS/],
    ['policy',rows({policyCount:1}),/CANCELLATION_POLICY_ALREADY_EXISTS/],
  ];
  for (const [name,value,pattern] of cases) await t.test(name,()=>assert.throws(()=>assertContinuationRows(value),pattern));
});

test('artifact mismatch leaves the historical unknown result unresolved', () => {
  assert.throws(()=>assertContinuationArtifacts(checkpoint,{...reconciliation,reconciliation_status:'UNKNOWN'}),/RECONCILIATION_MISMATCH/);
  assert.throws(()=>assertContinuationArtifacts({...checkpoint,exact_ids:{facility_id:'2',court_id:'1'}},reconciliation),/CHECKPOINT_MISMATCH/);
});

test('collector uses one repeatable-read read-only transaction and rolls back', async () => {
  const client=clientFor();
  const result=await collectContinuationRows(client);
  assert.equal(result.migrationCount,7);
  assert.match(client.calls[0],/REPEATABLE READ READ ONLY/);
  assert.equal(client.calls.at(-1),'ROLLBACK');
  assert.equal(client.calls.some(sql=>/^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i.test(sql)),false);
});

test('collector rolls back when an exact row assertion fails', async () => {
  const client=clientFor(rows({facility:null}));
  await assert.rejects(collectContinuationRows(client),/FACILITY_MISMATCH/);
  assert.equal(client.calls.at(-1),'ROLLBACK');
});

test('missing credentials, wrong fingerprint and wrong live OID fail closed', async t => {
  const artifactDeps={readFile:async path=>String(path).endsWith('checkpoint.json')?JSON.stringify(checkpoint):JSON.stringify(reconciliation)};
  await t.test('missing',()=>assert.rejects(verifyDemoFacilityContinuation(env({BOOKING_V3_DEMO_DATABASE_URL:''}),artifactDeps),/MISSING_REQUIRED_CONFIG/));
  await t.test('fingerprint',()=>assert.rejects(verifyDemoFacilityContinuation(env({BOOKING_V3_DEMO_TARGET_FINGERPRINT:'0'.repeat(24)}),artifactDeps),/FINGERPRINT_MISMATCH/));
  await t.test('oid',async()=>{
    const client=clientFor(rows(),'17553');
    class FakeClient { constructor(){return client;} }
    await assert.rejects(verifyDemoFacilityContinuation(env(),{...artifactDeps,ClientClass:FakeClient}),/OID_MISMATCH/);
  });
});

test('verifier source has no production fallback or mutation statement', async () => {
  const source=await readFile(new URL('../scripts/verify-booking-v3-demo-facility-continuation.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/dotenv|process\.env\.DATABASE_URL|process\.env\.DIRECT_URL|config\/env/);
  assert.match(source,/REPEATABLE READ READ ONLY/);
  assert.match(source,/statement_timeout/);
  assert.match(source,/lock_timeout/);
  assert.doesNotMatch(source,/client\.query\(\s*['`]\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i);
});
