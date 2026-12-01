
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { applicationFailure, assertWorkspace, childEnvironment, runWorkspace } from '../scripts/run-phase11b-app.js';
import { applicationWorkspaceName } from '../scripts/phase11b-local-safety.js';
import { checkpointFailureRecord } from '../scripts/phase11b-execution-diagnostics.js';
import { fixturePrefix, fixtureRoles, fixtureUuid } from './phase11b-fixtures.js';
import { createRequestId } from '../src/modules/bookings/rules.js';
import applicationEvidence from './phase11b-app-reporter.js';
import { prepareFixtures } from './phase11b-fixtures.js';

const backend = fileURLToPath(new URL('../',import.meta.url));
const ownerCancellation = 'Owner confirms recurring series and cancels only the selected occurrence';

test('fixture namespace is repeatable and accepted by real UUID validation',()=>{
  const id='16a18977-310e-4b28-90a4-54d961f6538a';
  assert.equal(fixturePrefix(id),'phase11b-'+id+'-');
  assert.equal(fixtureUuid(id,'request'),fixtureUuid(id,'request'));
  assert.notEqual(fixtureUuid(id,'request'),fixtureUuid(id,'other'));
  assert.equal(createRequestId(fixtureUuid(id,'request')),fixtureUuid(id,'request'));
  assert.deepEqual(new Set(Object.values(fixtureRoles)),new Set(['ADMIN','OWNER','CUSTOMER']));
});

test('isolated generator and test child omit hosted credentials, runtime gates and loader injection',()=>{
  const env={PATH:'test',SYSTEMROOT:'test',DATABASE_URL:'reject',DIRECT_URL:'reject',PGHOST:'reject',
    NODE_OPTIONS:'reject',RESEND_API_KEY:'reject',GOOGLE_CLIENT_SECRET:'reject',CLOUDINARY_API_SECRET:'reject',
    EXCLUSIVE_ROLES_SCHEMA_VERIFIED:'1',BOOKING_TERMS_V2_ENABLED:'1',PHASE11B_LOCAL_PASSWORD:'local-fixture'};
  assert.deepEqual(childEnvironment(env),{PATH:'test',SYSTEMROOT:'test'});
  assert.deepEqual(childEnvironment(env,true),{PATH:'test',SYSTEMROOT:'test',PHASE11B_LOCAL_PASSWORD:'local-fixture'});
});

test('workflow refuses missing or wrong stage approval without invoking database or tools',()=>{
  assert.throws(()=>runWorkspace('run',{}),/PHASE11B_APP_STAGE_APPROVAL_REQUIRED/);
  assert.throws(()=>runWorkspace('cleanup',{PHASE11B_APPROVAL:'I_APPROVE_PHASE11B_APP_RUN'}),/PHASE11B_APP_STAGE_APPROVAL_REQUIRED/);
  assert.throws(()=>runWorkspace('prepare',{PHASE11B_APPROVAL:'I_APPROVE_PHASE11B_APP_PREPARE'}),/PHASE11B_ENCRYPTED_STORAGE_REQUIRED/);
  const authorized={PHASE11B_APPROVAL:'I_APPROVE_PHASE11B_APP_PREPARE',
    PHASE11B_ENCRYPTED_STORAGE_VERIFIED:'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE',PHASE11B_CLUSTER_ROOT:'fixture'};
  assert.throws(()=>runWorkspace('prepare',authorized),/PHASE11B_APP_TARGET_REQUIRED/);
  assert.throws(()=>runWorkspace('prepare',{...authorized,PHASE11B_RUN_ID:'6f58d016-f790-4786-84b3-ba6147523e70'}),
    /PHASE11B_APP_MANIFEST_PIN_REQUIRED/);
});

test('workspace refresh uses a new guarded path while keeping the earlier workspace available as evidence',()=>{
  assert.equal(applicationWorkspaceName,'phase11b-app-11g2');
  assert.doesNotThrow(()=>assertWorkspace(join(backend,applicationWorkspaceName),backend));
  assert.throws(()=>assertWorkspace(join(backend,'phase11b-app'),backend),/PHASE11B_WORKSPACE_PATH/);
});

test('legacy V2 fixture supplies both deadlines and OwnerProfile precedes Facilities',async()=>{
  const order=[];
  const capture=(name,values={})=>({async create({data}){
    order.push([name,data]);
    return {...data,id:BigInt(order.length),...values};
  }});
  const tx={user:{...capture('user'),async count(){return 0;}},facility:{...capture('facility'),async count(){return 0;}},
    authSession:capture('session'),ownerProfile:capture('profile'),court:capture('court'),priceRule:capture('price'),
    bookingSeries:capture('series'),booking:capture('booking'),bookingSlot:capture('slot'),
    paymentProof:capture('proof'),refund:capture('refund'),
    async $queryRawUnsafe(){return [{now:new Date('2026-11-27T00:00:00Z')}];}};
  await prepareFixtures({$transaction:work=>work(tx)},'6f58d016-f790-4786-84b3-ba6147523e70');
  const profiles=order.filter(([name])=>name==='profile');
  assert.equal(profiles.length,2);
  assert.ok(profiles.every(([,data])=>data.provisioning_source==='ADMIN_PROVISIONED'&&data.provisioned_by_admin_id===1n));
  assert.ok(order.findIndex(([name])=>name==='profile')<order.findIndex(([name])=>name==='facility'));
  const [,child]=order.find(([name,data])=>name==='booking'&&data.booking_flow_version===2);
  assert.ok(child.expires_at instanceof Date);
  assert.equal(+child.expires_at,+child.confirmation_expires_at);
});

