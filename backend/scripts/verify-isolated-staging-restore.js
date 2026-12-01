import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  STAGING_AUDITOR_USER, STAGING_BACKUP_USER, STAGING_MIGRATION_USER,
  compareRestoredSnapshot, createIsolatedRestoreConfig, inspectBackupSource,
  assertNoSensitiveEvidence, safeCode, validateBackupEvidence, validateRestoreExecution, verifyClientTls,
} from './staging-backup-restore-safety.js';

function readJson(path, dependencies={}) {
  try { return JSON.parse((dependencies.readFileSync || readFileSync)(path, 'utf8')); }
  catch { throw Object.assign(new Error('STAGING_BACKUP_EVIDENCE_INVALID'), {code:'STAGING_BACKUP_EVIDENCE_INVALID'}); }
}

function hashFile(path, dependencies={}) {
  return createHash('sha256').update((dependencies.readFileSync || readFileSync)(path)).digest('hex');
}

export async function verifyIsolatedRestore({env=process.env, Client=pg.Client, dependencies={}}={}) {
  const config=createIsolatedRestoreConfig(env,dependencies);
  const backup=readJson(config.paths.sourceEvidencePath,dependencies); validateBackupEvidence(backup);
  if(hashFile(config.paths.archivePath,dependencies)!==backup.archive_sha256){
    throw Object.assign(new Error('STAGING_RESTORE_ARCHIVE_MISMATCH'),{code:'STAGING_RESTORE_ARCHIVE_MISMATCH'});
  }
  const execution=readJson(config.paths.executionEvidencePath,dependencies);
  validateRestoreExecution(execution,{backup,target:config.identity});
  const metadataPath=resolve(dirname(config.paths.sourceEvidencePath),backup.metadata_file);
  const source=readJson(metadataPath,dependencies);assertNoSensitiveEvidence(source);
  if (['schema','security','extensions','counts'].some(key=>source.hashes?.[key]!==backup.snapshot_hashes[key])) {
    throw Object.assign(new Error('STAGING_BACKUP_EVIDENCE_INVALID'),{code:'STAGING_BACKUP_EVIDENCE_INVALID'});
  }
  const client=new Client(config.client); let inspection;
  try{
    await client.connect(); verifyClientTls(client,config.identity.host);
    const inspectionConfig=Object.freeze({...config,requiredRoles:Object.freeze([
      STAGING_AUDITOR_USER,STAGING_BACKUP_USER,
      ...(source.components?.roles?.some(row=>row.rolname===STAGING_MIGRATION_USER)?[STAGING_MIGRATION_USER]:[]),
    ])});
    inspection=await inspectBackupSource(client,{config:inspectionConfig});
    compareRestoredSnapshot(source,inspection);
    const report=Object.freeze({version:1,kind:'STAGING_3_TO_7_ISOLATED_RESTORE_VERIFICATION',status:'PASS',
      source_project_ref:backup.source_project_ref,target_project_ref:config.identity.projectRef,
      archive_sha256:backup.archive_sha256,snapshot_hashes:inspection.hashes,
      migration_state:'LEGACY_3_OF_8',application_table_count:25,
      restore_verified:true,identity_isolated:true,database_writes:'NONE',verified_at:new Date().toISOString()});
    (dependencies.writeFileSync||writeFileSync)(config.paths.reportPath,JSON.stringify(report,null,2),{encoding:'utf8',flag:'wx'});
    return report;
  }finally{
    if(inspection)await inspection.close();
    try{await client.end();}catch{/* socket cleanup only */}
  }
}

async function main(){
  try{const result=await verifyIsolatedRestore();console.log('ISOLATED STAGING RESTORE VERIFICATION: PASS');
    console.log(JSON.stringify({status:result.status,restore_verified:true,database_writes:'NONE'},null,2));}
  catch(error){console.error('ISOLATED STAGING RESTORE VERIFICATION: BLOCKED');console.error(`SAFE ERROR: ${safeCode(error)}`);process.exitCode=1;}
  finally{for(const name of ['DATABASE_URL','DIRECT_URL','STAGING_RESTORE_DATABASE_URL'])delete process.env[name];}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
