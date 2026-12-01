export const OWNER_CONFIRM_ONLY_TARGET = Object.freeze({
  database:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d',userId:'3',
  bookingId:'2',courtId:'1',createRequestId:'f5e125c2-07ba-497e-a0ef-f86f556ef88f',
  startAt:'2026-11-05T23:00:00.000Z',endAt:'2026-11-06T00:00:00.000Z',
  sourceRunId:'booking_v3_demo_cc0bb34f-08fa-4e72-b5cb-86617a10ec92',
  slotIds:Object.freeze(['3','4']),lockKeys:Object.freeze(['1:2026-11-05T23:00:00.000Z','1:2026-11-05T23:30:00.000Z']),
  eventIds:Object.freeze(['1','2','3']),notificationIds:Object.freeze(['1','2','3']),
});
export const OWNER_CONFIRM_ONLY_CONFIRMATION='CONFIRM_EXACT_BOOKING_2_SIMULATED_DEPOSIT_VIA_UI';
export const OWNER_CONFIRM_ONLY_APPROVAL='I_APPROVE_ONE_BOOKING_2_OWNER_CONFIRM_ONLY_RUN';
export const SIMULATED_DEPOSIT_DECLARATION='I_DECLARE_BOOKING_2_DEPOSIT_IS_SIMULATED_FOR_DEMO';
const id=value=>String(value??'');
const all=(manifest,collection)=>[...(manifest?.baseline_records?.[collection]||[]),...(manifest?.created_records?.[collection]||[])].map(id);
const exact=(actual,expected)=>[...actual].sort().join(',')===[...expected].map(id).sort().join(',');
const canonicalLockKey=value=>{
  const match=/^(\d+):(.+)$/.exec(id(value));
  const instant=match?Date.parse(match[2]):NaN;
  return match&&Number.isFinite(instant)?`${match[1]}:${new Date(instant).toISOString()}`:'INVALID_LOCK_KEY';
};

export function assertOwnerConfirmOnlyApproval(env) {
  if(env?.BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_CONFIRMATION!==OWNER_CONFIRM_ONLY_CONFIRMATION
    || env?.BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_APPROVAL!==OWNER_CONFIRM_ONLY_APPROVAL
    || env?.BOOKING_V3_DEMO_SIMULATED_DEPOSIT_DECLARATION!==SIMULATED_DEPOSIT_DECLARATION) {
    throw new Error('BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_APPROVAL_MISSING');
  }
  return true;
}

export function assertBooking2Reconciliation(checkpoint,evidence,expected=OWNER_CONFIRM_ONLY_TARGET,{now=Date.now(),maxAgeMs=300_000}={}) {
  const verifiedAt=Date.parse(evidence?.verified_at);
  if(checkpoint?.run_id!==expected.sourceRunId || checkpoint?.operations?.booking_create?.status!=='RESULT_UNKNOWN'
    || checkpoint?.operations?.owner_confirm?.status!=='NOT_STARTED' || checkpoint?.create_request_id!==expected.createRequestId
    || evidence?.run_id!==expected.sourceRunId || evidence?.operation!=='booking_create'
    || evidence?.reconciliation_status!=='APPLIED_VERIFIED' || evidence?.original_checkpoint_status!=='RESULT_UNKNOWN'
    || evidence?.original_checkpoint_preserved!==true || evidence?.database_identity?.database!==expected.database
    || id(evidence?.database_identity?.oid)!==expected.oid || evidence?.database_identity?.fingerprint!==expected.fingerprint
    || id(evidence?.booking?.id)!==expected.bookingId || evidence?.booking?.status!=='PENDING_CONFIRMATION'
    || evidence?.booking?.owner_confirmed!==false || evidence?.request?.create_request_id!==expected.createRequestId
    || id(evidence?.request?.customer_id)!==expected.userId || id(evidence?.request?.court_id)!==expected.courtId
    || evidence?.request?.start_at!==expected.startAt || evidence?.request?.end_at!==expected.endAt
    || !exact(evidence?.exact_ids?.booking_slot_ids||[],expected.slotIds)
    || !exact(evidence?.exact_ids?.court_slot_locks||[],expected.lockKeys)
    || !exact(evidence?.exact_ids?.reconciliation_event_ids||[],['3'])
    || !exact(evidence?.exact_ids?.notification_ids||[],['3'])
    || evidence?.historical_baseline?.booking_id!=='1' || evidence?.historical_baseline?.status!=='CANCELLED'
    || evidence?.historical_baseline?.active_locks!==0 || evidence?.historical_baseline?.refunds!==0
    || evidence?.database_writes!=='NONE' || !Number.isFinite(verifiedAt) || now<verifiedAt || now-verifiedAt>maxAgeMs) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_RECONCILIATION_INVALID');
  }
  return true;
}

export function assertOwnerActor(session,profile,expected=OWNER_CONFIRM_ONLY_TARGET) {
  const user=session?.data?.user,capabilities=user?.capabilities||[];
  if(id(user?.id)!==expected.userId || id(profile?.data?.id)!==expected.userId
    || !capabilities.includes('CUSTOMER') || !capabilities.includes('OWNER') || capabilities.includes('ADMIN')) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_OWNER_INVALID');
  }
  return true;
}

