import { createHash, randomUUID } from 'node:crypto';
import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import {
  EXPECTED_V3_MIGRATIONS, REHEARSAL_CONFIRMATION, assertMigrationSet,
  inspectRehearsalTarget, rehearsalPgConfig, rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import {
  FACILITY_REPAIR_MANIFEST, collectFacilityRepairAudit, facilityContractViolations,
  parseManifestArgument,
} from './audit-booking-v3-facility-repair.js';
import {
  assertManualFixtureManifest, fingerprintBaselineSnapshot, readBaselineFingerprintSnapshot,
} from './booking-v3-manual-fixture.js';
import {
  manifestDirectory, readRehearsalManifest, writeRehearsalManifest,
} from './booking-v3-rehearsal-manifest.js';
import {
  acquireCoordinatorLock, assertCoordinatorLock, releaseCoordinatorLock,
} from './run-booking-v3-integration.js';

export const FACILITY_REPAIR_TOOL_VERSION = 1;
export const FACILITY_REPAIR_CONFIRMATION = 'I_APPROVE_BOOKING_V3_EXACT_FACILITY_REPAIR';
export const RECONSTRUCTION_POLICY = 'This is a reconstructed timestamp for synthetic rehearsal fixtures. It does not represent an observed historical facility submission event.';
export const EXACT_REPAIR_SCOPE = Object.freeze([
  Object.freeze({ id:'1', name:'BOOKING_V3_REHEARSAL_V12', owner_id:'2', reviewed_by:'1', reviewed_at:'2026-10-27T11:41:14.364Z' }),
  Object.freeze({ id:'8', name:'BOOKING_V3_MANUAL_DEMO', owner_id:'45', reviewed_by:'46', reviewed_at:'2026-10-31T05:03:44.307Z' }),
]);

const canonical = value => JSON.stringify(value, (_key, item) => item instanceof Date ? item.toISOString() : item);
const hash = value => createHash('sha256').update(value).digest('hex');
const safeError = error => String(error?.message || 'BOOKING_V3_FACILITY_REPAIR_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 140);
export function canonicalTimestamp(value) {
  if (typeof value === 'string' && !/\.\d{3}(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) {
    throw new Error('BOOKING_V3_FACILITY_REPAIR_TIMESTAMP_INVALID');
  }
  const instant = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(instant.getTime())) throw new Error('BOOKING_V3_FACILITY_REPAIR_TIMESTAMP_INVALID');
  return instant.toISOString();
}
const iso = canonicalTimestamp;
const ids = rows => rows.map(row => String(row.id));
const exactRows = rows => rows.filter(row => EXACT_REPAIR_SCOPE.some(expected => expected.id === String(row.id)));

export function assertExactRepairReport(report) {
  assertExactRepairRows(exactRows(report?.facilities || []));
  return true;
}

export function parseRepairMode(argv = process.argv.slice(2)) {
  const modes=[['--apply','APPLY'],['--inspect-recovery','RECOVERY_INSPECT'],['--post-verify','POST_VERIFY']].filter(([flag])=>argv.includes(flag));
  if (modes.length>1 || (modes.length && argv.includes('--plan'))) throw new Error('BOOKING_V3_FACILITY_REPAIR_MODE_INVALID');
  return modes[0]?.[1]||'PLAN';
}

export function assertRepairApplyAuthorization(env, argv = process.argv.slice(2)) {
  if (parseRepairMode(argv) !== 'APPLY') throw new Error('BOOKING_V3_FACILITY_REPAIR_APPLY_FLAG_REQUIRED');
  const token = argv.find(value => value.startsWith('--confirm='))?.slice('--confirm='.length);
  if (env.BOOKING_V3_REHEARSAL_CONFIRM !== REHEARSAL_CONFIRMATION
    || env.BOOKING_V3_FACILITY_REPAIR_CONFIRM !== FACILITY_REPAIR_CONFIRMATION
    || token !== FACILITY_REPAIR_CONFIRMATION) throw new Error('BOOKING_V3_FACILITY_REPAIR_APPROVAL_REQUIRED');
  return true;
}

export function assertExactRepairRows(rows, { repaired = false } = {}) {
  if (rows.length !== EXACT_REPAIR_SCOPE.length) throw new Error('BOOKING_V3_FACILITY_REPAIR_ROW_COUNT_MISMATCH');
  for (const expected of EXACT_REPAIR_SCOPE) {
    const row = rows.find(value => String(value.id) === expected.id);
    if (!row || row.name !== expected.name || String(row.owner_id) !== expected.owner_id
      || row.status !== 'ACTIVE' || String(row.reviewed_by) !== expected.reviewed_by
      || iso(row.reviewed_at) !== expected.reviewed_at || row.rejection_reason !== null
      || row.suspended_at !== null || row.suspension_reason !== null
      || row.reviewer_exists !== true || row.reviewer_role !== 'ADMIN' || row.reviewer_status !== 'ACTIVE') {
      throw new Error('BOOKING_V3_FACILITY_REPAIR_PREDICATE_MISMATCH');
    }
    if (repaired ? iso(row.submitted_at) !== expected.reviewed_at : row.submitted_at !== null) {
      throw new Error(repaired ? 'BOOKING_V3_FACILITY_REPAIR_POST_STATE_MISMATCH' : 'BOOKING_V3_FACILITY_REPAIR_ALREADY_APPLIED_OR_STALE');
    }
    if (repaired && facilityContractViolations(row).length) throw new Error('BOOKING_V3_FACILITY_REPAIR_POST_CONTRACT_INVALID');
  }
  return true;
}

export function assertPreservationUnchanged(before, after) {
  if (canonical(before) !== canonical(after)) throw new Error('BOOKING_V3_FACILITY_REPAIR_PRESERVATION_CHANGED');
  return true;
}

export async function executeExactFacilityUpdates(client) {
  let affected=0;
  for(const expected of EXACT_REPAIR_SCOPE){
    const result=await client.query(`UPDATE facilities SET submitted_at=reviewed_at
      WHERE id=$1 AND name=$2 AND owner_id=$3 AND status='ACTIVE' AND submitted_at IS NULL AND reviewed_by=$4 AND reviewed_at=$5
        AND rejection_reason IS NULL AND suspended_at IS NULL AND suspension_reason IS NULL`,
    [expected.id,expected.name,expected.owner_id,expected.reviewed_by,new Date(expected.reviewed_at)]);
    if(result.rowCount!==1)throw new Error('BOOKING_V3_FACILITY_REPAIR_AFFECTED_ROWS_INVALID');
    affected+=result.rowCount;
  }
  if(affected!==2)throw new Error('BOOKING_V3_FACILITY_REPAIR_TOTAL_AFFECTED_ROWS_INVALID');
  return affected;
}

async function readPreservation(client) {
  const bookings=(await client.query(`SELECT b.id::text,b.status,b.booking_flow_version,b.booking_flow_variant,b.customer_id::text,b.court_id::text,
    (SELECT count(*)::int FROM booking_slots s WHERE s.booking_id=b.id) slot_count,
    (SELECT count(*)::int FROM court_slot_locks l JOIN booking_slots s ON s.id=l.booking_slot_id WHERE s.booking_id=b.id) lock_count,
    (SELECT count(*)::int FROM booking_reconciliation_events e WHERE e.booking_id=b.id) reconciliation_event_count,
    (SELECT count(*)::int FROM notifications n WHERE n.booking_id=b.id) notification_count
    FROM bookings b WHERE b.id=ANY($1::bigint[]) ORDER BY b.id`,[['46','47']])).rows;
  const court=(await client.query('SELECT id::text,facility_id::text,status FROM courts WHERE id=8')).rows[0]||null;
  const users=(await client.query(`SELECT u.id::text,u.role,u.status,(op.user_id IS NOT NULL) has_owner_profile
    FROM users u LEFT JOIN owner_profiles op ON op.user_id=u.id WHERE u.id=ANY($1::bigint[]) ORDER BY u.id`,[['44','45','46']])).rows;
  const sessions=(await client.query(`SELECT user_id::text,count(*)::int session_count FROM auth_sessions
    WHERE user_id=ANY($1::bigint[]) GROUP BY user_id ORDER BY user_id`,[['44','45','46']])).rows;
  if (!['46','47'].every(id=>bookings.some(row=>row.id===id)) || bookings.find(row=>row.id==='46')?.status!=='CANCELLED'
    || bookings.find(row=>row.id==='47')?.status!=='CONFIRMED' || court?.id!=='8' || court.facility_id!=='8'
    || !['44','45','46'].every(id=>users.some(row=>row.id===id))) throw new Error('BOOKING_V3_FACILITY_REPAIR_PRESERVATION_INVALID');
  return {bookings,court,users,auth_session_counts:sessions};
}

export async function readFacilityRows(client, forUpdate = false) {
  // PostgreSQL rejects an unqualified FOR UPDATE on the nullable side of this
  // LEFT JOIN. Only Facility rows participate in the repair lock order.
  const suffix=forUpdate?' FOR UPDATE OF f':'';
  return (await client.query(`SELECT f.id::text,f.owner_id::text,f.name,f.address,f.district,f.latitude::text,f.longitude::text,
    f.phone,f.zalo_contact,f.description,f.opening_time::text,f.closing_time::text,f.status,f.submitted_at,
    f.reviewed_by::text,f.reviewed_at,f.rejection_reason,f.suspended_at,f.suspension_reason,f.created_at,f.updated_at,
    (u.id IS NOT NULL) reviewer_exists,u.role reviewer_role,u.status reviewer_status
    FROM facilities f LEFT JOIN users u ON u.id=f.reviewed_by WHERE f.id=ANY($1::bigint[]) ORDER BY f.id${suffix}`,[['1','8']])).rows;
}

function journalPath(runId) { return resolve(manifestDirectory, `facility_repair_${runId}.json`); }
export function resolveRepairJournal(value) {
  const name=basename(String(value||''));
  if(!/^facility_repair_[0-9a-f-]{36}\.json$/i.test(name)||name!==String(value||name)&&resolve(value)!==resolve(manifestDirectory,name))
    throw new Error('BOOKING_V3_FACILITY_REPAIR_JOURNAL_PATH_INVALID');
  return resolve(manifestDirectory,name);
}

function journalArgument(argv) {
  const token=argv.find(value=>value.startsWith('--journal='));const index=argv.indexOf('--journal');
  const value=token?.slice(10)||(index>=0?argv[index+1]:null);if(!value)throw new Error('BOOKING_V3_FACILITY_REPAIR_JOURNAL_REQUIRED');
  return resolveRepairJournal(value);
}

function assertRepairJournal(journal,target) {
  const identity=journal?.database_identity||{};
  if(journal?.type!=='BOOKING_V3_EXACT_FACILITY_REPAIR'||journal.tool_version!==FACILITY_REPAIR_TOOL_VERSION
    ||canonical(journal.exact_facility_ids)!==canonical(['1','8'])||identity.host!==target.host||Number(identity.port)!==target.port
    ||identity.database!==target.database||identity.user!==target.user||String(identity.oid)!==target.expectedDatabaseOid
    ||identity.fingerprint!==target.fingerprint||!journal.old_baseline_fingerprint||!journal.projected_baseline_fingerprint)
    throw new Error('BOOKING_V3_FACILITY_REPAIR_JOURNAL_INVALID');
  return journal;
}

export function createRepairJournal({runId,target,report,manifestPath,manifestHash,originalRows,preservation}) {
  return {run_id:runId,type:'BOOKING_V3_EXACT_FACILITY_REPAIR',tool_version:FACILITY_REPAIR_TOOL_VERSION,
    database_identity:{host:target.host,port:target.port,database:target.database,user:target.user,oid:target.expectedDatabaseOid,fingerprint:target.fingerprint},
    exact_facility_ids:['1','8'],original_metadata:originalRows.map(row=>({id:String(row.id),name:row.name,owner_id:String(row.owner_id),status:row.status,
      submitted_at:row.submitted_at,reviewed_by:String(row.reviewed_by),reviewed_at:iso(row.reviewed_at),rejection_reason:row.rejection_reason,
      suspended_at:row.suspended_at,suspension_reason:row.suspension_reason,created_at:iso(row.created_at),updated_at:iso(row.updated_at)})),
    proposed_metadata:EXACT_REPAIR_SCOPE.map(row=>({id:row.id,submitted_at:row.reviewed_at})),reconstruction_policy:RECONSTRUCTION_POLICY,
    old_baseline_fingerprint:report.current_baseline_fingerprint,projected_baseline_fingerprint:report.projected_baseline_fingerprint,
    affected_manifests:[{path:basename(manifestPath),original_sha256:manifestHash,old_baseline_fingerprint:report.manifest_baseline_fingerprint}],
    preservation_snapshot:preservation,status:'PREPARED',failures:[],created_at:new Date().toISOString(),updated_at:new Date().toISOString()};
}

async function writeJournal(path,journal,deps={}) { await (deps.writeJournal||writeRehearsalManifest)(path,journal); }
async function transitionJournal(path,journal,status,error,deps={}) {
  const next={...journal,status,updated_at:new Date().toISOString(),...(error?{failures:[...(journal.failures||[]),{code:safeError(error)}]}:{})};
  await writeJournal(path,next,deps); return next;
}

export async function synchronizeManualManifest({path,expectedHash,oldFingerprint,newFingerprint,runId},deps={}) {
  const read=deps.readFile||readFile,write=deps.writeFile||writeFile,move=deps.rename||rename,setMode=deps.chmod||chmod;
  const original=await read(path,'utf8');
  if(hash(original)!==expectedHash)throw new Error('BOOKING_V3_FACILITY_REPAIR_MANIFEST_CHANGED');
  let parsed;try{parsed=JSON.parse(original);}catch{throw new Error('BOOKING_V3_FACILITY_REPAIR_MANIFEST_JSON_INVALID');}
  if(parsed.baseline_fingerprint!==oldFingerprint)throw new Error('BOOKING_V3_FACILITY_REPAIR_MANIFEST_FINGERPRINT_STALE');
  parsed.baseline_fingerprint=newFingerprint;
  parsed.facility_lifecycle_repair={run_id:runId,tool_version:FACILITY_REPAIR_TOOL_VERSION,reconstruction_policy:RECONSTRUCTION_POLICY,
    old_baseline_fingerprint:oldFingerprint,new_baseline_fingerprint:newFingerprint,synchronized_at:new Date().toISOString()};
  parsed.updated_at=new Date().toISOString();
  const temporary=`${path}.${runId}.tmp`,backup=`${path}.${runId}.bak`;
  await write(temporary,`${JSON.stringify(parsed,null,2)}\n`,{mode:0o600});await setMode(temporary,0o600).catch(()=>{});
  JSON.parse(await read(temporary,'utf8'));
  if(hash(await read(path,'utf8'))!==expectedHash)throw new Error('BOOKING_V3_FACILITY_REPAIR_MANIFEST_CHANGED');
  let backedUp=false;
  try{await move(path,backup);backedUp=true;await move(temporary,path);await setMode(path,0o600).catch(()=>{});}
  catch(error){if(backedUp)await move(backup,path).catch(()=>{});throw error;}
  return {backupPath:backup,manifestHash:hash(await read(path,'utf8'))};
}

export function classifyRecoveryState({journal,databaseFingerprint,manifestFingerprint,rowsRepaired}) {
  const old=journal.old_baseline_fingerprint,next=journal.projected_baseline_fingerprint;
  if(!rowsRepaired&&databaseFingerprint===old&&manifestFingerprint===old)return 'NOT_APPLIED';
  if(rowsRepaired&&databaseFingerprint===next&&manifestFingerprint===old)return 'MANIFEST_SYNC_REQUIRED';
  if(rowsRepaired&&databaseFingerprint===next&&manifestFingerprint===next)return 'POST_VERIFY_REQUIRED';
  if(!rowsRepaired&&databaseFingerprint===old&&manifestFingerprint===next)return 'MANIFEST_ROLLBACK_REQUIRED';
  return 'INCONSISTENT_RECOVERY_REQUIRED';
}

export async function readManifestForRecovery(path,runId,deps={}) {
  const read=deps.readFile||readFile,backup=`${path}.${runId}.bak`,temporary=`${path}.${runId}.tmp`;
  for(const [source,candidate] of [['PRIMARY',path],['BACKUP',backup]]){
    try{const raw=await read(candidate,'utf8');return{source,path:candidate,manifest:JSON.parse(raw),temporary};}
    catch(error){if(error?.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  }
  throw new Error('BOOKING_V3_FACILITY_REPAIR_MANIFEST_RECOVERY_EVIDENCE_MISSING');
}

export async function inspectExactFacilityRepairRecovery(env=process.env,argv=process.argv.slice(2),deps={}) {
  const target=rehearsalTarget(env),path=deps.journalPath||journalArgument(argv);
  const journal=assertRepairJournal(await (deps.readJournal||readRehearsalManifest)(path),target);
  const manifestPath=deps.manifestPath||parseManifestArgument(argv);
  const evidence=deps.readManifest
    ? {source:'PRIMARY',path:manifestPath,manifest:await deps.readManifest(manifestPath)}
    : await readManifestForRecovery(manifestPath,journal.run_id,deps);
  const manifest=assertManualFixtureManifest(evidence.manifest,target);
  const client=new (deps.ClientClass||Client)(rehearsalPgConfig(env));let locked=false;
  try{await client.connect();await acquireCoordinatorLock(client);locked=true;await inspectRehearsalTarget(client,target);
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try{await client.query("SET LOCAL statement_timeout='15s'");await client.query("SET LOCAL lock_timeout='3s'");await assertCoordinatorLock(client);
      const rows=await readFacilityRows(client),nullCount=rows.filter(row=>row.submitted_at===null).length,repairedCount=rows.filter(row=>row.submitted_at!==null&&iso(row.submitted_at)===iso(row.reviewed_at)).length;
      if(!((nullCount===2&&repairedCount===0)||(nullCount===0&&repairedCount===2)))throw new Error('BOOKING_V3_FACILITY_REPAIR_RECOVERY_ROWS_INCONSISTENT');
      const databaseFingerprint=fingerprintBaselineSnapshot(await readBaselineFingerprintSnapshot(client));
      const state=classifyRecoveryState({journal,databaseFingerprint,manifestFingerprint:manifest.baseline_fingerprint,rowsRepaired:repairedCount===2});
      return{runId:journal.run_id,state,databaseFingerprint,manifestFingerprint:manifest.baseline_fingerprint,manifestSource:evidence.source};
    }finally{await client.query('ROLLBACK');}
  }finally{if(locked)await releaseCoordinatorLock(client).catch(()=>{});await client.end().catch(()=>{});}
}

export async function verifyExactFacilityRepairFromJournal(env=process.env,argv=process.argv.slice(2),deps={}) {
  const target=rehearsalTarget(env),path=deps.journalPath||journalArgument(argv);
  const journal=assertRepairJournal(await (deps.readJournal||readRehearsalManifest)(path),target);
  const manifestPath=deps.manifestPath||parseManifestArgument(argv),client=new (deps.ClientClass||Client)(rehearsalPgConfig(env));let locked=false;
  try{await client.connect();await acquireCoordinatorLock(client);locked=true;await inspectRehearsalTarget(client,target);
    return await postVerifyExactFacilityRepair(client,target,manifestPath,{projected_baseline_fingerprint:journal.projected_baseline_fingerprint},journal.preservation_snapshot,deps);
  }finally{if(locked)await releaseCoordinatorLock(client).catch(()=>{});await client.end().catch(()=>{});}
}

export async function planExactFacilityRepair(env=process.env,deps={}) {
  const target=rehearsalTarget(env),manifestPath=deps.manifestPath||parseManifestArgument(deps.argv);
  const raw=await (deps.readFile||readFile)(manifestPath,'utf8');
  const manifest=assertManualFixtureManifest(JSON.parse(raw),target);
  const client=new (deps.ClientClass||Client)(rehearsalPgConfig(env));let locked=false;
  try{await client.connect();await acquireCoordinatorLock(client);locked=true;const identity=await inspectRehearsalTarget(client,target);
    const report=await collectFacilityRepairAudit(client,target,manifest,deps);
    assertExactRepairReport(report);
    return {target,identity,manifestPath,manifest,manifestHash:hash(raw),report};
  }finally{if(locked)await releaseCoordinatorLock(client).catch(()=>{});await client.end().catch(()=>{});}
}

export async function applyExactFacilityRepair(env=process.env,argv=process.argv.slice(2),deps={}) {
  assertRepairApplyAuthorization(env,argv);
  const target=rehearsalTarget(env,{requireApproval:true}),manifestPath=deps.manifestPath||parseManifestArgument(argv);
  const raw=await (deps.readFile||readFile)(manifestPath,'utf8'),manifest=assertManualFixtureManifest(JSON.parse(raw),target);
  const ClientClass=deps.ClientClass||Client,client=new ClientClass(rehearsalPgConfig(env,{requireApproval:true}));
  const runId=deps.runId||randomUUID(),path=deps.journalPath||journalPath(runId);let locked=false,committed=false,journal;
  try{
    await client.connect();await acquireCoordinatorLock(client);locked=true;await inspectRehearsalTarget(client,target);
    const migrations=await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at');assertMigrationSet(migrations.rows,EXPECTED_V3_MIGRATIONS);
    const report=await collectFacilityRepairAudit(client,target,manifest,deps);
    assertExactRepairReport(report);
    const preservation=await readPreservation(client);
    journal=createRepairJournal({runId,target,report,manifestPath,manifestHash:hash(raw),originalRows:report.facilities.filter(row=>['1','8'].includes(String(row.id))),preservation});
    await writeJournal(path,journal,deps);
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    try{
      await assertCoordinatorLock(client);const rows=await readFacilityRows(client,true);assertExactRepairRows(rows);
      assertPreservationUnchanged(preservation,await readPreservation(client));
      await executeExactFacilityUpdates(client);
      assertExactRepairRows(await readFacilityRows(client),{repaired:true});
      const fingerprint=fingerprintBaselineSnapshot(await readBaselineFingerprintSnapshot(client));
      if(fingerprint!==report.projected_baseline_fingerprint)throw new Error('BOOKING_V3_FACILITY_REPAIR_PROJECTED_FINGERPRINT_MISMATCH');
      assertPreservationUnchanged(preservation,await readPreservation(client));await client.query('COMMIT');committed=true;
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    journal=await transitionJournal(path,journal,'DB_COMMITTED',null,deps);
    const sync=await (deps.syncManifest||synchronizeManualManifest)({path:manifestPath,expectedHash:hash(raw),oldFingerprint:report.current_baseline_fingerprint,
      newFingerprint:report.projected_baseline_fingerprint,runId},deps);
    journal={...journal,manifest_backup:basename(sync.backupPath),manifest_new_sha256:sync.manifestHash};
    journal=await transitionJournal(path,journal,'MANIFEST_SYNCHRONIZED',null,deps);
    await (deps.postVerify||postVerifyExactFacilityRepair)(client,target,manifestPath,report,preservation,deps);
    journal=await transitionJournal(path,journal,'VERIFIED',null,deps);return{runId,journalPath:path,status:journal.status};
  }catch(error){
    if(journal){const state=committed?'RECOVERY_REQUIRED':'FAILED_PRE_COMMIT';await transitionJournal(path,journal,state,error,deps).catch(()=>{});}
    throw error;
  }finally{if(locked)await releaseCoordinatorLock(client).catch(()=>{});await client.end().catch(()=>{});}
}

export async function postVerifyExactFacilityRepair(client,target,manifestPath,before,preservation,deps={}) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try{await client.query("SET LOCAL statement_timeout='15s'");await client.query("SET LOCAL lock_timeout='3s'");await assertCoordinatorLock(client);
    const rows=await readFacilityRows(client);assertExactRepairRows(rows,{repaired:true});
    const all=(await client.query(`SELECT f.id::text,f.owner_id::text,f.name,f.address,f.district,f.latitude::text,f.longitude::text,f.phone,f.zalo_contact,
      f.description,f.opening_time::text,f.closing_time::text,f.status,f.submitted_at,f.reviewed_by::text,f.reviewed_at,f.rejection_reason,
      f.suspended_at,f.suspension_reason,f.created_at,f.updated_at,(u.id IS NOT NULL) reviewer_exists,u.role reviewer_role,u.status reviewer_status
      FROM facilities f LEFT JOIN users u ON u.id=f.reviewed_by ORDER BY f.id`)).rows;
    if(all.some(row=>facilityContractViolations(row).length))throw new Error('BOOKING_V3_FACILITY_REPAIR_OTHER_CONTRACT_INVALID');
    const fingerprint=fingerprintBaselineSnapshot(await readBaselineFingerprintSnapshot(client));
    const updated=await (deps.readManifest||readRehearsalManifest)(manifestPath);
    if(fingerprint!==before.projected_baseline_fingerprint||updated.baseline_fingerprint!==fingerprint)throw new Error('BOOKING_V3_FACILITY_REPAIR_POST_FINGERPRINT_MISMATCH');
    assertPreservationUnchanged(preservation,await readPreservation(client));return{fingerprint,rows:ids(rows)};
  }finally{await client.query('ROLLBACK');}
}

async function main(){
  const mode=parseRepairMode();
  try{if(mode==='PLAN'){const value=await planExactFacilityRepair();console.log('BOOKING V3 EXACT FACILITY REPAIR PLAN: PASS');
      console.log(`DATABASE IDENTITY VERIFIED: ${value.identity.database} / OID ${value.identity.databaseOid}`);console.log('EXACT FACILITIES: 1, 8');
      console.log('PROJECTED FINGERPRINT CHANGE: VERIFIED');console.log('DATABASE WRITES: NONE');return;}
    if(mode==='RECOVERY_INSPECT'){const value=await inspectExactFacilityRepairRecovery();console.log('BOOKING V3 EXACT FACILITY REPAIR RECOVERY INSPECTION: PASS');console.log(`RECOVERY STATE: ${value.state}`);console.log('DATABASE WRITES: NONE');return;}
    if(mode==='POST_VERIFY'){await verifyExactFacilityRepairFromJournal();console.log('BOOKING V3 EXACT FACILITY REPAIR POST-VERIFY: PASS');console.log('DATABASE WRITES: NONE');return;}
    const value=await applyExactFacilityRepair();console.log('BOOKING V3 EXACT FACILITY REPAIR: PASS');console.log(`RUN ID: ${value.runId}`);console.log('POST-VERIFICATION: PASS');}
  catch(error){console.error(`BOOKING V3 EXACT FACILITY REPAIR ${mode}: BLOCKED`);console.error(`SAFE ERROR: ${safeError(error)}`);console.error('DATABASE WRITES: NOT CLAIMED');process.exitCode=1;}
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1]))await main();
