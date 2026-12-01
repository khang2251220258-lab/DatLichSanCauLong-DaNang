import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { REHEARSAL_CONFIRMATION, rehearsalTargetFingerprint } from '../scripts/booking-v3-rehearsal-safety.js';
import {
  assertDirectMigrationApproval,
  migrationChildEnv,
  runDirectMigration,
} from '../scripts/run-booking-v3-direct-migration.js';

const url='postgresql://booking_v3_runner:fixture@127.0.0.1:5432/booking_v3_rehearsal';
const env={NODE_ENV:'development',BOOKING_V3_REHEARSAL_DATABASE_URL:url,
  BOOKING_V3_REHEARSAL_EXPECTED_HOST:'127.0.0.1',BOOKING_V3_REHEARSAL_EXPECTED_DATABASE:'booking_v3_rehearsal',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID:'16949',BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:rehearsalTargetFingerprint(url),
  BOOKING_V3_REHEARSAL_CONFIRM:REHEARSAL_CONFIRMATION,DATABASE_URL:'production',DIRECT_URL:'production-direct'};
const identity={database_name:'booking_v3_rehearsal',database_user:'booking_v3_runner',schema_name:'public',read_only:'on',server_address:'127.0.0.1/32',server_port:5432,database_oid:'16949'};
const migrations=['20260922000000_init','20261015000000_booking_v2_foundation','20261017000000_recurring_booking_foundation','20261027000000_booking_v3_reconciliation','20261028000000_booking_v3_vietqr_notification','20261029000000_booking_v3_notification_events'].map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}));

class FakeClient{
  constructor(){this.locked=false;}
  async connect(){}
  async query(sql){
    if(sql.startsWith('BEGIN')||sql.startsWith('SET LOCAL')||sql==='ROLLBACK')return{rows:[]};
    if(sql.includes('SELECT current_database'))return{rows:[identity]};
    if(sql.includes('_prisma_migrations'))return{rows:migrations};
    if(sql.includes('pg_try_advisory_lock')){this.locked=true;return{rows:[{acquired:true}]};}
    if(sql.includes("locktype='advisory'"))return{rows:[{held:this.locked}]};
    if(sql.includes('pg_advisory_unlock')){this.locked=false;return{rows:[{released:true}]};}
    throw new Error('UNEXPECTED_QUERY');
  }
  async end(){}
}

test('Direct migration requires independent CLI and process confirmations',()=>{
  assert.throws(()=>assertDirectMigrationApproval([],env),/APPROVAL_REQUIRED/);
  assert.throws(()=>assertDirectMigrationApproval([`--confirm=${REHEARSAL_CONFIRMATION}`],{...env,BOOKING_V3_REHEARSAL_CONFIRM:''}),/APPROVAL_REQUIRED/);
  assert.doesNotThrow(()=>assertDirectMigrationApproval([`--confirm=${REHEARSAL_CONFIRMATION}`],env));
});

test('migration child cannot inherit production database variables and requires coordinator marker',()=>{
  const child=migrationChildEnv(env);
  assert.equal(child.DATABASE_URL,'');
  assert.equal(child.DIRECT_URL,'');
  assert.equal(child.BOOKING_V3_MIGRATION_COORDINATOR,'DIRECT_CONTACT_V1');
  assert.equal(child.BOOKING_V3_REHEARSAL_DATABASE_URL,url);
});

test('coordinator holds shared lock across preflight, child migration and post-verification',async()=>{
  const phases=[];
  const result=await runDirectMigration(env,{argv:[`--confirm=${REHEARSAL_CONFIRMATION}`],ClientClass:FakeClient,
    preVerify:async()=>{phases.push('pre');},postVerify:async()=>{phases.push('post');},
    runChild:async options=>{phases.push('child');assert.equal(options.env.DATABASE_URL,'');assert.equal(options.lockClient.locked,true);}});
  assert.equal(result.ok,true);
  assert.deepEqual(phases,['pre','child','post']);
});

test('lost shared lock fails closed before migration child can report success',async()=>{
  const clientClass=class extends FakeClient{async query(sql){if(sql.includes("locktype='advisory'")){this.locked=false;return{rows:[{held:false}]};}return super.query(sql);}};
  let childRan=false;
  await assert.rejects(runDirectMigration(env,{argv:[`--confirm=${REHEARSAL_CONFIRMATION}`],ClientClass:clientClass,
    preVerify:async()=>{},postVerify:async()=>{},runChild:async()=>{childRan=true;}}),/LOCK_LOST/);
  assert.equal(childRan,false);
});

test('PowerShell ApplyV3 path is coordinator-only and brackets migrate deploy with exact verifiers',()=>{
  const source=readFileSync(new URL('../scripts/booking-v3-rehearsal.ps1',import.meta.url),'utf8');
  assert.match(source,/BOOKING_V3_MIGRATION_COORDINATOR_REQUIRED/);
  assert.match(source,/verify-booking-v3-direct-premigration\.js[\s\S]*migrate','deploy'[\s\S]*verify-booking-v3-migrated-fixtures\.js/);
});
