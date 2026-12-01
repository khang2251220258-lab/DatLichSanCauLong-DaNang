import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BACKUP_APPROVAL, BACKUP_PURPOSE, ENCRYPTED_STORAGE_DECLARATION,
  ISOLATED_RESTORE_USER, RESTORE_PURPOSE, STAGING_BACKUP_USER, STAGING_PROJECT_REF,
  assertBackupActorSecurity, assertNoSensitiveEvidence, compareRestoredSnapshot, createBackupEvidence,
  createIsolatedRestoreConfig, createStagingBackupConfig, inspectBackupSource,
  targetFingerprint, validateBackupEvidence, validateRestoreExecution,
} from '../scripts/staging-backup-restore-safety.js';
import { executeStagingBackup } from '../scripts/run-staging-native-backup.js';
import { BASELINE_APPLICATION_TABLES, BASELINE_MIGRATIONS, migrationInventory } from '../scripts/staging-3-to-7-safety.js';

const host=`db.${STAGING_PROJECT_REF}.supabase.co`;

function workspace(){
  const root=mkdtempSync(join(tmpdir(),'staging-backup-test-'));
  const pgDump=join(root,'pg_dump.exe');const pgRestore=join(root,'pg_restore.exe');const ca=join(root,'ca.pem');
  writeFileSync(pgDump,'tool');writeFileSync(pgRestore,'tool');writeFileSync(ca,'certificate');
  const identity={projectRef:STAGING_PROJECT_REF,host,port:5432,database:'postgres',user:STAGING_BACKUP_USER};
  const env={
    STAGING_BACKUP_DATABASE_URL:`postgresql://${STAGING_BACKUP_USER}:secret@${host}/postgres`,
    STAGING_BACKUP_PROJECT_REF:STAGING_PROJECT_REF,STAGING_BACKUP_EXPECTED_HOST:host,
    STAGING_BACKUP_EXPECTED_DATABASE:'postgres',STAGING_BACKUP_EXPECTED_USER:STAGING_BACKUP_USER,
    STAGING_BACKUP_TARGET_FINGERPRINT:targetFingerprint(identity),STAGING_BACKUP_CA_PATH:ca,
    STAGING_BACKUP_ARCHIVE_PATH:join(root,'backup.dump'),STAGING_BACKUP_TOC_PATH:join(root,'backup.toc'),
    STAGING_BACKUP_METADATA_PATH:join(root,'backup.metadata.json'),STAGING_BACKUP_EVIDENCE_PATH:join(root,'backup.evidence.json'),
    STAGING_BACKUP_PG_DUMP_PATH:pgDump,STAGING_BACKUP_PG_RESTORE_PATH:pgRestore,
    STAGING_BACKUP_PURPOSE:BACKUP_PURPOSE,STAGING_BACKUP_ENCRYPTED_STORAGE_VERIFIED:ENCRYPTED_STORAGE_DECLARATION,
    STAGING_BACKUP_APPROVAL:BACKUP_APPROVAL,SystemRoot:'C:\\Windows',PATH:'',TEMP:root,TMP:root,STAGING_BACKUP_CA_PATH:ca,
  };
  return {root,env,deps:{X509Certificate:class{},readFileSync}};
}

test('constraint catalog explicitly casts contype and preserves backup/restore schema comparison',async()=>{
  const {env,deps}=workspace();
  const config=createStagingBackupConfig(env,deps);
  const constraintRows=Array.from({length:152},(_,index)=>({
    kind:'constraint',name:`constraint_${String(index).padStart(3,'0')}`,definition:'c|CHECK (id > 0)',
  }));
  class ConstraintClient extends MockClient {
    async query(sql){
      if (!sql.startsWith('SELECT kind,name,definition FROM')) return super.query(sql);
      if (sql.includes("c.contype||'|'")) throw Object.assign(new Error(),{code:'42725'});
      assert.match(sql,/c\.contype::text\|\|'\|'\|\|pg_get_constraintdef\(c\.oid,true\)/u);
      assert.match(sql,/JOIN pg_namespace n ON n\.oid=c\.connamespace WHERE n\.nspname='public'/u);
      assert.match(sql,/ORDER BY kind,name$/u);
      return {rows:constraintRows};
    }
  }
  const client=new ConstraintClient(config);
  const source=await inspectBackupSource(client,{config});
  const restoreClient=new ConstraintClient(config);
  try {
    const restored=await inspectBackupSource(restoreClient,{config});
    try {
      compareRestoredSnapshot(source,restored);
      assert.equal(source.components.catalog.length,152);
    } finally { await restored.close(); }
  } finally { await source.close(); }
});

