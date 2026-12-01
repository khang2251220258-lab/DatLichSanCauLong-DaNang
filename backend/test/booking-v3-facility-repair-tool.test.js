import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  EXACT_REPAIR_SCOPE, FACILITY_REPAIR_CONFIRMATION, RECONSTRUCTION_POLICY,
  assertExactRepairReport, assertExactRepairRows, assertPreservationUnchanged, assertRepairApplyAuthorization,
  canonicalTimestamp, classifyRecoveryState, createRepairJournal, executeExactFacilityUpdates, parseRepairMode,
  readFacilityRows,
  readManifestForRecovery, resolveRepairJournal, synchronizeManualManifest,
} from '../scripts/repair-booking-v3-facilities-exact.js';
import { REHEARSAL_CONFIRMATION, rehearsalTarget, rehearsalTargetFingerprint } from '../scripts/booking-v3-rehearsal-safety.js';

const url='postgresql://booking_v3_runner:secret@127.0.0.1:5432/booking_v3_rehearsal';
const env=overrides=>({NODE_ENV:'development',BOOKING_V3_REHEARSAL_DATABASE_URL:url,
  BOOKING_V3_REHEARSAL_EXPECTED_HOST:'127.0.0.1',BOOKING_V3_REHEARSAL_EXPECTED_DATABASE:'booking_v3_rehearsal',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID:'16949',BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:rehearsalTargetFingerprint(url),...overrides});
const approved={...env(),BOOKING_V3_REHEARSAL_CONFIRM:REHEARSAL_CONFIRMATION,BOOKING_V3_FACILITY_REPAIR_CONFIRM:FACILITY_REPAIR_CONFIRMATION};
const applyArgs=['--apply',`--confirm=${FACILITY_REPAIR_CONFIRMATION}`];

const rows=()=>EXACT_REPAIR_SCOPE.map(value=>({id:value.id,name:value.name,owner_id:value.owner_id,status:'ACTIVE',submitted_at:null,
  reviewed_by:value.reviewed_by,reviewed_at:value.reviewed_at,rejection_reason:null,suspended_at:null,suspension_reason:null,
  created_at:value.reviewed_at,updated_at:value.reviewed_at,reviewer_exists:true,reviewer_role:'ADMIN',reviewer_status:'ACTIVE',
  address:'x',district:'Phường Hải Châu',phone:'0900000000',zalo_contact:null,description:null,latitude:null,longitude:null,
  opening_time:'06:00:00',closing_time:'23:00:00'}));

test('CLI defaults to PLAN and APPLY requires independent process and CLI confirmations',()=>{
  assert.equal(parseRepairMode([]),'PLAN');
  assert.equal(parseRepairMode(['--plan']),'PLAN');
  assert.equal(parseRepairMode(applyArgs),'APPLY');
  assert.equal(parseRepairMode(['--inspect-recovery']),'RECOVERY_INSPECT');
  assert.equal(parseRepairMode(['--post-verify']),'POST_VERIFY');
  assert.throws(()=>parseRepairMode(['--plan','--apply']),/MODE_INVALID/);
  assert.throws(()=>parseRepairMode(['--apply','--post-verify']),/MODE_INVALID/);
  assert.throws(()=>assertRepairApplyAuthorization(approved,[]),/APPLY_FLAG_REQUIRED/);
  assert.throws(()=>assertRepairApplyAuthorization(env(),applyArgs),/APPROVAL_REQUIRED/);
  assert.throws(()=>assertRepairApplyAuthorization({...approved,BOOKING_V3_FACILITY_REPAIR_CONFIRM:'wrong'},applyArgs),/APPROVAL_REQUIRED/);
  assert.throws(()=>assertRepairApplyAuthorization(approved,['--apply','--confirm=wrong']),/APPROVAL_REQUIRED/);
  assert.equal(assertRepairApplyAuthorization(approved,applyArgs),true);
});

test('repair journal path is confined to the private rehearsal directory',()=>{
  assert.match(resolveRepairJournal('facility_repair_00000000-0000-4000-8000-000000000000.json'),/\.booking-v3-rehearsal/);
  for(const value of ['../facility_repair_00000000-0000-4000-8000-000000000000.json','repair.json','facility_repair_bad.json'])
    assert.throws(()=>resolveRepairJournal(value),/JOURNAL_PATH_INVALID/);
});

