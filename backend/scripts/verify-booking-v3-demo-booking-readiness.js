import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { assertDemoMigrationSet, demoPgConfig, demoTarget, inspectDemoTarget } from './booking-v3-demo-safety.js';
import { writeDemoManifest } from './booking-v3-demo-manifest.js';

export const BOOKING_READINESS_EXPECTED = Object.freeze({
  database:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d',userId:'3',adminId:'1',
  ownerRequestId:'1',facilityId:'1',facilityMarker:'BOOKING_V3_DEMO_UI_FACILITY',courtId:'1',courtName:'Sân Demo UI 01',
  priceRuleId:'1',policyId:'1',phone:'0900000036',zalo:'0900000036',sourceRunId:'facility_demo_continue_5565a732-277a-4a1a-83e1-ae5c3ea3da3a',
  historicalBookingId:'1',historicalBookingSlotIds:['1','2'],historicalEventIds:['1','2'],historicalNotificationIds:['1','2'],
});
const directory=resolve(fileURLToPath(new URL('.',import.meta.url)));
const sourceDirectory=resolve(directory,'../../frontend/test-results',BOOKING_READINESS_EXPECTED.sourceRunId);
const testResultsDirectory=resolve(directory,'../../frontend/test-results');
export const bookingReadinessArtifactPath=resolve(directory,'../.booking-v3-demo/booking_v3_booking_readiness.json');
const asId=value=>String(value??'');

export function assertBookingReadinessSource(checkpoint,result,expected=BOOKING_READINESS_EXPECTED){
  if(checkpoint?.run_id!==expected.sourceRunId||checkpoint?.phase!=='COMPLETE'
    ||checkpoint?.database_identity?.database!==expected.database||asId(checkpoint?.database_identity?.oid)!==expected.oid
    ||checkpoint?.database_identity?.fingerprint!==expected.fingerprint||asId(checkpoint?.owner_user_id)!==expected.userId
    ||asId(checkpoint?.exact_ids?.facility_id)!==expected.facilityId||asId(checkpoint?.exact_ids?.court_id)!==expected.courtId
    ||Object.values(checkpoint?.operations||{}).some(operation=>operation?.status!=='VERIFIED')
    ||result?.run_id!==expected.sourceRunId||result?.result!=='PASS') throw new Error('BOOKING_V3_DEMO_BOOKING_SOURCE_INVALID');
  return true;
}

