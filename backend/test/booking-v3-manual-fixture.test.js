import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  MANUAL_FIXTURE_CLEANUP_CONFIRMATION, MANUAL_FIXTURE_SETUP_CONFIRMATION,
  assertFixtureCleanupConfig, assertFixtureSetupConfig, assertManualFixtureManifest,
  createManualFixture, manualFacilityLifecycleValid, manualFixtureSafeError, resolveManualFixtureManifest, setupManualFixture,
} from '../scripts/booking-v3-manual-fixture.js';
import { readRehearsalManifest, writeRehearsalManifest } from '../scripts/booking-v3-rehearsal-manifest.js';
import { REHEARSAL_CONFIRMATION, rehearsalTarget, rehearsalTargetFingerprint } from '../scripts/booking-v3-rehearsal-safety.js';

const url='postgresql://booking_v3_runner:fixture@127.0.0.1:5432/booking_v3_rehearsal';
const baseEnv={NODE_ENV:'development',BOOKING_V3_REHEARSAL_DATABASE_URL:url,
  BOOKING_V3_REHEARSAL_EXPECTED_HOST:'127.0.0.1',BOOKING_V3_REHEARSAL_EXPECTED_DATABASE:'booking_v3_rehearsal',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID:'16949',BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:rehearsalTargetFingerprint(url),
  BOOKING_V3_REHEARSAL_CONFIRM:REHEARSAL_CONFIRMATION};
const passwords={BOOKING_V3_MANUAL_CUSTOMER_PASSWORD:'Customer1234',BOOKING_V3_MANUAL_OWNER_PASSWORD:'Owner1234',
  BOOKING_V3_MANUAL_ADMIN_PASSWORD:'Admin1234'};
const records={users:['101','102','103'],owner_requests:['104'],owner_profiles:['102'],facilities:['105'],courts:['106'],
  price_rules:['107'],cancellation_policies:['108'],bank_accounts:[]};

test('manual fixture setup and cleanup require independent exact confirmations',()=>{
  assert.throws(()=>assertFixtureSetupConfig({...baseEnv,...passwords}),/SETUP_CONFIRMATION_REQUIRED/);
  assert.doesNotThrow(()=>assertFixtureSetupConfig({...baseEnv,...passwords,BOOKING_V3_MANUAL_FIXTURE_CONFIRM:MANUAL_FIXTURE_SETUP_CONFIRMATION}));
  assert.throws(()=>assertFixtureCleanupConfig(baseEnv),/CLEANUP_CONFIRMATION_REQUIRED/);
  assert.equal(assertFixtureCleanupConfig({...baseEnv,BOOKING_V3_MANUAL_FIXTURE_CLEANUP_CONFIRM:MANUAL_FIXTURE_CLEANUP_CONFIRMATION}),true);
});

test('manual fixture rejects weak/equal passwords and every non-pinned target',()=>{
  const confirmed={...baseEnv,...passwords,BOOKING_V3_MANUAL_FIXTURE_CONFIRM:MANUAL_FIXTURE_SETUP_CONFIRMATION};
  assert.throws(()=>assertFixtureSetupConfig({...confirmed,BOOKING_V3_MANUAL_OWNER_PASSWORD:'Customer1234'}),/PASSWORDS_MUST_DIFFER/);
  assert.throws(()=>assertFixtureSetupConfig({...confirmed,BOOKING_V3_MANUAL_ADMIN_PASSWORD:'Owner1234'}),/PASSWORDS_MUST_DIFFER/);
  assert.throws(()=>assertFixtureSetupConfig({...confirmed,BOOKING_V3_MANUAL_CUSTOMER_PASSWORD:'short'}),/CUSTOMER_PASSWORD_INVALID/);
  assert.throws(()=>assertFixtureSetupConfig({...confirmed,BOOKING_V3_MANUAL_OWNER_PASSWORD:'short'}),/OWNER_PASSWORD_INVALID/);
  assert.throws(()=>assertFixtureSetupConfig({...confirmed,BOOKING_V3_MANUAL_ADMIN_PASSWORD:'short'}),/ADMIN_PASSWORD_INVALID/);
  const remote='postgresql://booking_v3_runner:fixture@db.example.invalid:5432/booking_v3_rehearsal';
  assert.throws(()=>assertFixtureSetupConfig({...confirmed,BOOKING_V3_REHEARSAL_DATABASE_URL:remote,
    BOOKING_V3_REHEARSAL_EXPECTED_HOST:'db.example.invalid',BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:rehearsalTargetFingerprint(remote)}),/TARGET_INVALID/);
  assert.throws(()=>assertFixtureSetupConfig({...confirmed,BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID:'999'}),/TARGET_INVALID/);
  assert.throws(()=>assertFixtureSetupConfig({...confirmed,BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:'0'.repeat(24)}),/FINGERPRINT_MISMATCH/);
});

test('manual fixture diagnostics prefer a bounded safe error code over localized messages',()=>{
  assert.equal(manualFixtureSafeError({code:'VALIDATION_ERROR',message:'Thông tin không hợp lệ.'}),'VALIDATION_ERROR');
  assert.equal(manualFixtureSafeError({code:'unsafe-code',message:'Thông tin không hợp lệ.'}),'Th_ng_tin_kh_ng_h_p_l__');
});

test('password environment values are removed before hashing and cannot reach setup after hash failure',async()=>{
  const isolated={...baseEnv,...passwords,BOOKING_V3_MANUAL_FIXTURE_CONFIRM:MANUAL_FIXTURE_SETUP_CONFIRMATION};
  await assert.rejects(setupManualFixture(isolated,{hash:async()=>{throw new Error('HASH_FAILED');}}),/HASH_FAILED/);
  assert.equal(isolated.BOOKING_V3_MANUAL_CUSTOMER_PASSWORD,undefined);
  assert.equal(isolated.BOOKING_V3_MANUAL_OWNER_PASSWORD,undefined);
  assert.equal(isolated.BOOKING_V3_MANUAL_ADMIN_PASSWORD,undefined);
});

