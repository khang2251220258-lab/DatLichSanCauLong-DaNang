import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  applyGuardedDemoImport, assertDemoImportApplyAuthorization, buildGuardedDemoImportPlan,
  buildVerifiedCatalogCutover, classifyDemoImportRecovery, computeDemoSubsetManifestFingerprint, createDemoImportIntent,
  DEMO_DATASET_SHA256, DEMO_NEW_APPLY_CONFIRMATION, EXACT_SUBSET_43_IDS, EXACT_SUBSET_43_SHA256, EXPECTED_IMPORT_COUNTS, readDemoImportReadiness,
  readExactDemoImportGraph, summarizeVerifiedDemoGraph,
} from '../scripts/demo-facility-guarded-importer.js';
import { parseCsv, validateDemoFacilityCsv } from '../scripts/demo-facility-csv-import.js';
import { EXPECTED_V3_MIGRATIONS } from '../scripts/booking-v3-rehearsal-safety.js';

const csvPath=fileURLToPath(new URL('../../data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv',import.meta.url));
const raw=await readFile(csvPath,'utf8'), ids=parseCsv(raw).records.map(row=>row.demo_id).sort();
const importerSource=await readFile(fileURLToPath(new URL('../scripts/demo-facility-guarded-importer.js',import.meta.url)),'utf8');
const runnerSource=await readFile(fileURLToPath(new URL('../scripts/run-demo-facility-guarded-import.js',import.meta.url)),'utf8');
const reconcilePowerShell=await readFile(fileURLToPath(new URL('../scripts/run-demo-facility-reconciliation-readonly.ps1',import.meta.url)),'utf8');
const applyPowerShell=await readFile(fileURLToPath(new URL('../scripts/run-demo-facility-import-once.ps1',import.meta.url)),'utf8');
const subsetManifest=JSON.parse(await readFile(fileURLToPath(new URL('../../docs/data-import/demo-facilities-subset-43.manifest.json',import.meta.url)),'utf8'));
const unresolved=['DEMO-FAC-006','DEMO-FAC-019','DEMO-FAC-020','DEMO-FAC-036','DEMO-FAC-044','DEMO-FAC-046','DEMO-FAC-048'];
const approval={version:1,dataset_sha256:DEMO_DATASET_SHA256,mode:'FULL',approved_for_demo_import:true,approved_for_production_import:false,owner_user_id:'3',approved_demo_ids:ids,district_overrides:Object.fromEntries(unresolved.map(id=>[id,'Phường Hải Châu']))};
const env={BOOKING_V3_DEMO_CATALOG_PHONE:'0900000099',BOOKING_V3_DEMO_CATALOG_ZALO:'0900000099',BOOKING_V3_DEMO_CATALOG_CONTACT_CONFIRMATION:'I_CONTROL_THIS_DEMO_CONTACT'};
Object.assign(approval,{owner_assignment_approved:true,owner_assignment_confirmation:'I_APPROVE_OWNER_3_FOR_DEMO_CATALOG_IMPORT',admin_activation_approved:false,database_apply_approved:false});
const mapped=validateDemoFacilityCsv(raw,{ownerUserId:'3',contact:{configured:true,phone:'0900000099',zalo_contact:'0900000099'}}).mapped_records;
const subsetApproval=()=>{const records=mapped.filter(row=>EXACT_SUBSET_43_IDS.includes(row.source_key.toUpperCase()));return{...approval,mode:'SUBSET',owner_assignment_confirmation:'I_APPROVE_OWNER_3_FOR_EXACT_43_DEMO_FACILITIES',approved_demo_ids:[...EXACT_SUBSET_43_IDS],district_overrides:{},subset_manifest_sha256:computeDemoSubsetManifestFingerprint(raw,records)};};
const exactSubsetApproval=subsetApproval();