export function assertBookingReadinessRows(rows,expected=BOOKING_READINESS_EXPECTED){
  const {user,ownerRequest,ownerProfile,facility,court,priceRule,policy,graph,historicalBooking,historicalSlots,
    historicalLocks,historicalEvents,historicalNotifications,historicalRefunds}=rows;
  if(rows.sessionTimezone!=='UTC') throw new Error('BOOKING_V3_DEMO_BOOKING_TIMEZONE_INVALID');
  if(!user||asId(user.id)!==expected.userId||user.role!=='CUSTOMER'||user.status!=='ACTIVE') throw new Error('BOOKING_V3_DEMO_BOOKING_USER_INVALID');
  if(!ownerProfile||asId(ownerProfile.user_id)!==expected.userId||asId(ownerProfile.approved_request_id)!==expected.ownerRequestId) throw new Error('BOOKING_V3_DEMO_BOOKING_OWNER_PROFILE_INVALID');
  if(!ownerRequest||asId(ownerRequest.id)!==expected.ownerRequestId||asId(ownerRequest.user_id)!==expected.userId
    ||ownerRequest.status!=='APPROVED'||asId(ownerRequest.reviewed_by)!==expected.adminId||!ownerRequest.reviewed_at) throw new Error('BOOKING_V3_DEMO_BOOKING_OWNER_REQUEST_INVALID');
  if(!facility||asId(facility.id)!==expected.facilityId||asId(facility.owner_id)!==expected.userId
    ||facility.name!==expected.facilityMarker||facility.status!=='ACTIVE'||facility.phone!==expected.phone
    ||facility.zalo_contact!==expected.zalo||facility.opening_time!=='06:00'||facility.closing_time!=='22:00'
    ||!facility.description?.includes('DỮ LIỆU MÔ PHỎNG')||!facility.submitted_at||asId(facility.reviewed_by)!==expected.adminId
    ||!facility.reviewed_at||facility.rejection_reason!==null||facility.suspended_at!==null||facility.suspension_reason!==null) throw new Error('BOOKING_V3_DEMO_BOOKING_FACILITY_INVALID');
  if(!court||asId(court.id)!==expected.courtId||asId(court.facility_id)!==expected.facilityId||court.name!==expected.courtName||court.status!=='ACTIVE') throw new Error('BOOKING_V3_DEMO_BOOKING_COURT_INVALID');
  if(!priceRule||asId(priceRule.id)!==expected.priceRuleId||asId(priceRule.facility_id)!==expected.facilityId
    ||priceRule.start_time!=='06:00'||priceRule.end_time!=='22:00'||asId(priceRule.hourly_rate)!=='80000'||Number(rows.priceRuleCount)!==1) throw new Error('BOOKING_V3_DEMO_BOOKING_PRICE_INVALID');
  if(!policy||asId(policy.id)!==expected.policyId||asId(policy.facility_id)!==expected.facilityId
    ||Number(policy.cutoff_hours)!==2||Number(rows.policyCount)!==1) throw new Error('BOOKING_V3_DEMO_BOOKING_POLICY_INVALID');
  if(!historicalBooking||asId(historicalBooking.id)!==expected.historicalBookingId||asId(historicalBooking.customer_id)!==expected.userId
    ||asId(historicalBooking.court_id)!==expected.courtId||historicalBooking.status!=='CANCELLED'
    ||historicalBooking.booking_flow_version!==3||historicalBooking.booking_flow_variant!=='DIRECT_OWNER_CONTACT'
    ||historicalBooking.confirmed_at!==null||historicalBooking.confirmed_by_user_id!==null
    ||historicalBooking.cancelled_by!=='CUSTOMER'||!historicalBooking.cancelled_at) throw new Error('BOOKING_V3_DEMO_HISTORICAL_BOOKING_INVALID');
  if(!Array.isArray(historicalSlots)||historicalSlots.length!==2
    ||historicalSlots.map(row=>asId(row.id)).join(',')!==expected.historicalBookingSlotIds.join(',')
    ||historicalSlots.some(row=>asId(row.booking_id)!==expected.historicalBookingId)) throw new Error('BOOKING_V3_DEMO_HISTORICAL_SLOTS_INVALID');
  if(!Array.isArray(historicalLocks)||historicalLocks.length!==0) throw new Error('BOOKING_V3_DEMO_HISTORICAL_LOCKS_INVALID');
  if(!Array.isArray(historicalEvents)||historicalEvents.length!==2
    ||historicalEvents.map(row=>asId(row.id)).join(',')!==expected.historicalEventIds.join(',')
    ||historicalEvents[0]?.action!=='CUSTOMER_DIRECT_BOOKING_CREATED'
    ||historicalEvents[0]?.previous_status!=='PENDING_CONFIRMATION'||historicalEvents[0]?.next_status!=='PENDING_CONFIRMATION'
    ||historicalEvents[1]?.action!=='CUSTOMER_DIRECT_BOOKING_CANCELLED'
    ||historicalEvents[1]?.previous_status!=='PENDING_CONFIRMATION'||historicalEvents[1]?.next_status!=='CANCELLED') throw new Error('BOOKING_V3_DEMO_HISTORICAL_AUDIT_INVALID');
  if(!Array.isArray(historicalNotifications)||historicalNotifications.length!==2
    ||historicalNotifications.map(row=>asId(row.id)).join(',')!==expected.historicalNotificationIds.join(',')
    ||historicalNotifications[0]?.event_type!=='BOOKING_DIRECT_CREATED'
    ||historicalNotifications[1]?.event_type!=='BOOKING_DIRECT_CUSTOMER_CANCELLED') throw new Error('BOOKING_V3_DEMO_HISTORICAL_NOTIFICATIONS_INVALID');
  if(!Array.isArray(historicalRefunds)||historicalRefunds.length!==0) throw new Error('BOOKING_V3_DEMO_HISTORICAL_REFUND_INVALID');
  if(!graph||Number(graph.bookings)!==1||Number(graph.booking_slots)!==2||Number(graph.court_slot_locks)!==0
    ||Number(graph.reconciliation_events)!==2||Number(graph.notifications)!==2||Number(graph.refunds)!==0
    ||Number(graph.pending_for_user)!==0||Number(graph.create_request_ids)!==1) throw new Error('BOOKING_V3_DEMO_BOOKING_GRAPH_UNEXPECTED');
  return true;
}

