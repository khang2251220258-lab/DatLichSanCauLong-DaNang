
import assert from 'node:assert/strict';
import test from 'node:test';
import {diagnose,queryStage,sanitizedFailure,splitCatalogQuery} from '../scripts/diagnose-phase11c3-backup.js';
import {privilegeAssertions,pinnedPrivilegeQueries} from '../scripts/phase11c8-privilege-diagnostic.js';

test('final diagnostic validates in-memory evidence after inspection, then rolls back and closes',async()=>{
  const calls=[],output=[];
  const Client=class{async connect(){} async end(){calls.push('close');}};
  const guard={createStagingBackupConfig:()=>({identity:{host:'fixture'}}),verifyClientTls(){},
    async inspectBackupSource(){calls.push('inspect');return {close:async()=>calls.push('rollback')};},
    assertNoSensitiveEvidence(){},
    createBackupEvidence(input){calls.push('construct');assert.equal(input.archiveSha256,'0'.repeat(64));return {valid:true};},
    validateBackupEvidence(evidence){calls.push('validate');assert.equal(evidence.valid,true);}};
  assert.equal(await diagnose({guard,Client,inventory(){},native(){},emit:row=>output.push(row),validateEvidence:true}),true);
  assert.deepEqual(calls,['inspect','construct','validate','rollback','close']);
  assert.equal(output.find(row=>row.stage==='EVIDENCE')?.status,'PASS');
  assert.doesNotMatch(JSON.stringify(output),/0{64}/u);
});

test('privilege audit reports simultaneous failures before the original required-role guard rolls back',async()=>{
  const output=[],calls=[];
  const roleSql='SELECT rolname,rolsuper,rolinherit FROM pg_roles';
  const queries=new Map([['fixture table privileges','tablePrivileges'],['fixture sequence privileges','sequencePrivileges']]);
  const config={identity:{host:'fixture',user:'staging_backup'},requiredRoles:['staging_auditor','staging_backup','staging_migrator']};
  const Client=class{
    async connect(){}
    async query(sql){
      calls.push(sql);
      if (sql===roleSql)return {rows:[{rolname:'staging_backup',rolcanlogin:true,rolinherit:false}]};
      if (sql==='fixture table privileges')return {rows:[{table_name:'private-table',can_select:'true',can_update:true}]};
      if (sql==='fixture sequence privileges')return {rows:[]};
      return {rows:[]};
    }
    async end(){calls.push('close');}
  };
  const guard={createStagingBackupConfig:()=>config,verifyClientTls(){},
    async inspectBackupSource(client){
      try {
        await client.query(roleSql);
        throw Object.assign(new Error(),{code:'STAGING_BACKUP_COVERAGE_INCOMPLETE'});
      } finally {await client.query('ROLLBACK');}
    }};
  assert.equal(await diagnose({guard,inventory(){},native(){},Client,emit:row=>output.push(row),
    privilegeAudit:{queries,baselineTables:['expected_table']}}),false);
  for (const id of ['REQUIRED_ROLE_1','REQUIRED_ROLE_3','TABLE_can_select_NON_BOOLEAN','TABLE_can_update_MISMATCH','SEQUENCE_ROW_COUNT'])
    assert.equal(output.find(row=>row.assertion===id)?.pass,false);
  assert.equal(output.find(row=>row.status==='FAIL')?.code,'STAGING_BACKUP_COVERAGE_INCOMPLETE');
  assert.deepEqual(calls.slice(-2),['ROLLBACK','close']);
  assert.doesNotMatch(JSON.stringify(output),/private-table|staging_backup/);
});

