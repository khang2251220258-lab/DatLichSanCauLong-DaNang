import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BACKUP_PURPOSE, ENCRYPTED_STORAGE_DECLARATION, PRODUCTION_HOST, PRODUCTION_PROJECT_REF,
  assertBackupConfig, assertRestoreTarget, backupTargetFingerprint, inspectLocalReferenceCapability,
  validateBackupEvidence,
} from '../scripts/production-backup-safety.js';

const identity={projectRef:PRODUCTION_PROJECT_REF,host:PRODUCTION_HOST,port:5432,database:'postgres',user:'postgres'};
const env={PRODUCTION_BACKUP_PROJECT_REF:PRODUCTION_PROJECT_REF,PRODUCTION_BACKUP_HOST:PRODUCTION_HOST,
  PRODUCTION_BACKUP_DATABASE:'postgres',PRODUCTION_BACKUP_USER:'postgres',
  PRODUCTION_BACKUP_FINGERPRINT:backupTargetFingerprint(identity),PRODUCTION_BACKUP_CA_PATH:'ca.pem',
  PRODUCTION_BACKUP_OUTPUT_PATH:'backup.dump',PRODUCTION_BACKUP_EVIDENCE_PATH:'backup.json',
  PRODUCTION_BACKUP_PG_DUMP_PATH:'pg_dump.exe',PRODUCTION_BACKUP_PG_RESTORE_PATH:'pg_restore.exe',
  PRODUCTION_BACKUP_PURPOSE:BACKUP_PURPOSE,PRODUCTION_BACKUP_ENCRYPTED_STORAGE_VERIFIED:ENCRYPTED_STORAGE_DECLARATION};
const exists=path=>['ca.pem','pg_dump.exe','pg_restore.exe'].some(name=>String(path).endsWith(name));

test('backup config pins exact production target, actor, fingerprint, tools and encrypted storage',()=>{
  assert.equal(assertBackupConfig(env,{existsSync:exists}).identity.projectRef,PRODUCTION_PROJECT_REF);
  for(const bad of [
    {...env,PRODUCTION_BACKUP_PROJECT_REF:'pqdqhfohvoqgwhtznjdw'},
    {...env,PRODUCTION_BACKUP_HOST:'localhost'}, {...env,PRODUCTION_BACKUP_DATABASE:'booking_v3_demo'},
    {...env,PRODUCTION_BACKUP_USER:'production_auditor'}, {...env,PRODUCTION_BACKUP_FINGERPRINT:'0'.repeat(64)},
    {...env,PRODUCTION_BACKUP_ENCRYPTED_STORAGE_VERIFIED:'NO'},
  ])assert.throws(()=>assertBackupConfig(bad,{existsSync:exists}));
  assert.throws(()=>assertBackupConfig({...env,PRODUCTION_BACKUP_PG_DUMP_PATH:'missing.exe'},{existsSync:exists}),/TOOLING_MISSING/u);
  assert.throws(()=>assertBackupConfig(env,{existsSync:path=>String(path).endsWith('.dump')||exists(path)}),/OUTPUT_EXISTS/u);
});

test('restore target must be a distinct disposable database and never known environments',()=>{
  const target={projectRef:'local-reference-only',host:'127.0.0.1',database:'isolated_restore',purpose:'DISPOSABLE_ISOLATED_RESTORE_ONLY'};
  assert.equal(assertRestoreTarget(identity,target),true);
  for(const bad of [{...target,projectRef:PRODUCTION_PROJECT_REF},{...target,projectRef:'pqdqhfohvoqgwhtznjdw'},
    {...target,database:'booking_v3_demo'},{...target,host:PRODUCTION_HOST},{...target,purpose:'OTHER'}]){
    assert.throws(()=>assertRestoreTarget(identity,bad));
  }
});

test('local PostgreSQL reference remains blocked when one required Supabase extension is unavailable',()=>{
  const directory='extensions';
  const compatible=inspectLocalReferenceCapability({postgresMajor:17,extensionDirectory:directory,exists:()=>true});
  assert.equal(compatible.compatible,true);
  const missingVault=inspectLocalReferenceCapability({postgresMajor:17,extensionDirectory:directory,
    exists:path=>!String(path).endsWith('supabase_vault.control')});
  assert.equal(missingVault.compatible,false);assert.equal(missingVault.extensions.find(x=>x.name==='supabase_vault').available,false);
  assert.equal(inspectLocalReferenceCapability({postgresMajor:16,extensionDirectory:directory,exists:()=>true}).compatible,false);
  assert.equal(missingVault.booking_v3_demo_allowed,false);
});

test('backup evidence is sanitized, native custom-format, list-verified and not restore-verified by invention',()=>{
  const evidence={version:1,status:'PASS',project_ref:PRODUCTION_PROJECT_REF,host:PRODUCTION_HOST,database:'postgres',
    application_schema_only:true,encrypted_storage_verified:true,custom_format:true,pg_restore_list_verified:true,pg_dump_version:'pg_dump (PostgreSQL) 17.11',
    pg_restore_version:'pg_restore (PostgreSQL) 17.11',backup_sha256:'a'.repeat(64),toc_sha256:'b'.repeat(64),
    created_at:'2026-11-08T00:00:00Z',restore_rehearsal_verified:false,database_writes:'NONE'};
  assert.equal(validateBackupEvidence(evidence),true);
  assert.throws(()=>validateBackupEvidence({...evidence,restore_rehearsal_verified:true}));
  assert.throws(()=>validateBackupEvidence({...evidence,encrypted_storage_verified:false}));
});

test('backup wrapper uses secure prompt, verify-full, custom format, list verification and cleanup',()=>{
  const source=readFileSync(new URL('../scripts/run-production-native-backup.ps1',import.meta.url),'utf8');
  assert.match(source,/Read-Host[^\r\n]+-AsSecureString/u);assert.match(source,/PGSSLMODE='verify-full'/u);
  assert.match(source,/--format=custom/u);assert.match(source,/--schema=public/u);assert.match(source,/--list/u);assert.match(source,/Get-FileHash -Algorithm SHA256/u);
  assert.match(source,/FileMode\]::CreateNew/u);assert.match(source,/ZeroFreeBSTR/u);assert.match(source,/securePassword\.Dispose/u);
  assert.doesNotMatch(source,/migrate|seed|reset|DROP DATABASE|CREATE DATABASE/iu);
});