export async function readBookingReadinessSource(deps={}){
  const read=deps.readFile||readFile,dir=deps.sourceDirectory||sourceDirectory;
  const checkpoint=JSON.parse(await read(resolve(dir,'checkpoint.json'),'utf8'));
  const result=JSON.parse(await read(resolve(dir,'result.json'),'utf8'));
  assertBookingReadinessSource(checkpoint,result);return{checkpoint,result};
}

export function assertNoUnreconciledBookingArtifacts(artifacts){
  for(const artifact of artifacts){
    const unknownOperations=Object.entries(artifact?.checkpoint?.operations||{})
      .filter(([,operation])=>operation?.status==='RESULT_UNKNOWN').map(([name])=>name);
    if(unknownOperations.length===0) continue;
    const reconciliation=artifact?.reconciliation,checkpoint=artifact?.checkpoint;
    const statusAccepted=reconciliation?.reconciliation_status==='NOT_APPLIED_VERIFIED'
      ||reconciliation?.reconciliation_status==='APPLIED_VERIFIED';
    const identityBound=reconciliation?.database_identity?.database===checkpoint?.database_identity?.database
      &&asId(reconciliation?.database_identity?.oid)===asId(checkpoint?.database_identity?.oid)
      &&reconciliation?.database_identity?.fingerprint===checkpoint?.database_identity?.fingerprint;
    if(unknownOperations.length!==1||unknownOperations[0]!=='booking_create'||!statusAccepted
      ||reconciliation?.run_id!==checkpoint?.run_id||reconciliation?.operation!=='booking_create'
      ||reconciliation?.original_checkpoint_status!=='RESULT_UNKNOWN'||reconciliation?.original_checkpoint_preserved!==true
      ||!identityBound||reconciliation?.transaction!=='REPEATABLE READ READ ONLY / ROLLBACK'
      ||reconciliation?.database_writes!=='NONE') throw new Error('BOOKING_V3_DEMO_UNRECONCILED_MUTATION');
  }
  return true;
}

export async function readBookingMutationArtifacts(deps={}){
  if(deps.bookingArtifacts){assertNoUnreconciledBookingArtifacts(deps.bookingArtifacts);return deps.bookingArtifacts;}
  const list=deps.readdir||readdir,read=deps.artifactReadFile||readFile,root=deps.testResultsDirectory||testResultsDirectory;
  let entries;try{entries=await list(root,{withFileTypes:true});}catch(error){if(error?.code==='ENOENT')return[];throw error;}
  const artifacts=[];
  for(const entry of entries){if(!entry.isDirectory()||!entry.name.startsWith('booking_v3_demo_'))continue;
    let checkpoint;try{checkpoint=JSON.parse(await read(resolve(root,entry.name,'checkpoint.json'),'utf8'));}catch(error){if(error?.code==='ENOENT')continue;throw error;}
    let reconciliation=null;try{reconciliation=JSON.parse(await read(resolve(root,entry.name,'reconciliation.json'),'utf8'));}catch(error){if(error?.code!=='ENOENT')throw error;}
    artifacts.push({run_id:entry.name,checkpoint,reconciliation});
  }
  assertNoUnreconciledBookingArtifacts(artifacts);return artifacts;
}

