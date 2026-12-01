import { Client } from 'pg';
import { basename, dirname, resolve } from 'node:path';
import {
  EXPECTED_V3_MIGRATIONS, assertMigrationSet, inspectRehearsalTarget,
  rehearsalPgConfig, rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import { acquireCoordinatorLock, assertCoordinatorLock, releaseCoordinatorLock } from './run-booking-v3-integration.js';
import { assertManualFixtureManifest, verifyManualFixtureOnClient } from './booking-v3-manual-fixture.js';
import { manifestDirectory, readRehearsalManifest, updateRehearsalManifest } from './booking-v3-rehearsal-manifest.js';
import { verifyMigratedFixtures } from './verify-booking-v3-migrated-fixtures.js';

export const MANUAL_SESSION_CLEANUP_CONFIRMATION = 'I_APPROVE_BOOKING_V3_MANUAL_SESSION_CLEANUP';
const GRAPH_KEYS = Object.freeze(['bookings','booking_slots','court_slot_locks','reconciliation_events','notifications','auth_sessions']);
const exact = values => [...new Set((values || []).map(String))].sort((a,b)=>BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0);
const same = (a,b) => JSON.stringify(exact(a)) === JSON.stringify(exact(b));

export function resolveManualSessionManifest(value) {
  const name=String(value||'');
  if(!/^manual_[0-9a-f-]{36}\.json$/i.test(name)) throw new Error('BOOKING_V3_MANUAL_SESSION_MANIFEST_INVALID');
  return resolve(manifestDirectory,name);
}

export function assertManualSessionManifest(manifest,target) {
  if(manifest?.type!=='BOOKING_V3_MANUAL_SESSION'||!/^manual_[0-9a-f-]{36}$/i.test(manifest.run_id||''))
    throw new Error('BOOKING_V3_MANUAL_SESSION_MANIFEST_INVALID');
  const identity=manifest.database_identity||{};
  if(identity.host!==target.host||Number(identity.port)!==target.port||identity.database!==target.database
    ||identity.user!==target.user||String(identity.oid)!==target.expectedDatabaseOid||identity.fingerprint!==target.fingerprint)
    throw new Error('BOOKING_V3_MANUAL_SESSION_TARGET_MISMATCH');
  if(!Array.isArray(manifest.baseline_booking_ids)||!Array.isArray(manifest.manual_booking_ids)
    ||!Array.isArray(manifest.baseline_auth_session_ids)||!Array.isArray(manifest.manual_auth_session_ids)
    ||!manifest.fixture_contact_before||typeof manifest.fixture_contact_before.phone!=='string')
    throw new Error('BOOKING_V3_MANUAL_SESSION_MANIFEST_INCOMPLETE');
  const fixtureName=basename(String(manifest.fixture_manifest||''));
  if(!/^manual_fixture_[0-9a-f-]{36}\.json$/i.test(fixtureName)
    ||resolve(dirname(manifest.fixture_manifest))!==resolve(manifestDirectory))
    throw new Error('BOOKING_V3_MANUAL_SESSION_FIXTURE_MANIFEST_INVALID');
  manifest.baseline_booking_ids=exact(manifest.baseline_booking_ids);
  manifest.manual_booking_ids=exact(manifest.manual_booking_ids);
  manifest.baseline_auth_session_ids=exact(manifest.baseline_auth_session_ids);
  manifest.manual_auth_session_ids=exact(manifest.manual_auth_session_ids);
  return manifest;
}

export function assertManualSessionCleanupConfig(env) {
  rehearsalTarget(env,{requireApproval:true});
  if(env.BOOKING_V3_MANUAL_SESSION_CLEANUP_CONFIRM!==MANUAL_SESSION_CLEANUP_CONFIRMATION)
    throw new Error('BOOKING_V3_MANUAL_SESSION_CLEANUP_CONFIRMATION_REQUIRED');
  return true;
}

async function assertMigrations(client) {
  const rows=(await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at')).rows;
  assertMigrationSet(rows,EXPECTED_V3_MIGRATIONS);
}

const ids = rows => exact(rows.map(row=>row.id));
async function collectGraph(client,session,fixture,{forUpdate=false}={}) {
  const suffix=forUpdate?' FOR UPDATE':'';
  const query=async(sql,params)=>(await client.query(`${sql}${suffix}`,params)).rows;
  const fixtureUsers=fixture.records.users;
  const fixtureCourts=fixture.records.courts;
  const bookings=await query(`SELECT id::text,customer_id::text,court_id::text,confirmed_by_user_id::text,status,booking_flow_version,booking_flow_variant
    FROM bookings WHERE (customer_id=ANY($1::bigint[]) OR court_id=ANY($2::bigint[])) AND NOT(id=ANY($3::bigint[])) ORDER BY id`,
    [fixtureUsers,fixtureCourts,session.baseline_booking_ids]);
  const bookingIds=ids(bookings);
  const slots=bookingIds.length?await query('SELECT id::text,booking_id::text FROM booking_slots WHERE booking_id=ANY($1::bigint[]) ORDER BY id',[bookingIds]):[];
  const slotIds=ids(slots);
  const locks=slotIds.length?await query("SELECT booking_slot_id::text AS id,court_id::text,start_at::text FROM court_slot_locks WHERE booking_slot_id=ANY($1::bigint[]) ORDER BY booking_slot_id",[slotIds]):[];
  const events=bookingIds.length?await query('SELECT id::text,booking_id::text,actor_user_id::text FROM booking_reconciliation_events WHERE booking_id=ANY($1::bigint[]) ORDER BY id',[bookingIds]):[];
  const notifications=bookingIds.length?await query('SELECT id::text,booking_id::text,recipient_id::text FROM notifications WHERE booking_id=ANY($1::bigint[]) ORDER BY id',[bookingIds]):[];
  const sessions=await query('SELECT id::text,user_id::text FROM auth_sessions WHERE user_id=ANY($1::bigint[]) AND NOT(id=ANY($2::bigint[])) ORDER BY id',[fixtureUsers,session.baseline_auth_session_ids]);
  const proofs=bookingIds.length?await query('SELECT id::text,booking_id::text FROM payment_proofs WHERE booking_id=ANY($1::bigint[]) ORDER BY id',[bookingIds]):[];
  const refunds=bookingIds.length?await query('SELECT id::text,booking_id::text,status FROM refunds WHERE booking_id=ANY($1::bigint[]) ORDER BY id',[bookingIds]):[];
  const reviews=bookingIds.length?await query('SELECT id::text,booking_id::text FROM reviews WHERE booking_id=ANY($1::bigint[]) ORDER BY id',[bookingIds]):[];
  const facility=(await client.query(`SELECT id::text,phone,zalo_contact FROM facilities WHERE id=$1${suffix}`,[fixture.records.facilities[0]])).rows;
  return {bookings,booking_slots:slots,court_slot_locks:locks,reconciliation_events:events,notifications,
    auth_sessions:sessions,payment_proofs:proofs,refunds,reviews,facility};
}

export function assertOwnedManualGraph(session,fixture,graph) {
  const users=new Set(fixture.records.users.map(String));
  const courts=new Set(fixture.records.courts.map(String));
  const bookingIds=new Set(ids(graph.bookings));
  if(!same([...bookingIds],session.manual_booking_ids)) throw new Error('BOOKING_V3_MANUAL_SESSION_BOOKING_IDS_INCOMPLETE');
  if(graph.bookings.some(row=>row.booking_flow_version!==3||row.booking_flow_variant!=='DIRECT_OWNER_CONTACT'
    ||!users.has(row.customer_id)||!courts.has(row.court_id)||(row.confirmed_by_user_id&&!users.has(row.confirmed_by_user_id))))
    throw new Error('BOOKING_V3_MANUAL_SESSION_BOOKING_OWNERSHIP_INVALID');
  if(!same(ids(graph.auth_sessions),session.manual_auth_session_ids)
    ||graph.auth_sessions.some(row=>!users.has(row.user_id))) throw new Error('BOOKING_V3_MANUAL_SESSION_AUTH_IDS_INCOMPLETE');
  if(graph.booking_slots.some(row=>!bookingIds.has(row.booking_id))
    ||graph.reconciliation_events.some(row=>!bookingIds.has(row.booking_id)||!users.has(row.actor_user_id))
    ||graph.notifications.some(row=>!bookingIds.has(row.booking_id)||!users.has(row.recipient_id)))
    throw new Error('BOOKING_V3_MANUAL_SESSION_GRAPH_OWNERSHIP_INVALID');
  if(graph.payment_proofs.length||graph.refunds.length||graph.reviews.length)
    throw new Error('BOOKING_V3_MANUAL_SESSION_FINANCIAL_OR_REVIEW_DEPENDENCY');
  if(graph.facility.length!==1) throw new Error('BOOKING_V3_MANUAL_SESSION_FACILITY_MISSING');
  return Object.freeze(Object.fromEntries(GRAPH_KEYS.map(key=>[key,ids(graph[key])])));
}

async function loadManifests(env,manifestName,deps={}) {
  const target=rehearsalTarget(env);
  const path=deps.manifestPath||resolveManualSessionManifest(manifestName);
  const session=assertManualSessionManifest(await readRehearsalManifest(path),target);
  const fixturePath=deps.fixtureManifestPath||session.fixture_manifest;
  const fixture=assertManualFixtureManifest(await readRehearsalManifest(fixturePath),target);
  return {target,path,session,fixture};
}

export async function inspectManualSession(env=process.env,manifestName,deps={}) {
  const {target,path,session,fixture}=await loadManifests(env,manifestName,deps);
  const client=new (deps.ClientClass||Client)(rehearsalPgConfig(env)); let locked=false;
  try {
    await client.connect(); await inspectRehearsalTarget(client,target); await assertMigrations(client);
    await acquireCoordinatorLock(client); locked=true;
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    let preview;
    try {
      await assertCoordinatorLock(client);
      const graph=await collectGraph(client,session,fixture);
      const recovered={...session,manual_booking_ids:ids(graph.bookings),manual_auth_session_ids:ids(graph.auth_sessions)};
      preview=assertOwnedManualGraph(recovered,fixture,graph);
      await client.query('ROLLBACK');
    }
    catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    await updateRehearsalManifest(path,value=>{value.manual_booking_ids=preview.bookings;value.manual_auth_session_ids=preview.auth_sessions;
      value.cleanup_preview={...preview,inspected_at:new Date().toISOString()};return value;});
    return {runId:session.run_id,preview};
  } finally {if(locked)await releaseCoordinatorLock(client).catch(()=>{});await client.end().catch(()=>{});}
}

async function deleteIds(client,table,column,values) {
  if(!values.length)return;
  const result=await client.query(`DELETE FROM ${table} WHERE ${column}=ANY($1::bigint[]) RETURNING ${column}::text AS id`,[values]);
  if(!same(ids(result.rows),values))throw new Error(`BOOKING_V3_MANUAL_SESSION_DELETE_${table.toUpperCase()}_MISMATCH`);
}

export async function cleanupManualSession(env=process.env,manifestName,deps={}) {
  assertManualSessionCleanupConfig(env);
  const {target,path,session,fixture}=await loadManifests(env,manifestName,deps);
  if(!session.cleanup_preview)throw new Error('BOOKING_V3_MANUAL_SESSION_PREVIEW_REQUIRED');
  const client=new (deps.ClientClass||Client)(rehearsalPgConfig(env,{requireApproval:true}));let locked=false;
  try {
    await client.connect();await inspectRehearsalTarget(client,target);await assertMigrations(client);await acquireCoordinatorLock(client);locked=true;
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    try {
      await assertCoordinatorLock(client);
      const graph=await collectGraph(client,session,fixture,{forUpdate:true});
      const current=assertOwnedManualGraph(session,fixture,graph);
      for(const key of GRAPH_KEYS)if(!same(current[key],session.cleanup_preview[key]))throw new Error('BOOKING_V3_MANUAL_SESSION_PREVIEW_STALE');
      await deleteIds(client,'notifications','id',current.notifications);
      await deleteIds(client,'booking_reconciliation_events','id',current.reconciliation_events);
      await deleteIds(client,'court_slot_locks','booking_slot_id',current.court_slot_locks);
      await deleteIds(client,'booking_slots','id',current.booking_slots);
      await deleteIds(client,'bookings','id',current.bookings);
      await deleteIds(client,'auth_sessions','id',current.auth_sessions);
      const restored=await client.query('UPDATE facilities SET phone=$1,zalo_contact=$2,updated_at=clock_timestamp() WHERE id=$3 RETURNING id::text',
        [session.fixture_contact_before.phone,session.fixture_contact_before.zalo_contact,fixture.records.facilities[0]]);
      if(restored.rowCount!==1)throw new Error('BOOKING_V3_MANUAL_SESSION_CONTACT_RESTORE_FAILED');
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    await (deps.verifyFixture||verifyManualFixtureOnClient)(client,fixture,target);
    await (deps.verifyBaseline||verifyMigratedFixtures)(env,deps.ClientClass||Client);
    await updateRehearsalManifest(path,value=>{value.status.cleanup='PASS';value.cleanup_at=new Date().toISOString();return value;});
    return {runId:session.run_id,manifestPath:path};
  }catch(error){await updateRehearsalManifest(path,value=>{value.status.cleanup='FAIL';value.failures.push({code:String(error?.message||'CLEANUP_FAILED').replace(/[^A-Z0-9_]/gi,'_').slice(0,140)});return value;}).catch(()=>{});throw error;}
  finally{if(locked)await releaseCoordinatorLock(client).catch(()=>{});await client.end().catch(()=>{});}
}
