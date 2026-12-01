import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  BASELINE_APPLICATION_TABLES, BASELINE_MIGRATIONS, BOOKING_V3_MIGRATIONS, FULL_MIGRATIONS,
  PENDING_MIGRATIONS, assertBackupEvidence, assertMigrationOrder,
  createStaging37Config, migrationInventory, stagingTargetFingerprint,
} from '../scripts/staging-3-to-7-safety.js';
import { inspectStaging37 } from '../scripts/verify-staging-3-to-7.js';
import { APPROVAL, assertCoordinatorInputs, coordinateStaging37 } from '../scripts/run-staging-3-to-7.js';

const projectRef='abcdefghijklmnopqrst'; const host=`db.${projectRef}.supabase.co`;
const catalog=[{kind:'column',name:'users.id',definition:'bigint|int8|NO|||||'}]; const catalogHash=createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
const manifest={version:1,kind:'BOOKING_V3_MIGRATION_3_BASELINE',database_state:'EXACT_THREE_MIGRATIONS',
  trust_status:'PREPARED_UNREVIEWED',created_at:'2026-11-08T00:00:00Z',repository_commit:'1'.repeat(40),
  reference:{purpose:'EMPTY_MIGRATION_3_REFERENCE_ONLY',project_ref:'referenceprojectref12',production_project_ref:'bbjziuzimhvqqxzmsenq',
    staging_project_ref:'pqdqhfohvoqgwhtznjdw',database:'postgres'},
  source_provenance:{approval_sha256:'f'.repeat(64),worktree_dirty:true,dirty_paths:['backend/scripts/x.js'],source_sha256:{'scripts/x.js':'e'.repeat(64)}},
  migrations:BASELINE_MIGRATIONS,migration_checksums:Object.fromEntries(migrationInventory().slice(0,3).map(row=>[row.name,row.checksum])),
  tables:BASELINE_APPLICATION_TABLES,postgresql_major:17,extensions:[{name:'plpgsql',version:'1.0'}],catalog,catalog_sha256:catalogHash};
const manifestHash=createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
const approval={version:1,kind:'BOOKING_V3_MIGRATION_3_BASELINE_APPROVAL',status:'APPROVED',manifest_sha256:manifestHash,
  catalog_sha256:catalogHash,repository_commit:'1'.repeat(40),source_provenance_sha256:'f'.repeat(64),reviewed_at:'2026-11-08T00:00:00Z',
  declaration:'I_REVIEWED_AND_APPROVE_THIS_MIGRATION_3_BASELINE'};
const identity={projectRef,host,port:5432,database:'postgres',user:'staging_migrator'};
const env={STAGING_37_DATABASE_URL:`postgresql://staging_migrator:secret@${host}:5432/postgres`,
  STAGING_37_PROJECT_REF:projectRef,STAGING_37_EXPECTED_HOST:host,STAGING_37_EXPECTED_DATABASE:'postgres',
  STAGING_37_EXPECTED_USER:'staging_migrator',STAGING_37_TARGET_FINGERPRINT:stagingTargetFingerprint(identity),
  STAGING_37_CA_PATH:'ca.pem',STAGING_37_BASELINE_MANIFEST_PATH:'baseline.json',
  STAGING_37_BASELINE_MANIFEST_SHA256:manifestHash,STAGING_37_BASELINE_APPROVAL_PATH:'approval.json',
  STAGING_37_REPOSITORY_COMMIT:'1'.repeat(40)};
const deps={readFileSync:path=>String(path).endsWith('baseline.json')?JSON.stringify(manifest):String(path).endsWith('approval.json')?JSON.stringify(approval):'ca',X509Certificate:class{}};
const backup={version:1,status:'PASS',production_project_ref:'bbjziuzimhvqqxzmsenq',staging_project_ref:projectRef,
  encrypted:true,pg_restore_list_verified:true,restore_verified:true,identity_isolated:true,includes_schema:true,
  includes_data:true,includes_migrations:true,includes_functions_triggers_sequences_constraints:true,
  backup_sha256:'a'.repeat(64),restore_source_backup_sha256:'a'.repeat(64),verified_at:'2026-11-08T00:00:00.000Z'};