test('membership direction and escalation probes remain independent of role coverage',()=>{
  const config={identity:{user:'staging_backup'},requiredRoles:['staging_auditor','staging_backup','staging_migrator']};
  const input={
    roles:config.requiredRoles.slice(0,2).map(rolname=>({rolname})),
    memberships:[
      {member:'postgres',granted_role:'staging_backup'},
      {member:'unexpected',granted_role:'staging_backup'},
      {member:'staging_backup',granted_role:'other_role'},
    ],
    incomingRoleOptions:[
      {matches_observed_pair:true,admin_option:true,inherit_option:false,set_option:false},
      {matches_observed_pair:false,admin_option:false,inherit_option:false,set_option:true},
    ],
    effectiveRolePaths:[{is_member:true,can_inherit:false,can_set:true}],
    effectiveColumnRights:[{can_write_or_reference:true,can_delegate_select:true,can_maintain:false}],
    sequenceGrantOptions:[{can_delegate_select:true}],
  };
  const findings=Object.fromEntries(privilegeAssertions(input,config,[]).map(entry=>[entry.assertion,entry.actual]));
  assert.equal(findings.REQUIRED_ROLE_3,false);
  assert.equal(findings.ACTOR_INCOMING_MEMBERSHIPS,2);
  assert.equal(findings.ACTOR_OUTBOUND_MEMBERSHIPS,1);
  assert.equal(findings.INCOMING_OTHER_MEMBER_OR_GRANTOR,1);
  assert.equal(findings.INCOMING_admin_option_TRUE,1);
  assert.equal(findings.INCOMING_set_option_TRUE,1);
  assert.equal(findings.effectiveRolePaths_can_set_NOT_FALSE,1);
  assert.equal(findings.effectiveColumnRights_can_write_or_reference_NOT_FALSE,1);
  assert.equal(findings.effectiveColumnRights_can_delegate_select_NOT_FALSE,1);
  assert.equal(findings.sequenceGrantOptions_can_delegate_select_NOT_FALSE,1);
  const isolated=privilegeAssertions({...input,memberships:input.memberships.slice(0,1),
    incomingRoleOptions:input.incomingRoleOptions.slice(0,1)},config,[]);
  assert.equal(isolated.find(row=>row.assertion==='INCOMING_OTHER_MEMBER_OR_GRANTOR').pass,true);
  assert.equal(isolated.find(row=>row.assertion==='ACTOR_INCOMING_MEMBERSHIPS').pass,false);
  assert.throws(()=>pinnedPrivilegeQueries(Buffer.from('unreviewed SQL')),{code:'DIAGNOSTIC_PRIVILEGE_SOURCE_MISMATCH'});
});

test('grants failure reports safe SQLSTATE, runs comparison and blocks before row counts',async()=>{
  const output=[],calls=[];
  const roleSql='SELECT rolname,rolsuper,rolinherit FROM pg_roles';
  const queries=new Map([['original grants','grants'],['cast grants','grantsExplicitCast']]);
  const config={identity:{host:'fixture',user:'staging_backup'},requiredRoles:['staging_backup']};
  const Client=class{
    async connect(){}
    async query(sql){
      calls.push(sql);
      if (sql==='original grants')throw Object.assign(new Error('private error'),{name:'error',code:'42725'});
      return {rows:[]};
    }
    async end(){calls.push('close');}
  };
  const guard={createStagingBackupConfig:()=>config,verifyClientTls(){},
    async inspectBackupSource(client){
      try {await client.query(roleSql);assert.fail('must stop before counts');}
      finally {await client.query('ROLLBACK');}
    }};
  assert.equal(await diagnose({guard,inventory(){},native(){},Client,emit:row=>output.push(row),
    privilegeAudit:{queries,baselineTables:[]}}),false);
  assert.deepEqual(output.find(row=>row.assertion==='QUERY_grants'),{
    assertion:'QUERY_grants',expected:true,actual:false,pass:false,exception:'DatabaseError',
    code:'POSTGRES_QUERY_FAILED',sqlstate:'42725',
  });
  assert.equal(output.find(row=>row.assertion==='QUERY_grantsExplicitCast').pass,true);
  assert.ok(calls.indexOf('cast grants')>calls.indexOf('ROLLBACK TO SAVEPOINT privilege_probe'));
  assert.deepEqual(calls.slice(-2),['ROLLBACK','close']);
  assert.doesNotMatch(JSON.stringify(output),/private error/);
});

const kinds=['column','constraint','index','routine','trigger','sequence'];
const definitions=`SELECT kind,name,definition FROM (
  SELECT 'column' kind,'name' name,'definition' definition
  ${kinds.slice(1).map(kind=>`UNION ALL SELECT '${kind}','name','definition'`).join('\n')}
) x ORDER BY kind,name`;

test('diagnostic emits only fixed labels and allowlisted code, never raw exception fields',()=>{
  const secret='postgresql://user:SECRET@host/db';
  const result=sanitizedFailure('CONNECT',{name:'DatabaseError',code:'28P01',message:secret, detail:secret,stack:secret});
  assert.deepEqual(result,{stage:'CONNECT',status:'FAIL',exception:'DatabaseError',code:'UNCLASSIFIED',sqlstate:'28P01',source:'pg.Client.connect'});
  assert.doesNotMatch(JSON.stringify(sanitizedFailure('CONFIG',{name:secret,code:secret,message:secret})),/SECRET|postgresql/);
});

test('query stages distinguish snapshots, metadata and aggregate counts',()=>{
  for(const [sql,stage] of [['SELECT pg_export_snapshot()','SNAPSHOT'],['SELECT migration_name FROM public._prisma_migrations','LEDGER'],
    ['SELECT constraint_name FROM information_schema.columns','CATALOG'],['SELECT (SELECT count(*) FROM public.users)','COUNTS'],
    ['SELECT rolname FROM pg_roles','PRIVILEGES'],['BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY','TRANSACTION']])
    assert.equal(queryStage(sql),stage);
});

