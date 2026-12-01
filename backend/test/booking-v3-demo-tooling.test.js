import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  DEMO_ADVISORY_LOCK_KEY, DEMO_DATABASE, DEMO_USER, assertDemoIdentity,
  demoBootstrapTarget, demoPgConfig, demoTarget, demoTargetFingerprint, inspectDemoTarget,
} from '../scripts/booking-v3-demo-safety.js';
import { REHEARSAL_ADVISORY_LOCK_KEY } from '../scripts/run-booking-v3-integration.js';
import { assertDemoMigrationApproval } from '../scripts/run-booking-v3-demo-migration.js';
import {
  DEMO_CLOUDINARY_CONFIRMATION, createdSince, demoBackendEnv, demoCloudinaryEnv, demoIdSnapshot,
} from '../scripts/run-booking-v3-demo.js';
import { assertDemoAdminInput } from '../scripts/setup-booking-v3-demo-admin.js';

const url = 'postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/booking_v3_demo';
const base = { NODE_ENV:'development', BOOKING_V3_DEMO_DATABASE_URL:url };
const pinned = { ...base, BOOKING_V3_DEMO_EXPECTED_DATABASE_OID:'20001',
  BOOKING_V3_DEMO_TARGET_FINGERPRINT:demoTargetFingerprint(url) };