const migrationRows=migrationInventory().slice(0,3).map(row=>({
  migration_name:row.name,checksum:row.checksum,finished_at:new Date(),rolled_back_at:null,
}));

const publicTables=['_prisma_migrations',...BASELINE_APPLICATION_TABLES].sort();
const tablePrivileges=publicTables.map(table_name=>({table_name,can_select:true,can_insert:false,can_update:false,
  can_delete:false,can_truncate:false,can_references:false,can_trigger:false,can_maintain:false,
  can_write_columns:false,can_delegate_table_select:false,can_delegate_column_select:false}));
const sequencePrivileges=Array.from({length:21},(_,index)=>({sequence_name:`sequence_${index+1}`,
  can_select:true,can_usage:false,can_update:false,can_delegate_select:false}));
const rowSecurity=publicTables.map(table_name=>({table_name,row_security:false,force_row_security:false}));
const actor={rolname:STAGING_BACKUP_USER,rolsuper:false,rolinherit:false,rolcreaterole:false,rolcreatedb:false,
  rolcanlogin:true,rolreplication:false,rolbypassrls:false};
function securityFixture(overrides={}){return{roles:[actor],memberships:[],ownership:[{owner:'postgres'}],
  effectivePrivileges:{database_connect:true,database_create:false,database_temp:true,schema_usage:true,schema_create:false,
    has_effective_role_path:false,can_delegate_database:false,can_delegate_schema:false},
  tablePrivileges,sequencePrivileges,rowSecurity,routinePrivileges:[],unexpectedRelations:[],
  unauthorizedSchemas:[],defaultAclViolations:[],...overrides};}

class MockClient{
  constructor(config,{missingRole,tls=true,memberships=[]}={}){this.config=config;this.missingRole=missingRole;this.calls=[];this.memberships=memberships;
    this.connection={stream:{encrypted:tls,authorized:tls,servername:host,getProtocol:()=>tls?'TLSv1.3':null}};}
  async connect(){}
  async end(){}
  async query(sql){const text=String(sql);this.calls.push(text);
    if(text.startsWith('BEGIN')||text.startsWith('SET LOCAL')||text==='ROLLBACK')return{rows:[]};
    if(text.includes('current_database() database_name'))return{rows:[{database_name:'postgres',database_user:STAGING_BACKUP_USER,
      schema_name:'public',read_only:'on',timezone:'UTC',server_version:'17.11',server_port:5432}]};
    if(text.includes('FROM pg_stat_ssl'))return{rows:[{ssl:true,version:'TLSv1.3',cipher:'TLS_AES'}]};
    if(text.includes('pg_export_snapshot'))return{rows:[{snapshot_id:'00000001-1'}]};
    if(text.includes('FROM public._prisma_migrations'))return{rows:migrationRows};
    if(text.includes('has_table_privilege'))return{rows:tablePrivileges};
    if(text.includes('has_sequence_privilege'))return{rows:sequencePrivileges};
    if(text.includes('c.relrowsecurity'))return{rows:rowSecurity};
    if(text.includes('p.prosecdef security_definer'))return{rows:[]};
    if(text.includes("c.relkind IN ('p','v','m','f')"))return{rows:[]};
    if(text.includes("has_database_privilege(current_user"))return{rows:[securityFixture().effectivePrivileges]};
    if(text.includes("n.nspname!~'^pg_'"))return{rows:[]};
    if(text.includes('CROSS JOIN LATERAL aclexplode'))return{rows:[]};
    if(text.includes("FROM information_schema.tables"))return{rows:['_prisma_migrations',...BASELINE_APPLICATION_TABLES].sort().map(table_name=>({table_name}))};
    if(text.includes("SELECT kind,name,definition FROM"))return{rows:[{kind:'column',name:'users.id',definition:'bigint'}]};
    if(text.includes('FROM pg_extension'))return{rows:[{name:'plpgsql',version:'1.0',schema:'pg_catalog',owner:'postgres'}]};
    if(text.includes('FROM pg_roles ORDER BY')){const names=['staging_auditor','staging_backup','staging_migrator','postgres','supabase_admin'];
      return{rows:names.filter(name=>name!==this.missingRole).map(rolname=>({rolname,rolsuper:false,rolinherit:false,
        rolcreaterole:false,rolcreatedb:false,rolcanlogin:true,rolreplication:false,rolbypassrls:false}))};}
    if(text.includes("SELECT kind,name,owner FROM"))return{rows:[{kind:'database',name:'postgres',owner:'postgres'}]};
    if(text.includes("SELECT kind,name,acl FROM")){
      if(text.includes("||':'||d.defaclobjtype,"))throw Object.assign(new Error(),{code:'42725'});
      assert.match(text,/\|\|':'\|\|d\.defaclobjtype::text/u);
      return{rows:[{kind:'database',name:'postgres',acl:''}]};
    }
    if(text.includes('FROM pg_auth_members'))return{rows:this.memberships};
    if(text.startsWith('SELECT (SELECT count'))return{rows:[Object.fromEntries(BASELINE_APPLICATION_TABLES.map(name=>[name,'0']))]};
    throw new Error(`Unexpected SQL: ${text}`);
  }
}

