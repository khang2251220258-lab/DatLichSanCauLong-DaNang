import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import net from 'node:net';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { uatPgLifecycle } from './run-phase12-local-uat.js';
import { childEnvironment } from './run-phase11b-app.js';
import { assertUatIdentity, localUatConfig, uatApproval, uatIdentitySql } from '../src/config/local-uat.js';
import { persistentMarker, persistentName, persistentRoot, persistentRuntimeApproval } from './phase12-persistent-target.js';

const repository = fileURLToPath(new URL('../../',import.meta.url));
export const resumeApproval = 'I_APPROVE_PHASE12_EXISTING_CLUSTER_ONLY';
export const existingRoot = 'E:\\BOOKING_REHEARSAL\\phase12-uat-5e5bc39e-5ad5-4fa8-8cb1-badc3496f2e5';
const serviceFile = 'src/modules/bookings/service.js';
const originalHash = '931dea770348d448c9995da04ccd365de2fc46ef439d95fa8af91b43d426b756';
const fixedHash = 'cc890b33766e4267352630a45424cc3b265fd0b0ba4a03751acfca7bd30647';
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');

export function resumeEnvironment(env, directory) {
  return {...childEnvironment(env),NODE_ENV:'development',PORT:'3300',BIND_HOST:'127.0.0.1',
    FRONTEND_URL:'http://127.0.0.1:5183',BOOKING_PHASE12_UAT:'1',PHASE12_APPROVAL:uatApproval,
    PHASE12_PG_PASSWORD:env.PHASE12_PG_PASSWORD,PHASE12_DATA_DIRECTORY:directory,
    PUBLIC_CATALOG_ONLY:'0',EXCLUSIVE_ROLES_SCHEMA_VERIFIED:'1',BOOKING_TERMS_V2_SCHEMA_VERIFIED:'1',
    BOOKING_TERMS_V2_ENABLED:'1',RECURRING_V3_DIRECT_ENABLED:'1',BOOKING_FLOW_VERSION:'3',
    BOOKING_V3_FLOW_VARIANT:'DIRECT_OWNER_CONTACT'};
}

export function validateResumeTarget(approval, root) {
  const expected = approval===resumeApproval ? existingRoot : approval===persistentRuntimeApproval ? persistentRoot : null;
  if (!expected || typeof root !== 'string' || root.toLowerCase() !== expected.toLowerCase())
    throw new Error('PHASE12_RESUME_TARGET_BLOCKED');
}

function guardedPath(path, isDirectory) {
  const stat = lstatSync(path);
  if (!(isDirectory ? stat.isDirectory() : stat.isFile())
    || realpathSync(path).toLowerCase() !== resolve(path).toLowerCase()) throw new Error('PHASE12_RESUME_PATH_BLOCKED');
  return path;
}

async function verifyDatabase(env, directory) {
  const client = new pg.Client({...localUatConfig(env),statement_timeout:5000,query_timeout:7000});
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    try {
      assertUatIdentity((await client.query(uatIdentitySql)).rows[0],directory);
      const {rows:[row]} = await client.query("SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.owner_profiles'::regclass AND conname='owner_profiles_provenance_check' AND convalidated) AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.booking_series'::regclass AND conname='booking_series_v3_variant_present_check' AND convalidated) AS ready");
      if (row?.ready !== true) throw new Error('PHASE12_RESUME_SCHEMA_BLOCKED');
    } finally { await client.query('ROLLBACK'); }
  } finally { await client.end(); }
}

async function assertPortFree(port) {
  await new Promise((done,reject)=>{
    const probe=net.createServer();
    probe.once('error',()=>reject(new Error('PHASE12_RESUME_PORT_BLOCKED')));
    probe.listen(port,'127.0.0.1',()=>probe.close(done));
  });
}

async function runApplication(entry,cwd,env,port,path) {
  await assertPortFree(port);
  const child=spawn(process.execPath,[entry],{cwd,env,stdio:'ignore',windowsHide:true});
  const exited=new Promise(resolve=>{
    child.once('error',()=>resolve(1));
    child.once('exit',code=>resolve(code ?? 1));
  });
  let stopping=false;
  let shutdownTimer, rejectShutdown;
  const shutdown=new Promise((_,reject)=>{rejectShutdown=reject;});
  const stop=()=>{
    if(stopping)return;
    stopping=true;
    child.kill();
    shutdownTimer=setTimeout(()=>rejectShutdown(new Error('PHASE12_RESUME_SHUTDOWN_TIMEOUT')),10000);
  };
  process.on('SIGINT',stop);
  process.on('SIGTERM',stop);
  const stopProbe=new AbortController();
  try {
    const ready=async()=>{
      for(let attempt=0;attempt<30&&!stopProbe.signal.aborted;attempt++){
        try {
          const signal=AbortSignal.any([stopProbe.signal,AbortSignal.timeout(1000)]);
          const response=await fetch('http://127.0.0.1:'+port+path,{signal});
          if(response.ok)return;
        } catch { /* Wait for the application to bind. */ }
        await new Promise(resolve=>setTimeout(resolve,500));
      }
      throw new Error('PHASE12_RESUME_HTTP_TIMEOUT');
    };
    await Promise.race([ready(),shutdown,exited.then(()=>{throw new Error('PHASE12_RESUME_CHILD_EXIT');})]);
    console.log('PHASE12 APPLICATION READY '+port);
    await Promise.race([exited,shutdown]);
    if(!stopping)throw new Error('PHASE12_RESUME_CHILD_EXIT');
  } finally {
    stopProbe.abort();
    child.kill();
    clearTimeout(shutdownTimer);
    process.off('SIGINT',stop);
    process.off('SIGTERM',stop);
  }
}

