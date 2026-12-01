import test from 'node:test';import assert from 'node:assert/strict';
import {assertRecoveryManifest,assertRecoveryScope} from '../scripts/inspect-booking-v3-recovery.js';
import {
  RECOVERY_CONFIRMATION, assertExactIncidentManifest, assertExactRecoveryAuthorization,
  assertExactRecoverySnapshot, deleteExactRecoveryRows,
} from '../scripts/recover-booking-v3-exact.js';
const target={host:'127.0.0.1',port:5432,database:'booking_v3_rehearsal',user:'booking_v3_runner',expectedDatabaseOid:'16949',fingerprint:'abc'};
const manifest={run_id:'v3_794c0dee-0c07-4b65-a80a-ddbfa509be15',fixture_prefix:'TEST_V3_v3_794c0dee-0c07-4b65-a80a-ddbfa509be15',database_identity:{host:target.host,port:target.port,database:target.database,user:target.user,oid:'16949',fingerprint:'abc'},records:{User:['4'],Facility:['2'],Court:['2']}};
test('recovery manifest is bound to exact target identity',()=>{assert.equal(assertRecoveryManifest(manifest,target),true);assert.throws(()=>assertRecoveryManifest({...manifest,database_identity:{...manifest.database_identity,oid:'1'}},target),/TARGET_MISMATCH/);});
test('read-only recovery inspector accepts the dedicated Direct suite prefix only for the same run id',()=>{const direct={...manifest,fixture_prefix:`TEST_V3_DIRECT_${manifest.run_id}`};assert.equal(assertRecoveryManifest(direct,target),true);assert.throws(()=>assertRecoveryManifest({...direct,fixture_prefix:'TEST_V3_DIRECT_v3_11111111-1111-1111-1111-111111111111'},target),/MANIFEST_INVALID/);});
test('recovery scope rejects unrelated or baseline roots',()=>{const good={users:[{id:'4',full_name:`${manifest.fixture_prefix}_owner`}],facilities:[{id:'2',name:manifest.fixture_prefix,owner_id:'4'}],courts:[{id:'2',name:`${manifest.fixture_prefix}_court`,facility_id:'2'}],bookings:[],bankAccounts:[{id:'2',facility_id:'2'}]};assert.equal(assertRecoveryScope(manifest,good),true);assert.throws(()=>assertRecoveryScope(manifest,{...good,users:[...good.users,{id:'1',full_name:'BASELINE'}]}),/USER_SCOPE_MISMATCH/);});

const exactManifest={...manifest,records:{User:['4','5','6','7','8'],AuthSession:['1','2','3','4'],OwnerRequest:['2','3'],OwnerProfile:['4','5'],Facility:['2'],Court:['2'],PriceRule:['2'],CancellationPolicy:['2'],Booking:[],BankAccount:[]},pending_operations:[{operation_id:'BankAccount:primary',table:'BankAccount',label:'primary'}]};
const exactSnapshot={users:['4','5','6','7','8'].map(id=>({id,full_name:`${manifest.fixture_prefix}_${id}`})),authSessions:['1','2','3','4'].map(id=>({id,user_id:'6'})),ownerRequests:[{id:'2',user_id:'4',reviewed_by:'6'},{id:'3',user_id:'5',reviewed_by:'6'}],ownerProfiles:[{id:'4',approved_request_id:'2'},{id:'5',approved_request_id:'3'}],facilities:[{id:'2',name:manifest.fixture_prefix,owner_id:'4'}],courts:[{id:'2',name:`${manifest.fixture_prefix}_court`,facility_id:'2'}],priceRules:[{id:'2',facility_id:'2'}],cancellationPolicies:[{id:'2',facility_id:'2'}],bankAccounts:[],bookings:[],unexpectedDependencies:[]};

test('exact recovery is pinned to the inspected incident and pending BankAccount',()=>{
  assert.equal(assertExactIncidentManifest(exactManifest,target),true);
  const otherRun='v3_11111111-1111-1111-1111-111111111111';
  assert.throws(()=>assertExactIncidentManifest({...exactManifest,run_id:otherRun,fixture_prefix:`TEST_V3_${otherRun}`},target),/RUN_ID_MISMATCH/);
  assert.throws(()=>assertExactIncidentManifest({...exactManifest,pending_operations:[]},target),/PENDING_OPERATION_MISMATCH/);
});

test('recovery requires independent CLI and process confirmations',()=>{
  const args=['--manifest','incident.json','--apply','--confirm',RECOVERY_CONFIRMATION];
  assert.match(assertExactRecoveryAuthorization({BOOKING_V3_REHEARSAL_RECOVERY_CONFIRM:RECOVERY_CONFIRMATION},args),/incident\.json$/);
  assert.throws(()=>assertExactRecoveryAuthorization({},args),/APPROVAL_REQUIRED/);
  assert.throws(()=>assertExactRecoveryAuthorization({BOOKING_V3_REHEARSAL_RECOVERY_CONFIRM:RECOVERY_CONFIRMATION},args.filter(value=>value!=='--apply')),/APPLY_REQUIRED/);
});

test('pending BankAccount is accepted only when transaction recheck proves zero rows',()=>{
  assert.equal(assertExactRecoverySnapshot(exactManifest,exactSnapshot),true);
  assert.throws(()=>assertExactRecoverySnapshot(exactManifest,{...exactSnapshot,bankAccounts:[{id:'9',facility_id:'2'}]}),/PENDING_BANK_ACCOUNT_EXISTS/);
});

test('unknown dependencies and bookings fail closed',()=>{
  assert.throws(()=>assertExactRecoverySnapshot(exactManifest,{...exactSnapshot,bookings:[{id:'10'}]}),/BOOKING_DEPENDENCY_EXISTS/);
  assert.throws(()=>assertExactRecoverySnapshot(exactManifest,{...exactSnapshot,unexpectedDependencies:[{dependency:'favorites',count:1}]}),/UNKNOWN_DEPENDENCY_EXISTS/);
});

test('delete path uses exact IDs in FK order and checks every affected row',async()=>{
  const calls=[];const client={query:async(sql,values)=>{calls.push([sql,values]);return {rowCount:values[0].length,rows:values[0].map(id=>({id}))};}};
  const deleted=await deleteExactRecoveryRows(client);
  assert.deepEqual(Object.keys(deleted),['cancellation_policies','price_rules','courts','facilities','owner_profiles','owner_requests','auth_sessions','users']);
  assert.equal(calls.every(([,values])=>Array.isArray(values[0])&&values[0].length>0),true);
  const bad={query:async()=>({rowCount:0,rows:[]})};
  await assert.rejects(()=>deleteExactRecoveryRows(bad),/DELETE_CANCELLATION_POLICIES_MISMATCH/);
});