export async function collectBookingReadinessRows(client,expected=BOOKING_READINESS_EXPECTED){
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try{
    await client.query("SET LOCAL statement_timeout = '12s'");await client.query("SET LOCAL lock_timeout = '3s'");
    const migrations=(await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at')).rows;assertDemoMigrationSet(migrations);
    const one=async(sql,params)=>(await client.query(sql,params)).rows[0]||null;
    const sessionTimezone=(await one("SELECT current_setting('TimeZone') AS session_timezone"))?.session_timezone;
    const user=await one('SELECT id::text,role,status FROM public.users WHERE id=$1',[expected.userId]);
    const ownerRequest=await one('SELECT id::text,user_id::text,status,reviewed_by::text,reviewed_at FROM public.owner_requests WHERE id=$1',[expected.ownerRequestId]);
    const ownerProfile=await one('SELECT user_id::text,approved_request_id::text FROM public.owner_profiles WHERE user_id=$1',[expected.userId]);
    const facility=await one(`SELECT id::text,owner_id::text,name,status,phone,zalo_contact,description,
      to_char(opening_time,'HH24:MI') AS opening_time,to_char(closing_time,'HH24:MI') AS closing_time,
      submitted_at,reviewed_by::text,reviewed_at,rejection_reason,suspended_at,suspension_reason
      FROM public.facilities WHERE id=$1`,[expected.facilityId]);
    const court=await one('SELECT id::text,facility_id::text,name,status FROM public.courts WHERE id=$1',[expected.courtId]);
    const priceRule=await one(`SELECT id::text,facility_id::text,to_char(start_time,'HH24:MI') AS start_time,
      to_char(end_time,'HH24:MI') AS end_time,hourly_rate::text FROM public.price_rules WHERE id=$1`,[expected.priceRuleId]);
    const policy=await one('SELECT id::text,facility_id::text,cutoff_hours FROM public.cancellation_policies WHERE id=$1',[expected.policyId]);
    const priceRuleCount=(await one('SELECT count(*)::int AS count FROM public.price_rules WHERE facility_id=$1',[expected.facilityId]))?.count;
    const policyCount=(await one('SELECT count(*)::int AS count FROM public.cancellation_policies WHERE facility_id=$1',[expected.facilityId]))?.count;
    const graph=await one(`SELECT (SELECT count(*)::int FROM public.bookings) AS bookings,
      (SELECT count(*)::int FROM public.booking_slots) AS booking_slots,
      (SELECT count(*)::int FROM public.court_slot_locks) AS court_slot_locks,
      (SELECT count(*)::int FROM public.booking_reconciliation_events) AS reconciliation_events,
      (SELECT count(*)::int FROM public.notifications WHERE booking_id IS NOT NULL) AS notifications,
      (SELECT count(*)::int FROM public.refunds) AS refunds,
      (SELECT count(*)::int FROM public.bookings WHERE customer_id=$1 AND booking_flow_version=3
        AND booking_flow_variant='DIRECT_OWNER_CONTACT' AND status='PENDING_CONFIRMATION') AS pending_for_user,
      (SELECT count(*)::int FROM public.bookings WHERE create_request_id IS NOT NULL) AS create_request_ids`,[expected.userId]);
    const historicalBooking=await one(`SELECT id::text,customer_id::text,court_id::text,status,booking_flow_version,booking_flow_variant,
      confirmed_at,confirmed_by_user_id::text,cancelled_at,cancelled_by FROM public.bookings WHERE id=$1`,[expected.historicalBookingId]);
    const historicalSlots=(await client.query('SELECT id::text,booking_id::text,start_at,end_at FROM public.booking_slots WHERE booking_id=$1 ORDER BY id',[expected.historicalBookingId])).rows;
    const historicalLocks=(await client.query(`SELECT l.court_id::text,l.booking_slot_id::text,l.start_at FROM public.court_slot_locks l
      JOIN public.booking_slots s ON s.id=l.booking_slot_id WHERE s.booking_id=$1 ORDER BY l.start_at`,[expected.historicalBookingId])).rows;
    const historicalEvents=(await client.query(`SELECT id::text,booking_id::text,actor_user_id::text,action,previous_status,next_status
      FROM public.booking_reconciliation_events WHERE booking_id=$1 ORDER BY id`,[expected.historicalBookingId])).rows;
    const historicalNotifications=(await client.query(`SELECT id::text,booking_id::text,recipient_id::text,event_type,event_key
      FROM public.notifications WHERE booking_id=$1 ORDER BY id`,[expected.historicalBookingId])).rows;
    const historicalRefunds=(await client.query('SELECT id::text,booking_id::text,status FROM public.refunds WHERE booking_id=$1 ORDER BY id',[expected.historicalBookingId])).rows;
    const rows={sessionTimezone,user,ownerRequest,ownerProfile,facility,court,priceRule,policy,priceRuleCount,policyCount,graph,historicalBooking,
      historicalSlots,historicalLocks,historicalEvents,historicalNotifications,historicalRefunds};assertBookingReadinessRows(rows,expected);
    return{rows,migrationCount:migrations.length};
  }finally{await client.query('ROLLBACK');}
}

export function bookingReadinessEvidence(identity,rows,verifiedAt=new Date().toISOString(),expected=BOOKING_READINESS_EXPECTED){
  return{verification_status:'PASS',verified_at:verifiedAt,database_identity:{database:identity.database,database_user:identity.user,
    oid:identity.databaseOid,fingerprint:identity.fingerprint},source_run_id:expected.sourceRunId,
    resources:{user:{id:rows.user.id,role:rows.user.role,status:rows.user.status,owner_capability:true,admin_capability:false},
      owner_request:{id:rows.ownerRequest.id,status:rows.ownerRequest.status},facility:{id:rows.facility.id,owner_id:rows.facility.owner_id,name:rows.facility.name,status:rows.facility.status},
      court:{id:rows.court.id,facility_id:rows.court.facility_id,name:rows.court.name,status:rows.court.status},
      price_rule:{id:rows.priceRule.id,start_time:rows.priceRule.start_time,end_time:rows.priceRule.end_time,hourly_rate:rows.priceRule.hourly_rate},
      cancellation_policy:{id:rows.policy.id,cutoff_hours:Number(rows.policy.cutoff_hours)},contact:{demo_only:true,direct_owner_contact_ready:true}},
    runtime:{session_timezone:rows.sessionTimezone},historical_baseline:{booking:{id:rows.historicalBooking.id,status:rows.historicalBooking.status,customer_id:rows.historicalBooking.customer_id,
      court_id:rows.historicalBooking.court_id},booking_slot_ids:rows.historicalSlots.map(row=>row.id),active_locks:rows.historicalLocks.length,
      reconciliation_event_ids:rows.historicalEvents.map(row=>row.id),notification_ids:rows.historicalNotifications.map(row=>row.id),refunds:rows.historicalRefunds.length},
    booking_graph:{...rows.graph},unreconciled_mutations:0,transaction:'REPEATABLE READ READ ONLY / ROLLBACK'};
}

export async function verifyBookingReadiness(env=process.env,deps={}){
  const target=demoTarget(env);if(target.database!==BOOKING_READINESS_EXPECTED.database||target.expectedDatabaseOid!==BOOKING_READINESS_EXPECTED.oid||target.fingerprint!==BOOKING_READINESS_EXPECTED.fingerprint) throw new Error('BOOKING_V3_DEMO_BOOKING_PIN_MISMATCH');
  await readBookingReadinessSource(deps);await readBookingMutationArtifacts(deps);const ClientClass=deps.ClientClass||Client,client=new ClientClass(demoPgConfig(env));
  try{await client.connect();const identity=await inspectDemoTarget(client,target);const result=await collectBookingReadinessRows(client);const evidence=bookingReadinessEvidence(identity,result.rows,deps.now?.()||new Date().toISOString());
    await (deps.writeEvidence||writeDemoManifest)(deps.artifactPath||bookingReadinessArtifactPath,evidence);return{identity,...result,evidence};
  }finally{await client.end().catch(()=>{});}
}

const safeError=error=>String(error?.message||'BOOKING_V3_DEMO_BOOKING_VERIFY_FAILED').replace(/[^A-Z0-9_]/gi,'_').slice(0,140);
async function main(){try{const result=await verifyBookingReadiness();console.log('BOOKING V3 DEMO BOOKING READINESS: PASS');console.log(`DATABASE IDENTITY VERIFIED: ${result.identity.database} / OID ${result.identity.databaseOid}`);console.log('USER #3: CUSTOMER + OWNER / NOT ADMIN');console.log('FACILITY #1 / COURT #1 / PRICE RULE #1 / POLICY #1: VERIFIED');console.log('HISTORICAL BASELINE: BOOKING #1 CANCELLED / 2 SLOTS / 0 LOCKS / NO REFUND');console.log('PENDING FOR USER #3: 0');console.log(`MIGRATIONS: ${result.migrationCount}/7`);console.log('UNRECONCILED MUTATIONS: NONE');console.log('DATABASE WRITES: NONE');console.log(`READINESS ARTIFACT: ${bookingReadinessArtifactPath}`);}catch(error){console.error('BOOKING V3 DEMO BOOKING READINESS: BLOCKED');console.error(`SAFE ERROR: ${safeError(error)}`);console.error('DATABASE WRITES: NONE');process.exitCode=1;}}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