test('backup actor security accepts bounded read access and the documented TEMP exception',()=>{
  assert.equal(assertBackupActorSecurity(securityFixture()),true);
  assert.equal(assertBackupActorSecurity(securityFixture({effectivePrivileges:{
    ...securityFixture().effectivePrivileges,database_temp:false}})),true);
});

test('backup actor security rejects role attributes, memberships, SET ROLE paths and ownership',()=>{
  for(const fixture of [
    securityFixture({roles:[{...actor,rolsuper:true}]}),
    securityFixture({memberships:[{member:STAGING_BACKUP_USER,granted_role:'other',set_option:false}]}),
    securityFixture({memberships:[{member:STAGING_BACKUP_USER,granted_role:'other',set_option:true}]}),
    securityFixture({ownership:[{owner:STAGING_BACKUP_USER}]}),
  ]) assert.throws(()=>assertBackupActorSecurity(fixture),/PRIVILEGE_FAILED/);
});

const adminEdge={member:'postgres',granted_role:'staging_backup',grantor:'supabase_admin',
  admin_option:true,inherit_option:false,set_option:false};
test('only the complete approved incoming edge is accepted',()=>{
  const roles=[actor,...['postgres','supabase_admin','other'].map(rolname=>({rolname}))];
  assert.equal(assertBackupActorSecurity(securityFixture({roles,memberships:[adminEdge]})),true);
  for (const memberships of [[adminEdge,adminEdge],[{...adminEdge,member:'other'}],[{...adminEdge,grantor:'other'}],
    [{...adminEdge,admin_option:false}],[{...adminEdge,inherit_option:true}],[{...adminEdge,set_option:true}],
    [{...adminEdge,set_option:null}],[{...adminEdge,member:STAGING_BACKUP_USER,granted_role:'other'}],null]) {
    assert.throws(()=>assertBackupActorSecurity(securityFixture({roles,memberships})),/PRIVILEGE_FAILED/);
  }
});

test('backup actor security rejects missing SELECT and every effective write or DDL privilege',()=>{
  for(const key of ['database_create','schema_create','has_effective_role_path','can_delegate_database','can_delegate_schema']){
    const effectivePrivileges={...securityFixture().effectivePrivileges,[key]:true};
    assert.throws(()=>assertBackupActorSecurity(securityFixture({effectivePrivileges})),/PRIVILEGE_FAILED/);
  }
  for(const key of ['can_insert','can_update','can_delete','can_truncate','can_references','can_trigger',
    'can_maintain','can_write_columns','can_delegate_table_select','can_delegate_column_select']){
    const rows=tablePrivileges.map((row,index)=>index?row:{...row,[key]:true});
    assert.throws(()=>assertBackupActorSecurity(securityFixture({tablePrivileges:rows})),/PRIVILEGE_FAILED/);
  }
  assert.throws(()=>assertBackupActorSecurity(securityFixture({tablePrivileges:tablePrivileges.map((row,index)=>index?row:{...row,can_select:false})})),/PRIVILEGE_FAILED/);
  assert.throws(()=>assertBackupActorSecurity(securityFixture({sequencePrivileges:sequencePrivileges.map((row,index)=>index?row:{...row,can_usage:true})})),/PRIVILEGE_FAILED/);
  for(const can_delegate_select of [true,null,undefined]) {
    assert.throws(()=>assertBackupActorSecurity(securityFixture({sequencePrivileges:sequencePrivileges.map((row,index)=>
      index?row:{...row,can_delegate_select})})),/PRIVILEGE_FAILED/);
  }
});

