
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { assertIdentity, assertPortableArchiveSchema, sha256, verifyManifest, verifyPayload } from '../scripts/phase11b-local-safety.js';
import { assertRestoreTargetEmpty, checkSeriesWithRollback, comparePortable, describeRestoreToolFailure,
  referenceFailure, restoreGateSql, restorePsqlArguments, runCleanCheckpoint, runPhase11b } from '../scripts/run-phase11b-local.js';
import { executionFailure } from '../scripts/phase11b-execution-diagnostics.js';
import { createBackupEvidence, validateBackupEvidence } from '../scripts/staging-backup-restore-safety.js';
import { compareRestoreDiagnostics, digest, readRestoreDiagnostics } from '../scripts/phase11b-restore-diagnostics.js';
import { CONSTRAINT_METADATA_PIN, readConstraintDiagnostics, resolveConstraintTargets, safeCheckDefinition } from '../scripts/phase11b-constraint-diagnostics.js';
import { projectVerifiedM3Catalog } from '../scripts/phase11b-m3-portable-equivalence.js';
import { M3_CHECKPOINT, ORIGINAL_M3_LEDGER, REFERENCE_LOCALE, TARGET_RUN_ID,
  assertApprovedCheckpointBasis, assertCheckpointEnvironment, draftSuccessorManifest } from '../scripts/phase11b-checkpoints.js';

test('Phase 11B rejects hosted sockets, other ports, roles, databases and data directories', () => {
  const data = 'C:/rehearsal/data';
  const target = {host:'127.0.0.1',port:55432,database:'phase11b_rehearsal',
    role:'phase11b_local',session_role:'phase11b_local',version:'170011',listeners:'127.0.0.1',data};
  assert.doesNotThrow(() => assertIdentity(target,data,target.database));
  for (const change of [{host:'192.0.2.1'},{port:5432},{database:'postgres'},{role:'postgres'},
    {session_role:'postgres'},{data:'C:/other/data'},{listeners:'*'},{version:'170010'}])
    assert.throws(() => assertIdentity({...target,...change},data,target.database),/PHASE11B_IDENTITY_MISMATCH/);
});

test('backup payload fails on tampering and unsafe filenames', () => {
  const dump = Buffer.from('PGDMP fixture');
  const toc = Buffer.from('fixture TOC');
  const meta = Buffer.from('{}');
  const evidence = {archive_file:'m3.dump',toc_file:'m3.toc',metadata_file:'m3.metadata.json',
    archive_bytes:dump.length,archive_sha256:sha256(dump),toc_sha256:sha256(toc)};
  const files = new Map([['m3.dump',dump],['m3.toc',toc],['m3.metadata.json',meta]]);
  const read = path => files.get(path.split(/[\\/]/).at(-1));
  const verify = ({uppercase=false}={}) => {
    const bytes = Buffer.from(JSON.stringify(evidence));
    files.set('m3.evidence.json',bytes);
    const pin = data => uppercase ? sha256(data).toUpperCase() : sha256(data);
    return verifyPayload(join('temp','bundle'),pin(bytes),pin(meta),read);
  };
  assert.deepEqual(verify().archive,dump);
  assert.deepEqual(verify().toc,toc);
  assert.deepEqual(verify({uppercase:true}).archive,dump);
  files.set('m3.toc',Buffer.from('edited'));
  assert.throws(verify,/PHASE11B_PAYLOAD_TOC_HASH_MISMATCH/);
  evidence.archive_file='../m3.dump';
  assert.throws(verify,/PHASE11B_PAYLOAD_ARCHIVE_FILENAME/);
});

test('Phase 11C.10 evidence and metadata accept powerShell pins without relaxing embedded hashes',()=>{
  const archive=Buffer.from('PGDMP fixture');
  const toc=Buffer.from('synthetic TOC');
  const hashes={schema:'a'.repeat(64),security:'b'.repeat(64),extensions:'c'.repeat(64),counts:'d'.repeat(64)};
  const coverage=Object.fromEntries(['schema','data','migrations','sequences','functions','triggers','indexes',
    'constraints','roles','ownership','grants','extensions'].map(key=>[key,true]));
  const snapshot={coverage,hashes,components:{privilege_contract:{policy_revision:'11C.10',migrator_present:false,
    backup_admin_membership_observed:true}}};
  const projectRef='pqdqhfohvoqgwhtznjdw';
  const evidence=createBackupEvidence({config:{identity:{projectRef,host:`db.${projectRef}.supabase.co`,
    port:5432,database:'postgres',user:'staging_backup'},paths:{archivePath:'m3.dump',tocPath:'m3.toc',metadataPath:'m3.metadata.json'}},
    snapshot,archiveSha256:sha256(archive),tocSha256:sha256(toc),archiveBytes:archive.length,
    pgDumpVersion:'pg_dump (PostgreSQL) 17.11',pgRestoreVersion:'pg_restore (PostgreSQL) 17.11'});
  const metadata=Buffer.from(JSON.stringify(snapshot));
  const verify=(evidenceBytes,metadataPin=sha256(metadata).toUpperCase())=>verifyPayload('bundle',
    sha256(evidenceBytes).toUpperCase(),metadataPin,path=>({
      'm3.evidence.json':evidenceBytes,'m3.dump':archive,'m3.toc':toc,'m3.metadata.json':metadata,
    })[path.split(/[\\/]/).at(-1)]);
  const bytes=Buffer.from(JSON.stringify(evidence));
  const payload=verify(bytes);
  assert.equal(validateBackupEvidence(payload.evidence),true);
  assert.deepEqual(payload.metadata,snapshot);
  assert.equal(payload.metadataSha256,sha256(metadata));
  assert.throws(()=>verify(bytes,'z'.repeat(64)),/PHASE11B_PAYLOAD_METADATA_PIN_FORMAT/);
  assert.throws(()=>verify(bytes,'0'.repeat(64)),/PHASE11B_PAYLOAD_METADATA_HASH_MISMATCH/);
  assert.throws(()=>verify(Buffer.from('null')),/PHASE11B_PAYLOAD_EVIDENCE_STRUCTURE/);
  assert.throws(()=>verify(Buffer.from('{')),/PHASE11B_PAYLOAD_EVIDENCE_JSON/);
  assert.throws(()=>verify(Buffer.from(JSON.stringify({...evidence,archive_sha256:evidence.archive_sha256.toUpperCase()}))),
    /PHASE11B_PAYLOAD_ARCHIVE_HASH_FORMAT/);
});

