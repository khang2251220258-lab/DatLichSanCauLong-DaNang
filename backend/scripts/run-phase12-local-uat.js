import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { cpSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import argon2 from 'argon2';
import { inspectPhase11bSuccessor } from './inspect-phase11b-successor.js';
import { childEnvironment } from './run-phase11b-app.js';
import { assertUatIdentity, localUatConfig, uatApproval, uatDatabase, uatIdentitySql, uatPort, uatRole } from '../src/config/local-uat.js';
import { passwordOptions } from '../src/modules/auth/password.js';
import { persistentMarker, persistentName, persistentSetupApproval, persistentSetupPassword } from './phase12-persistent-target.js';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const backend = join(repository, 'backend');
const hash = value => createHash('sha256').update(value).digest('hex');
const api = 'http://127.0.0.1:3300';
const web = 'http://127.0.0.1:5183';
const time = value => new Date('1970-01-01T' + value + ':00Z');
const schemaPin = '5772b706e78af8b5c25de864ba496f9ce0304f018c9c59bcc19d47687ec39669';
const accounts = [['admin','ADMIN'],['owner-01','OWNER'],['owner-02','OWNER'],['customer-01','CUSTOMER'],['customer-02','CUSTOMER']];

export function uatPgLifecycle(action, directory, logFile) {
  // Windows pg_ctl can leave its postgres/cmd descendants holding inherited pipe handles.
  const wait = ['-D',directory,'-w','-t','30'];
  if (action === 'start') return {args:['start',...wait,'-l',logFile,'-o','-h 127.0.0.1 -p '+uatPort],stdio:'ignore',timeout:45000};
  if (action === 'stop') return {args:['stop',...wait,'-m','fast'],stdio:'ignore',timeout:45000};
  throw new Error('PHASE12_NATIVE_ACTION_INVALID');
}

export function readUatInputs(root = repository) {
  const {baseline, stages} = inspectPhase11bSuccessor(root);
  const sql = [...baseline, ...stages].map(pin => {
    const bytes = readFileSync(join(root, pin.path));
    if (hash(bytes) !== pin.sha256) throw new Error('PHASE12_SQL_PIN');
    return bytes.toString('utf8');
  });
  const schema = readFileSync(join(root, 'backend/prisma/schema.prisma'));
  const manifest = JSON.parse(readFileSync(join(root, 'docs/uat/phase12.1-facility-dataset.json'), 'utf8'));
  if (hash(schema) !== schemaPin || manifest.importAuthorized !== false
    || manifest.purpose !== 'PHASE_12_1_DISPOSABLE_LOOPBACK_WEBSITE_UAT'
    || manifest.previewCatalog.databaseImport !== false
    || hash(readFileSync(join(root, 'data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv'))) !== manifest.source.sha256) {
    throw new Error('PHASE12_INPUT_PIN');
  }
  return { sql, schema, fixture: manifest.operationalFixtures[0] };
}

async function withTarget(config, directory, database, work) {
  const client = new pg.Client({ ...config, database });
  await client.connect();
  try {
    assertUatIdentity((await client.query(uatIdentitySql)).rows[0], directory, database);
    return await work(client);
  } finally { await client.end(); }
}

async function seed(db, fixture) {
  const credentials = await Promise.all(accounts.map(async ([label, role]) => {
    const password = randomBytes(18).toString('base64url') + 'Aa1!';
    const email = 'phase12-' + label + '@example.invalid';
    return {label, role, email, password, password_hash: await argon2.hash(password, passwordOptions)};
  }));
  await db.$transaction(async tx => {
    const [{now}] = await tx.$queryRaw`SELECT clock_timestamp() AS now`;
    const ids = new Map();
    for (const {label,role,email,password_hash} of credentials) {
      const user = await tx.user.create({data:{email,email_normalized:email,full_name:'UAT '+label,
        password_hash,role,status:'ACTIVE',created_at:now}});
      ids.set(label,user.id);
    }
    for (const [label, name] of [['owner-01',fixture.displayName],['owner-02','[UAT mô phỏng] Cơ sở kiểm thử 02']]) {
      const owner_id = ids.get(label);
      await tx.ownerProfile.create({data:{user_id:owner_id,provisioning_source:'ADMIN_PROVISIONED',
        provisioned_by_admin_id:ids.get('admin'),created_at:now}});
      const opening_time = time(fixture.openingTime), closing_time = time(fixture.closingTime);
      const facility = await tx.facility.create({data:{owner_id,name,address:fixture.address,district:fixture.district,
        phone:fixture.phone,zalo_contact:fixture.zalo,opening_time,closing_time,status:'ACTIVE',created_at:now,
        booking_eligibility:'BOOKABLE',booking_terms_text:fixture.terms,booking_terms_revision:randomUUID(),booking_terms_updated_at:now}});
      for (const name of fixture.courts) await tx.court.create({data:{facility_id:facility.id,name,status:'ACTIVE',created_at:now}});
      await tx.priceRule.create({data:{facility_id:facility.id,start_time:opening_time,end_time:closing_time,
        hourly_rate:String(fixture.hourlyPriceVnd),created_at:now}});
    }
  });
  return credentials;
}

async function waitHttp(url) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try { if ((await fetch(url, {signal:AbortSignal.timeout(1000)})).ok) return; } catch { /* Startup is pending. */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('PHASE12_HTTP_NOT_READY');
}

function assertPortFree(port) {
  return new Promise((resolve,reject) => {
    const probe = createServer();
    probe.once('error',()=>reject(new Error('PHASE12_PORT_BLOCKED')));
    probe.listen(port,'127.0.0.1',()=>probe.close(resolve));
  });
}

async function run(approval, parent, pgBin) {
  const persistent = approval === persistentSetupApproval;
  if ((!persistent && approval !== uatApproval) || process.platform !== 'win32') throw new Error('PHASE12_APPROVAL_REQUIRED');
  const password = persistent ? persistentSetupPassword(process.env) : randomBytes(32).toString('hex');
  const input = readUatInputs();
  parent = resolve(parent);
  if (parent.toLowerCase() !== 'e:\\booking_rehearsal' || !lstatSync(parent).isDirectory()
    || realpathSync(parent).toLowerCase() !== parent.toLowerCase()) throw new Error('PHASE12_PARENT_BLOCKED');
  for (const port of [uatPort,3300,5183]) await assertPortFree(port);
  const baseEnv = childEnvironment(process.env);
  const tool = (file, args, cwd, env = baseEnv, stdio = ['ignore','pipe','pipe'], timeout = 120000) => {
    const result = spawnSync(file, args, {cwd,env,encoding:'utf8',windowsHide:true,stdio,timeout});
    if (result.status !== 0) throw new Error('PHASE12_TOOL_FAILED');
    return result.stdout?.trim() ?? '';
  };
  const native = (name,args,timeout,stdio) => tool(join(pgBin,name+'.exe'),args,parent,baseEnv,stdio,timeout);
  const lifecycle = (action,directory,logFile) => {
    const {args,stdio,timeout} = uatPgLifecycle(action,directory,logFile);
    return native('pg_ctl',args,timeout,stdio);
  };
  for (const name of ['initdb','pg_ctl']) {
    if (!/\b17\.11$/u.test(native(name,['--version'],10000))) throw new Error('PHASE12_PG_VERSION');
  }
  const root = join(parent, persistent ? persistentName : 'phase12-uat-' + randomUUID());
  mkdirSync(root);
  console.log('Phase 12 work directory:',root);
  const directory = join(root,'data'), workspace = join(root,'backend'), pwfile = join(root,'init-password');
  const serverEnv = {...baseEnv,NODE_ENV:'development',PORT:'3300',BIND_HOST:'127.0.0.1',FRONTEND_URL:web,
    BOOKING_PHASE12_UAT:'1',PHASE12_APPROVAL:uatApproval,PHASE12_PG_PASSWORD:password,PHASE12_DATA_DIRECTORY:directory,
    PUBLIC_CATALOG_ONLY:'0',EXCLUSIVE_ROLES_SCHEMA_VERIFIED:'1',BOOKING_TERMS_V2_SCHEMA_VERIFIED:'1',
    BOOKING_TERMS_V2_ENABLED:'1',RECURRING_V3_DIRECT_ENABLED:'1',BOOKING_FLOW_VERSION:'3',
    BOOKING_V3_FLOW_VARIANT:'DIRECT_OWNER_CONTACT'};
  const config = localUatConfig(serverEnv);
  const children = [];
  let started = false;
  let stage = 'workspace';
  const stop = () => { for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill(); };
  let interrupted = false;
  const interrupt = () => { interrupted = true; stop(); };
  process.on('SIGINT',interrupt);
  process.on('SIGTERM',interrupt);
  try {
    mkdirSync(workspace);
    mkdirSync(join(workspace,'prisma'));
    mkdirSync(join(workspace,'scripts'));
    writeFileSync(join(workspace,'package.json'),'{"private":true,"type":"module"}',{flag:'wx'});
    writeFileSync(join(workspace,'prisma/schema.prisma'),input.schema,{flag:'wx'});
    cpSync(join(backend,'src'),join(workspace,'src'),{recursive:true,filter:p=>!/^\.env/i.test(p.split(/[\\/]/u).at(-1))});
    for (const file of ['booking-v3-demo-safety.js','booking-v3-rehearsal-safety.js']) cpSync(join(backend,'scripts',file),join(workspace,'scripts',file));
    cpSync(join(backend,'node_modules'),join(workspace,'node_modules'),{recursive:true,dereference:true,
      filter:p=>!/(?:^|[\\/])(?:\.env[^\\/]*|\.prisma|\.cache|\.bin)(?:[\\/]|$)/iu.test(p)});
    tool(process.execPath,['node_modules/prisma/build/index.js','generate','--schema','prisma/schema.prisma'],workspace,
      {...baseEnv,CHECKPOINT_DISABLE:'1'});
    stage = 'initialize';
    writeFileSync(pwfile,password+'\n',{flag:'wx'});
    try { native('initdb',['-D',directory,'-U',uatRole,'--auth=scram-sha-256','--encoding=UTF8','--locale=Vietnamese_Vietnam.1252','--pwfile',pwfile]); }
    finally { unlinkSync(pwfile); }
    console.log('Phase 12 stage: postgres-start');
    lifecycle('start',directory,join(root,'postgres.log'));
    started = true;
    stage = 'schema';
    console.log('Phase 12 stage: schema');
    await withTarget(config,directory,'postgres',client=>client.query('CREATE DATABASE phase12_website_uat TEMPLATE template0'));
    await withTarget(config,directory,uatDatabase,async client=>{
      for (const sql of input.sql) await client.query(sql);
    });
    stage = 'seed';
    console.log('Phase 12 stage: seed');
    const requireFromWorkspace = createRequire(join(workspace,'package.json'));
    const {PrismaClient} = requireFromWorkspace('@prisma/client');
    const {PrismaPg} = await import('@prisma/adapter-pg');
    const db = new PrismaClient({adapter:new PrismaPg(config)});
    let credentials;
    try { credentials = await seed(db,input.fixture); } finally { await db.$disconnect(); }
    if (persistent) {
      stage = 'complete-setup';
      lifecycle('stop',directory);
      started = false;
      writeFileSync(join(root,persistentMarker),persistentName+'\n',{flag:'wx'});
      console.log('PHASE12 PERSISTENT SETUP PASS');
      for (const {role,email,password} of credentials) console.log(role,email,password);
      return;
    }
    stage = 'website';
    console.log('Phase 12 stage: website');
    if (interrupted) return;
    const start = (args,cwd,env) => {
      const child=spawn(process.execPath,args,{cwd,env,windowsHide:true,stdio:'ignore'});
      children.push(child);
      return new Promise(resolve=>{child.once('exit',resolve);child.once('error',resolve);});
    };
    const exits=Promise.race([
      start(['src/server.js'],workspace,serverEnv),
      start(['scripts/run-phase12-vite.js'],join(repository,'frontend'),{...baseEnv,NODE_ENV:'development',
        VITE_EXCLUSIVE_ROLES:'1',VITE_PHASE12_LOCAL_UAT:'1',VITE_API_BASE_URL:api+'/api/v1',
        VITE_PUBLIC_CATALOG_ONLY:'0',VITE_BOOKING_V3_FLOW_VARIANT:'DIRECT_OWNER_CONTACT'}),
    ]);
    await Promise.race([Promise.all([waitHttp(api+'/api/v1/ready'),waitHttp(web)]),
      exits.then(()=>{throw new Error('PHASE12_RUNTIME_EXIT');})]);
    console.log('UAT READY',web,api);
    for (const {role,email,password} of credentials) console.log(role,email,password);
    await exits;
    if (!interrupted) throw new Error('PHASE12_RUNTIME_EXIT');
  } catch { throw new Error('PHASE12_FAILED_' + stage.toUpperCase()); }
  finally {
    stop();
    process.off('SIGINT',interrupt);
    process.off('SIGTERM',interrupt);
    if (started) lifecycle('stop',directory);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await run(...process.argv.slice(2)); }
  catch (error) {
    console.error(/^PHASE12_[A-Z_]+$/u.test(error.message) ? error.message : 'PHASE12_BLOCKED');
    process.exitCode = 1;
  }
}