test('config rejects production project, local demo, auditor actor and wrong fingerprint',()=>{
  assert.equal(createStaging37Config(env,deps).identity.projectRef,projectRef);
  assert.throws(()=>createStaging37Config({...env,STAGING_37_PROJECT_REF:'bbjziuzimhvqqxzmsenq'},deps),/TARGET_REJECTED/);
  assert.throws(()=>createStaging37Config({...env,STAGING_37_EXPECTED_DATABASE:'booking_v3_demo',STAGING_37_DATABASE_URL:`postgresql://staging_migrator:secret@${host}/booking_v3_demo`},deps),/TARGET_REJECTED/);
  assert.throws(()=>createStaging37Config({...env,STAGING_37_EXPECTED_USER:'production_auditor',STAGING_37_DATABASE_URL:`postgresql://production_auditor:secret@${host}/postgres`},deps),/TARGET_REJECTED/);
  assert.throws(()=>createStaging37Config({...env,STAGING_37_TARGET_FINGERPRINT:'0'.repeat(64)},deps),/FINGERPRINT_MISMATCH/);
  assert.throws(()=>createStaging37Config({...env,STAGING_37_REPOSITORY_COMMIT:'2'.repeat(40)},deps),/BASELINE_MANIFEST_INVALID/);
});

test('baseline generated from the database currently being audited is rejected',()=>{
  const self={...manifest,reference:{...manifest.reference,project_ref:projectRef}};
  const selfHash=createHash('sha256').update(JSON.stringify(self)).digest('hex');
  const selfApproval={...approval,manifest_sha256:selfHash};
  const selfDeps={...deps,readFileSync:path=>String(path).endsWith('baseline.json')?JSON.stringify(self):String(path).endsWith('approval.json')?JSON.stringify(selfApproval):'ca'};
  assert.throws(()=>createStaging37Config({...env,STAGING_37_BASELINE_MANIFEST_SHA256:selfHash},selfDeps),/BASELINE_MANIFEST_INVALID/);
});

test('repository inventory is exact 1 through 8 while the 3-to-7 order remains immutable',()=>{
  assert.deepEqual(migrationInventory().map(row=>row.name),FULL_MIGRATIONS);
  assert.deepEqual(BOOKING_V3_MIGRATIONS,[...BASELINE_MIGRATIONS,...PENDING_MIGRATIONS]);
  assert.equal(assertMigrationOrder(PENDING_MIGRATIONS),true);
  assert.throws(()=>assertMigrationOrder([...PENDING_MIGRATIONS].reverse()),/ORDER_INVALID/);
});

test('backup and restore evidence is mandatory and pins isolated provenance',()=>{
  assert.equal(assertBackupEvidence(backup,{stagingProjectRef:projectRef,now:Date.parse('2026-11-09')}),true);
  assert.throws(()=>assertBackupEvidence({...backup,restore_verified:false},{stagingProjectRef:projectRef}),/BACKUP_EVIDENCE_INVALID/);
  assert.throws(()=>assertBackupEvidence({...backup,restore_source_backup_sha256:'b'.repeat(64)},{stagingProjectRef:projectRef}),/RESTORE_PROVENANCE_INVALID/);
  assert.throws(()=>assertBackupEvidence({...backup,database_url:'secret'},{stagingProjectRef:projectRef}),/BACKUP_EVIDENCE_INVALID/);
});