test('builds exact full graph only for pinned CSV and evidence-backed districts',()=>{
  const plan=buildGuardedDemoImportPlan(raw,approval,env);
  assert.deepEqual(plan.counts,EXPECTED_IMPORT_COUNTS);assert.equal(plan.records.length,50);
  assert.ok(plan.records.every(row=>row.facility.phone&&row.facility.zalo_contact&&row.facility.district));
});
test('wrong dataset hash and unapproved production intent fail closed',()=>{
  assert.throws(()=>buildGuardedDemoImportPlan(`${raw}\n`,approval,env),/DATASET_HASH_MISMATCH/);
  assert.throws(()=>buildGuardedDemoImportPlan(raw,{...approval,approved_for_production_import:true},env),/APPROVAL_DOCUMENT_INVALID/);
});
test('phone and Zalo are both mandatory',()=>{
  assert.throws(()=>buildGuardedDemoImportPlan(raw,approval,{...env,BOOKING_V3_DEMO_CATALOG_ZALO:''}),/CONTACT_INVALID|CONTACT_REQUIRED/);
  assert.throws(()=>buildGuardedDemoImportPlan(raw,approval,{...env,BOOKING_V3_DEMO_CATALOG_PHONE:''}),/CONTACT_INVALID|CONTACT_REQUIRED/);
});
test('unresolved district and invalid override fail closed',()=>{
  assert.throws(()=>buildGuardedDemoImportPlan(raw,{...approval,district_overrides:{}},env),/DISTRICT_NOT_VERIFIED/);
  assert.throws(()=>buildGuardedDemoImportPlan(raw,{...approval,district_overrides:{...approval.district_overrides,'DEMO-FAC-006':'Quận cũ'}},env),/DISTRICT_OVERRIDE_INVALID/);
});
test('subset plan preserves exact approved scope',()=>{
  const exact=exactSubsetApproval,plan=buildGuardedDemoImportPlan(raw,exact,env);
  assert.equal(plan.counts.facilities,43);assert.equal(plan.counts.courts,143);assert.equal(plan.counts.cancellation_policies,43);
  assert.equal(plan.subset_manifest_sha256,'152178bdd41f00796beaa8d8cbad97c77570a0667a6ca22fb342ef80c806a4df');
  assert.throws(()=>buildGuardedDemoImportPlan(raw,{...exact,subset_manifest_sha256:'0'.repeat(64)},env),/EXACT_SUBSET_43_REQUIRED|SUBSET_MANIFEST_MISMATCH/);
  assert.throws(()=>buildGuardedDemoImportPlan(raw,{...exact,approved_demo_ids:exact.approved_demo_ids.slice(1)},env),/EXACT_SUBSET_43_REQUIRED/);
});
test('checked-in subset manifest is exact, duplicate-free and provenance-bound',()=>{
  assert.equal(subsetManifest.source_csv_sha256,DEMO_DATASET_SHA256);
  assert.equal(subsetManifest.subset_manifest_sha256,EXACT_SUBSET_43_SHA256);
  assert.deepEqual(subsetManifest.records.map(row=>row.demo_id),[...EXACT_SUBSET_43_IDS]);
  assert.equal(new Set(subsetManifest.records.map(row=>row.demo_id)).size,43);
  assert.equal(subsetManifest.records.reduce((sum,row)=>sum+row.court_count,0),143);
  assert.ok(subsetManifest.records.every(row=>row.district&&row.court_count>0));
  assert.ok(unresolved.every(id=>!subsetManifest.records.some(row=>row.demo_id===id)));
});
test('Owner assignment gate blocks readiness plan until separately approved',()=>{
  assert.throws(()=>buildGuardedDemoImportPlan(raw,{...exactSubsetApproval,owner_assignment_approved:false},env),/OWNER_APPROVAL_REQUIRED/);
  assert.throws(()=>buildGuardedDemoImportPlan(raw,{...exactSubsetApproval,owner_assignment_confirmation:''},env),/OWNER_APPROVAL_REQUIRED/);
});
test('apply approval pins local demo identity and requires independent owner/batch confirmations',()=>{
  const targetEnv={...env,NODE_ENV:'development',BOOKING_V3_DEMO_DATABASE_URL:'postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/booking_v3_demo',BOOKING_V3_DEMO_EXPECTED_DATABASE_OID:'17552',BOOKING_V3_DEMO_TARGET_FINGERPRINT:'692edee3a38679452446790d'};
  const approvalId='7e79549c-0c28-4bac-8810-ff7aeb532d95';
  const applyEnv={...targetEnv,BOOKING_V3_DEMO_FACILITY_IMPORT_CONFIRMATION:'IMPORT_EXACT_DEMO_FACILITY_BATCH',BOOKING_V3_DEMO_FACILITY_IMPORT_NEW_APPROVAL:DEMO_NEW_APPLY_CONFIRMATION,BOOKING_V3_DEMO_FACILITY_IMPORT_OWNER_CONFIRMATION:'I_APPROVE_OWNER_3_FOR_EXACT_43_DEMO_FACILITIES',BOOKING_V3_DEMO_FACILITY_IMPORT_APPROVAL_ID:approvalId};
  assert.throws(()=>assertDemoImportApplyAuthorization(targetEnv),/APPLY_APPROVAL_REQUIRED/);
  assert.throws(()=>assertDemoImportApplyAuthorization({...targetEnv,BOOKING_V3_DEMO_FACILITY_IMPORT_CONFIRMATION:'IMPORT_EXACT_DEMO_FACILITY_BATCH',BOOKING_V3_DEMO_FACILITY_IMPORT_OWNER_CONFIRMATION:'I_APPROVE_OWNER_3_FOR_DEMO_CATALOG_IMPORT'},exactSubsetApproval),/APPLY_APPROVAL_REQUIRED/);
  assert.throws(()=>assertDemoImportApplyAuthorization(applyEnv,{mode:'SUBSET',database_apply_approved:true,database_apply_approval_id:'41d24ee8-d501-4dbb-b9bd-80e3afc30ca8'}),/APPLY_APPROVAL_REQUIRED/);
  assert.equal(assertDemoImportApplyAuthorization(applyEnv,{mode:'SUBSET',database_apply_approved:true,database_apply_approval_id:approvalId}),true);
  assert.throws(()=>assertDemoImportApplyAuthorization({...targetEnv,BOOKING_V3_DEMO_EXPECTED_DATABASE_OID:'16949'}),/REHEARSAL_IDENTITY_FORBIDDEN/);
  assert.throws(()=>assertDemoImportApplyAuthorization({...targetEnv,BOOKING_V3_DEMO_TARGET_FINGERPRINT:'000000000000000000000000'}),/FINGERPRINT_MISMATCH/);
  assert.throws(()=>assertDemoImportApplyAuthorization({...targetEnv,BOOKING_V3_DEMO_DATABASE_URL:'postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/postgres'}),/TARGET_INVALID/);
});