function confirmedM3Fixture() {
  const cases=[
    [278,'booking_series_status_check','status','PENDING_CONFIRMATION CONFIRMED REJECTED EXPIRED'],
    [335,'m02_bookings_cancelled_by_check','cancelled_by','CUSTOMER OWNER'],
    [336,'m02_bookings_status_check','status','PENDING_PAYMENT PENDING_CONFIRMATION CONFIRMED COMPLETED EXPIRED REJECTED CANCELLED'],
    [337,'m02_courts_status_check','status','ACTIVE INACTIVE'],
    [338,'m02_facilities_status_check','status','DRAFT PENDING ACTIVE REJECTED SUSPENDED'],
    [339,'m02_notifications_event_type_check','event_type','BOOKING_CREATED PAYMENT_PROOF_SUBMITTED PAYMENT_CONFIRMED PAYMENT_REJECTED BOOKING_CANCELLED BOOKING_EXPIRED OWNER_REQUEST_APPROVED OWNER_REQUEST_REJECTED FACILITY_APPROVED FACILITY_REJECTED NEW_REVIEW'],
    [340,'m02_owner_requests_status_check','status','PENDING APPROVED REJECTED'],
    [341,'m02_payment_proofs_status_check','status','SUBMITTED APPROVED REJECTED'],
    [342,'m02_refunds_status_check','status','PENDING PROOF_SUBMITTED REFUNDED'],
    [343,'m02_reviews_status_check','status','VISIBLE HIDDEN'],
    [344,'m02_users_role_check','role','CUSTOMER ADMIN'],
    [345,'m02_users_status_check','status','ACTIVE LOCKED'],
    [380,'m13_owner_requests_reviewed_metadata_check','status','APPROVED REJECTED'],
  ];
  const catalog=Array.from({length:511},(_,index)=>({kind:'column',name:'fixture_'+index,definition:'bigint'}));
  catalog[1]={kind:'constraint',name:'court_slot_locks_pkey',definition:'p|PRIMARY KEY (court_id, start_at)'};
  const actual=structuredClone(catalog);
  const constraintRows=[];
  for (const [position,name,column,values] of cases) {
    const check=array=>{
      const comparison=column+'::text '+(position===380?'<> ALL':'= ANY')+' ('+array+')';
      if (position===335) return 'CHECK (cancelled_by IS NULL OR ('+comparison+'))';
      if (position===380) return 'CHECK (('+comparison+') OR reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)';
      return 'CHECK ('+comparison+')';
    };
    const elements=values.split(' ').map(value=>"'"+value+"'::character varying");
    const original=check('ARRAY['+elements.join(', ')+']::text[]');
    const restored=check('ARRAY['+elements.map(element=>element+'::text').join(', ')+']');
    catalog[position-1]={kind:'constraint',name,definition:'c|'+original};
    actual[position-1]={kind:'constraint',name,definition:'c|'+restored};
    constraintRows.push({
      position,constraint_type:'c',definition_pretty:restored,validated:true,deferrable:false,initially_deferred:false,
      no_inherit:false,is_local:true,inheritance_count:0,has_parent:false,has_referenced_table:false,has_backing_index:false,
      columns:position===380?['status','reviewed_by','reviewed_at']:[column],
      default_or_no_collation:position===380?[true,true,true]:[true],
    });
  }
  const source={catalog,migrations:[],tables:[],row_counts:{}};
  return {payload:{metadata:{components:source},metadataSha256:CONSTRAINT_METADATA_PIN},source,actual,constraintRows};
}

test('pinned M3 verification accepts all 13 observed forms without changing the raw successor checkpoint',()=>{
  const {payload,source,actual,constraintRows}=confirmedM3Fixture();
  const restored={...source,catalog:actual};
  const rawCheckpoint=digest(restored);
  assert.throws(()=>comparePortable(source,restored,[]),/PHASE11B_RESTORE_MISMATCH: catalog/);
  const projected=projectVerifiedM3Catalog(payload,actual,constraintRows);
  assert.deepEqual(projected,source.catalog);
  assert.doesNotThrow(()=>comparePortable(source,{...restored,catalog:projected},[]));
  assert.equal(digest(restored),rawCheckpoint);
  assert.notEqual(rawCheckpoint,digest(source));
});