class MockClient{
  constructor({migrationRows,missingConstraint=false,partial=false,rollbackFails=false}={}){this.sql=[];this.migrationRows=migrationRows;this.missingConstraint=missingConstraint;this.partial=partial;this.rollbackFails=rollbackFails;}
  async query(sql){const text=String(sql).trim();this.sql.push(text);
    if(text==='ROLLBACK'&&this.rollbackFails)throw new Error('rollback');
    if(text.startsWith('BEGIN')||text.startsWith('SET LOCAL')||text==='ROLLBACK')return{rows:[]};
    if(text.includes('current_database()'))return{rows:[{database_name:'postgres',database_user:'staging_migrator',schema_name:'public',read_only:'on',timezone:'UTC',server_port:5432}]};
    if(text.includes('pg_stat_ssl'))return{rows:[{ssl:true,version:'TLSv1.3'}]};
    if(text.includes('information_schema.tables'))return{rows:['_prisma_migrations',...BASELINE_APPLICATION_TABLES,...(this.partial?['booking_reconciliation_events']:[])].map(table_name=>({table_name}))};
    if(text.includes('FROM public._prisma_migrations'))return{rows:this.migrationRows||migrationInventory().slice(0,3).map(row=>({...row,migration_name:row.name,finished_at:new Date(),rolled_back_at:null}))};
    if(text.includes("SELECT kind,name,definition"))return{rows:catalog};
    if(text.includes("current_setting('server_version_num')"))return{rows:[{version_num:170000,extensions:[{name:'plpgsql',version:'1.0'}]}]};
    if(text.includes('FROM pg_constraint'))return{rows:['m02_bookings_status_check','m02_bookings_cancelled_by_check','m02_notifications_event_type_check','m09_bookings_owner_cancel_reason_check','m15_bookings_flow_version_check','m15_bookings_confirmation_deadline_check'].slice(this.missingConstraint?1:0).map(name=>({name}))};
    if(text.includes('FROM pg_indexes'))return{rows:['auth_sessions_token_hash_key','court_slot_locks_pkey','courts_facility_id_name_key','owner_requests_one_pending_per_user','payment_proofs_booking_id_key','refunds_booking_id_key','users_email_normalized_key'].map(name=>({name}))};
    if(text.includes("table_name||'.'||column_name"))return{rows:[]};
    if(text.includes('information_schema.routines')||text.includes('information_schema.triggers'))return{rows:[]};
    if(text.includes('invalid_versions'))return{rows:[{invalid_versions:0,invalid_deadlines:0}]};
    if(text.startsWith('SELECT (SELECT count'))return{rows:[Object.fromEntries(BASELINE_APPLICATION_TABLES.map(name=>[name,'0']))]};
    throw new Error(`unexpected query ${text}`);
  }
}