function fakeDb({failCourt=false,failAdvisory=false,ownerEligible=true,inventory=[],importGraphFacilities=[],identityOverride={},protectedBookingsOverride=null,rejectConcurrentProtectedReads=false,rejectConcurrentRelationReads=false,rollbackFailure=false}={}){
  const calls=[], protectedBookings=[{id:1n,status:'CANCELLED',court_id:1n,customer_id:3n},{id:2n,status:'CONFIRMED',court_id:1n,customer_id:3n}];let id=10n;
  let activeProtectedReads=0;
  const protectedRead=async value=>{
    if(!rejectConcurrentProtectedReads)return value;
    if(activeProtectedReads)throw new Error('OVERLAPPING_TRANSACTION_QUERY');
    activeProtectedReads++;
    try{await new Promise(resolve=>setImmediate(resolve));return value;}
    finally{activeProtectedReads--;}
  };
  let activeRelationReads=0;
  const relationRead=async value=>{
    if(!rejectConcurrentRelationReads)return value;
    if(activeRelationReads)throw new Error('OVERLAPPING_RELATION_QUERY');
    activeRelationReads++;
    try{await new Promise(resolve=>setImmediate(resolve));return value;}
    finally{activeRelationReads--;}
  };
  const tx={
    $executeRawUnsafe:async sql=>{calls.push(['execute',sql]);if(failAdvisory&&sql.includes('pg_advisory_xact_lock'))throw Object.assign(new Error('RAW_QUERY_FAILED'),{code:'P2010'});return 0;},
    $queryRawUnsafe:async sql=>{calls.push(['sql',sql]);if(sql.includes('current_database'))return[{database_name:'booking_v3_demo',database_user:'booking_v3_demo_runner',schema_name:'public',timezone:'UTC',server_address:'127.0.0.1',server_port:5432,database_oid:'17552',...identityOverride}];if(sql.includes('_prisma_migrations'))return EXPECTED_V3_MIGRATIONS.map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}));if(sql.includes('clock_timestamp'))return[{now:new Date('2026-11-05T00:00:00Z')}];return[];},
    user:{findUnique:async()=>ownerEligible?({role:'CUSTOMER',status:'ACTIVE'}):null},
    ownerProfile:{findUnique:async()=>ownerEligible?({user_id:3n}):null},
    facility:{findUnique:async()=>protectedRead({id:1n,owner_id:3n,status:'ACTIVE'}),findMany:async args=>args?.where?.OR?relationRead(importGraphFacilities):inventory,create:async({data})=>{calls.push(['facility',data]);return{id:id++};}},
    court:{findUnique:async()=>protectedRead({id:1n,facility_id:1n,status:'ACTIVE'}),findMany:async()=>relationRead(importGraphFacilities.flatMap(facility=>facility.courts.map(court=>({...court,facility_id:facility.id})))),create:async({data})=>{calls.push(['court',data]);if(failCourt)throw new Error('COURT_FAIL');return{id:id++};}},
    booking:{findMany:async()=>protectedRead(protectedBookingsOverride??protectedBookings)},priceRule:{findMany:async()=>relationRead(importGraphFacilities.flatMap(facility=>facility.priceRules.map(rule=>({...rule,facility_id:facility.id})))),create:async({data})=>{calls.push(['price',data]);return{id:id++};}},
    cancellationPolicy:{findMany:async()=>relationRead(importGraphFacilities.flatMap(facility=>facility.cancellationPolicy?[{...facility.cancellationPolicy,facility_id:facility.id}]:[])),create:async({data})=>{calls.push(['policy',data]);return{id:id++};}},
    facilityImage:{findMany:async()=>relationRead(importGraphFacilities.flatMap(facility=>facility.images.map(image=>({...image,facility_id:facility.id}))))},
  };
  return{calls,db:{$transaction:async(fn,options)=>{calls.push(['transaction',options]);try{return await fn(tx);}catch(error){calls.push(['rollback',error.code||error.message]);if(rollbackFailure)throw new Error('ROLLBACK_FAILED');throw error;}}}};
}
const readinessTarget={expectedDatabaseOid:'17552',fingerprint:'692edee3a38679452446790d'};
test('successful readiness deliberately rolls back after all exact checks and returns its result',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),mock=fakeDb();
  const result=await readDemoImportReadiness(mock.db,readinessTarget,plan);
  assert.equal(result.historical_baseline,'VERIFIED');assert.equal(result.database_writes,'NONE');
  assert.equal(mock.calls.filter(call=>call[0]==='rollback').length,1);
  assert.equal(mock.calls.find(call=>call[0]==='rollback')[1],'DEMO_IMPORT_READINESS_ROLLBACK');
  assert.equal(mock.calls.find(call=>call[0]==='transaction')[1].isolationLevel,'RepeatableRead');
  assert.ok(mock.calls.some(call=>call[0]==='execute'&&call[1]==='SET TRANSACTION READ ONLY'));
  assert.ok(mock.calls.some(call=>call[0]==='sql'&&call[1].includes('host(inet_server_addr()) AS server_address')));
  assert.equal(mock.calls.some(call=>['facility','court','price','policy'].includes(call[0])),false);
});
test('readiness accepts only normalized IPv4 and IPv6 loopback hosts',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env);
  for(const server_address of ['127.0.0.1','::1']){
    const mock=fakeDb({identityOverride:{server_address}});
    const result=await readDemoImportReadiness(mock.db,readinessTarget,plan);
    assert.equal(result.database_writes,'NONE');
    assert.equal(mock.calls.filter(call=>call[0]==='rollback').length,1);
  }
  const remote=fakeDb({identityOverride:{server_address:'192.0.2.10'}});
  await assert.rejects(readDemoImportReadiness(remote.db,readinessTarget,plan),/DATABASE_IDENTITY_MISMATCH/);
  assert.equal(remote.calls.filter(call=>call[0]==='rollback').length,1);
});
test('readiness, apply and exact verification all normalize PostgreSQL inet addresses with host()',()=>{
  assert.equal(importerSource.match(/host\(inet_server_addr\(\)\) AS server_address/g)?.length,3);
  assert.equal(importerSource.includes('inet_server_addr()::text AS server_address'),false);
});
test('readiness and apply never overlap protected graph queries on one transaction client',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),mock=fakeDb({rejectConcurrentProtectedReads:true});
  const readiness=await readDemoImportReadiness(mock.db,readinessTarget,plan);
  const created=await applyGuardedDemoImport(mock.db,readinessTarget,plan,readiness);
  assert.equal(created.length,43);
  assert.equal(mock.calls.some(call=>call.includes('OVERLAPPING_TRANSACTION_QUERY')),false);
  assert.equal(importerSource.includes('include:'),false);
});
test('apply acquires advisory transaction lock through execute before any catalog create',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),mock=fakeDb();
  const protected_graph=JSON.stringify({facility:{id:'1',owner_id:'3',status:'ACTIVE'},court:{id:'1',facility_id:'1',status:'ACTIVE'},bookings:[{id:'1',status:'CANCELLED',court_id:'1',customer_id:'3'},{id:'2',status:'CONFIRMED',court_id:'1',customer_id:'3'}]});
  await applyGuardedDemoImport(mock.db,readinessTarget,plan,{protected_graph});
  const lockIndex=mock.calls.findIndex(call=>call[0]==='execute'&&call[1].includes('pg_advisory_xact_lock'));
  const createIndex=mock.calls.findIndex(call=>call[0]==='facility');
  assert.ok(lockIndex>0);assert.ok(createIndex>lockIndex);
  assert.equal(importerSource.includes('$queryRawUnsafe(`SELECT pg_advisory_xact_lock'),false);
});
test('raw advisory lock P2010 stops before creates and is never retried',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),mock=fakeDb({failAdvisory:true});
  await assert.rejects(applyGuardedDemoImport(mock.db,readinessTarget,plan,{protected_graph:'unused'}),error=>error.code==='P2010');
  assert.equal(mock.calls.filter(call=>call[0]==='execute'&&call[1].includes('pg_advisory_xact_lock')).length,1);
  assert.equal(mock.calls.some(call=>['facility','court','price','policy'].includes(call[0])),false);
});
test('database name, role and OID remain exact identity requirements',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env);
  for(const identityOverride of [
    {database_name:'other_demo'},
    {database_user:'other_role'},
    {database_oid:'99999'},
  ]){
    const mock=fakeDb({identityOverride});
    await assert.rejects(readDemoImportReadiness(mock.db,readinessTarget,plan),/DATABASE_IDENTITY_MISMATCH/);
    assert.equal(mock.calls.filter(call=>call[0]==='rollback').length,1);
  }
});
test('failed readiness rolls back and never converts the real failure into PASS',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),mock=fakeDb({ownerEligible:false});
  await assert.rejects(readDemoImportReadiness(mock.db,readinessTarget,plan),/OWNER_NOT_ELIGIBLE/);
  assert.equal(mock.calls.filter(call=>call[0]==='rollback').length,1);
  assert.equal(mock.calls.some(call=>['facility','court','price','policy'].includes(call[0])),false);
});
test('readiness identity, historical graph and collision failures remain fail-closed with rollback',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),record=plan.records[0];
  const cases=[
    fakeDb({identityOverride:{database_oid:'99999'}}),
    fakeDb({protectedBookingsOverride:[{id:1n,status:'PENDING_CONFIRMATION',court_id:1n,customer_id:3n}]}),
    fakeDb({inventory:[{id:50n,name:record.facility.name,address:'Other'}]}),
  ];
  for(const mock of cases){
    await assert.rejects(readDemoImportReadiness(mock.db,readinessTarget,plan),/IDENTITY_MISMATCH|HISTORICAL_BASELINE_INVALID|INVENTORY_COLLISION/);
    assert.equal(mock.calls.filter(call=>call[0]==='rollback').length,1);
  }
});
test('Serializable apply creates complete DRAFT graph and preserves protected history',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),mock=fakeDb();
  const protectedGraph=JSON.stringify({facility:{id:'1',owner_id:'3',status:'ACTIVE'},court:{id:'1',facility_id:'1',status:'ACTIVE'},bookings:[{id:'1',status:'CANCELLED',court_id:'1',customer_id:'3'},{id:'2',status:'CONFIRMED',court_id:'1',customer_id:'3'}]});
  const created=await applyGuardedDemoImport(mock.db,{expectedDatabaseOid:'17552'},plan,{protected_graph:protectedGraph});
  assert.equal(created.length,43);assert.equal(mock.calls.filter(c=>c[0]==='facility')[0][1].status,'DRAFT');
  assert.equal(mock.calls.filter(c=>c[0]==='court').length,143);assert.equal(mock.calls.filter(c=>c[0]==='price').length,43);assert.equal(mock.calls.filter(c=>c[0]==='policy').length,43);
  assert.equal(mock.calls.find(c=>c[0]==='transaction')[1].isolationLevel,'Serializable');
});
test('transaction failure propagates and never reaches policy creation',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),mock=fakeDb({failCourt:true});
  const protectedGraph=JSON.stringify({facility:{id:'1',owner_id:'3',status:'ACTIVE'},court:{id:'1',facility_id:'1',status:'ACTIVE'},bookings:[{id:'1',status:'CANCELLED',court_id:'1',customer_id:'3'},{id:'2',status:'CONFIRMED',court_id:'1',customer_id:'3'}]});
  await assert.rejects(applyGuardedDemoImport(mock.db,{expectedDatabaseOid:'17552'},plan,{protected_graph:protectedGraph}),/COURT_FAIL/);
  assert.equal(mock.calls.some(c=>c[0]==='policy'),false);
});
test('invalid Owner #3 fails before any catalog row is created',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),mock=fakeDb({ownerEligible:false});
  const protectedGraph=JSON.stringify({facility:{id:'1',owner_id:'3',status:'ACTIVE'},court:{id:'1',facility_id:'1',status:'ACTIVE'},bookings:[{id:'1',status:'CANCELLED',court_id:'1',customer_id:'3'},{id:'2',status:'CONFIRMED',court_id:'1',customer_id:'3'}]});
  await assert.rejects(applyGuardedDemoImport(mock.db,{expectedDatabaseOid:'17552'},plan,{protected_graph:protectedGraph}),/OWNER_NOT_ELIGIBLE/);
  assert.equal(mock.calls.some(c=>c[0]==='facility'),false);
});
test('database collision by either normalized name or address blocks before create',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),record=plan.records[0];
  const protectedGraph=JSON.stringify({facility:{id:'1',owner_id:'3',status:'ACTIVE'},court:{id:'1',facility_id:'1',status:'ACTIVE'},bookings:[{id:'1',status:'CANCELLED',court_id:'1',customer_id:'3'},{id:'2',status:'CONFIRMED',court_id:'1',customer_id:'3'}]});
  for(const inventory of [[{id:50n,name:record.facility.name,address:'Địa chỉ khác'}],[{id:51n,name:'Tên khác',address:record.facility.address}]]){
    const mock=fakeDb({inventory});
    await assert.rejects(applyGuardedDemoImport(mock.db,{expectedDatabaseOid:'17552'},plan,{protected_graph:protectedGraph}),/CONCURRENT_COLLISION/);
    assert.equal(mock.calls.some(c=>c[0]==='facility'),false);
  }
});
const persistedFacilities=plan=>plan.records.map((record,index)=>({
  id:BigInt(100+index),owner_id:3n,status:'DRAFT',name:record.facility.name,address:record.facility.address,
  district:record.facility.district,phone:record.facility.phone,zalo_contact:record.facility.zalo_contact,
  courts:record.courts.map((court,courtIndex)=>({id:BigInt(1000+index*10+courtIndex),name:court.name,status:'ACTIVE'})),
  priceRules:record.price_rules.map((rule,ruleIndex)=>({id:BigInt(2000+index*10+ruleIndex),start_time:rule.start_time,end_time:rule.end_time,hourly_rate:String(rule.hourly_rate)})),
  cancellationPolicy:{id:BigInt(3000+index),cutoff_hours:record.cancellation_policy.cutoff_hours},images:[],
}));
test('read-only reconciliation classifies exact absent, applied, partial, duplicate and mismatched graphs',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),exact=persistedFacilities(plan);
  for(const [facilities,expected] of [
    [[], 'NOT_APPLIED_VERIFIED'],
    [exact, 'APPLIED_VERIFIED'],
    [exact.slice(0,1), 'RESULT_UNKNOWN'],
    [[...exact,{...exact[0],id:9999n}], 'RESULT_UNKNOWN'],
    [[{...exact[0],owner_id:99n},...exact.slice(1)], 'RESULT_UNKNOWN'],
  ]){
    const mock=fakeDb({importGraphFacilities:facilities});
    const rows=await readExactDemoImportGraph(mock.db,readinessTarget,plan);
    assert.equal(classifyDemoImportRecovery(plan,rows).classification,expected);
    assert.equal(mock.calls.filter(call=>call[0]==='rollback').length,1);
    assert.ok(mock.calls.some(call=>call[0]==='execute'&&call[1]==='SET TRANSACTION READ ONLY'));
    assert.equal(mock.calls.some(call=>['facility','court','price','policy'].includes(call[0])),false);
  }
});
test('reconciliation relation queries are sequential on the pinned transaction client',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env),mock=fakeDb({importGraphFacilities:persistedFacilities(plan),rejectConcurrentRelationReads:true});
  const rows=await readExactDemoImportGraph(mock.db,readinessTarget,plan);
  assert.equal(classifyDemoImportRecovery(plan,rows).classification,'APPLIED_VERIFIED');
  assert.equal(mock.calls.some(call=>call.includes('OVERLAPPING_RELATION_QUERY')),false);
  assert.doesNotMatch(importerSource,/facility\.findMany\([\s\S]{0,300}include:\s*\{\s*courts/);
});
test('reconciliation blocks historical drift and reports rollback failure',async()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env);
  const drift=fakeDb({protectedBookingsOverride:[{id:1n,status:'CANCELLED',court_id:1n,customer_id:3n}]});
  await assert.rejects(readExactDemoImportGraph(drift.db,readinessTarget,plan),/HISTORICAL_BASELINE_INVALID/);
  assert.equal(drift.calls.filter(call=>call[0]==='rollback').length,1);
  const rollbackFailure=fakeDb({rollbackFailure:true});
  await assert.rejects(readExactDemoImportGraph(rollbackFailure.db,readinessTarget,plan),/ROLLBACK_FAILED/);
  const wrongIdentity=fakeDb({identityOverride:{server_address:'203.0.113.10'}});
  await assert.rejects(readExactDemoImportGraph(wrongIdentity.db,readinessTarget,plan),/DATABASE_IDENTITY_MISMATCH/);
  assert.equal(wrongIdentity.calls.filter(call=>call[0]==='rollback').length,1);
});
test('reconciliation runner has no write-approval or automatic apply branch',()=>{
  const reconcileBranch=runnerSource.slice(runnerSource.indexOf("const sourceArtifact="),runnerSource.indexOf("if(import.meta.url"));
  assert.equal(reconcileBranch.includes('assertDemoImportApplyAuthorization'),false);
  assert.equal(reconcileBranch.includes('applyGuardedDemoImport'),false);
  assert.equal(reconcileBranch.includes('createDemoImportIntent'),false);
});
test('one-shot PowerShell wrapper pins the old intent and can only invoke reconcile',()=>{
  assert.match(reconcilePowerShell,/demo_facility_import_e1c84d89-8bdb-49d5-9903-0f6c84ab19db\.json/);
  assert.match(reconcilePowerShell,/npm\.cmd run demo-facilities:reconcile/);
  assert.doesNotMatch(reconcilePowerShell,/npm\.cmd run demo-facilities:(?:apply|readiness)/);
  assert.doesNotMatch(reconcilePowerShell,/\$env:BOOKING_V3_DEMO_FACILITY_IMPORT_CONFIRMATION\s*=/);
  assert.doesNotMatch(reconcilePowerShell,/\$env:BOOKING_V3_DEMO_FACILITY_IMPORT_OWNER_CONFIRMATION\s*=/);
  assert.match(reconcilePowerShell,/ZeroFreeBSTR/);
});
test('new one-shot apply wrapper requires an independent approval id and cannot retry apply',()=>{
  assert.match(applyPowerShell,/I_APPROVE_ONE_NEW_EXACT_SUBSET_43_DEMO_IMPORT/);
  assert.match(applyPowerShell,/database_apply_approval_id/);
  assert.match(applyPowerShell,/demo-facilities:readiness/);
  assert.equal((applyPowerShell.match(/demo-facilities:apply/g)??[]).length,1);
  assert.match(applyPowerShell,/demo-facilities:verify/);
  assert.match(applyPowerShell,/DO_NOT_RETRY_APPLY/);
  assert.doesNotMatch(applyPowerShell,/demo-facilities:reconcile/);
  assert.match(applyPowerShell,/ZeroFreeBSTR/);
  assert.match(applyPowerShell,/\.Dispose\(\)/);
});
test('reconciliation distinguishes not applied, exact applied and partial unknown',()=>{
  const plan=buildGuardedDemoImportPlan(raw,exactSubsetApproval,env);
  const rows=plan.records.map((record,index)=>({demo_id:record.source_key.toUpperCase(),facility_id:String(10+index),owner_id:'3',status:'DRAFT',name:record.facility.name,address:record.facility.address,district:record.facility.district,phone:record.facility.phone,zalo_contact:record.facility.zalo_contact,
    courts:record.courts.map(court=>({name:court.name,status:'ACTIVE'})).sort((a,b)=>a.name.localeCompare(b.name,'vi')),
    price_rules:record.price_rules.map(rule=>({start_time:rule.start_time,end_time:rule.end_time,hourly_rate:String(rule.hourly_rate)})).sort((a,b)=>a.start_time.localeCompare(b.start_time)),
    cancellation_cutoff_hours:record.cancellation_policy.cutoff_hours,image_count:0}));
  assert.equal(classifyDemoImportRecovery(plan,[]).classification,'NOT_APPLIED_VERIFIED');
  const applied=classifyDemoImportRecovery(plan,rows);assert.equal(applied.classification,'APPLIED_VERIFIED');
  assert.equal(classifyDemoImportRecovery(plan,[{...rows[0],cancellation_cutoff_hours:null},...rows.slice(1)]).classification,'RESULT_UNKNOWN');
  assert.equal(classifyDemoImportRecovery(plan,[{...rows[0],courts:[rows[0].courts[0],rows[0].courts[0]]},...rows.slice(1)]).classification,'RESULT_UNKNOWN');
  assert.equal(buildVerifiedCatalogCutover(plan,rows,applied).records[0].public_active_verified,false);
  const summary=summarizeVerifiedDemoGraph(rows);
  assert.deepEqual(summary[0],{demo_id:'DEMO-FAC-001',facility_id:'10',owner_id:'3',status:'DRAFT',court_count:2,price_rule_count:1,cancellation_policy_present:true,image_count:0});
  assert.equal(JSON.stringify(summary).includes(plan.records[0].facility.phone),false);
});
test('intent records exact scope before any mutation without secrets',()=>{
  const approvalId='7e79549c-0c28-4bac-8810-ff7aeb532d95';
  const plan=buildGuardedDemoImportPlan(raw,{...exactSubsetApproval,database_apply_approval_id:approvalId},env),intent=createDemoImportIntent(plan,'demo_facility_import_test');
  assert.equal(intent.mutation_result,'NOT_STARTED');assert.equal(JSON.stringify(intent).includes('0900000099'),false);
  assert.equal(intent.database_apply_approval_id,approvalId);
});