test('pinned M3 comparison rejects literals, operators, NULL, boolean, casts and collation drift',()=>{
  for (const [position,from,to] of [
    [336,"'CONFIRMED'","'INVALID'"],[344,"'ADMIN'","'OWNER'"],[337,'= ANY','<> ALL'],
    [337,'= ANY','<> ANY'],[380,'<> ALL','<> ANY'],[335,'IS NULL','IS NOT NULL'],
    [380,' AND ',' OR '],[380,' OR ',' AND '],[337,'::character varying::text','::text'],
    [337,'status::text','status::text COLLATE "C"'],[337,'status::text','name::text'],
  ]) {
    const {payload,actual,constraintRows}=confirmedM3Fixture();
    const row=constraintRows.find(candidate=>candidate.position===position);
    row.definition_pretty=row.definition_pretty.replace(from,to);
    actual[position-1].definition='c|'+row.definition_pretty;
    assert.throws(()=>projectVerifiedM3Catalog(payload,actual,constraintRows),/PHASE11B_RESTORE_MISMATCH: catalog/);
  }
});

test('pinned M3 verification rejects missing, duplicated, unvalidated and otherwise changed CHECK metadata',()=>{
  for(const changed of [{validated:false},{deferrable:true},{initially_deferred:true},{no_inherit:true},
    {has_parent:true},{is_local:false},{inheritance_count:1},{has_referenced_table:true},{has_backing_index:true},
    {columns:['other']},{default_or_no_collation:[false]}]){
    const {payload,actual,constraintRows}=confirmedM3Fixture();
    // The property guard also applies to a definition that already matches byte for byte.
    actual[277]=payload.metadata.components.catalog[277];
    Object.assign(constraintRows[0],{definition_pretty:actual[277].definition.slice(2)},changed);
    assert.throws(()=>projectVerifiedM3Catalog(payload,actual,constraintRows),/PHASE11B_RESTORE_MISMATCH: catalog/);
  }
  const {payload,actual,constraintRows}=confirmedM3Fixture();
  assert.throws(()=>projectVerifiedM3Catalog(payload,actual,constraintRows.slice(1)),/PHASE11B_RESTORE_MISMATCH: catalog/);
  assert.throws(()=>projectVerifiedM3Catalog(payload,actual,[constraintRows[1],...constraintRows.slice(1)]),
    /PHASE11B_RESTORE_MISMATCH: catalog/);
  assert.throws(()=>projectVerifiedM3Catalog({...payload,metadataSha256:'0'.repeat(64)},actual,constraintRows),
    /PHASE11B_CONSTRAINT_SOURCE_SCOPE_MISMATCH/);
});

test('unrelated constraints, catalog order, and extra metadata remain strict on pinned M3 verification',()=>{
  for (const mutate of [
    catalog=>{catalog[1].definition='p|PRIMARY KEY (court_id)';},
    catalog=>{catalog[2]={kind:'constraint',name:'unrelated',definition:'c|CHECK (value > 0)'};},
    catalog=>{[catalog[2],catalog[3]]=[catalog[3],catalog[2]];},
    catalog=>{catalog[277].extra_property=true;},
  ]) {
    const {payload,source,actual,constraintRows}=confirmedM3Fixture();
    mutate(actual);
    const projected=projectVerifiedM3Catalog(payload,actual,constraintRows);
    assert.throws(()=>comparePortable(source,{...source,catalog:projected},[]),/PHASE11B_RESTORE_MISMATCH: catalog/);
  }
});

test('restore preflight checks relation types, routines, types and dependencies and fails closed',async()=>{
  const client=rows=>({async query(sql){
    assert.match(sql,/pg_catalog\.pg_class c WHERE c\.relnamespace=n\.oid/u);
    assert.match(sql,/pg_catalog\.pg_proc p WHERE p\.pronamespace=n\.oid/u);
    assert.match(sql,/pg_catalog\.pg_type t WHERE t\.typnamespace=n\.oid/u);
    assert.match(sql,/pg_catalog\.pg_depend dep[\s\S]*dep\.refobjid=n\.oid[\s\S]*dep\.objid=n\.oid/u);
    assert.match(sql,/n\.nspowner='pg_database_owner'::regrole/u);
    assert.match(sql,/d\.datdba=current_user::regrole/u);
    return {rows};
  }});
  await assertRestoreTargetEmpty(client([{empty:true}]));
  await assert.rejects(assertRestoreTargetEmpty(client([{empty:false}])),/PHASE11B_RESTORE_TARGET_NOT_EMPTY/);
  for (const rows of [[],[{empty:'true'}],[{empty:true},{empty:true}]])
    await assert.rejects(assertRestoreTargetEmpty(client(rows)),/PHASE11B_RESTORE_TARGET_STATE_INVALID/);
});