test('backup actor security rejects RLS, non-public schema access and unsafe default ACLs',()=>{
  assert.throws(()=>assertBackupActorSecurity(securityFixture({rowSecurity:rowSecurity.map((row,index)=>index?row:{...row,row_security:true})})),/RLS_FAILED/);
  assert.throws(()=>assertBackupActorSecurity(securityFixture({unauthorizedSchemas:[{schema_name:'private',can_usage:true,can_create:false}]})),/PRIVILEGE_FAILED/);
  assert.throws(()=>assertBackupActorSecurity(securityFixture({defaultAclViolations:[{object_type:'r',privilege_type:'INSERT'}]})),/PRIVILEGE_FAILED/);
  assert.throws(()=>assertBackupActorSecurity(securityFixture({routinePrivileges:[{routine:'unsafe()',security_definer:true,can_execute:true}]})),/PRIVILEGE_FAILED/);
  assert.throws(()=>assertBackupActorSecurity(securityFixture({unexpectedRelations:[{relation_name:'drift_view',relation_kind:'v'}]})),/PRIVILEGE_FAILED/);
});

test('backup actor security rejects missing, duplicate and ambiguous privilege metadata',()=>{
  assert.throws(()=>assertBackupActorSecurity(securityFixture({effectivePrivileges:null})),/PRIVILEGE_FAILED/);
  assert.throws(()=>assertBackupActorSecurity(securityFixture({tablePrivileges:tablePrivileges.slice(1)})),/PRIVILEGE_FAILED/);
  assert.throws(()=>assertBackupActorSecurity(securityFixture({sequencePrivileges:sequencePrivileges.slice(1)})),/PRIVILEGE_FAILED/);
  assert.throws(()=>assertBackupActorSecurity(securityFixture({rowSecurity:rowSecurity.slice(1)})),/RLS_FAILED/);
});

function configFor(env,deps){return createStagingBackupConfig(env,deps,{requireApproval:true});}

test('valid staging backup config pins dedicated identity, TLS files and exclusive outputs',()=>{
  const {env,deps}=workspace();const config=configFor(env,deps);
  assert.equal(config.identity.projectRef,STAGING_PROJECT_REF);assert.equal(config.identity.user,STAGING_BACKUP_USER);
  assert.deepEqual(config.requiredRoles,['staging_auditor','staging_backup']);
});

test('wrong or production identity and generic URL fallback are rejected',()=>{
  const {env,deps}=workspace();
  assert.throws(()=>configFor({...env,STAGING_BACKUP_PROJECT_REF:'bbjziuzimhvqqxzmsenq'},deps),/TARGET_REJECTED/);
  assert.throws(()=>configFor({...env,STAGING_BACKUP_DATABASE_URL:'' ,DATABASE_URL:env.STAGING_BACKUP_DATABASE_URL},deps),/CONFIG_MISSING/);
  assert.throws(()=>configFor({...env,STAGING_BACKUP_EXPECTED_USER:'staging_auditor'},deps),/TARGET_REJECTED/);
});

test('missing CA and TLS authorization fail closed',async()=>{
  const {env,deps}=workspace();assert.throws(()=>configFor({...env,STAGING_BACKUP_CA_PATH:'missing'},deps),/CA_INVALID/);
  const config=configFor(env,deps);const client=new MockClient(config,{tls:false});
  await assert.rejects(import('../scripts/staging-backup-restore-safety.js').then(m=>m.verifyClientTls(client,host)),/TLS_FAILED/);
});

test('missing backup authorization is rejected',()=>{
  const {env,deps}=workspace();assert.throws(()=>createStagingBackupConfig({...env,STAGING_BACKUP_APPROVAL:''},deps,{requireApproval:true}),/APPROVAL_REQUIRED/);
});