test('manual fixture manifest accepts exact IDs only and carries no secret fields',()=>{
  const target=rehearsalTarget(baseEnv);
  const manifest={run_id:'manual_fixture_00000000-0000-4000-8000-000000000000',type:'BOOKING_V3_MANUAL_FIXTURE',
    database_identity:{host:target.host,port:target.port,database:target.database,user:target.user,oid:target.expectedDatabaseOid,fingerprint:target.fingerprint},
    records:structuredClone(records)};
  assert.equal(assertManualFixtureManifest(manifest,target).records.users.length,3);
  const serialized=JSON.stringify(manifest);
  assert.doesNotMatch(serialized,/password|token|database_url/i);
  assert.throws(()=>assertManualFixtureManifest({...manifest,records:{...records,users:['101']}},target),/RECORDS_INVALID/);
  assert.throws(()=>assertManualFixtureManifest({...manifest,database_identity:{...manifest.database_identity,oid:'1'}},target),/TARGET_MISMATCH/);
});

test('manifest path cannot escape the private rehearsal directory',()=>{
  assert.match(resolveManualFixtureManifest('manual_fixture_00000000-0000-4000-8000-000000000000.json'),/\.booking-v3-rehearsal/);
  for(const value of ['../manual_fixture_00000000-0000-4000-8000-000000000000.json','manifest.json','manual_fixture_bad.json'])
    assert.throws(()=>resolveManualFixtureManifest(value),/MANIFEST_INVALID/);
});

test('tooling statically preserves read-only verifier and exact-id cleanup boundaries',async()=>{
  const source=await readFile(new URL('../scripts/booking-v3-manual-fixture.js',import.meta.url),'utf8');
  assert.match(source,/status,submitted_at,reviewed_by,reviewed_at,created_at,updated_at/);
  assert.match(source,/ACTIVE.*\$6,\$5,\$6,\$6,\$6/s);
  const verifier=source.slice(source.indexOf('export async function verifyManualFixtureOnClient'),source.indexOf('export async function setupManualFixture'));
  assert.match(verifier,/REPEATABLE READ READ ONLY/);
  assert.doesNotMatch(verifier,/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/i);
  const cleanup=source.slice(source.indexOf('export async function cleanupManualFixture'));
  assert.match(cleanup,/BOOKINGS_REQUIRE_SEPARATE_RECOVERY/);
  assert.match(cleanup,/WHERE \$\{column\}=\$1/);
  assert.doesNotMatch(cleanup,/TRUNCATE|LIKE.*DELETE/i);
  assert.match(cleanup,/rowCount!==1/);
  assert.match(cleanup,/verifyMigratedFixtures/);
  assert.match(source,/pg_try_advisory_lock|acquireCoordinatorLock/);
});

test('manual fixture readiness rejects ACTIVE Facility without submitted lifecycle metadata',()=>{
  const valid={status:'ACTIVE',submitted_at:new Date(),reviewed_by:'103',reviewed_at:new Date(),rejection_reason:null,suspended_at:null,suspension_reason:null};
  assert.equal(manualFacilityLifecycleValid(valid),true);
  assert.equal(manualFacilityLifecycleValid({...valid,submitted_at:null}),false);
  assert.equal(manualFacilityLifecycleValid({...valid,rejection_reason:'unexpected'}),false);
});

test('fixture creation failure is serialized, rolls back, and leaves exact recovery evidence',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'manual-fixture-'));
  const path=join(directory,'manifest.json');
  await writeRehearsalManifest(path,{records:Object.fromEntries(Object.keys(records).map(key=>[key,[]])),pending_operations:[],updated_at:new Date().toISOString()});
  let nextId=100; const queries=[];
  const client={async query(sql){queries.push(sql);
    if(sql.includes("locktype='advisory'"))return{rows:[{held:true}]};
    if(sql.includes('_prisma_migrations'))return{rows:['20260922000000_init','20261015000000_booking_v2_foundation','20261017000000_recurring_booking_foundation','20261027000000_booking_v3_reconciliation','20261028000000_booking_v3_vietqr_notification','20261029000000_booking_v3_notification_events','20261030000000_booking_v3_direct_contact'].map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}))};
    if(sql.startsWith('SELECT\n    (SELECT count'))return{rows:[{users:0,facilities:0}]};
    if(sql.includes('clock_timestamp() AS now'))return{rows:[{now:new Date()}]};
    if(sql.includes('INSERT INTO facilities'))throw new Error('SIMULATED_INSERT_FAILURE');
    if(sql.includes('INSERT INTO'))return{rows:[{id:String(nextId++),user_id:String(nextId-1)}],rowCount:1};
    return{rows:[],rowCount:0};
  }};
  await assert.rejects(createManualFixture(client,path,{customer:'hash-a',owner:'hash-b',admin:'hash-c'}),/SIMULATED_INSERT_FAILURE/);
  assert.equal(queries.at(-1),'ROLLBACK');
  assert.equal(queries.filter(sql=>sql.includes('INSERT INTO users')).length,3);
  assert.equal(queries.some(sql=>sql.includes('INSERT INTO courts')),false);
  const manifest=await readRehearsalManifest(path);
  assert.deepEqual(manifest.records.users,['100','101','102']);
  assert.deepEqual(manifest.records.facilities,[]);
  await rm(directory,{recursive:true,force:true});
});