test('portable restore accepts exactly one public schema entry and leaves the TOC bytes intact',()=>{
  const publicSchema='21; 2615 2200 SCHEMA - public pg_database_owner';
  const toc=Buffer.from('; header\r\n'+publicSchema+'\r\n4155; 0 0 COMMENT - SCHEMA public pg_database_owner\r\n');
  const original=Buffer.from(toc);
  assert.doesNotThrow(()=>assertPortableArchiveSchema(toc));
  assert.deepEqual(toc,original);
  for(const text of ['',publicSchema.replace('public','other'),publicSchema+'\n'+publicSchema,
    publicSchema+'\n22; 2615 2201 SCHEMA - other pg_database_owner','21; 2615 2200 SCHEMA - public']) {
    assert.throws(()=>assertPortableArchiveSchema(Buffer.from(text)),/PHASE11B_RESTORE_ARCHIVE_SCHEMA_UNEXPECTED/);
  }
});

test('same-session identity and emptiness gate precedes DROP RESTRICT and original archive SQL',()=>{
  const args=restorePsqlArguments('E:/cluster/data','gate.sql','archive.sql');
  assert.ok(args.includes('--single-transaction'));
  assert.ok(args.includes('ON_ERROR_STOP=1'));
  assert.ok(args.includes('VERBOSITY=sqlstate'));
  assert.deepEqual(args.slice(-4),['-f','gate.sql','-f','archive.sql']);
  assert.match(restoreGateSql,/session_user = 'phase11b_local'[\s\S]*expected_data[\s\S]*pg_depend[\s\S]*THEN 1 ELSE 0 END AS verified_target;\s*DROP SCHEMA public RESTRICT;/u);
  assert.doesNotMatch(restoreGateSql,/CASCADE|COMMIT/u);
});

test('native errors expose only tool, stage, exit and SQLSTATE',()=>{
  const stderr='psql:E:/private/secret.sql:4: ERROR:  42P06\r\nDETAIL: secret record\r\n';
  assert.equal(describeRestoreToolFailure('psql','apply-restore-transaction',{status:3,stderr}),
    'PHASE11B_NATIVE_TOOL_FAILED: psql stage=apply-restore-transaction exit=3 sqlstate=42P06');
  assert.equal(describeRestoreToolFailure('pg_restore','extract-archive-sql',{status:null,stderr:'private details'}),
    'PHASE11B_NATIVE_TOOL_FAILED: pg_restore stage=extract-archive-sql exit=UNAVAILABLE sqlstate=UNAVAILABLE');
});

test('portable comparator rejects catalog, ledger, table and count differences', () => {
  const baseline = [{path:'backend/prisma/migrations/m1/migration.sql',sha256:'a'.repeat(64)}];
  const source = {migrations:[{migration_name:'m1',checksum:'a'.repeat(64),finished_at:'2030-01-01T00:00:00.000Z',rolled_back_at:null}],
    tables:['bookings'],catalog:[{kind:'constraint',name:'lock',definition:'PRIMARY KEY (id)'}],row_counts:{bookings:'0'}};
  const restored=structuredClone(source);
  restored.migrations[0].finished_at=new Date(restored.migrations[0].finished_at);
  assert.doesNotThrow(() => comparePortable(source,restored,baseline));
  for(const [field,value] of Object.entries({tables:[],catalog:[],row_counts:{bookings:'1'},migrations:[]}))
    assert.throws(() => comparePortable(source,{...restored,[field]:value},baseline),new RegExp(field));
});

const restoreSource={
  migrations:[{migration_name:'private_migration',checksum:'a'.repeat(64),finished_at:'2026-11-27T00:00:00.000Z',rolled_back_at:null}],
  tables:['table_a','table_b'],
  catalog:[
    {kind:'column',name:'table_a.name',definition:'text|text|NO|||||private default | part'},
    {kind:'constraint',name:'table_a_check',definition:'c|CHECK (private expression)'},
    {kind:'index',name:'table_b_index',definition:'CREATE UNIQUE INDEX private definition'},
    {kind:'sequence',name:'private_seq',definition:'bigint|1|1|99|1'},
  ],
  row_counts:{table_a:'3',table_b:'0'},
};

test('diagnostic distinguishes pure catalog and table order drift from semantic equality',()=>{
  const actual=structuredClone(restoreSource);
  actual.tables.reverse();
  actual.catalog.reverse();
  actual.migrations[0].finished_at=new Date(restoreSource.migrations[0].finished_at);
  actual.row_counts={table_b:'0',table_a:'3'};
  const report=compareRestoreDiagnostics(restoreSource,actual);
  assert.equal(report.ledger.changed.length,0);
  assert.equal(report.tables.order_only,true);
  assert.equal(report.catalog_summary.order_only,true);
  assert.equal(report.catalog_summary.expected_order_utf8,true);
  assert.equal(report.catalog_summary.actual_order_utf8,false);
  assert.deepEqual(report.catalog_summary.moved_positions,[1,2,3,4]);
  assert.equal(report.row_counts.order_only,false);
  assert.throws(()=>comparePortable(restoreSource,actual,[]),/PHASE11B_RESTORE_MISMATCH: tables/);
  assert.throws(()=>comparePortable(restoreSource,{...actual,tables:restoreSource.tables},[]),
    /PHASE11B_RESTORE_MISMATCH: catalog/);
});