test('first query failure is preserved while rollback and close still run',async()=>{
  const rows=[],calls=[];
  const Client=class {
    async connect(){}
    async query(sql){calls.push(sql);if(sql.includes('pg_export_snapshot'))throw Object.assign(new Error('secret'),{code:'42501'});}
    async end(){calls.push('end');}
  };
  const guard={createStagingBackupConfig:()=>({identity:{host:'fixture'},client:{}}),verifyClientTls(){},
    async inspectBackupSource(client){await client.query('BEGIN');try{await client.query('SELECT pg_export_snapshot()');}finally{await client.query('ROLLBACK');}}};
  assert.equal(await diagnose({env:{},guard,inventory(){},Client,emit:row=>rows.push(row),native(){}}),false);
  assert.deepEqual(calls,['BEGIN','SELECT pg_export_snapshot()','ROLLBACK','end']);
  assert.equal(rows.find(row=>row.status==='FAIL').stage,'SNAPSHOT');
  assert.equal(rows.find(row=>row.status==='FAIL').sqlstate,'42501');
  assert.doesNotMatch(JSON.stringify(rows),/secret/);
});

test('config rejects invalid fingerprint before constructing the connection',async()=>{
  const rows=[];
  const guard={createStagingBackupConfig(){throw Object.assign(new Error(),{code:'STAGING_BACKUP_FINGERPRINT_MISMATCH'});}};
  assert.equal(await diagnose({guard,Client:class{constructor(){assert.fail();}},emit:row=>rows.push(row)}),false);
  assert.equal(rows[0].stage,'FINGERPRINT');
});


test('catalog preserves query-before-transform distinction without printing metadata',async()=>{
  const testCases=[
    ['SELECT table_name FROM information_schema.tables', 'CATALOG_TABLES', {rows:[{table_name:null}]}, 'DIAGNOSTIC_CATALOG_SHAPE_INVALID',null],
    ['SELECT kind,name,definition FROM fixture', 'CATALOG_DEFINITIONS', null, 'DIAGNOSTIC_CATALOG_QUERY_LAYOUT_INVALID',null],
    ['SELECT e.extname FROM pg_extension e','CATALOG_EXTENSIONS',new Error('Query read timeout'),'PG_CLIENT_QUERY_READ_TIMEOUT',null],
  ];
  for(const [sql,stage,result,code,state] of testCases){
    const output=[];
    const Client=class{
      async connect(){}
      async query(){if(result instanceof Error)throw result;return result;}
      async end(){}
    };
    const guard={createStagingBackupConfig:()=>({identity:{host:'fixture'}}),verifyClientTls(){},
      async inspectBackupSource(client){await client.query(sql);assert.fail('must stop');}};
    assert.equal(await diagnose({guard,inventory(){},native(){},Client,emit:row=>output.push(row)}),false);
    const failure=output.find(row=>row.status==='FAIL');
    assert.equal(failure.stage,stage);
    assert.equal(failure.code,code);
    assert.equal(failure.sqlstate,state);
    assert.doesNotMatch(JSON.stringify(output),/private definition|SELECT/);
  }
});

test('all six branches run in order and the unchanged UNION follows',async()=>{
  const {calls,output,success}=await runDefinitions();
  assert.equal(success,true);
  const branches=splitCatalogQuery(definitions);
  assert.deepEqual(calls,[...branches.map(branch=>branch.sql),definitions,'ROLLBACK']);
  assert.deepEqual(branches.map(branch=>branch.stage),kinds.map((kind,index)=>
    `CATALOG_${index===3?'ROUTINES':kind.toUpperCase()+(index===2?'ES':'S')}`));
  for (const stage of [...branches.map(branch=>branch.stage),'CATALOG_DEFINITIONS']) {
    const event=output.find(row=>row.stage===stage);
    assert.equal(event.status,'PASS');
    assert.equal(event.resultCount,stage==='CATALOG_DEFINITIONS'?6:1);
    assert.ok(Number.isInteger(event.durationMs)&&event.durationMs>=0);
  }
  assert.doesNotMatch(JSON.stringify(output),/private metadata/);
});

test('each branch failure stops probes, preserves sanitized SQLSTATE and rolls back',async()=>{
  const branches=splitCatalogQuery(definitions);
  for (const [index,branch] of branches.entries()) {
    const error=Object.assign(new Error('private definition'),{name:'DatabaseError',code:'42809'});
    const {calls,output,success}=await runDefinitions(branch.sql,error);
    assert.equal(success,false);
    assert.deepEqual(calls,[...branches.slice(0,index+1).map(item=>item.sql),'ROLLBACK']);
    const event=output.find(row=>row.status==='FAIL');
    assert.equal(event.stage,branch.stage);
    assert.equal(event.code,'CATALOG_POSTGRES_QUERY_FAILED');
    assert.equal(event.sqlstate,'42809');
    assert.equal(event.resultCount,null);
    assert.ok(Number.isInteger(event.durationMs));
    assert.doesNotMatch(JSON.stringify(output),/private definition/);
    assert.ok(output.some(row=>row.stage==='CLOSE'&&row.status==='PASS'));
  }
});

