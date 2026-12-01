import { createHash, X509Certificate } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import {
  BASELINE_APPLICATION_TABLES, BASELINE_MIGRATIONS, PRODUCTION_PROJECT_REF,
  exactSet, migrationInventory, stagingTargetFingerprint,
} from './staging-3-to-7-safety.js';
import {
  EXISTING_STAGING_PROJECT_REF, REFERENCE_PURPOSE, assertReferencePreflightArtifact,
  assertReferenceProjectIdentity, loadAndVerifySourceProvenance, writeJsonExclusive,
} from './migration-3-reference-safety.js';

export const REFERENCE_APPROVAL='I_APPROVE_CREATE_EMPTY_MIGRATION_3_REFERENCE';

function fail(code){throw Object.assign(new Error(code),{code});}

export function createReferenceConfig(env=process.env,deps={}){
  const required=['REFERENCE_M3_DATABASE_URL','REFERENCE_M3_PROJECT_REF','REFERENCE_M3_EXPECTED_HOST',
    'REFERENCE_M3_EXPECTED_DATABASE','REFERENCE_M3_EXPECTED_USER','REFERENCE_M3_TARGET_FINGERPRINT',
    'REFERENCE_M3_CA_PATH','REFERENCE_M3_REPOSITORY_COMMIT','REFERENCE_M3_SOURCE_PROVENANCE_PATH',
    'REFERENCE_M3_SOURCE_PROVENANCE_SHA256',
    ...(deps.requireGenerationEvidence===false?[]:['REFERENCE_M3_PREFLIGHT_PATH','REFERENCE_M3_PREFLIGHT_SHA256'])];
  if(required.some(name=>!String(env[name]||'').trim()))fail('REFERENCE_M3_CONFIG_MISSING');
  let url;try{url=new URL(env.REFERENCE_M3_DATABASE_URL);}catch{fail('REFERENCE_M3_TARGET_REJECTED');}
  const identity={projectRef:env.REFERENCE_M3_PROJECT_REF,host:url.hostname.toLowerCase(),port:Number(url.port||5432),
    database:decodeURIComponent(url.pathname.slice(1)),user:decodeURIComponent(url.username)};
  if(identity.host!==env.REFERENCE_M3_EXPECTED_HOST.toLowerCase()
    ||identity.port!==5432||identity.database!==env.REFERENCE_M3_EXPECTED_DATABASE
    ||identity.user!==env.REFERENCE_M3_EXPECTED_USER||!url.password
    ||!/^[a-f0-9]{40}$/u.test(env.REFERENCE_M3_REPOSITORY_COMMIT))fail('REFERENCE_M3_TARGET_REJECTED');
  assertReferenceProjectIdentity(identity,env.REFERENCE_M3_PURPOSE);
  if(stagingTargetFingerprint(identity)!==env.REFERENCE_M3_TARGET_FINGERPRINT)fail('REFERENCE_M3_FINGERPRINT_MISMATCH');
  let ca;try{ca=(deps.readFileSync||readFileSync)(resolve(env.REFERENCE_M3_CA_PATH),'utf8');new (deps.X509Certificate||X509Certificate)(ca);}catch{fail('REFERENCE_M3_CA_INVALID');}
  return {identity,repositoryCommit:env.REFERENCE_M3_REPOSITORY_COMMIT,client:{host:identity.host,port:identity.port,
    database:identity.database,user:identity.user,password:decodeURIComponent(url.password),ssl:{ca,rejectUnauthorized:true,servername:identity.host},
    connectionTimeoutMillis:12000,query_timeout:20000,application_name:'booking-migration-3-reference'}};
}