async function run(stage, approval, root) {
  validateResumeTarget(approval,root);
  if (process.platform !== 'win32') throw new Error('PHASE12_RESUME_PLATFORM_BLOCKED');
  for (let directory = root; ; directory = dirname(directory)) {
    guardedPath(directory,true);
    if (dirname(directory)===directory) break;
  }
  if (approval===persistentRuntimeApproval && readFileSync(guardedPath(join(root,persistentMarker),false),'utf8').trim()!==persistentName)
    throw new Error('PHASE12_PERSISTENT_SETUP_INCOMPLETE');
  const data = guardedPath(join(root,'data'),true);
  if (readFileSync(guardedPath(join(data,'PG_VERSION'),false),'utf8').trim() !== '17')
    throw new Error('PHASE12_RESUME_VERSION_BLOCKED');
  guardedPath(join(data,'global','pg_control'),false);
  const env = resumeEnvironment(process.env,data);
  const pgCtl = 'C:\\Program Files\\PostgreSQL\\17\\bin\\pg_ctl.exe';
  function native(action) {
    const version=spawnSync(pgCtl,['--version'],{env:childEnvironment(process.env),encoding:'utf8',timeout:10000,windowsHide:true});
    if(version.status!==0||!/\b17\.11$/u.test(version.stdout.trim()))throw new Error('PHASE12_RESUME_VERSION_BLOCKED');
    const {args,stdio,timeout}=uatPgLifecycle(action,data,join(root,'postgres.log'));
    const result=spawnSync(pgCtl,args,{env:childEnvironment(process.env),stdio,timeout,windowsHide:true});
    if (result.status!==0) throw new Error('PHASE12_RESUME_NATIVE_FAILED');
  }
  if (stage==='start-db') {
    localUatConfig(env);
    if (existsSync(join(data,'postmaster.pid'))) throw new Error('PHASE12_RESUME_CLUSTER_ALREADY_RUNNING');
    await assertPortFree(55433);
    native('start');
    try { await verifyDatabase(env,data); } catch (error) { native('stop'); throw error; }
  } else if (stage==='stop-db') {
    await assertPortFree(3300);
    await assertPortFree(5183);
    await verifyDatabase(env,data);
    native('stop');
  } else if (stage==='check') {
    await verifyDatabase(env,data);
  } else if (stage==='backend') {
    await verifyDatabase(env,data);
    const workspace=guardedPath(join(root,'backend'),true);
    await runApplication(guardedPath(join(workspace,'src/server.js'),false),workspace,env,3300,'/api/v1/ready');
  } else if (stage==='frontend') {
    const workspace=join(repository,'frontend');
    await runApplication('scripts/run-phase12-vite.js',workspace,{
      ...childEnvironment(process.env),NODE_ENV:'development',VITE_EXCLUSIVE_ROLES:'1',VITE_PHASE12_LOCAL_UAT:'1',
      VITE_API_BASE_URL:'http://127.0.0.1:3300/api/v1',VITE_PUBLIC_CATALOG_ONLY:'0',
      VITE_BOOKING_V3_FLOW_VARIANT:'DIRECT_OWNER_CONTACT',
    },5183,'/');
  } else if (stage==='apply' || stage==='rollback') {
    if (approval!==resumeApproval) throw new Error('PHASE12_LEGACY_PATCH_STAGE_ONLY');
    await assertPortFree(3300);
    await verifyDatabase(env,data);
    const workspace=guardedPath(join(root,'backend'),true);
    const target=guardedPath(join(workspace,serviceFile),false);
    const backup=target+'.phase1241b-original';
    const source=guardedPath(join(repository,'backend',serviceFile),false);
    if (stage==='apply') {
      if (digest(source)!==fixedHash || digest(target)!==originalHash) throw new Error('PHASE12_RESUME_SOURCE_HASH_BLOCKED');
      if (existsSync(backup)) {
        if (digest(guardedPath(backup,false))!==originalHash) throw new Error('PHASE12_RESUME_BACKUP_HASH_BLOCKED');
      } else copyFileSync(target,backup,constants.COPYFILE_EXCL);
      copyFileSync(source,target);
    } else {
      if (digest(guardedPath(backup,false))!==originalHash || digest(target)!==fixedHash) throw new Error('PHASE12_RESUME_ROLLBACK_HASH_BLOCKED');
      copyFileSync(backup,target);
    }
  } else {
    throw new Error('PHASE12_RESUME_STAGE_INVALID');
  }
  console.log('PHASE12 '+stage+' PASS');
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try { await run(...process.argv.slice(2)); }
  catch { console.error('PHASE12_RESUME_BLOCKED'); process.exitCode=1; }
}
