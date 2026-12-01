import assert from 'node:assert/strict';
import test from 'node:test';
import { readUatInputs, uatPgLifecycle } from '../scripts/run-phase12-local-uat.js';
import { assertUatIdentity, localUatConfig, uatApproval } from '../src/config/local-uat.js';

const env = {BOOKING_PHASE12_UAT:'1',NODE_ENV:'development',PHASE12_APPROVAL:uatApproval,PHASE12_PG_PASSWORD:'a'.repeat(64)};

test('native pg_ctl lifecycle never gives the Windows daemon inherited output pipes',()=>{
  const directory = 'E:/fixture path/data';
  const logFile = 'E:/fixture path/postgres.log';
  assert.deepEqual(uatPgLifecycle('start',directory,logFile),{
    args:['start','-D',directory,'-w','-t','30','-l',logFile,'-o','-h 127.0.0.1 -p 55433'],
    stdio:'ignore',timeout:45000,
  });
  assert.deepEqual(uatPgLifecycle('stop',directory),{
    args:['stop','-D',directory,'-w','-t','30','-m','fast'],stdio:'ignore',timeout:45000,
  });
  assert.throws(()=>uatPgLifecycle('--version',directory),/PHASE12_NATIVE_ACTION_INVALID/);
});

test('Phase 12 accepts only a separately approved loopback connection and no hosted configuration',()=>{
  const config = localUatConfig(env);
  assert.deepEqual([config.host,config.port,config.user,config.database],['127.0.0.1',55433,'phase12_local','phase12_website_uat']);
  for (const override of [{NODE_ENV:'production'},{PHASE12_APPROVAL:''},{DATABASE_URL:'unexpected'},{CLOUDINARY_URL:'unexpected'}]) {
    assert.throws(()=>localUatConfig({...env,...override}),/PHASE12_CONFIGURATION_BLOCKED/);
  }
});

test('Phase 12 rejects the rehearsal identity, alternate users, ports and data directories',()=>{
  const directory='E:/BOOKING_REHEARSAL/phase12-uat-e211c6e1-cf2f-4a9f-ba0a-7e3f150debca/data';
  const row={db:'phase12_website_uat',role:'phase12_local',session_role:'phase12_local',host:'127.0.0.1',port:55433,
    directory,version:'170011',listeners:'127.0.0.1'};
  assert.doesNotThrow(()=>assertUatIdentity(row,directory));
  for (const change of [{db:'phase11b_rehearsal'},{role:'postgres'},{port:55432},{directory:directory+'/other'},{version:'170010'},{listeners:'*'}]) {
    assert.throws(()=>assertUatIdentity({...row,...change},directory),/PHASE12_IDENTITY_BLOCKED/);
  }
  assert.throws(()=>assertUatIdentity(row,undefined),/PHASE12_IDENTITY_BLOCKED/);
});

test('UAT pins the complete successor SQL chain and uses only the preparation manifest fixture',()=>{
  const inputs = readUatInputs();
  assert.equal(inputs.sql.length,13);
  assert.equal(inputs.fixture.key,'UAT12-BOOKABLE-01');
  assert.equal(inputs.fixture.zalo,null);
  assert.equal(inputs.fixture.courts.length,3);
});
