import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MANUAL_SESSION_CLEANUP_CONFIRMATION, assertManualSessionCleanupConfig,
  assertManualSessionManifest, assertOwnedManualGraph, resolveManualSessionManifest,
} from '../scripts/booking-v3-manual-session-cleanup.js';
import { REHEARSAL_CONFIRMATION, rehearsalTarget, rehearsalTargetFingerprint } from '../scripts/booking-v3-rehearsal-safety.js';

const url='postgresql://booking_v3_runner:fixture@127.0.0.1:5432/booking_v3_rehearsal';
const env={NODE_ENV:'development',BOOKING_V3_REHEARSAL_DATABASE_URL:url,
  BOOKING_V3_REHEARSAL_EXPECTED_HOST:'127.0.0.1',BOOKING_V3_REHEARSAL_EXPECTED_DATABASE:'booking_v3_rehearsal',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID:'16949',BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:rehearsalTargetFingerprint(url),
  BOOKING_V3_REHEARSAL_CONFIRM:REHEARSAL_CONFIRMATION};
const target=rehearsalTarget(env);
const fixtureFilename='manual_fixture_00000000-0000-4000-8000-000000000000.json';
const session={run_id:'manual_00000000-0000-4000-8000-000000000000',type:'BOOKING_V3_MANUAL_SESSION',
  database_identity:{host:target.host,port:target.port,database:target.database,user:target.user,oid:target.expectedDatabaseOid,fingerprint:target.fingerprint},
  baseline_booking_ids:['1','2','3'],manual_booking_ids:['20'],baseline_auth_session_ids:[],manual_auth_session_ids:['30','31'],
  fixture_contact_before:{phone:'0000000000',zalo_contact:'0000000001'},
  fixture_manifest:join(process.cwd(),'.booking-v3-rehearsal',fixtureFilename)};
const fixture={records:{users:['10','11','12'],courts:['15'],facilities:['14']}};
const graph={bookings:[{id:'20',customer_id:'10',court_id:'15',confirmed_by_user_id:'11',status:'CONFIRMED',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT'}],
  booking_slots:[{id:'21',booking_id:'20'}],court_slot_locks:[{id:'21'}],reconciliation_events:[{id:'22',booking_id:'20',actor_user_id:'10'}],
  notifications:[{id:'23',booking_id:'20',recipient_id:'11'}],auth_sessions:[{id:'30',user_id:'10'},{id:'31',user_id:'11'}],
  payment_proofs:[],refunds:[],reviews:[],facility:[{id:'14',phone:'0000000000',zalo_contact:'0000000001'}]};

test('manual session cleanup needs its own exact approval and pinned target',()=>{
  assert.throws(()=>assertManualSessionCleanupConfig(env),/CONFIRMATION_REQUIRED/);
  assert.equal(assertManualSessionCleanupConfig({...env,BOOKING_V3_MANUAL_SESSION_CLEANUP_CONFIRM:MANUAL_SESSION_CLEANUP_CONFIRMATION}),true);
});

test('manual session manifest and path are exact and target-bound',()=>{
  assert.equal(assertManualSessionManifest(structuredClone(session),target).manual_booking_ids[0],'20');
  assert.match(resolveManualSessionManifest('manual_00000000-0000-4000-8000-000000000000.json'),/\.booking-v3-rehearsal/);
  assert.throws(()=>resolveManualSessionManifest('../manual_00000000-0000-4000-8000-000000000000.json'),/MANIFEST_INVALID/);
  assert.throws(()=>assertManualSessionManifest({...session,fixture_manifest:join(process.cwd(),fixtureFilename)},target),/FIXTURE_MANIFEST_INVALID/);
  assert.throws(()=>assertManualSessionManifest({...session,fixture_manifest:join(process.cwd(),'.booking-v3-rehearsal','fixture.json')},target),/FIXTURE_MANIFEST_INVALID/);
  assert.throws(()=>assertManualSessionManifest({...session,database_identity:{...session.database_identity,oid:'1'}},target),/TARGET_MISMATCH/);
});

test('graph ownership accepts exact Direct rows and rejects unrecorded, foreign or financial records',()=>{
  const preview=assertOwnedManualGraph(structuredClone(session),fixture,structuredClone(graph));
  assert.deepEqual(preview.bookings,['20']);
  assert.throws(()=>assertOwnedManualGraph(session,fixture,{...structuredClone(graph),bookings:[...graph.bookings,{...graph.bookings[0],id:'24'}]}),/BOOKING_IDS_INCOMPLETE/);
  assert.throws(()=>assertOwnedManualGraph(session,fixture,{...structuredClone(graph),bookings:[{...graph.bookings[0],customer_id:'999'}]}),/OWNERSHIP_INVALID/);
  assert.throws(()=>assertOwnedManualGraph(session,fixture,{...structuredClone(graph),refunds:[{id:'40',booking_id:'20',status:'PENDING'}]}),/FINANCIAL_OR_REVIEW_DEPENDENCY/);
});

test('inspection is read-only and cleanup is exact-id, ordered and preserves evidence',async()=>{
  const source=await readFile(new URL('../scripts/booking-v3-manual-session-cleanup.js',import.meta.url),'utf8');
  const inspect=source.slice(source.indexOf('export async function inspectManualSession'),source.indexOf('async function deleteIds'));
  assert.match(inspect,/REPEATABLE READ READ ONLY/);
  assert.doesNotMatch(inspect,/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/i);
  const cleanup=source.slice(source.indexOf('export async function cleanupManualSession'));
  assert.doesNotMatch(cleanup,/TRUNCATE|DELETE FROM .*LIKE/i);
  assert.match(cleanup,/PREVIEW_REQUIRED/);
  assert.match(cleanup,/PREVIEW_STALE/);
  assert.match(cleanup,/verifyMigratedFixtures/);
  assert.match(cleanup,/value\.status\.cleanup='FAIL'/);
  const order=['notifications','booking_reconciliation_events','court_slot_locks','booking_slots','bookings','auth_sessions'];
  for(let index=1;index<order.length;index++)assert.ok(cleanup.indexOf(`'${order[index-1]}'`)<cleanup.indexOf(`'${order[index]}'`));
});