test('diagnostic reports simultaneous drift and redacts identifiers, defaults and definitions',()=>{
  const actual=structuredClone(restoreSource);
  actual.tables=['table_a','unexpected secret table'];
  actual.migrations[0].checksum='b'.repeat(64);
  actual.catalog[0].definition='text|text|YES|||||other private default';
  actual.catalog[1].definition='c|CHECK (changed private expression)';
  actual.catalog.splice(2,1);
  actual.catalog[2].definition='bigint|1|1|99|2';
  actual.catalog.push({kind:'routine',name:'private function',definition:'private function body'});
  actual.catalog.push({kind:'trigger',name:'private trigger',definition:'private trigger body'});
  actual.row_counts={table_a:'4','unexpected secret table':'1'};
  const report=compareRestoreDiagnostics(restoreSource,actual);
  assert.deepEqual(report.ledger.changed[0].fields,['checksum']);
  assert.equal(report.tables.missing.length,1);
  assert.equal(report.tables.unexpected.length,1);
  assert.deepEqual(report.catalog.column.changed[0].fields,['is_nullable','column_default']);
  assert.equal(report.catalog.constraint.changed.length,1);
  assert.equal(report.catalog.index.missing.length,1);
  assert.equal(report.catalog.sequence.changed.length,1);
  assert.equal(report.catalog.routine.unexpected.length,1);
  assert.equal(report.catalog.trigger.unexpected.length,1);
  assert.equal(report.catalog_summary.order_only,false);
  assert.ok(report.row_counts.values.some(row=>row.expected==='3'&&row.actual==='4'));
  assert.doesNotMatch(JSON.stringify(report),/private|secret|table_a|table_b|CREATE UNIQUE INDEX/iu);
});