test('pre-verifier accepts exact baseline, emits only counts and explicitly rolls back',async()=>{
  const client=new MockClient();const result=await inspectStaging37(client,{config:createStaging37Config(env,deps),mode:'pre'});
  assert.equal(result.status,'PASS');assert.equal(result.pii_exported,false);assert.equal(client.sql.at(-1),'ROLLBACK');
  assert.equal(client.sql.some(sql=>/^\s*(COMMIT|INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\b/u.test(sql)),false);
});

test('wrong checksum, missing prerequisite, partial V3 object and rollback failure block',async()=>{
  const cfg=createStaging37Config(env,deps);
  const bad=migrationInventory().slice(0,3).map(row=>({...row,migration_name:row.name,finished_at:new Date(),rolled_back_at:null}));bad[0].checksum='0'.repeat(64);
  await assert.rejects(inspectStaging37(new MockClient({migrationRows:bad}),{config:cfg,mode:'pre'}),/CHECKSUM/);
  await assert.rejects(inspectStaging37(new MockClient({missingConstraint:true}),{config:cfg,mode:'pre'}),/PREREQUISITE/);
  await assert.rejects(inspectStaging37(new MockClient({partial:true}),{config:cfg,mode:'pre'}),/SCHEMA_DRIFT|PARTIAL/);
  await assert.rejects(inspectStaging37(new MockClient({rollbackFails:true}),{config:cfg,mode:'pre'}),/ROLLBACK_FAILED/);
});

test('coordinator requires approval and fresh preflight, stops at every failed step and never retries',async()=>{
  const config=createStaging37Config(env,deps);const now=Date.parse('2026-11-08T00:01:00Z');
  const preflight={status:'PASS',mode:'pre',database_writes:'NONE',verified_at:'2026-11-08T00:00:30Z'};
  assert.throws(()=>assertCoordinatorInputs({env,config,backupEvidence:backup,preflight,now}),/APPROVAL_REQUIRED/);
  for(let failIndex=0;failIndex<4;failIndex+=1){let calls=0;const artifacts=[];
    const result=await coordinateStaging37({env:{...env,STAGING_37_ONE_SHOT_APPROVAL:APPROVAL},config,backupEvidence:backup,preflight,now,
      runMigration:async()=>{const current=calls++;return{classification:current===failIndex?'RESULT_UNKNOWN':'APPLIED_VERIFIED'};},
      verifyAfterStep:async()=>({status:'PASS'}),postVerify:async()=>({status:'PASS',mode:'post'}),writeArtifact:(p,v)=>artifacts.push([p,v])});
    assert.equal(result.status,'BLOCKED');assert.equal(calls,failIndex+1);assert.equal(result.no_retry,true);assert.equal(artifacts.length,1);
  }
});

test('post-verification failure blocks success',async()=>{
  const config=createStaging37Config(env,deps);const now=Date.parse('2026-11-08T00:01:00Z');
  await assert.rejects(coordinateStaging37({env:{...env,STAGING_37_ONE_SHOT_APPROVAL:APPROVAL},config,backupEvidence:backup,
    preflight:{status:'PASS',mode:'pre',database_writes:'NONE',verified_at:'2026-11-08T00:00:30Z'},now,
    runMigration:async()=>({classification:'APPLIED_VERIFIED'}),verifyAfterStep:async()=>({status:'PASS'}),
    postVerify:async()=>({status:'BLOCKED'}),writeArtifact:()=>{}}),/POST_VERIFY/);
});

test('post-verification rejects application row loss or unexpected reconciliation rows',async()=>{
  const config=createStaging37Config(env,deps);const now=Date.parse('2026-11-08T00:01:00Z');
  const preflight={status:'PASS',mode:'pre',database_writes:'NONE',verified_at:'2026-11-08T00:00:30Z',
    row_counts:Object.fromEntries(BASELINE_APPLICATION_TABLES.map(name=>[name,'0']))};
  for(const postCounts of [
    {...preflight.row_counts,users:'1',booking_reconciliation_events:'0'},
    {...preflight.row_counts,booking_reconciliation_events:'1'},
  ]){
    await assert.rejects(coordinateStaging37({env:{...env,STAGING_37_ONE_SHOT_APPROVAL:APPROVAL},config,backupEvidence:backup,preflight,now,
      runMigration:async()=>({classification:'APPLIED_VERIFIED'}),verifyAfterStep:async()=>({status:'PASS'}),
      postVerify:async()=>({status:'PASS',mode:'post',row_counts:postCounts}),writeArtifact:()=>{}}),/POST_VERIFY/);
  }
});

test('hosted migration coordinator blocks before mutation when the migrator is absent',async()=>{
  const config=createStaging37Config(env,deps);
  await assert.rejects(coordinateStaging37({
    env:{...env,STAGING_37_ONE_SHOT_APPROVAL:APPROVAL},
    config:{...config,identity:{...config.identity,user:'staging_backup'}},
    runMigration:()=>assert.fail('must not start migration'),
  }),/TARGET_REJECTED/);
});

test('PowerShell wrapper uses secure secret lifecycle and no destructive Prisma commands',()=>{
  const source=readFileSync(new URL('../scripts/run-staging-3-to-7.ps1',import.meta.url),'utf8');
  assert.match(source,/Read-Host[^\r\n]+-AsSecureString/u);assert.match(source,/ZeroFreeBSTR/u);assert.match(source,/securePassword\.Dispose\(\)/u);
  assert.match(source,/finally\s*\{/u);assert.doesNotMatch(source,/migrate dev|db push|migrate reset|migrate resolve/iu);
});
