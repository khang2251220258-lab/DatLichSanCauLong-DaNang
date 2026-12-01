import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { prepareDemoFacilityImport } from '../scripts/prepare-demo-facility-production-import.js';

const hash = value => createHash('sha256').update(value).digest('hex');
function fixture() {
  const root=mkdtempSync(resolve(tmpdir(),'demo-import-offline-'));
  const facilities=Array.from({length:50},(_,index)=>({external_key:`DEMO-FAC-${String(index+1).padStart(3,'0')}`,
    classification:'SYNTHETIC_GRADUATION_DEMO',booking_eligibility:'PREVIEW_ONLY',production_import_allowed:false,
    contact:{phone:null,zalo:null,email:null},courts:Array.from({length:index<23?4:3},(_,court)=>({external_key:`C-${index}-${court}`}))}));
  const records=facilities.flatMap((facility,index)=>['COVER','GALLERY'].map((role,roleIndex)=>({facility_external_key:facility.external_key,
    role,asset_key:`A-${(index+roleIndex)%46}`,technical_status:'READY'})));
  const sourceRecords=Array.from({length:46},(_,index)=>({asset_key:`A-${index}`,decode_status:'PASS',technical_safety:'PASS'}));
  const derivativeRecords=sourceRecords.flatMap(item=>['COVER','GALLERY'].map(role=>({asset_key:item.asset_key,role,technical_status:'READY',sha256:'a'.repeat(64)})));
  const dataset=JSON.stringify({facilities}), assignments=JSON.stringify({records}), inventory=JSON.stringify({records:sourceRecords}), processed=JSON.stringify({records:derivativeRecords});
  const datasetPath=resolve(root,'dataset.json'),assignmentsPath=resolve(root,'assignments.json'),inventoryPath=resolve(root,'inventory.json'),processedPath=resolve(root,'processed.json'),outputPath=resolve(root,'plan.json');
  writeFileSync(datasetPath,dataset);writeFileSync(assignmentsPath,assignments);writeFileSync(inventoryPath,inventory);writeFileSync(processedPath,processed);
  return {root,dataset,assignments,inventory,processed,datasetPath,assignmentsPath,inventoryPath,processedPath,outputPath};
}

test('offline dry-run pins identity, hashes, counts and writes only an exclusive plan file',()=>{
  const f=fixture();
  const result=prepareDemoFacilityImport({datasetPath:f.datasetPath,datasetSha256:hash(f.dataset),assignmentsPath:f.assignmentsPath,
    assignmentsSha256:hash(f.assignments),inventoryPath:f.inventoryPath,inventorySha256:hash(f.inventory),processedPath:f.processedPath,
    processedSha256:hash(f.processed),outputPath:f.outputPath,projectRef:'bbjziuzimhvqqxzmsenq',
    host:'db.bbjziuzimhvqqxzmsenq.supabase.co',database:'postgres',ownerExternalKey:'GRADUATION-DEMO-OWNER-2026',permissionAttestation:'USER_ATTESTED_PERMISSION',dryRun:true});
  assert.deepEqual(result.counts,{facilities:50,courts:173,source_images:46,processed_derivatives:92,facility_image_assignments:100});
  assert.equal(result.database_accessed,false);assert.equal(result.database_writes,'NONE');
  assert.equal(JSON.parse(readFileSync(f.outputPath)).status,'PREPARED_NO_DATABASE_ACCESS');
  assert.throws(()=>prepareDemoFacilityImport({...result,outputPath:f.outputPath}),/DRY_RUN_REQUIRED|TARGET_INVALID/);
});

test('offline dry-run rejects wrong target, hash, counts, contacts and non-preview data',()=>{
  const base=fixture();
  const input={datasetPath:base.datasetPath,datasetSha256:hash(base.dataset),assignmentsPath:base.assignmentsPath,
    assignmentsSha256:hash(base.assignments),inventoryPath:base.inventoryPath,inventorySha256:hash(base.inventory),
    processedPath:base.processedPath,processedSha256:hash(base.processed),outputPath:base.outputPath,projectRef:'bbjziuzimhvqqxzmsenq',
    host:'db.bbjziuzimhvqqxzmsenq.supabase.co',database:'postgres',ownerExternalKey:'GRADUATION-DEMO-OWNER-2026',permissionAttestation:'USER_ATTESTED_PERMISSION',dryRun:true};
  assert.throws(()=>prepareDemoFacilityImport({...input,projectRef:'pqdqhfohvoqgwhtznjdw'}),/TARGET_INVALID/);
  assert.throws(()=>prepareDemoFacilityImport({...input,datasetSha256:'0'.repeat(64)}),/HASH_MISMATCH/);
  const dataset=JSON.parse(base.dataset);dataset.facilities[0].contact.phone='0900000000';const body=JSON.stringify(dataset);
  const path=resolve(base.root,'unsafe.json');writeFileSync(path,body);
  assert.throws(()=>prepareDemoFacilityImport({...input,datasetPath:path,datasetSha256:hash(body)}),/DATASET_INVALID/);
});
