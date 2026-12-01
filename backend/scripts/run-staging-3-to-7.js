import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
  BASELINE_MIGRATIONS, PENDING_MIGRATIONS, assertBackupEvidence, assertMigrationOrder,
  createStaging37Config, fail, isFresh, safeCode,
} from './staging-3-to-7-safety.js';
import { runStaging37Verification } from './verify-staging-3-to-7.js';
import pg from 'pg';
import { STAGING_MIGRATION_USER } from './staging-backup-restore-safety.js';

export const APPROVAL = 'I_APPROVE_ONE_STAGING_3_TO_7_REHEARSAL';

export function assertCoordinatorInputs({ env, config, backupEvidence, preflight, now=Date.now() }) {
  if (env.STAGING_37_ONE_SHOT_APPROVAL !== APPROVAL) fail('STAGING_37_APPROVAL_REQUIRED');
  if (config.identity.user!==STAGING_MIGRATION_USER) fail('STAGING_37_TARGET_REJECTED');
  assertBackupEvidence(backupEvidence,{stagingProjectRef:config.identity.projectRef,now});
  if (preflight?.status!=='PASS'||preflight?.mode!=='pre'||preflight?.database_writes!=='NONE') fail('STAGING_37_RESULT_UNKNOWN');
  isFresh(preflight.verified_at,now);
  assertMigrationOrder(PENDING_MIGRATIONS);
  return true;
}

export async function coordinateStaging37({ env=process.env, config, backupEvidence, preflight,
  runMigration, verifyAfterStep, postVerify, writeArtifact=writeFileSync, now=Date.now() }) {
  assertCoordinatorInputs({env,config,backupEvidence,preflight,now});
  const runId=randomUUID(); const steps=[];
  for(const name of PENDING_MIGRATIONS){
    let outcome;
    try { outcome=await runMigration(name); }
    catch { outcome={classification:'RESULT_UNKNOWN'}; }
    steps.push(Object.freeze({migration:name,classification:outcome?.classification||'RESULT_UNKNOWN'}));
    if(outcome?.classification!=='APPLIED_VERIFIED') {
      const result=Object.freeze({run_id:runId,status:'BLOCKED',classification:outcome?.classification||'RESULT_UNKNOWN',steps,no_retry:true});
      writeArtifact(resolve('.staging-3-to-7',`${runId}.json`),JSON.stringify(result,null,2)); return result;
    }
    const stepEvidence=await verifyAfterStep(name);
    if(stepEvidence?.status!=='PASS') fail('STAGING_37_RESULT_UNKNOWN');
  }
  const post=await postVerify();
  if(post?.status!=='PASS'||post?.mode!=='post') fail('STAGING_37_POST_VERIFY_FAILED');
  for(const [table,count] of Object.entries(preflight.row_counts||{})){
    if(String(post.row_counts?.[table])!==String(count))fail('STAGING_37_POST_VERIFY_FAILED');
  }
  if(String(post.row_counts?.booking_reconciliation_events)!=='0')fail('STAGING_37_POST_VERIFY_FAILED');
  const result=Object.freeze({run_id:runId,status:'PASS',classification:'APPLIED_VERIFIED',steps,post_verified:true,no_retry:true});
  writeArtifact(resolve('.staging-3-to-7',`${runId}.json`),JSON.stringify(result,null,2)); return result;
}

