
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pinnedPrivilegeQueries, privilegeAssertions } from './phase11c8-privilege-diagnostic.js';

const pinned = join(tmpdir(), 'booking-phase11c2-eight-pin-c89fb65', 'backend');
const corrected = join(tmpdir(), 'booking-phase11c7-eight-pin-c89fb65', 'backend');
const finalArtifact = join(tmpdir(), 'booking-phase11c10-eight-pin-c89fb65', 'backend');
const finalProvenanceSha256 = 'd4b8125a5f88e3238bcae3607ba5ac0262602fd80d727fe59fabe61d1ff5631b';
const codes = new Set(('STAGING_BACKUP_CONFIG_MISSING STAGING_BACKUP_TARGET_REJECTED STAGING_BACKUP_FINGERPRINT_MISMATCH STAGING_BACKUP_CA_INVALID STAGING_BACKUP_TOOLING_MISSING STAGING_BACKUP_OUTPUT_COLLISION STAGING_BACKUP_APPROVAL_REQUIRED STAGING_BACKUP_TLS_FAILED STAGING_BACKUP_IDENTITY_MISMATCH STAGING_BACKUP_BASELINE_MISMATCH STAGING_BACKUP_COVERAGE_INCOMPLETE STAGING_BACKUP_PRIVILEGE_FAILED STAGING_BACKUP_RLS_FAILED STAGING_BACKUP_ROLLBACK_FAILED STAGING_BACKUP_RESULT_UNKNOWN STAGING_BACKUP_EVIDENCE_INVALID STAGING_37_MIGRATION_HISTORY_INVALID STAGING_37_MIGRATION_CHECKSUM_MISMATCH PRODUCTION_AUDIT_MIGRATION_DIVERGED EACCES EPERM ENOENT EEXIST ENOSPC EIO ECONNREFUSED ECONNRESET ETIMEDOUT ENETUNREACH EHOSTUNREACH ENOTFOUND EAI_AGAIN ERR_TLS_CERT_ALTNAME_INVALID CERT_HAS_EXPIRED SELF_SIGNED_CERT_IN_CHAIN UNABLE_TO_VERIFY_LEAF_SIGNATURE UNABLE_TO_GET_ISSUER_CERT_LOCALLY DIAGNOSTIC_APPROVAL_REQUIRED DIAGNOSTIC_NATIVE_PATH_INVALID').split(' '));
const catalogBranches = [
  ['CATALOG_COLUMNS','column',281],
  ['CATALOG_CONSTRAINTS','constraint',286],
  ['CATALOG_INDEXES','index',288],
  ['CATALOG_ROUTINES','routine',289],
  ['CATALOG_TRIGGERS','trigger',291],
  ['CATALOG_SEQUENCES','sequence',294],
];
const catalogStages = Object.freeze({CATALOG_TABLES:'inspectBackupSource:277', CATALOG_DEFINITIONS:'inspectBackupSource:280', CATALOG_EXTENSIONS:'inspectBackupSource:298',
  ...Object.fromEntries(catalogBranches.map(([stage,,line])=>[stage,`inspectBackupSource:${line}`]))});
const constraintSource='inspectBackupSource:286';
const constraintProbes = [
  ['CATALOG_CONSTRAINTS_METADATA', 'c.contype::text'],
  ['CATALOG_CONSTRAINTS_DEFINITION', 'pg_get_constraintdef(c.oid,true)'],
  ['CATALOG_CONSTRAINTS_EXPLICIT_CAST', "c.contype::text||'|'||pg_get_constraintdef(c.oid,true)"],
];
const sqlStates = new Set('28P01 28000 42501 42809 42883 42804 42601 42P01 42703 42725 42P18 42P08 57014 55P03 25001 25006 25P02 0A000 22023 22P02 08006 08001 08P01 57P01 57P02 57P03 53300 3D000 3F000 XX000 XX001 XX002'.split(' '));
const clientErrors = new Map([
  ['Query read timeout','PG_CLIENT_QUERY_READ_TIMEOUT'],
  ['Connection terminated unexpectedly','PG_CLIENT_CONNECTION_TERMINATED_UNEXPECTEDLY'],
  ['Connection terminated','PG_CLIENT_CONNECTION_TERMINATED'],
  ['Client has encountered a connection error and is not queryable','PG_CLIENT_NOT_QUERYABLE'],
  ['Client was closed and is not queryable','PG_CLIENT_CLOSED'],
]);
const classes = new Set(['Error','TypeError','RangeError','SyntaxError','URIError','DatabaseError']);
const location = Object.freeze({
  CONFIG:'createStagingBackupConfig', FINGERPRINT:'createStagingBackupConfig', CA:'readCa',
  NATIVE_FILES:'diagnosticNativeFiles', PINNED_INVENTORY:'readMigrationInventory', CONNECT:'pg.Client.connect',
  NODE_TLS:'verifyClientTls', TRANSACTION:'inspectBackupSource.transaction', SESSION:'inspectBackupSource.identity',
  SNAPSHOT:'inspectBackupSource.snapshot', LEDGER:'assertMigrationRows', CATALOG:'inspectBackupSource.catalog',
  PRIVILEGES:'assertBackupActorSecurity', COUNTS:'inspectBackupSource.counts', EVIDENCE:'assertNoSensitiveEvidence',
  ROLLBACK:'inspectBackupSource.rollback', CLOSE:'pg.Client.end', MODULE_LOAD:'artifactImports',
});
export function sanitizedFailure(stage,error) {
  const fallback=classifyFailure(stage,error);
  for (let depth=0;error && depth<4;depth++,error=error.cause) {
    const finding=classifyFailure(stage,error);
    if (finding.sqlstate || !finding.code.endsWith('UNCLASSIFIED')) return finding;
  }
  return fallback;
}

