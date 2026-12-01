import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readRehearsalManifest } from '../scripts/booking-v3-rehearsal-manifest.js';
import { REHEARSAL_CONFIRMATION, rehearsalTargetFingerprint } from '../scripts/booking-v3-rehearsal-safety.js';
import {
  MANUAL_REHEARSAL_CONFIRMATION, assertManualRehearsalApproval, manualBackendEnv,
  runManualChild, runManualLauncher,
} from '../scripts/run-booking-v3-manual.js';

const url = 'postgresql://booking_v3_runner:fixture@127.0.0.1:5432/booking_v3_rehearsal';
const env = { NODE_ENV: 'development', BOOKING_V3_REHEARSAL_DATABASE_URL: url,
  BOOKING_V3_REHEARSAL_EXPECTED_HOST: '127.0.0.1', BOOKING_V3_REHEARSAL_EXPECTED_DATABASE: 'booking_v3_rehearsal',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID: '16949', BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT: rehearsalTargetFingerprint(url),
  BOOKING_V3_REHEARSAL_CONFIRM: REHEARSAL_CONFIRMATION,
  BOOKING_V3_MANUAL_CONFIRM: MANUAL_REHEARSAL_CONFIRMATION, PATH: 'safe-path', DATABASE_URL: 'production', DIRECT_URL: 'production-direct',
  CLOUDINARY_API_SECRET: 'production-cloudinary', RESEND_API_KEY: 'production-email' };
const target = { rawUrl:url,host:'127.0.0.1',port:5432,database:'booking_v3_rehearsal',user:'booking_v3_runner',expectedDatabaseOid:'16949',fingerprint:rehearsalTargetFingerprint(url) };
const fixtureManifest={run_id:'manual_fixture_00000000-0000-4000-8000-000000000000',type:'BOOKING_V3_MANUAL_FIXTURE',
  database_identity:{host:'127.0.0.1',port:5432,database:'booking_v3_rehearsal',user:'booking_v3_runner',oid:'16949',fingerprint:rehearsalTargetFingerprint(url)},
  baseline_fingerprint:'a'.repeat(64),records:{users:['10','11','12'],owner_requests:['13'],owner_profiles:['11'],facilities:['14'],courts:['15'],price_rules:['16'],cancellation_policies:['17'],bank_accounts:[]}};
const dmmf={datamodel:{models:[{name:'Booking',fields:['transfer_claimed_at','payment_issue_reported_at','bank_bin_snapshot','transfer_reference_snapshot','booking_flow_variant','create_request_id','facility_zalo_snapshot'].map(name=>({name}))},{name:'Facility',fields:[{name:'zalo_contact'}]},{name:'BankAccount',fields:[{name:'bank_bin'}]},{name:'BookingReconciliationEvent',fields:[{name:'id'}]}]}};
const identity={database_name:'booking_v3_rehearsal',database_user:'booking_v3_runner',schema_name:'public',read_only:'on',server_address:'127.0.0.1/32',server_port:5432,database_oid:'16949'};
const migrations=['20260922000000_init','20261015000000_booking_v2_foundation','20261017000000_recurring_booking_foundation','20261027000000_booking_v3_reconciliation','20261028000000_booking_v3_vietqr_notification','20261029000000_booking_v3_notification_events','20261030000000_booking_v3_direct_contact'].map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}));

test('manual launcher requires explicit approval',()=>{
  assert.throws(()=>assertManualRehearsalApproval({...env,BOOKING_V3_MANUAL_CONFIRM:''}),/CONFIRMATION_REQUIRED/);
});

test('manual launcher rejects a generated client missing Direct Contact fields before database access',async()=>{
  const stale={datamodel:{models:[
    {name:'Booking',fields:['transfer_claimed_at','payment_issue_reported_at','bank_bin_snapshot','transfer_reference_snapshot'].map(name=>({name}))},
    {name:'BankAccount',fields:[{name:'bank_bin'}]},
    {name:'BookingReconciliationEvent',fields:[{name:'id'}]},
  ]}};
  await assert.rejects(runManualLauncher(env,{dmmf:stale}),/BOOKING_V3_DIRECT_PRISMA_CLIENT_STALE/);
});

test('manual backend environment is allowlisted and cannot carry production configuration',()=>{
  const child=manualBackendEnv(env,target);
  assert.equal(child.DATABASE_URL,url); assert.equal(child.DIRECT_URL,undefined);
  assert.equal(child.BOOKING_FLOW_VERSION,'3'); assert.equal(child.BIND_HOST,'127.0.0.1');
  assert.equal(child.BOOKING_V3_FLOW_VARIANT,'DIRECT_OWNER_CONTACT');
  assert.equal(child.BOOKING_DIRECT_PENDING_LIMIT,'2');
  assert.equal(child.BOOKING_V3_MANUAL_REHEARSAL,'1');
  assert.equal(child.CLOUDINARY_API_SECRET,undefined); assert.equal(child.RESEND_API_KEY,undefined);
});

