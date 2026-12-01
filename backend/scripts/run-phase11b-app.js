
import { cpSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { inspectPhase11bSuccessor } from './inspect-phase11b-successor.js';
import { applicationWorkspaceName, sha256, verifyCluster, verifyManifest } from './phase11b-local-safety.js';
import { assertApprovedCheckpointBasis, TARGET_RUN_ID } from './phase11b-checkpoints.js';
import { checkpointFailureRecord, executionFailure } from './phase11b-execution-diagnostics.js';

const backend = fileURLToPath(new URL('../', import.meta.url));
const schemaPin = '5772b706e78af8b5c25de864ba496f9ce0304f018c9c59bcc19d47687ec39669';
const manifestPin = '2d13ad59e05f0a36920be201e24d9820827ce773a69d0204aee4c981d3918743';

export function assertWorkspace(workspace, cluster) {
  if (resolve(workspace) !== resolve(cluster, applicationWorkspaceName)
      || realpathSync(dirname(workspace)) !== realpathSync(cluster))
    throw new Error('PHASE11B_WORKSPACE_PATH');
}

export function childEnvironment(env, includeDatabase = false) {
  const allowed = new Set(['SYSTEMROOT','WINDIR','TEMP','TMP','PATH','PATHEXT','COMSPEC','LOCALAPPDATA','APPDATA']);
  if (includeDatabase) for (const key of ['PHASE11B_CLUSTER_ROOT','PHASE11B_RUN_ID','PHASE11B_LOCAL_PASSWORD','PHASE11B_APPROVAL']) allowed.add(key);
  return Object.fromEntries(Object.entries(env).filter(([name]) => allowed.has(name.toUpperCase())));
}

function launch(args, cwd, env) {
  const result = spawnSync(process.execPath, args, {cwd,env,encoding:'utf8',maxBuffer:1024*1024,
    stdio:['ignore','pipe','pipe'],windowsHide:true});
  if (result.error) throw result.error;
  let report=null;
  try { report=JSON.parse(result.stdout); } catch { /* Child output may be incomplete. */ }
  return {exit_code:result.status,report};
}

function checkCleanBeforeRun(env) {
  const checkpointEnv={...childEnvironment(env,true),PHASE11B_APPROVAL:'I_APPROVE_PHASE11B_CHECK_APP_CLEAN'};
  for (const key of ['ENCRYPTED_STORAGE_VERIFIED','BUNDLE_DIRECTORY','EVIDENCE_SHA256','METADATA_SHA256',
    'REFERENCE_EVIDENCE','MANIFEST','MANIFEST_SHA256']) {
    const name='PHASE11B_'+key;
    if (!env[name]) throw new Error('PHASE11B_APP_CHECKPOINT_CONFIG_REQUIRED');
    checkpointEnv[name]=env[name];
  }
  const {exit_code,report}=launch([join(backend,'scripts','run-phase11b-local.js'),'check-app-clean'],backend,checkpointEnv);
  if (exit_code!==0||report?.status!=='PASS') {
    const error=new Error('PHASE11B_APP_PRECHECK_FAILED');
    // Only accept the repository checkpoint runner's structured record, never its stderr.
    error.checkpoint=checkpointFailureRecord(report);
    throw error;
  }
}

const workspaceFiles=[['scripts',['phase11b-local-safety.js']],['test',['phase11b-fixtures.js','phase11b-app.integration.js','phase11b-app-reporter.js']]];

export function runWorkspace(stage, env = process.env, trace={phase:'configuration',rollback:'NOT_STARTED'}) {
  if (!['prepare','run','cleanup'].includes(stage) || env.PHASE11B_APPROVAL !== 'I_APPROVE_PHASE11B_APP_' + stage.toUpperCase())
    throw new Error('PHASE11B_APP_STAGE_APPROVAL_REQUIRED');
  if (env.PHASE11B_ENCRYPTED_STORAGE_VERIFIED !== 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE')
    throw new Error('PHASE11B_ENCRYPTED_STORAGE_REQUIRED');
  const cluster = env.PHASE11B_CLUSTER_ROOT;
  if (!cluster) throw new Error('PHASE11B_CLUSTER_PATH');
  if (env.PHASE11B_RUN_ID!==TARGET_RUN_ID) throw new Error('PHASE11B_APP_TARGET_REQUIRED');
  if (env.PHASE11B_MANIFEST_SHA256!==manifestPin) throw new Error('PHASE11B_APP_MANIFEST_PIN_REQUIRED');
  trace.phase='cluster_guard';
  verifyCluster(cluster,env.PHASE11B_RUN_ID);
  if (!env.PHASE11B_MANIFEST||!env.PHASE11B_REFERENCE_EVIDENCE||!env.PHASE11B_METADATA_SHA256)
    throw new Error('PHASE11B_APP_CHECKPOINT_CONFIG_REQUIRED');
  trace.phase='manifest';
  const inventory=inspectPhase11bSuccessor(resolve(backend,'..'));
  const manifest=verifyManifest(readFileSync(env.PHASE11B_MANIFEST),manifestPin,inventory,TARGET_RUN_ID);
  assertApprovedCheckpointBasis(manifest,TARGET_RUN_ID,env.PHASE11B_METADATA_SHA256.toLowerCase(),inventory,
    readFileSync(env.PHASE11B_REFERENCE_EVIDENCE));
  const workspace = join(cluster,applicationWorkspaceName);
  trace.phase='workspace';
  assertWorkspace(workspace,cluster);
  if (stage === 'prepare') {
    const schema = readFileSync(join(backend,'prisma','schema.prisma'));
    if (sha256(schema) !== schemaPin) throw new Error('PHASE11B_SUCCESSOR_SCHEMA_HASH');
    const {baseline} = inventory;
    mkdirSync(workspace);
    mkdirSync(join(workspace,'prisma'));
    mkdirSync(join(workspace,'scripts'));
    mkdirSync(join(workspace,'test'));
    writeFileSync(join(workspace,'package.json'),'{"private":true,"type":"module"}\n',{flag:'wx'});
    writeFileSync(join(workspace,'prisma','schema.prisma'),schema,{flag:'wx'});
    writeFileSync(join(workspace,'baseline.json'),JSON.stringify(baseline),{flag:'wx'});
    cpSync(join(backend,'src'),join(workspace,'src'),{recursive:true,
      filter:path=>!/(?:^|[\\/])(?:\.env[^\\/]*|certs)(?:[\\/]|$)/i.test(path)});
    for (const [dir,names] of workspaceFiles) {
      for (const name of names) cpSync(join(backend,dir,name),join(workspace,dir,name),{errorOnExist:true,force:false});
    }
    const dependencies = join(backend,'node_modules');
    cpSync(dependencies,join(workspace,'node_modules'),{recursive:true,dereference:true,errorOnExist:true,force:false,
      filter:path=>!/(?:^|[\\/])(?:\.env[^\\/]*|\.prisma|\.cache|\.bin)(?:[\\/]|$)/i.test(path)});
    trace.phase='generate_prisma';
    const {exit_code}=launch(['node_modules/prisma/build/index.js','generate','--schema','prisma/schema.prisma'],workspace,
      {...childEnvironment(env),CHECKPOINT_DISABLE:'1',PRISMA_HIDE_UPDATE_MESSAGE:'1'});
    if (exit_code!==0) throw new Error('PHASE11B_CHILD_FAILED');
    return {stage,status:'PASS'};
  } else {
    if (lstatSync(workspace).isSymbolicLink() || realpathSync(workspace).toLowerCase() !== resolve(workspace).toLowerCase()
        || sha256(readFileSync(join(workspace,'prisma','schema.prisma'))) !== schemaPin)
      throw new Error('PHASE11B_WORKSPACE_IDENTITY');
    const generated = realpathSync(join(workspace,'node_modules','.prisma','client'));
    if (!generated.toLowerCase().startsWith(resolve(workspace,'node_modules').toLowerCase() + '\\'))
      throw new Error('PHASE11B_WORKSPACE_CLIENT_PATH');
    for (const [dir,names] of workspaceFiles) for (const name of names) {
      if (sha256(readFileSync(join(workspace,dir,name)))!==sha256(readFileSync(join(backend,dir,name))))
        throw new Error('PHASE11B_WORKSPACE_INPUT_MISMATCH');
    }
    if (stage==='run') {trace.phase='clean_precheck';checkCleanBeforeRun(env);}
    trace.phase='child_launch';
    // A child may start a transaction even when it exits before the reporter emits.
    trace.rollback='UNKNOWN';
    const {exit_code,report}=launch(['--test','--test-concurrency=1','--test-reporter=./test/phase11b-app-reporter.js','test/phase11b-app.integration.js'],
      workspace,childEnvironment(env,true));
    if (report?.kind!=='PHASE11B_APP_TESTS') {
      trace.phase='integration_reporter';
      throw new Error('PHASE11B_APP_REPORT_UNAVAILABLE');
    }
    if (exit_code!==0||report.status!=='PASS') {
      trace.phase='integration_tests';
      const error=new Error('PHASE11B_APP_TESTS_FAILED');error.test_report=report;throw error;
    }
    return {stage,...report};
  }
}

export function applicationFailure(stage,trace,error) {
  const failure=executionFailure(stage,trace,error);
  if (failure.category==='PHASE11B_APP_PRECHECK_FAILED'&&error.checkpoint) return {
    ...failure,rollback:error.checkpoint.rollback,sqlstate:error.checkpoint.sqlstate,node_code:error.checkpoint.node_code,
    checkpoint:error.checkpoint,
  };
  if (failure.category==='PHASE11B_APP_TESTS_FAILED') return {...failure,test_report:error.test_report};
  return failure;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const trace={phase:'configuration',rollback:'NOT_STARTED'};
  try { console.log(JSON.stringify(runWorkspace(process.argv[2],process.env,trace))); }
  catch (error) {
    console.log(JSON.stringify(applicationFailure(process.argv[2],trace,error)));
    process.exitCode = 1;
  }
}
