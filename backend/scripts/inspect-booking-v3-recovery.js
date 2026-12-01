import { Client } from 'pg';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readRehearsalManifest } from './booking-v3-rehearsal-manifest.js';
import { inspectRehearsalTarget, rehearsalPgConfig, rehearsalTarget } from './booking-v3-rehearsal-safety.js';
import { acquireCoordinatorLock, releaseCoordinatorLock } from './run-booking-v3-integration.js';

const ids=(manifest,table)=>(manifest.records?.[table]||[]).map(String).filter(value=>/^\d+$/.test(value));
export function assertRecoveryManifest(manifest,target){
  const runId=manifest?.run_id||'';
  const allowedPrefixes=new Set([`TEST_V3_${runId}`,`TEST_V3_DIRECT_${runId}`]);
  if(!/^v3_[0-9a-f-]{36}$/.test(runId)||!allowedPrefixes.has(manifest.fixture_prefix)) throw new Error('BOOKING_V3_RECOVERY_MANIFEST_INVALID');
  const value=manifest.database_identity||{};
  if(value.host!==target.host||Number(value.port)!==target.port||value.database!==target.database||value.user!==target.user||String(value.oid)!==target.expectedDatabaseOid||value.fingerprint!==target.fingerprint) throw new Error('BOOKING_V3_RECOVERY_TARGET_MISMATCH');
  for(const table of ['User','Facility','Court']) if(!ids(manifest,table).length) throw new Error('BOOKING_V3_RECOVERY_ROOT_IDS_MISSING');
  return true;
}
export function assertRecoveryScope(manifest,scope){
  const users=new Set(ids(manifest,'User')),facilities=new Set(ids(manifest,'Facility')),courts=new Set(ids(manifest,'Court'));
  if(scope.users.length!==users.size||scope.users.some(row=>!users.has(String(row.id))||!String(row.full_name).startsWith(manifest.fixture_prefix))) throw new Error('BOOKING_V3_RECOVERY_USER_SCOPE_MISMATCH');
  if(scope.facilities.length!==facilities.size||scope.facilities.some(row=>!facilities.has(String(row.id))||row.name!==manifest.fixture_prefix||!users.has(String(row.owner_id)))) throw new Error('BOOKING_V3_RECOVERY_FACILITY_SCOPE_MISMATCH');
  if(scope.courts.length!==courts.size||scope.courts.some(row=>!courts.has(String(row.id))||!String(row.name).startsWith(`${manifest.fixture_prefix}_`)||!facilities.has(String(row.facility_id)))) throw new Error('BOOKING_V3_RECOVERY_COURT_SCOPE_MISMATCH');
  if(scope.bookings.some(row=>!users.has(String(row.customer_id))||!courts.has(String(row.court_id)))) throw new Error('BOOKING_V3_RECOVERY_BOOKING_SCOPE_MISMATCH');
  return true;
}
async function collect(client,manifest){
  const userIds=ids(manifest,'User'),facilityIds=ids(manifest,'Facility'),courtIds=ids(manifest,'Court');
  const users=(await client.query('SELECT id::text,full_name FROM users WHERE id=ANY($1::bigint[])',[userIds])).rows;
  const facilities=(await client.query('SELECT id::text,name,owner_id::text FROM facilities WHERE id=ANY($1::bigint[])',[facilityIds])).rows;
  const courts=(await client.query('SELECT id::text,name,facility_id::text FROM courts WHERE id=ANY($1::bigint[])',[courtIds])).rows;
  const bookings=(await client.query('SELECT id::text,customer_id::text,court_id::text FROM bookings WHERE customer_id=ANY($1::bigint[]) OR court_id=ANY($2::bigint[])',[userIds,courtIds])).rows;
  const bankAccounts=(await client.query('SELECT id::text,facility_id::text FROM bank_accounts WHERE facility_id=ANY($1::bigint[])',[facilityIds])).rows;
  return {users,facilities,courts,bookings,bankAccounts};
}
export async function inspectRecovery(env=process.env,args=process.argv.slice(2),ClientClass=Client){
  const index=args.indexOf('--manifest');if(index<0||!args[index+1])throw new Error('BOOKING_V3_RECOVERY_MANIFEST_REQUIRED');
  const target=rehearsalTarget(env);const manifest=await readRehearsalManifest(resolve(args[index+1]));assertRecoveryManifest(manifest,target);
  const client=new ClientClass(rehearsalPgConfig(env));let locked=false;try{await client.connect();await inspectRehearsalTarget(client,target);await acquireCoordinatorLock(client);locked=true;await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');try{const scope=await collect(client,manifest);assertRecoveryScope(manifest,scope);return {run_id:manifest.run_id,pending_operations:manifest.pending_operations||[],counts:Object.fromEntries(Object.entries(scope).map(([key,value])=>[key,value.length])),manifest_complete:(manifest.pending_operations||[]).length===0};}finally{await client.query('ROLLBACK');}}finally{if(locked)await releaseCoordinatorLock(client).catch(()=>{});await client.end().catch(()=>{});}
}
async function main(){try{const report=await inspectRecovery();console.log('BOOKING V3 RECOVERY INSPECTION: PASS');console.log(`RUN ID: ${report.run_id}`);for(const [key,value]of Object.entries(report.counts))console.log(`${key.toUpperCase()}: ${value}`);console.log(`PENDING OPERATIONS: ${report.pending_operations.length}`);console.log(`MANIFEST COMPLETE: ${report.manifest_complete?'YES':'NO'}`);console.log('DATABASE WRITES: NONE');}catch(error){console.error('BOOKING V3 RECOVERY INSPECTION: BLOCKED');console.error(`SAFE ERROR: ${String(error?.message||'RECOVERY_INSPECTION_FAILED').replace(/[^A-Z0-9_]/gi,'_').slice(0,140)}`);console.error('DATABASE WRITES: NONE');process.exitCode=1;}}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