test('runtime database adapter accepts only the guarded local config and does not require Supabase TLS',()=>{
  const code = `import { getPostgresConfig } from './src/config/database.js';
    const config=getPostgresConfig();
    if(config.host!=='127.0.0.1'||config.database!=='booking_v3_rehearsal'||config.user!=='booking_v3_runner'||config.ssl!==undefined)process.exit(2);`;
  const child=manualBackendEnv(env,target);
  execFileSync(process.execPath,['--input-type=module','-e',code],{cwd:process.cwd(),env:child,stdio:'pipe'});
  assert.throws(()=>execFileSync(process.execPath,['--input-type=module','-e',code],{
    cwd:process.cwd(),env:{...child,DATABASE_URL:'postgresql://other:secret@127.0.0.1:5432/other'},stdio:'pipe'}));
});

test('lost advisory lock stops manual backend fail-closed', async()=>{
  const child=new EventEmitter(); let killed=false; child.kill=()=>{killed=true;};
  const client={async query(sql){if(sql.includes("locktype='advisory'"))return {rows:[{held:false}]};throw new Error('UNEXPECTED_QUERY');}};
  await assert.rejects(runManualChild({child,lockClient:client,manifestPath:'unused',baselineBookingIds:[],heartbeatMs:1}),/GUARD_LOST/);
  assert.equal(killed,true);
});

test('manual runner records only booking ids created after its baseline snapshot', async()=>{
  const directory=await mkdtemp(join(tmpdir(),'booking-v3-manual-')); const manifestPath=join(directory,'manifest.json');
  let ids=['1','2','3'];
  let sessions=[];
  class FakeClient {
    async connect(){} async end(){}
    async query(sql){
      if(sql.startsWith('BEGIN')||sql.startsWith('SET LOCAL')||sql==='ROLLBACK')return {rows:[]};
      if(sql.includes('SELECT current_database'))return {rows:[identity]};
      if(sql.includes('_prisma_migrations'))return {rows:migrations};
      if(sql.includes('pg_try_advisory_lock'))return {rows:[{acquired:true}]};
      if(sql.includes("locktype='advisory'"))return {rows:[{held:true}]};
      if(sql.includes('pg_advisory_unlock'))return {rows:[{released:true}]};
      if(sql.includes('FROM public.bookings'))return {rows:ids.map(id=>({id}))};
      if(sql.includes('FROM public.auth_sessions'))return {rows:sessions.map(id=>({id}))};
      if(sql.includes('FROM public.facilities'))return {rows:[{phone:'0000000000',zalo_contact:'0000000001'}]};
      throw new Error('UNEXPECTED_QUERY');
    }
  }
  const spawnImpl=()=>{const child=new EventEmitter();child.kill=()=>{};setTimeout(()=>{ids=['1','2','3','9'];sessions=['20','21'];child.emit('exit',0,null);},5);return child;};
  const result=await runManualLauncher({...env,BOOKING_V3_MANUAL_FIXTURE_MANIFEST:'manual_fixture_00000000-0000-4000-8000-000000000000.json'},
    {ClientClass:FakeClient,dmmf,manifestPath,readManifest:async()=>structuredClone(fixtureManifest),verifyFixtures:async()=>{},spawnImpl,heartbeatMs:1,cwd:'.'});
  assert.equal(result.ok,true);
  const manifest=await readRehearsalManifest(manifestPath);
  assert.deepEqual(manifest.baseline_booking_ids,['1','2','3']); assert.deepEqual(manifest.manual_booking_ids,['9']);
  assert.deepEqual(manifest.manual_auth_session_ids,['20','21']);
  assert.deepEqual(manifest.fixture_contact_before,{phone:'0000000000',zalo_contact:'0000000001'});
  await rm(directory,{recursive:true,force:true});
});

test('lock release failure cannot be reported as a successful manual session', async()=>{
  const directory=await mkdtemp(join(tmpdir(),'booking-v3-manual-release-')); const manifestPath=join(directory,'manifest.json');
  class ReleaseFailClient {
    async connect(){} async end(){}
    async query(sql){
      if(sql.startsWith('BEGIN')||sql.startsWith('SET LOCAL')||sql==='ROLLBACK')return {rows:[]};
      if(sql.includes('SELECT current_database'))return {rows:[identity]};
      if(sql.includes('_prisma_migrations'))return {rows:migrations};
      if(sql.includes('pg_try_advisory_lock'))return {rows:[{acquired:true}]};
      if(sql.includes("locktype='advisory'"))return {rows:[{held:true}]};
      if(sql.includes('pg_advisory_unlock'))return {rows:[{released:false}]};
      if(sql.includes('FROM public.bookings'))return {rows:['1','2','3'].map(id=>({id}))};
      if(sql.includes('FROM public.auth_sessions'))return {rows:[]};
      if(sql.includes('FROM public.facilities'))return {rows:[{phone:'0000000000',zalo_contact:'0000000001'}]};
      throw new Error('UNEXPECTED_QUERY');
    }
  }
  const spawnImpl=()=>{const child=new EventEmitter();child.kill=()=>{};setTimeout(()=>child.emit('exit',0,null),2);return child;};
  const result=await runManualLauncher({...env,BOOKING_V3_MANUAL_FIXTURE_MANIFEST:'manual_fixture_00000000-0000-4000-8000-000000000000.json'},
    {ClientClass:ReleaseFailClient,dmmf,manifestPath,readManifest:async()=>structuredClone(fixtureManifest),verifyFixtures:async()=>{},spawnImpl,heartbeatMs:1,cwd:'.'});
  assert.equal(result.ok,false); assert.match(result.error,/LOCK_RELEASE_FAILED/);
  await rm(directory,{recursive:true,force:true});
});