test('rehearsal target rejects non-development, wrong host port database user OID fingerprint and production URL',()=>{
  const cases=[
    env({NODE_ENV:'production'}),env({BOOKING_V3_REHEARSAL_EXPECTED_HOST:'localhost'}),
    env({BOOKING_V3_REHEARSAL_DATABASE_URL:'postgresql://booking_v3_runner:x@127.0.0.1:5433/booking_v3_rehearsal'}),
    env({BOOKING_V3_REHEARSAL_EXPECTED_DATABASE:'postgres'}),
    env({BOOKING_V3_REHEARSAL_DATABASE_URL:'postgresql://wrong:x@127.0.0.1:5432/booking_v3_rehearsal'}),
    env({BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID:'1'}),env({BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:'0'.repeat(24)}),
    env({BOOKING_V3_REHEARSAL_DATABASE_URL:'postgresql://booking_v3_runner:x@db.example.invalid:5432/sanCauLong'}),
  ];
  for(const value of cases)assert.throws(()=>rehearsalTarget(value),/TARGET_INVALID|FINGERPRINT_MISMATCH/);
});

test('exact predicates reject missing IDs, marker owner reviewer status timestamp and metadata drift',async t=>{
  assert.equal(assertExactRepairRows(rows()),true);
  const cases=[
    ['missing',rows().slice(0,1)],['marker',rows().map((r,i)=>i?{...r,name:'wrong'}:r)],
    ['owner',rows().map((r,i)=>i?{...r,owner_id:'999'}:r)],['reviewer',rows().map((r,i)=>i?{...r,reviewed_by:'999'}:r)],
    ['reviewer missing',rows().map((r,i)=>i?{...r,reviewer_exists:false}:r)],
    ['reviewer role',rows().map((r,i)=>i?{...r,reviewer_role:'CUSTOMER'}:r)],
    ['reviewer status',rows().map((r,i)=>i?{...r,reviewer_status:'INACTIVE'}:r)],
    ['status',rows().map((r,i)=>i?{...r,status:'PENDING'}:r)],['submitted',rows().map((r,i)=>i?{...r,submitted_at:r.reviewed_at}:r)],
    ['reviewed_at',rows().map((r,i)=>i?{...r,reviewed_at:'2026-01-01T00:00:00.000Z'}:r)],
    ['rejection',rows().map((r,i)=>i?{...r,rejection_reason:'x'}:r)],['suspension',rows().map((r,i)=>i?{...r,suspended_at:r.reviewed_at,suspension_reason:'x'}:r)],
  ];
  for(const [name,value] of cases)await t.test(name,()=>assert.throws(()=>assertExactRepairRows(value),/MISMATCH|STALE/));
  const repaired=rows().map(row=>({...row,submitted_at:row.reviewed_at}));
  assert.equal(assertExactRepairRows(repaired,{repaired:true}),true);
  assert.throws(()=>assertExactRepairRows(repaired),/ALREADY_APPLIED/);
});

test('TIMESTAMPTZ values use one canonical UTC millisecond representation',()=>{
  assert.equal(canonicalTimestamp('2026-10-31T12:03:44.307+07:00'),'2026-10-31T05:03:44.307Z');
  assert.equal(canonicalTimestamp('2026-10-31T05:03:44.307Z'),'2026-10-31T05:03:44.307Z');
  assert.equal(canonicalTimestamp(new Date('2026-10-27T18:41:14.364+07:00')),'2026-10-27T11:41:14.364Z');
  assert.throws(()=>canonicalTimestamp('not-an-instant'),/TIMESTAMP_INVALID/);
  assert.throws(()=>canonicalTimestamp('2026-10-31T05:03:44.307'),/TIMESTAMP_INVALID/);
  assert.throws(()=>canonicalTimestamp('2026-10-31T05:03:44Z'),/TIMESTAMP_INVALID/);
  assert.throws(()=>assertExactRepairRows(rows().map((row,index)=>index?{...row,reviewed_at:'2026-10-31T05:03:44.308Z'}:row)),/PREDICATE_MISMATCH/);
});

test('PLAN and APPLY share the exact report predicate validator',()=>{
  assert.equal(assertExactRepairReport({facilities:[...rows(),{id:'999',name:'unrelated'}]}),true);
  assert.throws(()=>assertExactRepairReport({facilities:rows().map((row,index)=>index?{...row,owner_id:'999'}:row)}),/PREDICATE_MISMATCH/);
  assert.throws(()=>assertExactRepairReport({facilities:rows().map((row,index)=>index?{...row,reviewed_at:'2026-10-31T12:03:44.307Z'}:row)}),/PREDICATE_MISMATCH/);
});