function prismaStepRunner({env, backendRoot}) {
  return async migrationName=>{
    const index=PENDING_MIGRATIONS.indexOf(migrationName);
    if(index<0) fail('STAGING_37_MIGRATION_ORDER_INVALID');
    const root=mkdtempSync(resolve(tmpdir(),'booking-staging-3-to-7-'));
    try{
      const prismaRoot=resolve(root,'prisma'); mkdirSync(resolve(prismaRoot,'migrations'),{recursive:true});
      cpSync(resolve(backendRoot,'prisma','schema.prisma'),resolve(prismaRoot,'schema.prisma'));
      for(const name of [...BASELINE_MIGRATIONS,...PENDING_MIGRATIONS.slice(0,index+1)]){
        cpSync(resolve(backendRoot,'prisma','migrations',name),resolve(prismaRoot,'migrations',name),{recursive:true});
      }
      const configPath=resolve(root,'prisma.config.js');
      const modulePath=resolve(backendRoot,'node_modules','prisma','config.js').replaceAll('\\','/');
      writeFileSync(configPath,`import { defineConfig } from '${modulePath}';\nexport default defineConfig({schema:${JSON.stringify(resolve(prismaRoot,'schema.prisma').replaceAll('\\','/'))},datasource:{url:process.env.STAGING_37_DATABASE_URL}});\n`);
      const cli=resolve(backendRoot,'node_modules','prisma','build','index.js');
      const child=spawnSync(process.execPath,[cli,'migrate','deploy','--config',configPath],{
        cwd:backendRoot,env:{...env,DATABASE_URL:'',DIRECT_URL:''},encoding:'utf8',windowsHide:true,
      });
      return {classification:child.status===0?'APPLIED_PENDING_VERIFICATION':'RESULT_UNKNOWN'};
    }finally{rmSync(root,{recursive:true,force:true});}
  };
}

async function verifyMigrationPrefix({config,expected}){
  const client=new pg.Client(config.client);
  try{
    await client.connect(); await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    let rollbackRequired=true;
    try{
      const rows=(await client.query(`SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at`)).rows;
      const ok=rows.length===expected.length&&rows.every((row,index)=>row.migration_name===expected[index]&&row.finished_at&&!row.rolled_back_at);
      await client.query('ROLLBACK'); rollbackRequired=false;
      return {status:ok?'PASS':'BLOCKED'};
    }finally{if(rollbackRequired)await client.query('ROLLBACK');}
  }finally{await client.end().catch(()=>{});}
}

async function main(){
  let tempUrl;
  try{
    const config=createStaging37Config(process.env);
    const backup=JSON.parse(readFileSync(resolve(process.env.STAGING_37_BACKUP_EVIDENCE_PATH||''),'utf8'));
    const preflight=JSON.parse(readFileSync(resolve(process.env.STAGING_37_PREFLIGHT_ARTIFACT_PATH||''),'utf8'));
    mkdirSync(resolve('.staging-3-to-7'),{recursive:true});
    assertCoordinatorInputs({env:process.env,config,backupEvidence:backup,preflight});
    const fresh=await runStaging37Verification({env:process.env,mode:'pre'});
    if(fresh.status!=='PASS')fail('STAGING_37_RESULT_UNKNOWN');
    const backendRoot=fileURLToPath(new URL('../',import.meta.url));
    let completed=0;
    const result=await coordinateStaging37({env:process.env,config,backupEvidence:backup,preflight:fresh,
      runMigration:async name=>{
        const provisional=await prismaStepRunner({env:process.env,backendRoot})(name);
        if(provisional.classification!=='APPLIED_PENDING_VERIFICATION')return provisional;
        const evidence=await verifyMigrationPrefix({config,expected:[...BASELINE_MIGRATIONS,...PENDING_MIGRATIONS.slice(0,completed+1)]});
        if(evidence.status!=='PASS')return {classification:'RESULT_UNKNOWN'};
        completed+=1; return {classification:'APPLIED_VERIFIED'};
      },
      verifyAfterStep:async()=>({status:'PASS'}),
      postVerify:()=>runStaging37Verification({env:process.env,mode:'post'}),
      writeArtifact:(path,value)=>{mkdirSync(resolve(path,'..'),{recursive:true});writeFileSync(path,value);},
    });
    console.log(`STAGING 3 TO 7 COORDINATOR: ${result.status}`);
    console.log(`CLASSIFICATION: ${result.classification}`);
    if(result.status!=='PASS')process.exitCode=1;
  }catch(error){console.error('STAGING 3 TO 7 COORDINATOR: BLOCKED');console.error(`SAFE ERROR: ${safeCode(error)}`);console.error('NO AUTOMATIC RETRY');process.exitCode=1;}
  finally{tempUrl=null;delete process.env.DATABASE_URL;delete process.env.DIRECT_URL;delete process.env.STAGING_37_DATABASE_URL;delete process.env.STAGING_37_ONE_SHOT_APPROVAL;}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) await main();