test('integration reporter persists failed scenario identifiers without SQL, records or passwords',async()=>{
  const formerlyUnnamed=[
    'concurrent slot, idempotency and scoped recovery',
    'M9 constraints reject NULL variant and actor, preserve V2 compatibility',
    'exclusive permissions, snapshot immutability and precise release',
  ];
  const events=[
    {type:'test:stderr',data:{message:'private password'}},
    ...formerlyUnnamed.map(name=>({type:'test:pass',data:{name}})),
    {type:'test:fail',data:{name:ownerCancellation,details:{error:{message:'secret SQL',cause:{
      message:'CANCEL_SELECTED_OCCURRENCE',cause:{code:'23514',detail:'private record',
        stack:'Error: private record\n    at fixture (file:///private-directory/phase11b-app.integration.js:330:9)'},
    }}}}},
    {type:'test:pass',data:{name:'Surprise private account name',skip:true}},
  ];
  const output=[];
  for await (const line of applicationEvidence(events)) output.push(line);
  assert.deepEqual(JSON.parse(output.join('')),{kind:'PHASE11B_APP_TESTS',status:'FAIL',tests:[
    ...formerlyUnnamed.map(name=>({name,status:'PASS',step:null,code:null,line:null})),
    {name:ownerCancellation,status:'FAIL',step:'CANCEL_SELECTED_OCCURRENCE',code:'23514',line:330},
    {name:'UNREGISTERED_TEST',status:'NOT_RUN',step:null,code:null,line:null},
  ]});
});

test('Node reporter identifies the old occurrence-ID TypeError and a failed assertion without printing values',()=>{
  const program = `
    import assert from 'node:assert/strict';
    import test from 'node:test';
    import {scenarioStep} from './test/phase11b-app-reporter.js';
    test(${JSON.stringify(ownerCancellation)}, () =>
      scenarioStep('ASSERT_CONFIRMED_LOCKS', () => {
        const occurrence = { booking_id: '16' };
        BigInt(occurrence.id);
      }));
    test(${JSON.stringify(ownerCancellation)}, () =>
      scenarioStep('ASSERT_PARTIAL_CANCEL_STATE', () => assert.equal('private account', 'private record')));
  `;
  const child = spawnSync(process.execPath,[
    '--test-reporter=./test/phase11b-app-reporter.js','--input-type=module','-e',program,
  ],{cwd:backend,encoding:'utf8',env:childEnvironment(process.env)});
  assert.equal(child.status,1);
  assert.doesNotMatch(child.stdout+child.stderr,/private account|private record|Cannot convert/u);
  assert.deepEqual(JSON.parse(child.stdout).tests,[
    {name:ownerCancellation,status:'FAIL',step:'ASSERT_CONFIRMED_LOCKS',code:'TYPE_ERROR',line:null},
    {name:ownerCancellation,status:'FAIL',step:'ASSERT_PARTIAL_CANCEL_STATE',code:'ERR_ASSERTION',line:null},
  ]);
});

test('application reports a sanitized pre-reporter failure and retains the nested checkpoint cause',()=>{
  const checkpoint=checkpointFailureRecord({stage:'check-app-clean',status:'FAIL',phase:'connect',
    category:'PHASE11B_AUTHENTICATION_FAILED',sqlstate:'28P01',rollback:'NOT_STARTED',detail:'private credential'});
  const error=Object.assign(new Error('PHASE11B_APP_PRECHECK_FAILED'),{checkpoint});
  const result=applicationFailure('run',{phase:'clean_precheck',rollback:'UNKNOWN'},error);
  assert.equal(result.category,'PHASE11B_APP_PRECHECK_FAILED');
  assert.equal(result.checkpoint.phase,'connect');
  assert.equal(result.sqlstate,'28P01');
  assert.equal(result.rollback,'NOT_STARTED');
  assert.doesNotMatch(JSON.stringify(result),/private credential/u);
  assert.equal(checkpointFailureRecord({...checkpoint,category:'PHASE11B_PRIVATE_SECRET'}),null);
  assert.equal(applicationFailure('run',{phase:'integration_reporter',rollback:'UNKNOWN'},
    new Error('PHASE11B_APP_REPORT_UNAVAILABLE')).category,'PHASE11B_APP_REPORT_UNAVAILABLE');
});