function classifyFailure(stage,error) {
  const source=catalogStages[stage]??location[stage]??
    (constraintProbes.some(([probe])=>probe===stage)?constraintSource:'diagnostic');
  const postgres=sqlStates.has(error?.code);
  const catalog=source.startsWith('inspectBackupSource:');
  return {stage,status:'FAIL',exception:postgres && error?.name==='error'?'DatabaseError':
    classes.has(error?.name)?error.name:'Error',
    code:codes.has(error?.code)?error.code:
      clientErrors.get(error?.message)??
      (error?.code==='DIAGNOSTIC_PRIVILEGE_SOURCE_MISMATCH'?'DIAGNOSTIC_PRIVILEGE_SOURCE_MISMATCH':
      error?.code==='DIAGNOSTIC_PRIVILEGE_PROBE_FAILED'?'DIAGNOSTIC_PRIVILEGE_PROBE_FAILED':
      error?.code==='DIAGNOSTIC_PRIVILEGE_ASSERTIONS_FAILED'?'DIAGNOSTIC_PRIVILEGE_ASSERTIONS_FAILED':
      error?.code==='DIAGNOSTIC_CONSTRAINT_PARAMETERS_INVALID'?'DIAGNOSTIC_CONSTRAINT_PARAMETERS_INVALID':
      error?.code==='DIAGNOSTIC_CATALOG_QUERY_LAYOUT_INVALID'?'DIAGNOSTIC_CATALOG_QUERY_LAYOUT_INVALID':
      error?.code==='DIAGNOSTIC_CATALOG_SHAPE_INVALID'?'DIAGNOSTIC_CATALOG_SHAPE_INVALID':
      error?.code==='DIAGNOSTIC_CATALOG_TRANSFORM_FAILED'?'DIAGNOSTIC_CATALOG_TRANSFORM_FAILED':
      catalog&&postgres?'CATALOG_POSTGRES_QUERY_FAILED':
      catalog?'CATALOG_QUERY_FAILED_UNCLASSIFIED':'UNCLASSIFIED'),
    sqlstate:postgres?error.code:null,source};
}