test('source inspection requires complete role coverage and always permits explicit rollback',async()=>{
  const {env,deps}=workspace();const config=configFor(env,deps);const client=new MockClient(config,{missingRole:'staging_auditor'});
  await assert.rejects(inspectBackupSource(client,{config}),/COVERAGE_INCOMPLETE/);
  assert.equal(client.calls.at(-1),'ROLLBACK');
});

test('backup metadata records the observed administrative edge and absent migrator',async()=>{
  const {env,deps}=workspace();const config=configFor(env,deps);
  const snapshot=await inspectBackupSource(new MockClient(config,{missingRole:'staging_migrator',memberships:[adminEdge]}),{config});
  try {
    assert.equal(snapshot.components.privilege_contract.migrator_present,false);
    assert.equal(snapshot.components.privilege_contract.backup_admin_membership_observed,true);
    assert.deepEqual(snapshot.components.memberships,[adminEdge]);
    assert.equal(snapshot.components.roles.some(role=>role.rolname==='staging_migrator'),false);
  } finally {await snapshot.close();}
});

test('backup evidence rejects missing role/grant/extension coverage',()=>{
  const {env,deps}=workspace();const config=configFor(env,deps);
  const snapshot={coverage:{schema:true,data:true,migrations:true,sequences:true,functions:true,triggers:true,indexes:true,
    constraints:true,roles:true,ownership:true,grants:true,extensions:false},hashes:{schema:'a',security:'b',extensions:'c',counts:'d'}};
  assert.throws(()=>createBackupEvidence({config,snapshot,archiveSha256:'a'.repeat(64),tocSha256:'b'.repeat(64),archiveBytes:1}),/COVERAGE_INCOMPLETE/);
});

test('successful runner uses one exported snapshot and writes sanitized evidence without external tools',async()=>{
  const {env,deps}=workspace();const calls=[];
  class Client extends MockClient{constructor(config){super(config);}}
  const execute=(command,args)=>{calls.push({command,args});
    const file=args.find(arg=>String(arg).startsWith('--file='));if(file)writeFileSync(file.slice(7),'archive');
    if(args[0]==='--list')return{status:0,stdout:'TOC'};
    if(args[0]==='--version')return{status:0,stdout:command.includes('restore')?'pg_restore (PostgreSQL) 17.11':'pg_dump (PostgreSQL) 17.11'};
    return{status:0,stdout:''};};
  const result=await executeStagingBackup({env,Client,execute,dependencies:deps});
  assert.equal(result.status,'PASS');assert.equal(calls.filter(call=>call.args.some(arg=>String(arg).startsWith('--snapshot='))).length,1);
  assert.equal(calls.some(call=>call.args.includes('--no-owner')||call.args.includes('--no-privileges')),false);
  const evidence=JSON.parse(readFileSync(env.STAGING_BACKUP_EVIDENCE_PATH,'utf8'));assert.equal(validateBackupEvidence(evidence),true);
});

test('runtime privilege drift blocks and rolls back before pg_dump starts',async()=>{
  const {env,deps}=workspace();let commands=0;
  class Client extends MockClient{constructor(config){super(config);}async query(sql){
    const result=await super.query(sql);const text=String(sql);
    if(text.includes('has_table_privilege'))result.rows=result.rows.map((row,index)=>index?row:{...row,can_update:true});
    return result;
  }}
  const client=new Client();
  await assert.rejects(executeStagingBackup({env,Client:class{constructor(){return client;}},
    execute:()=>{commands+=1;return{status:0,stdout:''};},dependencies:deps}),/PRIVILEGE_FAILED/);
  assert.equal(commands,0);assert.equal(client.calls.at(-1),'ROLLBACK');
});

test('unknown command outcome stops after one attempt and creates no PASS evidence',async()=>{
  const {env,deps}=workspace();let calls=0;class Client extends MockClient{constructor(config){super(config);}}
  await assert.rejects(executeStagingBackup({env,Client,execute:()=>{calls+=1;return{status:null,signal:'SIGTERM'};},dependencies:deps}),/RESULT_UNKNOWN/);
  assert.equal(calls,1);assert.throws(()=>readFileSync(env.STAGING_BACKUP_EVIDENCE_PATH),/ENOENT/);
});

test('output collision is rejected before connection or command execution',()=>{
  const {env,deps}=workspace();writeFileSync(env.STAGING_BACKUP_ARCHIVE_PATH,'existing');
  assert.throws(()=>configFor(env,deps),/OUTPUT_COLLISION/);
});

