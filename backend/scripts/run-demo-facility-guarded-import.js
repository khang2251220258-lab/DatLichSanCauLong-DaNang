import { access, readFile, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  applyGuardedDemoImport, assertDemoImportApplyAuthorization, buildGuardedDemoImportPlan,
  buildVerifiedCatalogCutover, classifyDemoImportRecovery, classifyDemoPublicCutover, createDemoImportDatabase, createDemoImportIntent,
  readDemoImportReadiness, readExactDemoImportGraph, summarizeVerifiedDemoGraph,
} from './demo-facility-guarded-importer.js';

const safe = error => String(error?.code || error?.message || 'DEMO_IMPORT_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 140);
const value = (args, name) => { const i=args.indexOf(name); if(i<0||!args[i+1]) throw new Error(`DEMO_IMPORT_${name.slice(2).toUpperCase()}_REQUIRED`); return args[i+1]; };
const writeNew = async (path, data) => writeFile(path, `${JSON.stringify(data, null, 2)}\n`, { flag:'wx', mode:0o600 });

export function parseDemoImportArgs(args) {
  const command=args[0];
  if (!['plan','readiness','apply','verify','reconcile','cutover'].includes(command)) throw new Error('DEMO_IMPORT_COMMAND_REQUIRED');
  return { command, input:value(args,'--input'), approval:value(args,'--approval'), artifact:args.includes('--artifact')?value(args,'--artifact'):null };
}

export async function main(args=process.argv.slice(2), env=process.env, dependencies={}) {
  const parsed=parseDemoImportArgs(args), rawCsv=await readFile(resolve(parsed.input),'utf8'), approval=JSON.parse(await readFile(resolve(parsed.approval),'utf8'));
  const plan=buildGuardedDemoImportPlan(rawCsv,approval,env);
  if(parsed.command==='plan') return { mode:'OFFLINE_PLAN', status:'PASS', dataset_sha256:plan.dataset_sha256, counts:plan.counts, approved_demo_ids:plan.approved_demo_ids, database_connected:false, database_writes:'NONE' };
  const opened=dependencies.openDatabase?await dependencies.openDatabase(env):await createDemoImportDatabase(env), {db,target}=opened;
  try {
    if(parsed.command==='readiness') return { mode:'READ_ONLY_READINESS', status:'PASS', plan:{dataset_sha256:plan.dataset_sha256,counts:plan.counts}, readiness:await readDemoImportReadiness(db,target,plan), database_writes:'NONE' };
    if(!parsed.artifact) throw new Error('DEMO_IMPORT_ARTIFACT_REQUIRED');
    if(parsed.command==='apply') {
      assertDemoImportApplyAuthorization(env,approval);
      try { await access(resolve(parsed.artifact),constants.F_OK); throw new Error('DEMO_IMPORT_ARTIFACT_ALREADY_EXISTS'); } catch(error) { if(error.code!=='ENOENT') throw error; }
      const readiness=await readDemoImportReadiness(db,target,plan), intent=createDemoImportIntent(plan);
      await writeNew(resolve(parsed.artifact),intent);
      let created;
      try { created=await applyGuardedDemoImport(db,target,plan,readiness); }
      catch(error) { await writeNew(`${resolve(parsed.artifact)}.failed.json`,{...intent,state:'FAILED_BEFORE_COMMIT_VERIFICATION',safe_error:safe(error),mutation_result:'RESULT_UNKNOWN'}).catch(()=>{}); throw error; }
      const postRows=await readExactDemoImportGraph(db,target,plan), recovery=classifyDemoImportRecovery(plan,postRows);
      const result={...intent,state:recovery.classification==='APPLIED_VERIFIED'?'APPLIED_VERIFIED':'RESULT_UNKNOWN',mutation_result:recovery.classification,created,post_verification:recovery,catalog_cutover:recovery.classification==='APPLIED_VERIFIED'?buildVerifiedCatalogCutover(plan,postRows,recovery):null,database_writes:recovery.classification==='APPLIED_VERIFIED'?'EXACT_BATCH_CREATED':'RESULT_UNKNOWN'};
      try { await writeNew(`${resolve(parsed.artifact)}.result.json`,result); } catch { throw Object.assign(new Error('DEMO_IMPORT_POST_COMMIT_EVIDENCE_WRITE_FAILED'),{code:'DEMO_IMPORT_POST_COMMIT_EVIDENCE_WRITE_FAILED'}); }
      if(recovery.classification!=='APPLIED_VERIFIED') throw new Error('DEMO_IMPORT_POST_VERIFY_FAILED');
      return result;
    }
    const sourceArtifact=JSON.parse(await readFile(resolve(parsed.artifact),'utf8'));
    if(sourceArtifact.dataset_sha256!==plan.dataset_sha256
      || JSON.stringify(sourceArtifact.approved_demo_ids)!==JSON.stringify(plan.approved_demo_ids)
      || (sourceArtifact.database_apply_approval_id != null
        && sourceArtifact.database_apply_approval_id !== plan.database_apply_approval_id)) {
      throw new Error('DEMO_IMPORT_ARTIFACT_PROVENANCE_MISMATCH');
    }
    const rows=await readExactDemoImportGraph(db,target,plan);
    if(parsed.command==='cutover'){
      const publicVerification=classifyDemoPublicCutover(plan,rows);
      if(publicVerification.classification!=='PUBLIC_ACTIVE_VERIFIED') throw new Error('DEMO_IMPORT_PUBLIC_CUTOVER_NOT_READY');
      const recovery={classification:'APPLIED_VERIFIED'};
      return {mode:'PUBLIC_CATALOG_CUTOVER',status:'PUBLIC_ACTIVE_VERIFIED',catalog_cutover:buildVerifiedCatalogCutover(plan,rows,recovery),database_writes:'NONE'};
    }
    const recovery=classifyDemoImportRecovery(plan,rows);
    const result={mode:parsed.command==='verify'?'POST_IMPORT_VERIFY':'IMPORT_RECONCILIATION',status:recovery.classification,rows:summarizeVerifiedDemoGraph(rows),recovery,catalog_cutover:recovery.classification==='APPLIED_VERIFIED'?buildVerifiedCatalogCutover(plan,rows,recovery):null,database_writes:'NONE'};
    if(recovery.classification==='RESULT_UNKNOWN') throw Object.assign(new Error('DEMO_IMPORT_RECONCILIATION_UNKNOWN'),{report:result});
    return result;
  } finally { await db.$disconnect?.().catch(()=>{}); }
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  try { const result=await main(); console.log(JSON.stringify(result,null,2)); }
  catch(error){ console.error(`DEMO FACILITY IMPORT: BLOCKED\nSAFE ERROR: ${safe(error)}\nNO AUTOMATIC RETRY`); process.exitCode=1; }
}