export function splitCatalogQuery(sql) {
  const body = /^SELECT kind,name,definition FROM \(\s*([\s\S]+?)\s*\) x ORDER BY kind,name$/.exec(sql.trim())?.[1];
  const branches = body?.split(/\s+UNION ALL\s+/);
  if (branches?.length!==catalogBranches.length || catalogBranches.some(([,kind],index)=>
    !branches[index].startsWith(`SELECT '${kind}'${index===0?' kind,':','}`))) {
    throw Object.assign(new Error(),{code:'DIAGNOSTIC_CATALOG_QUERY_LAYOUT_INVALID'});
  }
  return catalogBranches.map(([stage],index)=>({
    stage,
    sql:`SELECT kind,name,definition FROM (${branches[index]}) x(kind,name,definition) ORDER BY kind,name`,
  }));
}
export function queryStage(sql) {
  if (/^ROLLBACK/i.test(sql)) return 'ROLLBACK';
  if (/^(BEGIN|SET LOCAL)/i.test(sql)) return 'TRANSACTION';
  if (/^SELECT current_database|pg_stat_ssl/i.test(sql)) return 'SESSION';
  if (/pg_export_snapshot/i.test(sql)) return 'SNAPSHOT';
  if (/_prisma_migrations/i.test(sql) && /migration_name/i.test(sql)) return 'LEDGER';
  if (/SELECT\s+\(SELECT count\(\*\)/i.test(sql)) return 'COUNTS';
  if (/^SELECT table_name FROM information_schema\.tables/i.test(sql.trim())) return 'CATALOG_TABLES';
  if (/^SELECT kind,name,definition FROM/i.test(sql.trim())) return 'CATALOG_DEFINITIONS';
  if (/^SELECT e\.extname/i.test(sql.trim())) return 'CATALOG_EXTENSIONS';
  if (/pg_roles|pg_auth_members|has_\w+_privilege|pg_default_acl|relrowsecurity|unauthorized|unexpected|aclexplode|pg_get_userbyid|rolname/i.test(sql)
      && !/pg_extension/i.test(sql)) return 'PRIVILEGES';
  return 'CATALOG';
}

export function validateCatalogRows(stage,result) {
  const rows=result?.rows;
  const fields={CATALOG_TABLES:['table_name'],CATALOG_DEFINITIONS:['kind','name','definition'],
    CATALOG_EXTENSIONS:['name','version','schema','owner']}[stage];
  if (!fields) return;
  if (!Array.isArray(rows)||rows.some(row=>fields.some(key=>typeof row?.[key]!=='string')))
    throw Object.assign(new Error(),{code:'DIAGNOSTIC_CATALOG_SHAPE_INVALID'});
}

export async function diagnose({env,guard,inventory,Client,emit,native,constraintsOnly=false,privilegeAudit,validateEvidence=false}) {
  let stage='CONFIG', client, inspection, firstFailure, queryReached=false;
  let combinedMetrics;
  let idleConnectionError;
  const probesComplete=new Error();
  let constraintFailed=false;
  let privilegeAssertionsFailed=false;
  const privilegeResults=new Map();
  const enter = next => {
    if (stage===next || firstFailure) return;
    emit({stage,status:'PASS',...(stage==='CATALOG_DEFINITIONS'?combinedMetrics:{})}); stage=next;
  };
  async function runCatalogQuery(queryStageName, sql, args) {
    const started=performance.now();
    let resultCount=null;
    try {
      const result=await client.query(sql,...args);
      resultCount=Array.isArray(result?.rows)?result.rows.length:null;
      validateCatalogRows('CATALOG_DEFINITIONS',result);
      const metrics={durationMs:Math.round(performance.now()-started),resultCount};
      if (queryStageName==='CATALOG_DEFINITIONS') combinedMetrics=metrics;
      else emit({stage:queryStageName,status:'PASS',...metrics});
      return result;
    } catch(error) {
      firstFailure??={...sanitizedFailure(queryStageName,error),
        durationMs:Math.round(performance.now()-started),resultCount};
      throw error;
    }
  }
  try {
    // Original config checks fingerprint, executables, output collisions and CA.
    const config=guard.createStagingBackupConfig(env,{}, {requireApproval:true});
    enter('FINGERPRINT'); enter('CA'); enter('NATIVE_FILES');
    const nativeVersions=native(config);
    enter('PINNED_INVENTORY'); inventory();
    enter('CONNECT'); client=new Client(config.client);
    client.on?.('error',error=>{idleConnectionError??=error;});
    await client.connect();
    enter('NODE_TLS'); guard.verifyClientTls(client,config.identity.host);
    inspection=await guard.inspectBackupSource({query:async(sql,...args)=>{
      const next=queryStage(sql);
      if (next==='ROLLBACK' && !inspection) {
        const result=await client.query(sql,...args);
        emit({stage:'ROLLBACK',status:'PASS'});
        return result;
      }
      enter(next);
      try {
        queryReached=true;
        if (idleConnectionError) throw idleConnectionError;
        if (privilegeResults.has(sql)) return privilegeResults.get(sql);
        if (next==='CATALOG_DEFINITIONS') {
          if (constraintsOnly) {
            const {sql:original}=splitCatalogQuery(sql).find(branch=>branch.stage==='CATALOG_CONSTRAINTS');
            if (args.length!==0 || /\$\d+/.test(original)) {
              throw Object.assign(new Error(),{code:'DIAGNOSTIC_CONSTRAINT_PARAMETERS_INVALID'});
            }
            const expression="c.contype||'|'||pg_get_constraintdef(c.oid,true)";
            if (original.split(expression).length!==2) {
              throw Object.assign(new Error(),{code:'DIAGNOSTIC_CATALOG_QUERY_LAYOUT_INVALID'});
            }
            for (const [probe,statement] of [
              ['CATALOG_CONSTRAINTS',original],
              ...constraintProbes.map(([probe,replacement])=>[probe,original.replace(expression,replacement)]),
            ]) {
              await client.query('SAVEPOINT constraint_probe');
              try {
                await runCatalogQuery(probe,statement,[]);
              } catch(error) {
                constraintFailed=true;
                emit(firstFailure);
                firstFailure=undefined;
                await client.query('ROLLBACK TO SAVEPOINT constraint_probe');
              }
              await client.query('RELEASE SAVEPOINT constraint_probe');
            }
            throw probesComplete;
          }
          for (const branch of splitCatalogQuery(sql)) await runCatalogQuery(branch.stage,branch.sql,args);
          return await runCatalogQuery(next,sql,args);
        }
        const result=await client.query(sql,...args);
        if (privilegeAudit && sql.startsWith('SELECT rolname,rolsuper,rolinherit')) {
          const data={roles:result.rows};
          let probeFailed=false;
          for (const [probeSql,key] of privilegeAudit.queries) {
            await client.query('SAVEPOINT privilege_probe');
            try {
              const response=await client.query(probeSql);
              if (!Array.isArray(response?.rows)) throw new Error();
              privilegeResults.set(probeSql,response);
              data[key]=response.rows;
              emit({assertion:`QUERY_${key}`,expected:true,actual:true,pass:true,resultCount:response.rows.length});
            } catch(error) {
              probeFailed=true;
              const failure=sanitizedFailure('PRIVILEGES',error);
              emit({assertion:`QUERY_${key}`,expected:true,actual:false,pass:false,
                exception:failure.exception,code:failure.sqlstate?'POSTGRES_QUERY_FAILED':failure.code,sqlstate:failure.sqlstate});
              await client.query('ROLLBACK TO SAVEPOINT privilege_probe');
            }
            await client.query('RELEASE SAVEPOINT privilege_probe');
          }
          const findings=privilegeAssertions(data,config,privilegeAudit.baselineTables);
          for (const finding of findings) emit(finding);
          privilegeAssertionsFailed=findings.some(finding=>!finding.pass);
          if (probeFailed) throw Object.assign(new Error(),{code:'DIAGNOSTIC_PRIVILEGE_PROBE_FAILED'});
        }
        validateCatalogRows(next,result);
        return result;
      }
      catch (error) {if (error!==probesComplete) firstFailure??=sanitizedFailure(next,error);throw error;}
    }},{config});
    if (privilegeAssertionsFailed) {
      stage='PRIVILEGES';
      throw Object.assign(new Error(),{code:'DIAGNOSTIC_PRIVILEGE_ASSERTIONS_FAILED'});
    }
    enter('EVIDENCE');
    if (idleConnectionError) throw idleConnectionError;
    guard.assertNoSensitiveEvidence({identity:inspection.identity,components:inspection.components,hashes:inspection.hashes,coverage:inspection.coverage});
    if (validateEvidence) {
      // Validate the v1 evidence shape in memory using synthetic archive facts.
      const evidence=guard.createBackupEvidence({config,snapshot:inspection,
        archiveSha256:'0'.repeat(64),tocSha256:'0'.repeat(64),archiveBytes:1,...nativeVersions});
      guard.validateBackupEvidence(evidence);
    }
  } catch(error) {
    if (error===probesComplete) stage='ROLLBACK';
    else {
    const code=error?.code??'';
    const mapped = /FINGERPRINT/.test(code)?'FINGERPRINT': /CA_INVALID/.test(code)?'CA':
      /TOOLING_MISSING|OUTPUT_COLLISION/.test(code)?'NATIVE_FILES':
      /PRIVILEGE_FAILED|RLS_FAILED|COVERAGE_INCOMPLETE/.test(code)?'PRIVILEGES':
      /STAGING_37_MIGRATION/.test(code)?'LEDGER':
      /IDENTITY_MISMATCH/.test(code)|| (queryReached && /TLS_FAILED/.test(code))?'SESSION':
      /BASELINE_MISMATCH/.test(code)?'CATALOG_TABLES':stage;
    const cause = !firstFailure && Object.hasOwn(catalogStages,mapped) && !code
      ? {name:error?.name,code:'DIAGNOSTIC_CATALOG_TRANSFORM_FAILED'} : error;
    firstFailure??=sanitizedFailure(mapped,cause);
    emit(firstFailure);
    if (code==='STAGING_BACKUP_ROLLBACK_FAILED' && firstFailure.stage!=='ROLLBACK') emit(sanitizedFailure('ROLLBACK',error));
    }
  } finally {
    if (inspection) {
      enter('ROLLBACK');
      try { await inspection.close(); if(firstFailure && firstFailure.stage!=='ROLLBACK') emit({stage:'ROLLBACK',status:'PASS'}); }
      catch(error){firstFailure??=sanitizedFailure('ROLLBACK',error);emit(sanitizedFailure('ROLLBACK',error));}
    }
    if (client) {
      if (stage==='ROLLBACK' && !inspection) stage='CLOSE';
      else enter('CLOSE');
      try { await client.end(); emit({stage:'CLOSE',status:'PASS'}); }
      catch(error){firstFailure??=sanitizedFailure('CLOSE',error);emit(sanitizedFailure('CLOSE',error));}
    }
  }
  return !firstFailure && !constraintFailed;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const emit=value=>console.log(JSON.stringify(value));
  try {
    if(process.env.PHASE11C3_DIAGNOSTIC_APPROVAL!=='I_APPROVE_PHASE11C3_STAGING_READ_ONLY_DIAGNOSTIC')
      throw Object.assign(new Error(),{code:'DIAGNOSTIC_APPROVAL_REQUIRED'});
    const comprehensive=process.argv[2]==='--privilege-coverage';
    const finalValidation=process.argv[2]==='--final-backup-artifact';
    const artifact=finalValidation?finalArtifact:(comprehensive||process.argv[2]==='--corrected-artifact'?corrected:pinned);
    if (finalValidation) {
      const root=dirname(artifact);
      const provenance=readFileSync(join(root,'provenance.json'));
      const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
      if (sha256(provenance)!==finalProvenanceSha256
        || JSON.parse(provenance.toString('utf8').replace(/^\uFEFF/u,'')).files.some(file=>
          sha256(readFileSync(join(root,file.file)))!==file.sha256))
        throw Object.assign(new Error(),{code:'DIAGNOSTIC_PRIVILEGE_SOURCE_MISMATCH'});
    }
    const privilegeAudit=comprehensive?{
      queries:pinnedPrivilegeQueries(readFileSync(join(artifact,'scripts','staging-backup-restore-safety.js'))),
      baselineTables:(await import(pathToFileURL(join(artifact,'scripts','staging-3-to-7-safety.js')).href)).BASELINE_APPLICATION_TABLES,
    }:undefined;
    const load=name=>import(pathToFileURL(join(artifact,'scripts',name)).href);
    const guard=await load('staging-backup-restore-safety.js');
    const {readMigrationInventory:inventory}=await load('audit-production-database.js');
    const {Client}=createRequire(join(artifact,'package.json'))('pg');
    if(!await diagnose({env:process.env,guard,inventory,Client,emit,privilegeAudit,validateEvidence:finalValidation,
      constraintsOnly:process.argv[2]==='--constraints-only',native(config){
      for(const file of Object.values(config.tools)){
        if(!statSync(file).isFile()) throw Object.assign(new Error(),{code:'DIAGNOSTIC_NATIVE_PATH_INVALID'});
        accessSync(file,constants.R_OK);
      }
      accessSync(dirname(config.paths.archivePath),constants.R_OK|constants.W_OK);
      if (finalValidation) {
        const versions={};
        for (const [key,path,tool] of [
          ['pgDumpVersion',config.tools.pgDump,'pg_dump'],['pgRestoreVersion',config.tools.pgRestore,'pg_restore'],
        ]) {
          const result=spawnSync(path,['--version'],{encoding:'utf8',windowsHide:true,timeout:5000,
            env:{SystemRoot:process.env.SystemRoot}});
          const version=result.stdout?.trim();
          if(result.status!==0 || !new RegExp(`^${tool} \\(PostgreSQL\\) 17\\.\\d+$`,'u').test(version??''))
            throw Object.assign(new Error(),{code:'STAGING_BACKUP_TOOLING_MISSING'});
          versions[key]=version;
        }
        return versions;
      }
    }}))process.exitCode=1;
  } catch(error){emit(sanitizedFailure(error?.code==='DIAGNOSTIC_APPROVAL_REQUIRED'?'CONFIG':'MODULE_LOAD',error));process.exitCode=1;}
}