test('restore target must differ from source and production',()=>{
  const {root,deps}=workspace();const sourceEvidence=join(root,'source.json'),execution=join(root,'restore.json'),archive=join(root,'archive.dump');
  for(const path of [sourceEvidence,execution,archive])writeFileSync(path,'{}');
  const base={STAGING_RESTORE_PROJECT_REF:STAGING_PROJECT_REF,STAGING_RESTORE_EXPECTED_HOST:host,
    STAGING_RESTORE_EXPECTED_DATABASE:'postgres',STAGING_RESTORE_EXPECTED_USER:ISOLATED_RESTORE_USER,
    STAGING_RESTORE_DATABASE_URL:`postgresql://${ISOLATED_RESTORE_USER}:secret@${host}/postgres`,
    STAGING_RESTORE_TARGET_FINGERPRINT:targetFingerprint({projectRef:STAGING_PROJECT_REF,host,port:5432,database:'postgres',user:ISOLATED_RESTORE_USER}),
    STAGING_RESTORE_CA_PATH:join(root,'ca.pem'),STAGING_RESTORE_SOURCE_EVIDENCE_PATH:sourceEvidence,
    STAGING_RESTORE_EXECUTION_EVIDENCE_PATH:execution,STAGING_RESTORE_ARCHIVE_PATH:archive,
    STAGING_RESTORE_REPORT_PATH:join(root,'report.json'),STAGING_RESTORE_PURPOSE:RESTORE_PURPOSE};
  assert.throws(()=>createIsolatedRestoreConfig(base,deps),/TARGET_REJECTED/);
});

test('invalid archive checksum and restore execution provenance are rejected',()=>{
  const backup={archive_sha256:'a'.repeat(64)};const target={projectRef:'z'.repeat(20)};
  assert.throws(()=>validateRestoreExecution({version:1,kind:'STAGING_3_TO_7_ISOLATED_RESTORE_EXECUTION',status:'PASS',
    source_project_ref:STAGING_PROJECT_REF,target_project_ref:target.projectRef,archive_sha256:'b'.repeat(64),
    pg_restore_exit_code:0,no_automatic_retry:true,completed_at:new Date().toISOString()},{backup,target}),/EXECUTION_INVALID/);
});

test('partial restore comparison identifies schema, security, extension and count gaps',()=>{
  const base={hashes:{schema:'1',security:'2',extensions:'3',counts:'4'}};
  for(const [key,code] of [['schema','SCHEMA'],['security','SECURITY'],['extensions','EXTENSION'],['counts','COUNTS']]){
    assert.throws(()=>compareRestoredSnapshot(base,{hashes:{...base.hashes,[key]:'x'}}),new RegExp(code));
  }
});

test('secret redaction blocks credential fields but permits schema metadata names',()=>{
  assert.equal(assertNoSensitiveEvidence({table:'password_reset_tokens',column:'token_hash'}),true);
  assert.throws(()=>assertNoSensitiveEvidence({password:'secret'}),/EVIDENCE_INVALID/);
  assert.throws(()=>assertNoSensitiveEvidence({database_url:'secret'}),/EVIDENCE_INVALID/);
});

test('PowerShell wrapper uses secure prompt and production workflow remains unmodified by imports',()=>{
  const wrapper=readFileSync(new URL('../scripts/run-staging-native-backup.ps1',import.meta.url),'utf8');
  const production=readFileSync(new URL('../scripts/run-production-native-backup.ps1',import.meta.url),'utf8');
  assert.match(wrapper,/Read-Host[^\r\n]+-AsSecureString/);assert.match(wrapper,/I_APPROVE_ONE_STAGING_PRE_MIGRATION_BACKUP/);
  assert.doesNotMatch(wrapper,/run-production-native-backup/);assert.doesNotMatch(wrapper,/npm\.cmd run dev|migrate deploy|migrate reset/);
  assert.doesNotMatch(production,/STAGING_BACKUP|staging-backup-restore-safety/);
});

test('migration inventory and baseline remain exact while Migration 8 is outside backup state',()=>{
  assert.deepEqual(migrationInventory().slice(0,3).map(row=>row.name),BASELINE_MIGRATIONS);
  assert.equal(migrationInventory().length,8);assert.equal(BASELINE_APPLICATION_TABLES.length,25);
});