export async function inspectEmptyReference(client,config){
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');let failure;
  try{
    await client.query("SET LOCAL statement_timeout='12s'");await client.query("SET LOCAL lock_timeout='2s'");
    const identity=(await client.query(`SELECT current_database() database_name,current_user database_user,
      current_schema() schema_name,current_setting('transaction_read_only') read_only`)).rows[0];
    if(identity?.database_name!==config.identity.database||identity?.database_user!==config.identity.user
      ||identity?.schema_name!=='public'||identity?.read_only!=='on')fail('REFERENCE_M3_IDENTITY_MISMATCH');
    const tls=(await client.query('SELECT ssl,version FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0];
    if(tls?.ssl!==true||!String(tls.version||'').startsWith('TLSv'))fail('REFERENCE_M3_TLS_FAILED');
    const count=Number((await client.query(`SELECT count(*) count FROM information_schema.tables
      WHERE table_schema='public' AND table_type='BASE TABLE'`)).rows[0]?.count);
    if(count!==0)fail('REFERENCE_M3_NOT_EMPTY');
  }catch(error){failure=error;}
  try{await client.query('ROLLBACK');}catch{fail('REFERENCE_M3_ROLLBACK_FAILED');}
  if(failure)throw failure;return true;
}

export async function collectCanonicalBaseline(client,{config,sourceProvenance}){
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');let failure,result;
  try{
    await client.query("SET LOCAL statement_timeout='15s'");await client.query("SET LOCAL lock_timeout='2s'");
    const migrations=(await client.query(`SELECT migration_name,checksum,finished_at,rolled_back_at
      FROM _prisma_migrations ORDER BY started_at`)).rows;
    const inventory=migrationInventory().slice(0,3);
    if(migrations.length!==3||migrations.some((row,index)=>row.migration_name!==BASELINE_MIGRATIONS[index]
      ||row.checksum!==inventory[index].checksum||!row.finished_at||row.rolled_back_at))fail('REFERENCE_M3_MIGRATION_INVALID');
    const tables=(await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public'
      AND table_type='BASE TABLE' AND table_name<>'_prisma_migrations' ORDER BY table_name`)).rows.map(row=>row.table_name);
    if(!exactSet(tables,BASELINE_APPLICATION_TABLES))fail('REFERENCE_M3_SCHEMA_INVALID');
    const counts=(await client.query(`SELECT ${BASELINE_APPLICATION_TABLES.map(table=>`(SELECT count(*)::int FROM public."${table}") "${table}"`).join(',')}`)).rows[0];
    if(BASELINE_APPLICATION_TABLES.some(table=>Number(counts[table])!==0))fail('REFERENCE_M3_BUSINESS_DATA_PRESENT');
    const catalog=(await client.query(`SELECT kind,name,definition FROM (
      SELECT 'column' kind,table_name||'.'||column_name name,data_type||'|'||udt_name||'|'||is_nullable||'|'
        ||coalesce(character_maximum_length::text,'')||'|'||coalesce(numeric_precision::text,'')||'|'
        ||coalesce(numeric_scale::text,'')||'|'||coalesce(datetime_precision::text,'')||'|'||coalesce(column_default,'') definition
      FROM information_schema.columns WHERE table_schema='public'
      UNION ALL SELECT 'constraint',conname,c.contype||'|'||pg_get_constraintdef(c.oid,true)
      FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public'
      UNION ALL SELECT 'index',indexname,indexdef FROM pg_indexes WHERE schemaname='public'
      ) catalog ORDER BY kind,name`)).rows;
    const platform=(await client.query(`SELECT current_setting('server_version_num')::int version_num,
      coalesce(json_agg(json_build_object('name',extname,'version',extversion) ORDER BY extname)
        FILTER(WHERE extname IS NOT NULL),'[]'::json) extensions FROM pg_extension`)).rows[0];
    result={version:1,kind:'BOOKING_V3_MIGRATION_3_BASELINE',trust_status:'PREPARED_UNREVIEWED',
      database_state:'EXACT_THREE_MIGRATIONS',created_at:new Date().toISOString(),repository_commit:config.repositoryCommit,
      reference:{purpose:'EMPTY_MIGRATION_3_REFERENCE_ONLY',project_ref:config.identity.projectRef,
        production_project_ref:PRODUCTION_PROJECT_REF,staging_project_ref:EXISTING_STAGING_PROJECT_REF,database:config.identity.database},
      source_provenance:{approval_sha256:sourceProvenance?.approval_sha256,
        worktree_dirty:sourceProvenance?.worktree_dirty,dirty_paths:sourceProvenance?.dirty_paths,
        source_sha256:sourceProvenance?.source_sha256},
      migrations:BASELINE_MIGRATIONS,migration_checksums:Object.fromEntries(inventory.map(row=>[row.name,row.checksum])),
      tables:BASELINE_APPLICATION_TABLES,postgresql_major:Math.trunc(Number(platform.version_num)/10000),
      extensions:platform.extensions,catalog,catalog_sha256:createHash('sha256').update(JSON.stringify(catalog)).digest('hex'),
      contains_credentials:false,contains_personal_data:false};
  }catch(error){failure=error;}
  try{await client.query('ROLLBACK');}catch{fail('REFERENCE_M3_ROLLBACK_FAILED');}
  if(failure)throw failure;return result;
}

export function validateGeneratedManifest(manifest){
  if(manifest?.trust_status!=='PREPARED_UNREVIEWED'||manifest?.contains_credentials!==false
    ||manifest?.contains_personal_data!==false||!Array.isArray(manifest.catalog)||manifest.catalog.length===0
    ||!/^[a-f0-9]{64}$/u.test(manifest?.source_provenance?.approval_sha256||'')
    ||typeof manifest?.source_provenance?.worktree_dirty!=='boolean'
    ||!Array.isArray(manifest?.source_provenance?.dirty_paths)
    ||!manifest?.source_provenance?.source_sha256)fail('REFERENCE_M3_MANIFEST_INVALID');
  if(createHash('sha256').update(JSON.stringify(manifest.catalog)).digest('hex')!==manifest.catalog_sha256)fail('REFERENCE_M3_MANIFEST_INVALID');
  return createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}

function applyBaseline(config,env,backendRoot){
  const root=mkdtempSync(resolve(tmpdir(),'booking-m3-reference-'));
  try{const prisma=resolve(root,'prisma');mkdirSync(resolve(prisma,'migrations'),{recursive:true});
    cpSync(resolve(backendRoot,'prisma','schema.prisma'),resolve(prisma,'schema.prisma'));
    for(const name of BASELINE_MIGRATIONS)cpSync(resolve(backendRoot,'prisma','migrations',name),resolve(prisma,'migrations',name),{recursive:true});
    const cfg=resolve(root,'prisma.config.js');const modulePath=resolve(backendRoot,'node_modules','prisma','config.js').replaceAll('\\','/');
    writeFileSync(cfg,`import {defineConfig} from '${modulePath}';export default defineConfig({schema:${JSON.stringify(resolve(prisma,'schema.prisma').replaceAll('\\','/'))},datasource:{url:process.env.REFERENCE_M3_DATABASE_URL}});`);
    const child=spawnSync(process.execPath,[resolve(backendRoot,'node_modules','prisma','build','index.js'),'migrate','deploy','--config',cfg],{cwd:backendRoot,env:{...env,DATABASE_URL:'',DIRECT_URL:''},windowsHide:true,encoding:'utf8'});
    if(child.status!==0)fail('REFERENCE_M3_MIGRATION_RESULT_UNKNOWN');
  }finally{rmSync(root,{recursive:true,force:true});}
}

async function main(){let client;try{
  if(process.env.REFERENCE_M3_ONE_SHOT_APPROVAL!==REFERENCE_APPROVAL)fail('REFERENCE_M3_APPROVAL_REQUIRED');
  const config=createReferenceConfig(process.env);
  const backendRoot=fileURLToPath(new URL('../',import.meta.url));
  const sourceProvenance=loadAndVerifySourceProvenance(process.env,backendRoot);
  if(sourceProvenance.git_commit!==config.repositoryCommit)fail('REFERENCE_M3_REPOSITORY_PROVENANCE_MISMATCH');
  let preflightRaw;let preflight;
  try{preflightRaw=readFileSync(resolve(process.env.REFERENCE_M3_PREFLIGHT_PATH));preflight=JSON.parse(preflightRaw.toString('utf8'));}
  catch{fail('REFERENCE_M3_PREFLIGHT_INVALID');}
  if(createHash('sha256').update(preflightRaw).digest('hex')!==process.env.REFERENCE_M3_PREFLIGHT_SHA256)fail('REFERENCE_M3_PREFLIGHT_INVALID');
  assertReferencePreflightArtifact(preflight,config,sourceProvenance);
  client=new pg.Client(config.client);await client.connect();await inspectEmptyReference(client,config);await client.end();client=null;
  applyBaseline(config,process.env,backendRoot);
  client=new pg.Client(config.client);await client.connect();const manifest=await collectCanonicalBaseline(client,{config,sourceProvenance});
  const sha=validateGeneratedManifest(manifest);const output=resolve(process.env.REFERENCE_M3_OUTPUT_PATH||'migration-3-baseline.prepared.json');
  writeJsonExclusive(output,manifest);console.log('MIGRATION 3 BASELINE: PREPARED_UNREVIEWED');console.log(`MANIFEST SHA256: ${sha}`);
}catch(error){console.error('MIGRATION 3 BASELINE GENERATION: BLOCKED');console.error(`SAFE ERROR: ${error?.code||'REFERENCE_M3_FAILED'}`);process.exitCode=1;}
finally{if(client)await client.end().catch(()=>{});delete process.env.REFERENCE_M3_DATABASE_URL;delete process.env.REFERENCE_M3_ONE_SHOT_APPROVAL;}}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
