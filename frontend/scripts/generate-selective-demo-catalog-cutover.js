import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DEMO_CATALOG_DATASET_SHA256, SELECTIVE_CUTOVER_MODE, SELECTIVE_CUTOVER_VERSION } from '../src/features/facilities/demoCatalogCutover.js';

const EXPECTED_DATABASE = Object.freeze({ name:'booking_v3_demo', oid:'17552', fingerprint:'692edee3a38679452446790d' });
const EXPECTED_IMPORT_APPROVAL_ID = '43c5671d-6e34-41e5-868c-5b2d39d7a0a0';
const TRUSTED_PRODUCER = 'booking-v3-demo-exact-five-cutover-verifier/v1';
function safeError(code) { const error = new Error(code); error.code = code; return error; }
function exactImportMappings(result) {
  if (!result || result.mutation_result !== 'APPLIED_VERIFIED' || result.dataset_sha256 !== DEMO_CATALOG_DATASET_SHA256
    || result.database_apply_approval_id !== EXPECTED_IMPORT_APPROVAL_ID || !Array.isArray(result.created)) throw safeError('SELECTIVE_CUTOVER_IMPORT_RESULT_INVALID');
  const mappings = new Map();
  for (const row of result.created) {
    if (!row || !/^DEMO-FAC-\d{3}$/.test(String(row.demo_id)) || !/^[1-9]\d*$/.test(String(row.facility_id)) || mappings.has(row.demo_id)) throw safeError('SELECTIVE_CUTOVER_IMPORT_MAPPING_INVALID');
    mappings.set(row.demo_id, String(row.facility_id));
  }
  return mappings;
}
export function buildSelectiveCutover(importResult, evidence) {
  const imported = exactImportMappings(importResult);
  const verifiedAt=Date.parse(evidence?.verified_at),age=Date.now()-verifiedAt;
  if (!evidence || evidence.version !== 1 || evidence.producer !== TRUSTED_PRODUCER || evidence.verification_mode !== SELECTIVE_CUTOVER_MODE
    || evidence.dataset_sha256 !== DEMO_CATALOG_DATASET_SHA256 || evidence.import_approval_id !== importResult.database_apply_approval_id
    || !Number.isFinite(verifiedAt)||age<0||age>300000||!Array.isArray(evidence.records)
    || evidence.database?.name !== EXPECTED_DATABASE.name || String(evidence.database?.oid) !== EXPECTED_DATABASE.oid
    || evidence.database?.fingerprint !== EXPECTED_DATABASE.fingerprint || evidence.database_writes !== 'NONE'
    || evidence.database_snapshot_consistent !== true || evidence.protected_historical_graph?.verified !== true
    || !/^[a-f0-9]{64}$/.test(String(evidence.protected_historical_graph?.fingerprint||''))) throw safeError('SELECTIVE_CUTOVER_EVIDENCE_INVALID');
  if(evidence.activation_scope==='EXACT_SINGLE_FACILITY_6'){
    if(evidence.records.length!==1||evidence.records[0]?.demo_id!=='DEMO-FAC-005'||String(evidence.records[0]?.facility_id)!=='6')
      throw safeError('SELECTIVE_CUTOVER_SINGLE_SCOPE_INVALID');
  }else if(evidence.activation_scope==='EXACT_FIVE'){
    if(evidence.records.length!==5)throw safeError('SELECTIVE_CUTOVER_EXACT_FIVE_SCOPE_INVALID');
  }else throw safeError('SELECTIVE_CUTOVER_EVIDENCE_INVALID');
  const demoIds = new Set(), facilityIds = new Set();
  const records = evidence.records.map(row => {
    const demoId=String(row?.demo_id||''), facilityId=String(row?.facility_id||'');
    if (imported.get(demoId)!==facilityId || demoIds.has(demoId) || facilityIds.has(facilityId)
      || row.database_status!=='ACTIVE' || row.public_list_status!==200 || row.public_detail_status!==200
      || row.public_list_verified!==true || row.public_detail_verified!==true) throw safeError('SELECTIVE_CUTOVER_RECORD_NOT_PUBLIC_ACTIVE');
    demoIds.add(demoId); facilityIds.add(facilityId);
    return Object.freeze({demo_id:demoId,facility_id:facilityId,database_status:'ACTIVE',public_active_verified:true,public_list_verified:true,public_detail_verified:true});
  });
  if (!records.length) throw safeError('SELECTIVE_CUTOVER_RECORDS_REQUIRED');
  return Object.freeze({version:SELECTIVE_CUTOVER_VERSION,dataset_sha256:DEMO_CATALOG_DATASET_SHA256,verified:true,verification_mode:SELECTIVE_CUTOVER_MODE,import_approval_id:importResult.database_apply_approval_id,verified_at:evidence.verified_at,records:Object.freeze(records)});
}
function argument(name) { const index=process.argv.indexOf(name); return index>=0?process.argv[index+1]:null; }
export async function runSelectiveCutoverCli() {
  const importPath=argument('--import-result'), evidencePath=argument('--evidence'), outputPath=argument('--output')||path.resolve('src/generated/demoCatalogCutover.json');
  if(!importPath||!evidencePath) throw safeError('SELECTIVE_CUTOVER_INPUTS_REQUIRED');
  const [importResult,evidence]=await Promise.all([readFile(path.resolve(importPath),'utf8').then(JSON.parse),readFile(path.resolve(evidencePath),'utf8').then(JSON.parse)]);
  const cutover=buildSelectiveCutover(importResult,evidence);
  await writeFile(path.resolve(outputPath),`${JSON.stringify(cutover,null,2)}\n`,{flag:'w'});
  process.stdout.write(`SELECTIVE DEMO CATALOG CUTOVER: VERIFIED ${cutover.records.length} RECORD(S)\n`);
}
const invoked=process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(invoked)runSelectiveCutoverCli().catch(error=>{process.stderr.write(`SELECTIVE DEMO CATALOG CUTOVER: BLOCKED\nSAFE ERROR: ${error.code||'SELECTIVE_CUTOVER_FAILED'}\n`);process.exitCode=1;});