test('locking query locks exact Facility rows only while retaining reviewer validation columns',async()=>{
  const calls=[];
  const client={async query(sql,params){calls.push({sql,params});return{rows:rows()};}};
  assert.equal((await readFacilityRows(client,true)).length,2);
  assert.match(calls[0].sql,/LEFT JOIN users u ON u\.id=f\.reviewed_by/);
  assert.match(calls[0].sql,/WHERE f\.id=ANY\(\$1::bigint\[\]\)/);
  assert.match(calls[0].sql,/FOR UPDATE OF f$/);
  assert.doesNotMatch(calls[0].sql,/FOR UPDATE(?:\s*)$/);
  assert.deepEqual(calls[0].params,[['1','8']]);
});

test('exact update executor permits only two one-row updates',async t=>{
  const calls=[];const client={async query(sql,params){calls.push({sql,params});return{rowCount:1};}};
  assert.equal(await executeExactFacilityUpdates(client),2);assert.equal(calls.length,2);
  assert.deepEqual(calls.map(value=>value.params[0]),['1','8']);
  assert.ok(calls.every(value=>value.params[4] instanceof Date));
  assert.deepEqual(calls.map(value=>value.params[4].toISOString()),EXACT_REPAIR_SCOPE.map(value=>value.reviewed_at));
  assert.ok(calls.every(value=>/UPDATE facilities SET submitted_at=reviewed_at/.test(value.sql)));
  assert.ok(calls.every(value=>/WHERE id=\$1/.test(value.sql)&&/submitted_at IS NULL/.test(value.sql)));
  await t.test('zero rows',()=>assert.rejects(executeExactFacilityUpdates({query:async()=>({rowCount:0})}),/AFFECTED_ROWS_INVALID/));
  await t.test('more than one row',()=>assert.rejects(executeExactFacilityUpdates({query:async()=>({rowCount:2})}),/AFFECTED_ROWS_INVALID/));
});

test('journal is exact, non-secret and records synthetic timestamp policy',()=>{
  const target=rehearsalTarget(env());const report={current_baseline_fingerprint:'old',projected_baseline_fingerprint:'new',manifest_baseline_fingerprint:'old'};
  const journal=createRepairJournal({runId:'00000000-0000-4000-8000-000000000000',target,report,manifestPath:'manual_fixture_x.json',manifestHash:'hash',originalRows:rows(),preservation:{bookings:[]}});
  assert.deepEqual(journal.exact_facility_ids,['1','8']);assert.equal(journal.reconstruction_policy,RECONSTRUCTION_POLICY);assert.equal(journal.status,'PREPARED');
  assert.doesNotMatch(JSON.stringify(journal),/password|database_url|token|cookie|secret/i);
});

test('manifest synchronization uses compare-and-swap and retains the original backup',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'facility-repair-')),path=join(directory,'manual_fixture_test.json');
  const original=`${JSON.stringify({baseline_fingerprint:'old',records:{facilities:['8']},untouched:{value:1}},null,2)}\n`;
  await writeFile(path,original);
  const expectedHash=(await import('node:crypto')).createHash('sha256').update(original).digest('hex');
  const result=await synchronizeManualManifest({path,expectedHash,oldFingerprint:'old',newFingerprint:'new',runId:'00000000-0000-4000-8000-000000000000'});
  const updated=JSON.parse(await readFile(path,'utf8')),backup=await readFile(result.backupPath,'utf8');
  assert.equal(updated.baseline_fingerprint,'new');assert.deepEqual(updated.untouched,{value:1});assert.equal(backup,original);
  await assert.rejects(synchronizeManualManifest({path,expectedHash,oldFingerprint:'old',newFingerprint:'newer',runId:'10000000-0000-4000-8000-000000000000'}),/MANIFEST_CHANGED/);
  await rm(directory,{recursive:true,force:true});
});

test('partial manifest replacement restores the original path',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'facility-repair-fail-')),path=join(directory,'manual_fixture_test.json'),original='{"baseline_fingerprint":"old"}\n';
  await writeFile(path,original);const expectedHash=(await import('node:crypto')).createHash('sha256').update(original).digest('hex');let moves=0;
  await assert.rejects(synchronizeManualManifest({path,expectedHash,oldFingerprint:'old',newFingerprint:'new',runId:'00000000-0000-4000-8000-000000000000'},
    {rename:async(from,to)=>{moves+=1;if(moves===2)throw new Error('SIMULATED_REPLACE_FAILURE');return (await import('node:fs/promises')).rename(from,to);}}),/SIMULATED/);
  assert.equal(await readFile(path,'utf8'),original);await rm(directory,{recursive:true,force:true});
});