test('demo target is local, dedicated and cannot be redirected by expected environment values', () => {
  const target = demoTarget(pinned);
  assert.equal(target.database, DEMO_DATABASE); assert.equal(target.user, DEMO_USER);
  assert.throws(() => demoBootstrapTarget({ ...base, BOOKING_V3_DEMO_DATABASE_URL:url.replace('booking_v3_demo','sanCauLong') }), /TARGET_INVALID/);
  assert.throws(() => demoBootstrapTarget({ ...base, BOOKING_V3_DEMO_DATABASE_URL:url.replace('127.0.0.1','localhost') }), /TARGET_INVALID/);
  assert.throws(() => demoBootstrapTarget({ ...base, BOOKING_V3_DEMO_DATABASE_URL:url.replace('booking_v3_demo_runner','booking_v3_runner') }), /TARGET_INVALID/);
});
test('OID and fingerprint are mandatory pins and rehearsal OID is rejected', () => {
  assert.throws(() => demoTarget(base), /MISSING_PINNED_IDENTITY/);
  assert.throws(() => demoTarget({ ...pinned, BOOKING_V3_DEMO_TARGET_FINGERPRINT:'0'.repeat(24) }), /FINGERPRINT_MISMATCH/);
  assert.throws(() => demoTarget({ ...pinned, BOOKING_V3_DEMO_EXPECTED_DATABASE_OID:'16949' }), /REHEARSAL_IDENTITY_FORBIDDEN/);
});
test('demo pg sessions are pinned to UTC for Prisma timestamptz correctness', () => {
  const config=demoPgConfig(pinned);
  assert.equal(config.options,'-c timezone=UTC');
  assert.equal(Object.hasOwn(config,'connectionString'),false);
});
test('live identity requires read-only loopback and exact pinned OID', () => {
  const target=demoTarget(pinned), identity={database_name:DEMO_DATABASE,database_user:DEMO_USER,schema_name:'public',read_only:'on',server_address:'127.0.0.1/32',server_port:5432,database_oid:'20001'};
  assert.equal(assertDemoIdentity(target,identity).databaseOid,'20001');
  assert.throws(()=>assertDemoIdentity(target,{...identity,database_oid:'20002'}),/OID_MISMATCH/);
  assert.throws(()=>assertDemoIdentity(target,{...identity,server_address:'192.168.1.5/32'}),/LOOPBACK/);
});
test('inspection opens REPEATABLE READ READ ONLY and always rolls back', async () => {
  const calls=[]; const client={query:async(sql)=>{calls.push(sql);if(sql.includes('SELECT current_database'))return{rows:[{database_name:DEMO_DATABASE,database_user:DEMO_USER,schema_name:'public',read_only:'on',server_address:'127.0.0.1/32',server_port:5432,database_oid:'20001'}]};return{rows:[]}}};
  await inspectDemoTarget(client,demoTarget(pinned));
  assert.match(calls[0],/REPEATABLE READ READ ONLY/); assert.equal(calls.at(-1),'ROLLBACK');
});
test('demo lock namespace and manifest namespace are separate from rehearsal', () => {
  assert.notEqual(DEMO_ADVISORY_LOCK_KEY, REHEARSAL_ADVISORY_LOCK_KEY);
  const source=readFileSync(new URL('../scripts/booking-v3-demo-manifest.js',import.meta.url),'utf8');
  assert.match(source,/\.booking-v3-demo/); assert.doesNotMatch(source,/\.booking-v3-rehearsal/);
});
test('migration requires two approvals and launcher child cannot inherit production URLs', () => {
  assert.throws(()=>assertDemoMigrationApproval(pinned),/APPROVAL_REQUIRED/);
  assert.throws(()=>assertDemoMigrationApproval({...pinned,BOOKING_V3_DEMO_CONFIRM:'I_APPROVE_BOOKING_V3_DEMO_WRITES'}),/MIGRATION_APPROVAL_REQUIRED/);
  const target=demoTarget(pinned); const child=demoBackendEnv({PATH:'x',DATABASE_URL:'production',DIRECT_URL:'production'},target);
  assert.equal(child.DATABASE_URL,url); assert.equal(child.DIRECT_URL,undefined);
  assert.equal(child.BOOKING_V3_DEMO_MANUAL,'1'); assert.equal(child.BIND_HOST,'127.0.0.1');
});
test('demo Cloudinary stays disabled and generic Cloudinary credentials are never inherited', () => {
  const target=demoTarget(pinned);
  const child=demoBackendEnv({PATH:'x',CLOUDINARY_CLOUD_NAME:'generic-name',CLOUDINARY_API_KEY:'generic-key',CLOUDINARY_API_SECRET:'generic-secret'},target);
  assert.equal(child.CLOUDINARY_CLOUD_NAME,undefined);
  assert.equal(child.CLOUDINARY_API_KEY,undefined);
  assert.equal(child.CLOUDINARY_API_SECRET,undefined);
});
test('demo Cloudinary requires its independent acknowledgement before mapping credentials', () => {
  const secret='fixture-demo-secret';
  const values={
    BOOKING_V3_DEMO_CLOUDINARY_CLOUD_NAME:'fixture-demo-cloud',
    BOOKING_V3_DEMO_CLOUDINARY_API_KEY:'fixture-demo-key',
    BOOKING_V3_DEMO_CLOUDINARY_API_SECRET:secret,
  };
  assert.throws(()=>demoCloudinaryEnv(values),error=>error.message==='BOOKING_V3_DEMO_CLOUDINARY_APPROVAL_REQUIRED'&&!error.message.includes(secret));
  assert.throws(()=>demoCloudinaryEnv({...values,BOOKING_V3_DEMO_CLOUDINARY_CONFIRM:'wrong'}),error=>error.message==='BOOKING_V3_DEMO_CLOUDINARY_APPROVAL_REQUIRED'&&!error.message.includes(secret));
});
test('demo Cloudinary fails closed when any dedicated value is missing', () => {
  const complete={
    BOOKING_V3_DEMO_CLOUDINARY_CLOUD_NAME:'fixture-demo-cloud',
    BOOKING_V3_DEMO_CLOUDINARY_API_KEY:'fixture-demo-key',
    BOOKING_V3_DEMO_CLOUDINARY_API_SECRET:'fixture-demo-secret',
    BOOKING_V3_DEMO_CLOUDINARY_CONFIRM:DEMO_CLOUDINARY_CONFIRMATION,
  };
  for (const key of ['BOOKING_V3_DEMO_CLOUDINARY_CLOUD_NAME','BOOKING_V3_DEMO_CLOUDINARY_API_KEY','BOOKING_V3_DEMO_CLOUDINARY_API_SECRET']) {
    const incomplete={...complete}; delete incomplete[key];
    assert.throws(()=>demoCloudinaryEnv(incomplete),error=>error.message==='BOOKING_V3_DEMO_CLOUDINARY_MISSING_REQUIRED_CONFIG'&&!error.message.includes('fixture-demo-secret'));
  }
});
test('approved dedicated demo Cloudinary values map exactly only into the backend child', () => {
  const input={
    BOOKING_V3_DEMO_CLOUDINARY_CLOUD_NAME:'fixture-demo-cloud',
    BOOKING_V3_DEMO_CLOUDINARY_API_KEY:'fixture-demo-key',
    BOOKING_V3_DEMO_CLOUDINARY_API_SECRET:'fixture-demo-secret',
    BOOKING_V3_DEMO_CLOUDINARY_CONFIRM:DEMO_CLOUDINARY_CONFIRMATION,
    CLOUDINARY_API_SECRET:'generic-must-not-win',
  };
  assert.deepEqual(demoCloudinaryEnv(input),{
    CLOUDINARY_CLOUD_NAME:'fixture-demo-cloud',
    CLOUDINARY_API_KEY:'fixture-demo-key',
    CLOUDINARY_API_SECRET:'fixture-demo-secret',
    CLOUDINARY_FOLDER_MODE:'dynamic',
  });
  const child=demoBackendEnv(input,demoTarget(pinned));
  assert.equal(child.CLOUDINARY_CLOUD_NAME,'fixture-demo-cloud');
  assert.equal(child.CLOUDINARY_API_KEY,'fixture-demo-key');
  assert.equal(child.CLOUDINARY_API_SECRET,'fixture-demo-secret');
  assert.equal(child.CLOUDINARY_FOLDER_MODE,'dynamic');
  assert.equal(child.BOOKING_V3_DEMO_CLOUDINARY_API_SECRET,undefined);
  assert.equal(child.BOOKING_V3_DEMO_CLOUDINARY_CONFIRM,undefined);
});
test('demo Cloudinary is mapped only at the post-preflight guarded child spawn and is absent from the manifest', () => {
  const source=readFileSync(new URL('../scripts/run-booking-v3-demo.js',import.meta.url),'utf8');
  assert.ok(source.indexOf("value.status.preflight = 'PASS'") < source.indexOf('env: demoBackendEnv(env, target)'));
  const manifestSource=readFileSync(new URL('../scripts/booking-v3-demo-manifest.js',import.meta.url),'utf8');
  assert.doesNotMatch(manifestSource,/CLOUDINARY|API_SECRET/);
});
test('session manifest diff is exact-ID based and never broad-prefix based', () => {
  assert.deepEqual(createdSince({users:['1'],bookings:['4']},{users:['1','2'],bookings:['4','9']}),{users:['2'],bookings:['9']});
  const source=readFileSync(new URL('../scripts/run-booking-v3-demo.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/DELETE|TRUNCATE|DROP TABLE/i);
});
test('session snapshot uses the composite Favorite primary key instead of a nonexistent id column', async () => {
  const calls = [];
  const client = { query: async sql => {
    calls.push(sql);
    if (/FROM public\.favorites/.test(sql)) {
      if (/SELECT\s+"id"/i.test(sql)) throw new Error('column "id" does not exist');
      return { rows: [{ id: '44:8' }] };
    }
    return { rows: [] };
  } };
  const snapshot = await demoIdSnapshot(client);
  assert.deepEqual(snapshot.favorites, ['44:8']);
  assert.equal(calls.filter(sql => /FROM public\.favorites/.test(sql)).length, 1);
  assert.match(calls.find(sql => /FROM public\.favorites/.test(sql)), /user_id::text\|\|':'\|\|facility_id::text/);
});
test('Admin bootstrap requires dedicated approval and a bounded password without logging it', () => {
  const approved={...pinned,BOOKING_V3_DEMO_CONFIRM:'I_APPROVE_BOOKING_V3_DEMO_WRITES'};
  assert.throws(()=>assertDemoAdminInput(approved),/ADMIN_APPROVAL_REQUIRED/);
  assert.throws(()=>assertDemoAdminInput({...approved,BOOKING_V3_DEMO_ADMIN_CONFIRM:'I_APPROVE_BOOKING_V3_DEMO_ADMIN_SETUP',BOOKING_V3_DEMO_ADMIN_PASSWORD:'weak'}),/PASSWORD_INVALID/);
  assert.equal(assertDemoAdminInput({...approved,BOOKING_V3_DEMO_ADMIN_CONFIRM:'I_APPROVE_BOOKING_V3_DEMO_ADMIN_SETUP',BOOKING_V3_DEMO_ADMIN_PASSWORD:'DemoPass123'}).target.database,DEMO_DATABASE);
  const source=readFileSync(new URL('../scripts/setup-booking-v3-demo-admin.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/console\.(?:log|error)\([^\n]*password/i);
  assert.match(source,/RECOVERY_INSPECTION_REQUIRED/);
});
test('normal database configuration has an isolated demo branch and does not load dotenv in it', () => {
  const database=readFileSync(new URL('../src/config/database.js',import.meta.url),'utf8');
  const env=readFileSync(new URL('../src/config/env.js',import.meta.url),'utf8');
  assert.match(database,/BOOKING_V3_DEMO_MANUAL/); assert.match(database,/demoTarget/);
  assert.match(env,/!manualRehearsal && !manualDemo/);
});
