import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  REHEARSAL_CONFIRMATION, REHEARSAL_LIVE_TEST_CONFIRMATION, rehearsalTargetFingerprint,
} from '../scripts/booking-v3-rehearsal-safety.js';
import { readRehearsalManifest, updateRehearsalManifest } from '../scripts/booking-v3-rehearsal-manifest.js';
import { acquireCoordinatorLock, coordinatorExitCode, runCoordinator, runGuardedChild, serializeCoordinatorClient } from '../scripts/run-booking-v3-integration.js';

const url='postgresql://booking_v3_runner:fixture@127.0.0.1:5432/booking_v3_rehearsal';
const env={ NODE_ENV:'development', BOOKING_V3_REHEARSAL_DATABASE_URL:url,
  BOOKING_V3_REHEARSAL_EXPECTED_HOST:'127.0.0.1', BOOKING_V3_REHEARSAL_EXPECTED_DATABASE:'booking_v3_rehearsal',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID:'16949', BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:rehearsalTargetFingerprint(url),
  BOOKING_V3_REHEARSAL_CONFIRM:REHEARSAL_CONFIRMATION, BOOKING_V3_REHEARSAL_LIVE_TEST_CONFIRM:REHEARSAL_LIVE_TEST_CONFIRMATION };
const identity={database_name:'booking_v3_rehearsal',database_user:'booking_v3_runner',schema_name:'public',read_only:'on',server_address:'127.0.0.1/32',server_port:5432,database_oid:'16949'};
const migrations=['20260922000000_init','20261015000000_booking_v2_foundation','20261017000000_recurring_booking_foundation','20261027000000_booking_v3_reconciliation','20261028000000_booking_v3_vietqr_notification','20261029000000_booking_v3_notification_events','20261030000000_booking_v3_direct_contact'].map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}));
const dmmf={datamodel:{models:[{name:'Booking',fields:['transfer_claimed_at','payment_issue_reported_at','bank_bin_snapshot','transfer_reference_snapshot'].map(name=>({name}))},{name:'BankAccount',fields:[{name:'bank_bin'}]},{name:'BookingReconciliationEvent',fields:[{name:'id'}]}]}};

class FakeClient {
  constructor(){this.locked=false;this.ended=false;}
  async connect(){}
  async query(sql){
    if(sql.startsWith('BEGIN')||sql.startsWith('SET LOCAL')||sql==='ROLLBACK') return {rows:[]};
    if(sql.includes('SELECT current_database')) return {rows:[identity]};
    if(sql.includes('_prisma_migrations')) return {rows:migrations};
    if(sql.includes('pg_try_advisory_lock')) { if(FakeClient.busy)return {rows:[{acquired:false}]}; FakeClient.busy=true;this.locked=true;return {rows:[{acquired:true}]}; }
    if(sql.includes("locktype='advisory'")) return {rows:[{held:this.locked}]};
    if(sql.includes('pg_advisory_unlock')) {this.locked=false;FakeClient.busy=false;return {rows:[{released:true}]};}
    throw new Error('UNEXPECTED_QUERY');
  }
  async end(){this.ended=true;if(this.locked)FakeClient.busy=false;}
}
FakeClient.busy=false;

test('second coordinator cannot acquire the same session advisory lock', async()=>{
  const first=new FakeClient(),second=new FakeClient();
  await acquireCoordinatorLock(first);
  await assert.rejects(acquireCoordinatorLock(second),/LOCK_UNAVAILABLE/);
  first.locked=false;FakeClient.busy=false;
});

test('lost advisory-lock connection terminates the child and fails closed', async()=>{
  const client={async query(){return {rows:[{held:false}]};}};
  let killed=false;
  const spawnImpl=()=>{const child=new EventEmitter();child.kill=()=>{killed=true;};return child;};
  await assert.rejects(runGuardedChild({command:'node',args:[],cwd:'.',env:{},lockClient:client,spawnImpl,heartbeatMs:1}),/LOCK_LOST/);
  assert.equal(killed,true);
});

test('coordinator serializes overlapping query attempts on its session lock client', async()=>{
  let active=0,maxActive=0;
  const raw={async query(value){active++;maxActive=Math.max(maxActive,active);await new Promise(resolve=>setTimeout(resolve,5));active--;return value;}};
  const client=serializeCoordinatorClient(raw);
  const values=await Promise.all([client.query('first'),client.query('second'),client.query('third')]);
  assert.deepEqual(values,['first','second','third']);
  assert.equal(maxActive,1);
});

test('cleanup failure retains recovery manifest and reports independent category', async()=>{
  FakeClient.busy=false; let call=0;
  const directory=await mkdtemp(join(tmpdir(),'booking-v3-coordinator-')); const manifestPath=join(directory,'manifest.json');
  const result=await runCoordinator(env,{ClientClass:FakeClient,dmmf,manifestPath,runChild:async options=>{
    call++;
    if(call===2){await updateRehearsalManifest(options.env.BOOKING_V3_REHEARSAL_MANIFEST_PATH,m=>{m.status.CLEANUP_FAILURE='FAIL';return m;});throw new Error('TEST_AND_CLEANUP_FAILED');}
  }});
  assert.equal(result.ok,false); assert.ok(result.failures.some(x=>x.category==='TEST_FAILURE')); assert.ok(result.failures.some(x=>x.category==='CLEANUP_FAILURE'));
  assert.equal((await readRehearsalManifest(result.path)).status.CLEANUP_FAILURE,'FAIL');
  await rm(directory,{recursive:true,force:true});
});

test('post-verifier failure retains recovery manifest', async()=>{
  FakeClient.busy=false; let call=0;
  const directory=await mkdtemp(join(tmpdir(),'booking-v3-coordinator-')); const manifestPath=join(directory,'manifest.json');
  const result=await runCoordinator(env,{ClientClass:FakeClient,dmmf,manifestPath,runChild:async options=>{
    call++;
    if(call===2) await updateRehearsalManifest(options.env.BOOKING_V3_REHEARSAL_MANIFEST_PATH,m=>{m.status.CLEANUP_FAILURE='PASS';return m;});
    if(call===3) throw new Error('POST_VERIFY_FAILED');
  }});
  assert.equal(result.ok,false); assert.ok(result.failures.some(x=>x.category==='POST_VERIFY_FAILURE'));
  await rm(directory,{recursive:true,force:true});
});

test('coordinator exit code cannot report success after any failed phase',()=>{
  assert.equal(coordinatorExitCode({ok:true}),0);
  assert.equal(coordinatorExitCode({ok:false,failures:[{category:'TEST_FAILURE'}]}),1);
  assert.equal(coordinatorExitCode({ok:false,failures:[{category:'CLEANUP_FAILURE'}]}),1);
  assert.equal(coordinatorExitCode({ok:false,failures:[{category:'POST_VERIFY_FAILURE'}]}),1);
});