test('diagnostic collects a consistent read-only snapshot and recovers an individual query error',async()=>{
  const calls=[];
  const kinds=['column','constraint','index','routine','trigger','sequence'];
  const branch=kind=>`SELECT '${kind}' kind,'fixture' name,'definition' definition`;
  const query=`SELECT kind,name,definition FROM (${kinds.map(branch).join(' UNION ALL ')}) x ORDER BY kind,name`;
  const client={async query(sql){
    calls.push(sql);
    if (sql==='IDENTITY')return {rows:[{ok:true}]};
    if (sql==='TABLES')return {rows:[{table_name:'table_a'}]};
    if (sql===query)throw Object.assign(new Error('private query text'),{code:'42809'});
    if (/FROM \(SELECT 'sequence'/.test(sql))return {rows:[restoreSource.catalog[3]]};
    if (sql.startsWith('SELECT count'))return {rows:[{count:'3'}]};
    return {rows:[]};
  }};
  const result=await readRestoreDiagnostics(client,{tables:'TABLES',ledger:'LEDGER',catalog:query},
    async connection=>assert.equal((await connection.query('IDENTITY')).rows[0].ok,true));
  assert.equal(calls[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.equal(calls[1],'IDENTITY');
  assert.equal(calls.at(-1),'ROLLBACK');
  assert.ok(calls.includes('ROLLBACK TO SAVEPOINT restore_diagnostics'));
  assert.equal(calls.includes('LEDGER'),false);
  assert.deepEqual(result.migrations,[]);
  assert.deepEqual(result.issues,[{section:'catalog',sqlstate:'42809'}]);
  assert.equal(compareRestoreDiagnostics(restoreSource,result).catalog.sequence.actual_count,1);
  assert.doesNotMatch(JSON.stringify(result.issues),/private/u);
});

test('diagnostic preserves duplicate catalog definitions as a multiset',()=>{
  const source=structuredClone(restoreSource);
  source.catalog.push({...source.catalog[1],definition:'c|CHECK (duplicate name, different expression)'});
  const actual=structuredClone(source);
  actual.catalog.pop();
  actual.catalog.push({...source.catalog[1]});
  const report=compareRestoreDiagnostics(source,actual);
  assert.equal(report.catalog.constraint.order_only,false);
  assert.equal(report.catalog.constraint.changed.length,1);
  assert.equal(report.catalog.constraint.changed[0].expected_fingerprints.length,1);
  assert.equal(report.catalog.constraint.changed[0].actual_fingerprints.length,1);
});

test('a failed authenticated identity check rolls back before reading any diagnostic section',async()=>{
  const calls=[];
  const client={async query(sql){calls.push(sql);return {rows:[]};}};
  await assert.rejects(readRestoreDiagnostics(client,{},()=>assertIdentity(null,'E:/cluster/data','phase11b_rehearsal')),
    /PHASE11B_IDENTITY_MISMATCH/);
  assert.deepEqual(calls,['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK']);
});

const statusTarget={position:278,table:'booking_series',name:'booking_series_status_check',columns:['status'],
  definition:"c|CHECK (status::text = ANY (ARRAY['CONFIRMED'::character varying]::text[]))"};

test('checkpoint draft requires independent continuous evidence and cannot self-approve',()=>{
  const inventory={stages:Array.from({length:10},(_,index)=>({path:`stage-${index}.sql`,sha256:digest(index)}))};
  const draft=draftSuccessorManifest(inventory);
  assert.equal(draft.approved,false);
  assert.equal(draft.stages[0].before,M3_CHECKPOINT);
  assert.ok(draft.stages.every(stage=>stage.after===null));
  const records=inventory.stages.map((stage,index)=>({...stage,stage:'reference',status:'PASS',index,
    referenceRunId:'11111111-1111-4111-8111-111111111111',before:index===0?M3_CHECKPOINT:digest(['after',index-1]),
    after:digest(['after',index]),ledger_sha256:digest(ORIGINAL_M3_LEDGER),locale:REFERENCE_LOCALE,
    metadataSha256:CONSTRAINT_METADATA_PIN,fixture_check:[6,9].includes(index)?'PASS_ROLLED_BACK':undefined,
    m9_conflicts:[5,6].includes(index)?{missing_v3_variant:'0',missing_cancel_actor:'0'}:undefined}));
  const evidence=Buffer.from(JSON.stringify(records));
  const complete=draftSuccessorManifest(inventory,evidence);
  assert.equal(complete.approved,false);
  assert.equal(complete.stages[9].after,records[9].after);
  const approved={...complete,approved:true};
  assert.doesNotThrow(()=>assertApprovedCheckpointBasis(approved,TARGET_RUN_ID,CONSTRAINT_METADATA_PIN,inventory,evidence));
  assert.throws(()=>assertApprovedCheckpointBasis(approved,TARGET_RUN_ID,CONSTRAINT_METADATA_PIN,inventory,
    Buffer.from(JSON.stringify(records,null,2))),/PHASE11B_MANIFEST_CHECKPOINT_BASIS/);
  for (const [index,change] of [[0,{referenceRunId:TARGET_RUN_ID}],[1,{before:digest('wrong')}],
    [5,{m9_conflicts:{missing_v3_variant:'1',missing_cancel_actor:'0'}}],[6,{fixture_check:'FAIL'}]]) {
    const tampered=structuredClone(records);
    Object.assign(tampered[index],change);
    assert.throws(()=>draftSuccessorManifest(inventory,Buffer.from(JSON.stringify(tampered))),/PHASE11B_REFERENCE_/);
  }
  assert.throws(()=>draftSuccessorManifest(inventory,Buffer.from('null')),/PHASE11B_REFERENCE_EVIDENCE_INCOMPLETE/);
  const discontinuous=structuredClone(approved);
  discontinuous.stages[1].before=digest('unrelated');
  const bytes=Buffer.from(JSON.stringify(discontinuous));
  assert.throws(()=>verifyManifest(bytes,sha256(bytes),inventory,TARGET_RUN_ID),/PHASE11B_MANIFEST_CONTRACT/);
});

test('checkpoint environment enforces exact locale and original ledger timestamps at full precision',async()=>{
  const locale={provider:'c',collation:REFERENCE_LOCALE,ctype:REFERENCE_LOCALE};
  const connection=(setting,ledger)=>({async query(sql){return {rows:sql.includes('pg_database')?[setting]:ledger};}});
  await assertCheckpointEnvironment(connection(locale,ORIGINAL_M3_LEDGER));
  await assert.rejects(assertCheckpointEnvironment(connection({...locale,ctype:'C'},ORIGINAL_M3_LEDGER)),
    /PHASE11B_CHECKPOINT_LOCALE_MISMATCH/);
  const ledger=structuredClone(ORIGINAL_M3_LEDGER);
  ledger[0].started_at='2026-10-21T05:23:23.952006Z';
  await assert.rejects(assertCheckpointEnvironment(connection(locale,ledger)),/PHASE11B_ORIGINAL_LEDGER_MISMATCH/);
});

test('reference stage blocks the existing target and requires a separate fixture approval before connecting',async()=>{
  const env={PHASE11B_RUN_ID:TARGET_RUN_ID,PHASE11B_STAGE_INDEX:'0',
    PHASE11B_APPROVAL:'I_APPROVE_PHASE11B_REFERENCE_0',PHASE11B_REFERENCE_BEFORE:M3_CHECKPOINT};
  await assert.rejects(runPhase11b('reference',env),/PHASE11B_REFERENCE_MUST_BE_INDEPENDENT/);
  await assert.rejects(runPhase11b('reference',{...env,PHASE11B_RUN_ID:'11111111-1111-4111-8111-111111111111',
    PHASE11B_STAGE_INDEX:'6',PHASE11B_APPROVAL:'I_APPROVE_PHASE11B_REFERENCE_6'}),/PHASE11B_STAGE_APPROVAL_REQUIRED/);
});

test('clean checkpoint diagnostics distinguish auth, socket, query and digest failures with rollback outcome',async()=>{
  for (const [failureAt,code,phase,category,rollback] of [
    ['connect','28P01','connect','PHASE11B_AUTHENTICATION_FAILED','NOT_STARTED'],
    ['connect','ECONNREFUSED','connect','PHASE11B_CONNECTION_OR_PROCESS_FAILED','NOT_STARTED'],
    ['pg_advisory_xact_lock','55P03','advisory_lock','PHASE11B_POSTGRES_QUERY_FAILED','PASS'],
    ['pg_get_constraintdef','42883','snapshot_catalog','PHASE11B_POSTGRES_QUERY_FAILED','PASS'],
    ['digest',null,'compare_checkpoint','PHASE11B_APP_CLEAN_CHECKPOINT_MISMATCH','PASS'],
    ['rollback','08006','rollback','PHASE11B_CONNECTION_OR_PROCESS_FAILED','FAIL'],
  ]) {
    const trace={phase:'configuration',rollback:'NOT_STARTED'};
    const calls=[];
    const error=()=>Object.assign(new Error('password=secret postgres://local SQL private record'),{code});
    const client={
      async connect(){calls.push('connect');if(failureAt==='connect')throw error();},
      async query(sql){
        calls.push(sql);
        if (sql.includes(failureAt)||failureAt==='rollback'&&sql==='ROLLBACK') throw error();
        return {rows:[]};
      },
      async end(){calls.push('end');},
    };
    const empty={migrations:[],tables:[],catalog:[],row_counts:{}};
    await assert.rejects(runCleanCheckpoint({client,trace,assertTarget:async()=>{},checkEnvironment:async()=>{},
      expected:failureAt==='digest'?digest('wrong'):digest(empty)}),actual=>{
      const sanitized=executionFailure('check-app-clean',trace,actual);
      assert.equal(sanitized.phase,phase);
      assert.equal(sanitized.category,category);
      assert.equal(sanitized.rollback,rollback);
      assert.equal(sanitized.sqlstate,code==='ECONNREFUSED'?null:code);
      assert.equal(sanitized.node_code,code==='ECONNREFUSED'?code:null);
      assert.doesNotMatch(JSON.stringify(sanitized),/secret|postgres:\/\/|private record/u);
      return true;
    });
    assert.equal(calls.includes('ROLLBACK'),rollback!=='NOT_STARTED');
    assert.equal(calls.at(-1),'end');
  }
});

test('reference fixtures insert required ownership dependencies for both checkpoints before facilities',()=>{
  const seed=readFileSync(new URL('../../docs/plans/phase11b-series-check-fixtures.sql',import.meta.url),'utf8');
  assert.match(seed,/INSERT INTO public\.users[\s\S]*'OWNER' ELSE 'CUSTOMER'[\s\S]*900000000019[^\n]*'ADMIN'/u);
  assert.match(seed,/IF checkpoint='6' THEN\s+INSERT INTO public\.owner_requests[\s\S]*900000000020,900000000012,'APPROVED'[^\n]*900000000019,stamp[\s\S]*INSERT INTO public\.owner_profiles \(user_id,approved_request_id,[\s\S]*900000000012,900000000020[\s\S]*ELSE\s+INSERT INTO public\.owner_profiles \(user_id,provisioning_source,provisioned_by_admin_id,[\s\S]*900000000012,'ADMIN_PROVISIONED',900000000019[\s\S]*END IF;\s+INSERT INTO public\.facilities[\s\S]*900000000013,900000000012[\s\S]*INSERT INTO public\.courts[\s\S]*900000000014,900000000013[\s\S]*INSERT INTO public\.booking_series/u);
  assert.match(seed,/IF checkpoint='9' THEN\s+UPDATE public\.facilities[\s\S]*booking_terms_revision='00000000-0000-4000-8000-000000000018'[\s\S]*'TERMS_V2',[\s\S]*'00000000-0000-4000-8000-000000000018'/u);
  assert.doesNotMatch(seed,/\b(?:nextval|setval)\s*\(|INSERT INTO public\.(?:bookings|court_slot_locks)\b/iu);
});

test('series fixture helper always rolls back writes and checks the clean checkpoint after success',async()=>{
  const clean={migrations:[],catalog:[],tables:[],row_counts:{users:'0'}};
  for(const index of [6,9]){
    const events=[];
    const client={async query(sql,args){
      events.push([sql,args]);
    }};
    await checkSeriesWithRollback(client,index,digest(clean),async()=>{events.push(['snapshot']);return clean;});
    assert.deepEqual(events[1][1],[String(index)]);
    assert.match(events[2][0],/INSERT INTO public\.owner_profiles/u);
    assert.match(events[3][0],/Expected nullable variant rejection/u);
    assert.doesNotMatch(events[3][0],/^\s*BEGIN;|ROLLBACK;\s*$/u);
    assert.deepEqual(events.slice(-3).map(([sql])=>sql),
      ['ROLLBACK TO SAVEPOINT phase11b_series_fixture','RELEASE SAVEPOINT phase11b_series_fixture','snapshot']);
  }
  const events=[];
  const client={async query(sql){
    events.push(sql);
    if (sql.includes('INSERT INTO public.facilities'))
      throw Object.assign(new Error('private record, credentials and SQL'),{code:'23503'});
  }};
  await assert.rejects(checkSeriesWithRollback(client,6,digest(clean),()=>assert.fail('snapshot after failed fixture')),error=>{
    assert.deepEqual(referenceFailure(error),{stage:'reference',status:'FAIL',
      category:'PHASE11B_REFERENCE_FIXTURE_SETUP_FAILED',sqlstate:'23503'});
    return true;
  });
  assert.deepEqual(events.slice(-2),['ROLLBACK TO SAVEPOINT phase11b_series_fixture','RELEASE SAVEPOINT phase11b_series_fixture']);
  await assert.rejects(checkSeriesWithRollback({async query(){}},9,digest(clean),()=>({changed:true})),/FIXTURE_ROLLBACK_MISMATCH/u);
});

test('targeted CHECK diagnostic retains casts and predicates, and redacts novel literals and identifiers',()=>{
  const observed="CHECK (status::pg_catalog.text = ANY (ARRAY['CONFIRMED'::text]))";
  assert.equal(safeCheckDefinition(observed,statusTarget),observed);
  const drift="CHECK (status::text <> ALL (ARRAY['CONFIRMED'::text]))";
  assert.equal(safeCheckDefinition(drift,statusTarget),drift);
  for(const unknown of ["CHECK (status = 'PRIVATE_SECRET')","CHECK (secret_call(status))","CHECK (status /* secret */ IS NULL)"])
    assert.equal(safeCheckDefinition(unknown,statusTarget),null);
  assert.throws(()=>resolveConstraintTargets({components:{catalog:[]}}),/PHASE11B_CONSTRAINT_SOURCE_SCOPE_MISMATCH/);
});

test('targeted CHECK diagnostic binds only selected table/name pairs and rolls back after both search paths',async()=>{
  const calls=[];
  let controlled=false;
  const mockRow={position:278,constraint_type:'c',
    definition_pretty:statusTarget.definition.slice(2),
    definition_full:"CHECK (((status)::text = ANY (ARRAY['CONFIRMED'::text])))",
    expression:"(status)::text = ANY (ARRAY['CONFIRMED'::text])",
    expression_node:'{SCALARARRAYOPEXPR :args ({VAR :x 1} {ARRAYCOERCEEXPR :x 2})}',
    validated:true,deferrable:false,initially_deferred:false,no_inherit:false,is_local:true,
    inheritance_count:0,has_parent:false,has_referenced_table:false,has_backing_index:false,
    columns:['status'],column_types:['character varying(32)'],default_or_no_collation:[true],
  };
  const client={async query(sql,args){
    calls.push(sql);
    if (sql==="SET LOCAL search_path TO pg_catalog") controlled=true;
    if (sql.includes("current_setting('search_path')")) return {rows:[{path:controlled?'pg_catalog':'private_path',public_visible:!controlled}]};
    if (sql.includes('jsonb_to_recordset')) {
      assert.match(sql,/c\.conrelid=r\.oid AND c\.connamespace=n\.oid AND c\.conname=w\.name/u);
      assert.deepEqual(JSON.parse(args[0]),[{position:278,table:'booking_series',name:'booking_series_status_check'}]);
      return {rows:[controlled?{...mockRow,definition_pretty:"CHECK (status::text = ANY (ARRAY['PRIVATE_SECRET'::text]))"}:mockRow]};
    }
    return {rows:[]};
  }};
  const report=await readConstraintDiagnostics(client,[statusTarget],connection=>connection.query('IDENTITY'));
  assert.equal(calls[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.equal(calls[1],'IDENTITY');
  assert.equal(calls.at(-1),'ROLLBACK');
  assert.equal(calls.filter(sql=>sql.includes('jsonb_to_recordset')).length,2);
  assert.equal(report.status,'PASS');
  assert.equal(report.semantic_equivalence,'NOT_EVALUATED');
  assert.equal(report.constraints[0].original.definition_matches_pinned,true);
  assert.equal(report.constraints[0].original.expression_node_profile.ARRAYCOERCEEXPR,1);
  assert.equal(report.constraints[0].pg_catalog_path.definition_matches_pinned,false);
  assert.equal(report.constraints[0].pg_catalog_path.pretty,null);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE_SECRET|private_path|:x/u);
});

test('targeted diagnostic fails closed on missing constraints and rolls back on wrong identity',async()=>{
  const calls=[];
  const client={async query(sql){
    calls.push(sql);
    return {rows:sql.includes("current_setting('search_path')")?[{path:'pg_catalog',public_visible:false}]:[]};
  }};
  assert.equal((await readConstraintDiagnostics(client,[statusTarget],async()=>{})).status,'MISMATCH');
  assert.equal(calls.at(-1),'ROLLBACK');
  calls.length=0;
  await assert.rejects(readConstraintDiagnostics(client,[statusTarget],
    ()=>assertIdentity(null,'E:/cluster/data','phase11b_rehearsal')),/PHASE11B_IDENTITY_MISMATCH/);
  assert.deepEqual(calls,['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK']);
});

test('migration runner rejects unsigned-by-operator status, changed bytes and stage drift', () => {
  const stage = {path:'m1.sql',sha256:'a'.repeat(64),before:'b'.repeat(64),after:'c'.repeat(64)};
  const inventory = {stages:[stage]};
  const manifest = {approved:true,purpose:'PHASE11B_ISOLATED_SUCCESSOR',runId:'fixture',stages:[stage]};
  const bytes = Buffer.from(JSON.stringify(manifest));
  assert.deepEqual(verifyManifest(bytes,sha256(bytes),inventory,'fixture'),manifest);
  assert.throws(() => verifyManifest(bytes,'0'.repeat(64),inventory,'fixture'),/PHASE11B_MANIFEST_HASH/);
  assert.throws(() => verifyManifest(bytes,sha256(bytes),{stages:[{...stage,path:'other.sql'}]},'fixture'),/PHASE11B_MANIFEST_CONTRACT/);
  const denied=Buffer.from(JSON.stringify({...manifest,approved:false}));
  assert.throws(() => verifyManifest(denied,sha256(denied),inventory,'fixture'),/PHASE11B_MANIFEST_CONTRACT/);
});