export function assertPendingOwnerDetail(envelope,expected=OWNER_CONFIRM_ONLY_TARGET) {
  const row=envelope?.data;
  if(id(row?.id)!==expected.bookingId || row?.create_request_id!==expected.createRequestId
    || row?.status!=='PENDING_CONFIRMATION' || row?.booking_flow_version!==3
    || row?.booking_flow_variant!=='DIRECT_OWNER_CONTACT' || id(row?.court?.id??row?.court_id)!==expected.courtId
    || row?.start_at!==expected.startAt || row?.end_at!==expected.endAt || id(row?.total_amount)!=='80000'
    || id(row?.deposit_amount)!=='24000' || id(row?.remaining_amount)!=='56000'
    || row?.confirmed_at!==null || row?.confirmed_by_user_id!==null) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_PENDING_DETAIL_INVALID');
  }
  return true;
}

function recordsForBooking2(manifest,collection,expectedValues,bookingLocation) {
  const records=manifest?.[bookingLocation==='CREATED'?'created_records':'baseline_records']?.[collection]||[];
  return exact(records.filter(value=>expectedValues.includes(id(value))),expectedValues);
}
export function assertPendingManifest(manifest,expected=OWNER_CONFIRM_ONLY_TARGET,{now=Date.now(),heartbeatMaxAgeMs=30_000}={}) {
  const identity=manifest?.database_identity,updated=Date.parse(manifest?.updated_at);
  if(identity?.database!==expected.database || id(identity?.oid)!==expected.oid || identity?.fingerprint!==expected.fingerprint
    || manifest?.status?.preflight!=='PASS' || manifest?.status?.lock!=='PASS' || manifest?.status?.runtime!=='RUNNING'
    || (manifest?.failures?.length||0)!==0 || !Number.isFinite(updated) || now<updated || now-updated>heartbeatMaxAgeMs) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_MANIFEST_INVALID');
  }
  const baselineBookings=(manifest?.baseline_records?.bookings||[]).map(id),createdBookings=(manifest?.created_records?.bookings||[]).map(id);
  const bookingLocation=createdBookings.includes(expected.bookingId)?'CREATED':baselineBookings.includes(expected.bookingId)?'BASELINE':'MISSING';
  if(bookingLocation==='MISSING' || (baselineBookings.includes(expected.bookingId)&&createdBookings.includes(expected.bookingId))
    || !exact(all(manifest,'bookings'),['1','2']) || !exact(all(manifest,'booking_slots'),['1','2','3','4'])
    || !recordsForBooking2(manifest,'booking_slots',expected.slotIds,bookingLocation)
    || !exact((manifest?.[bookingLocation==='CREATED'?'created_records':'baseline_records']?.court_slot_locks||[]).map(canonicalLockKey),expected.lockKeys)
    || !exact(all(manifest,'booking_reconciliation_events'),expected.eventIds)
    || !exact(all(manifest,'notifications'),expected.notificationIds)) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_PENDING_GRAPH_INVALID');
  }
  return {updatedAt:updated,bookingLocation};
}

export function assertConfirmedManifest(before,after,expected=OWNER_CONFIRM_ONLY_TARGET) {
  assertPendingManifest(before,expected,{now:Date.parse(before.updated_at)+1});
  const state=assertPendingManifest(after,{...expected,eventIds:['1','2','3','4'],notificationIds:['1','2','3','4']},{now:Date.parse(after.updated_at)+1});
  if(Date.parse(after.updated_at)<=Date.parse(before.updated_at)) throw new Error('BOOKING_V3_DEMO_BOOKING2_HEARTBEAT_NOT_ADVANCED');
  const eventDelta=all(after,'booking_reconciliation_events').filter(value=>!all(before,'booking_reconciliation_events').includes(value));
  const notificationDelta=all(after,'notifications').filter(value=>!all(before,'notifications').includes(value));
  if(!exact(eventDelta,['4']) || !exact(notificationDelta,['4'])) throw new Error('BOOKING_V3_DEMO_BOOKING2_CONFIRM_DELTA_INVALID');
  return state;
}

export async function waitForManifest(read,{validate,afterUpdatedAt=0,timeoutMs=12_000,pollMs=250}={}) {
  const deadline=Date.now()+timeoutMs;let lastError;
  while(Date.now()<=deadline){
    const manifest=await read();
    try { if(Date.parse(manifest?.updated_at)>afterUpdatedAt){validate(manifest);return manifest;} } catch(error){lastError=error;}
    await new Promise(resolve=>setTimeout(resolve,pollMs));
  }
  throw new Error(lastError?.message==='BOOKING_V3_DEMO_BOOKING2_CONFIRM_DELTA_INVALID'
    ? lastError.message:'BOOKING_V3_DEMO_BOOKING2_MANIFEST_WAIT_TIMEOUT');
}

export function assertConfirmResponse(envelope,expected=OWNER_CONFIRM_ONLY_TARGET) {
  const row=envelope?.data?.booking||envelope?.data;
  if(id(row?.id)!==expected.bookingId || row?.status!=='CONFIRMED' || !row?.confirmed_at
    || id(row?.confirmed_by_user_id)!==expected.userId) throw new Error('BOOKING_V3_DEMO_BOOKING2_CONFIRM_RESPONSE_INVALID');
  return true;
}

export function assertConfirmedOwnerDetail(envelope,expected=OWNER_CONFIRM_ONLY_TARGET) {
  const row=envelope?.data;
  if(id(row?.id)!==expected.bookingId || row?.create_request_id!==expected.createRequestId || row?.status!=='CONFIRMED'
    || row?.booking_flow_version!==3 || row?.booking_flow_variant!=='DIRECT_OWNER_CONTACT'
    || id(row?.court?.id??row?.court_id)!==expected.courtId || row?.start_at!==expected.startAt || row?.end_at!==expected.endAt
    || !row?.confirmed_at || id(row?.confirmed_by_user_id)!==expected.userId) {
    throw new Error('BOOKING_V3_DEMO_BOOKING2_CONFIRMED_DETAIL_INVALID');
  }
  return true;
}