test('combined query failure remains distinct after all branches pass',async()=>{
  const error=new Error('Connection terminated unexpectedly');
  const {output,success}=await runDefinitions(definitions,error);
  assert.equal(success,false);
  const event=output.find(row=>row.status==='FAIL');
  assert.equal(event.stage,'CATALOG_DEFINITIONS');
  assert.equal(event.code,'PG_CLIENT_CONNECTION_TERMINATED_UNEXPECTEDLY');
  assert.equal(event.sqlstate,null);
});

test('constraint diagnostics allowlist nested pg errors without exposing raw properties',()=>{
  const result=sanitizedFailure('CATALOG_CONSTRAINTS',{
    name:'Error',message:'private wrapper',
    cause:{name:'error',code:'42725',message:'private SQL',routine:'private routine',detail:'private detail'},
  });
  assert.deepEqual(result,{stage:'CATALOG_CONSTRAINTS',status:'FAIL',exception:'DatabaseError',
    code:'CATALOG_POSTGRES_QUERY_FAILED',sqlstate:'42725',source:'inspectBackupSource:286'});
});

test('constraint-only probes compare the original expression with individual operations and roll back',async()=>{
  const sql=definitions.replace("SELECT 'constraint','name','definition'",
    "SELECT 'constraint',conname,c.contype||'|'||pg_get_constraintdef(c.oid,true) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public'");
  const original=splitCatalogQuery(sql)[1].sql;
  const calls=[],output=[];
  const Client=class{
    async connect(){}
    async query(statement,...args){
      assert.deepEqual(args,[]);
      calls.push(statement);
      if (statement===original) throw Object.assign(new Error('private'),{code:'42725'});
      return {rows:[{kind:'constraint',name:'private',definition:'private'}]};
    }
    async end(){}
  };
  const guard={createStagingBackupConfig:()=>({identity:{host:'fixture'}}),verifyClientTls(){},
    async inspectBackupSource(client){try{await client.query(sql);}finally{await client.query('ROLLBACK');}}};
  assert.equal(await diagnose({guard,inventory(){},native(){},Client,emit:row=>output.push(row),constraintsOnly:true}),false);
  assert.equal(calls[1],original);
  assert.equal(calls[2],'ROLLBACK TO SAVEPOINT constraint_probe');
  assert.equal(calls.at(-1),'ROLLBACK');
  assert.equal(calls.filter(statement=>statement.includes('pg_constraint')).length,4);
  assert.ok(calls.some(statement=>statement.includes("c.contype::text||'|'||")));
  assert.equal(output.filter(row=>row.stage.startsWith('CATALOG_CONSTRAINTS')&&row.status==='PASS').length,3);
  assert.doesNotMatch(JSON.stringify(output),/private|SELECT/);
});

async function runDefinitions(failingSql,error){
  const output=[],calls=[];
  const Client=class{
    async connect(){}
    async query(sql){
      calls.push(sql);
      if(sql===failingSql)throw error;
      return {rows:Array.from({length:sql===definitions?6:1},()=>({kind:'fixture',name:'fixture',definition:'private metadata'}))};
    }
    async end(){}
  };
  const guard={createStagingBackupConfig:()=>({identity:{host:'fixture'}}),verifyClientTls(){},assertNoSensitiveEvidence(){},
    async inspectBackupSource(client){
      try{await client.query(definitions);}
      catch(error){await client.query('ROLLBACK');throw error;}
      return {close:()=>client.query('ROLLBACK')};
    }};
  const success=await diagnose({guard,inventory(){},native(){},Client,emit:row=>output.push(row)});
  return {calls,output,success};
}

test('table inventory guard failure retains the original safe identifier',async()=>{
  const output=[];
  const guard={createStagingBackupConfig:()=>({identity:{host:'fixture'}}),verifyClientTls(){},
    async inspectBackupSource(client){
      await client.query('SELECT table_name FROM information_schema.tables');
      throw Object.assign(new Error('private details'),{code:'STAGING_BACKUP_BASELINE_MISMATCH'});
    }};
  const Client=class{async connect(){} async query(){return {rows:[]};} async end(){}};
  assert.equal(await diagnose({guard,inventory(){},native(){},Client,emit:row=>output.push(row)}),false);
  const failure=output.find(row=>row.status==='FAIL');
  assert.equal(failure.stage,'CATALOG_TABLES');
  assert.equal(failure.code,'STAGING_BACKUP_BASELINE_MISMATCH');
});