test('manifest compare-and-swap blocks a concurrent edit before replacement',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'facility-repair-race-')),path=join(directory,'manual_fixture_test.json'),original='{"baseline_fingerprint":"old"}\n';
  await writeFile(path,original);const crypto=await import('node:crypto'),expectedHash=crypto.createHash('sha256').update(original).digest('hex');let reads=0;
  await assert.rejects(synchronizeManualManifest({path,expectedHash,oldFingerprint:'old',newFingerprint:'new',runId:'00000000-0000-4000-8000-000000000000'},
    {readFile:async(target,encoding)=>{reads+=1;if(reads===3)await writeFile(path,'{"baseline_fingerprint":"externally_changed"}\n');return readFile(target,encoding);}}),/MANIFEST_CHANGED/);
  assert.equal(JSON.parse(await readFile(path,'utf8')).baseline_fingerprint,'externally_changed');await rm(directory,{recursive:true,force:true});
});

test('recovery classification covers every crash boundary and inconsistent rerun',()=>{
  const journal={old_baseline_fingerprint:'old',projected_baseline_fingerprint:'new'};
  assert.equal(classifyRecoveryState({journal,databaseFingerprint:'old',manifestFingerprint:'old',rowsRepaired:false}),'NOT_APPLIED');
  assert.equal(classifyRecoveryState({journal,databaseFingerprint:'new',manifestFingerprint:'old',rowsRepaired:true}),'MANIFEST_SYNC_REQUIRED');
  assert.equal(classifyRecoveryState({journal,databaseFingerprint:'new',manifestFingerprint:'new',rowsRepaired:true}),'POST_VERIFY_REQUIRED');
  assert.equal(classifyRecoveryState({journal,databaseFingerprint:'old',manifestFingerprint:'new',rowsRepaired:false}),'MANIFEST_ROLLBACK_REQUIRED');
  assert.equal(classifyRecoveryState({journal,databaseFingerprint:'other',manifestFingerprint:'old',rowsRepaired:true}),'INCONSISTENT_RECOVERY_REQUIRED');
});

test('read-only recovery inspection can use the retained backup when primary replacement was interrupted',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'facility-repair-recovery-')),runId='00000000-0000-4000-8000-000000000000';
  const path=join(directory,'manual_fixture_test.json'),backup=`${path}.${runId}.bak`,value={baseline_fingerprint:'old'};
  await writeFile(backup,JSON.stringify(value));
  const evidence=await readManifestForRecovery(path,runId);
  assert.equal(evidence.source,'BACKUP');assert.deepEqual(evidence.manifest,value);
  await rm(directory,{recursive:true,force:true});
});

test('preservation comparison rejects booking slot lock event notification user or session drift',()=>{
  const before={bookings:[{id:'46',status:'CANCELLED',slot_count:2,lock_count:0,reconciliation_event_count:3,notification_count:3}],court:{id:'8',facility_id:'8'},users:[{id:'44'}],auth_session_counts:[{user_id:'44',session_count:1}]};
  assert.equal(assertPreservationUnchanged(before,structuredClone(before)),true);
  for(const key of ['status','slot_count','lock_count','reconciliation_event_count','notification_count']){
    const after=structuredClone(before);after.bookings[0][key]=key==='status'?'CONFIRMED':99;assert.throws(()=>assertPreservationUnchanged(before,after),/PRESERVATION_CHANGED/);
  }
  const after=structuredClone(before);after.auth_session_counts[0].session_count=2;assert.throws(()=>assertPreservationUnchanged(before,after),/PRESERVATION_CHANGED/);
});

test('repair source has no env fallback, generic IDs, automatic execution or broad facility update',async()=>{
  const source=await readFile(new URL('../scripts/repair-booking-v3-facilities-exact.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/dotenv|\bDATABASE_URL\b|\bDIRECT_URL\b|config\/env/);
  assert.match(source,/if\(process\.argv\[1\].*await main\(\)/);
  assert.doesNotMatch(source,/UPDATE facilities SET submitted_at=(?!reviewed_at)/);
  assert.doesNotMatch(source,/UPDATE facilities[\s\S]{0,180}WHERE status=/);
  assert.equal((source.match(/UPDATE facilities SET submitted_at=reviewed_at/g)||[]).length,1);
  assert.match(source,/RECOVERY_REQUIRED/);
  assert.match(source,/FAILED_PRE_COMMIT/);
  assert.match(source,/MANIFEST_SYNCHRONIZED/);
  assert.match(source,/FOR UPDATE OF f/);
  assert.doesNotMatch(source,/forUpdate\?' FOR UPDATE'/);
  assert.equal((source.match(/^\s+assertExactRepairReport\(report\);$/gm)||[]).length,2);
  assert.match(source,/catch\(error\)\{await client\.query\('ROLLBACK'\)/);
});
