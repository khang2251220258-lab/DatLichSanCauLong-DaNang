import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const PRODUCTION_PROJECT_REF='bbjziuzimhvqqxzmsenq';
export const PRODUCTION_HOST='db.bbjziuzimhvqqxzmsenq.supabase.co';
export const BACKUP_PURPOSE='ONE_PRODUCTION_NATIVE_BACKUP_ONLY';
export const ENCRYPTED_STORAGE_DECLARATION='I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE';
export const REQUIRED_REFERENCE_EXTENSIONS=Object.freeze([
  ['pg_stat_statements','1.11'],['pgcrypto','1.3'],['plpgsql','1.0'],['supabase_vault','0.3.1'],['uuid-ossp','1.1'],
]);

function fail(code){throw Object.assign(new Error(code),{code});}
export function backupTargetFingerprint(identity){return createHash('sha256').update(
  `${identity.projectRef}|${identity.host}|${identity.port}|${identity.database}|${identity.user}`).digest('hex');}

export function assertBackupConfig(env=process.env,deps={}){
  const required=['PRODUCTION_BACKUP_PROJECT_REF','PRODUCTION_BACKUP_HOST','PRODUCTION_BACKUP_DATABASE',
    'PRODUCTION_BACKUP_USER','PRODUCTION_BACKUP_FINGERPRINT','PRODUCTION_BACKUP_CA_PATH','PRODUCTION_BACKUP_OUTPUT_PATH',
    'PRODUCTION_BACKUP_EVIDENCE_PATH','PRODUCTION_BACKUP_PG_DUMP_PATH','PRODUCTION_BACKUP_PG_RESTORE_PATH'];
  if(required.some(name=>!String(env[name]||'').trim()))fail('PRODUCTION_BACKUP_CONFIG_MISSING');
  const identity={projectRef:env.PRODUCTION_BACKUP_PROJECT_REF,host:env.PRODUCTION_BACKUP_HOST.toLowerCase(),port:5432,
    database:env.PRODUCTION_BACKUP_DATABASE,user:env.PRODUCTION_BACKUP_USER};
  if(identity.projectRef!==PRODUCTION_PROJECT_REF||identity.host!==PRODUCTION_HOST||identity.database!=='postgres'
    ||identity.user!=='postgres'||env.PRODUCTION_BACKUP_PURPOSE!==BACKUP_PURPOSE
    ||env.PRODUCTION_BACKUP_ENCRYPTED_STORAGE_VERIFIED!==ENCRYPTED_STORAGE_DECLARATION
    ||backupTargetFingerprint(identity)!==env.PRODUCTION_BACKUP_FINGERPRINT)fail('PRODUCTION_BACKUP_TARGET_REJECTED');
  const exists=deps.existsSync||existsSync;
  for(const path of [env.PRODUCTION_BACKUP_CA_PATH,env.PRODUCTION_BACKUP_PG_DUMP_PATH,env.PRODUCTION_BACKUP_PG_RESTORE_PATH]){
    if(!exists(resolve(path)))fail('PRODUCTION_BACKUP_TOOLING_MISSING');
  }
  if(exists(resolve(env.PRODUCTION_BACKUP_OUTPUT_PATH))||exists(resolve(env.PRODUCTION_BACKUP_EVIDENCE_PATH)))fail('PRODUCTION_BACKUP_OUTPUT_EXISTS');
  return Object.freeze({identity,output:resolve(env.PRODUCTION_BACKUP_OUTPUT_PATH),evidence:resolve(env.PRODUCTION_BACKUP_EVIDENCE_PATH)});
}

export function assertRestoreTarget(source,target){
  if(!source||!target||target.purpose!=='DISPOSABLE_ISOLATED_RESTORE_ONLY'
    ||target.projectRef===source.projectRef||target.host===source.host
    ||target.database===source.database||target.database==='booking_v3_demo'
    ||target.projectRef===PRODUCTION_PROJECT_REF||target.projectRef==='pqdqhfohvoqgwhtznjdw')fail('PRODUCTION_RESTORE_TARGET_REJECTED');
  return true;
}

export function inspectLocalReferenceCapability({postgresMajor,extensionDirectory,exists=existsSync}){
  const extensions=REQUIRED_REFERENCE_EXTENSIONS.map(([name,version])=>({name,version,
    available:exists(resolve(extensionDirectory,`${name}.control`))}));
  return Object.freeze({postgres_major:Number(postgresMajor),extensions,
    compatible:Number(postgresMajor)===17&&extensions.every(item=>item.available),
    identity_required:'LOCAL_M3_REFERENCE_ISOLATED_ONLY',booking_v3_demo_allowed:false});
}

export function validateBackupEvidence(evidence){
  if(!evidence||evidence.version!==1||evidence.status!=='PASS'||evidence.database_writes!=='NONE'
    ||evidence.project_ref!==PRODUCTION_PROJECT_REF||evidence.host!==PRODUCTION_HOST||evidence.database!=='postgres'
    ||evidence.application_schema_only!==true||evidence.encrypted_storage_verified!==true||evidence.custom_format!==true||evidence.pg_restore_list_verified!==true
    ||!/^pg_dump \(PostgreSQL\) 17\./u.test(evidence.pg_dump_version||'')
    ||!/^pg_restore \(PostgreSQL\) 17\./u.test(evidence.pg_restore_version||'')
    ||!/^[a-f0-9]{64}$/u.test(evidence.backup_sha256||'')||!/^[a-f0-9]{64}$/u.test(evidence.toc_sha256||'')
    ||!Number.isFinite(Date.parse(evidence.created_at||''))||evidence.restore_rehearsal_verified!==false)fail('PRODUCTION_BACKUP_EVIDENCE_INVALID');
  return true;
}
