export const BOOKING1_CANCEL_CONFIRMATION = 'CANCEL_EXACT_DIRECT_BOOKING_1_VIA_UI';
export const BOOKING1_CANCEL_TARGET = Object.freeze({ database:'booking_v3_demo', oid:'17552', fingerprint:'692edee3a38679452446790d', userId:'3', bookingId:'1', courtId:'1' });
const id = value => String(value ?? '');

export function assertBooking1CancelConfirmation(value) {
  if (value !== BOOKING1_CANCEL_CONFIRMATION) throw new Error('BOOKING_V3_DEMO_BOOKING1_CANCEL_CONFIRMATION_MISSING');
  return true;
}

export function assertTransferDeclaration(value) {
  if (!['NOT_TRANSFERRED','TRANSFERRED_UNCONFIRMED'].includes(value)) throw new Error('BOOKING_V3_DEMO_DEPOSIT_TRANSFER_DECLARATION_REQUIRED');
  return value;
}

export function assertCancellationReadiness(evidence, now = Date.now(), maxAgeMs = 300_000, expected = BOOKING1_CANCEL_TARGET) {
  const verifiedAt = Date.parse(evidence?.verified_at);
  if (evidence?.verification_status !== 'PASS' || evidence?.database_identity?.database !== expected.database
    || id(evidence?.database_identity?.oid) !== expected.oid || evidence?.database_identity?.fingerprint !== expected.fingerprint
    || id(evidence?.booking?.id) !== expected.bookingId || id(evidence?.booking?.customer_id) !== expected.userId
    || id(evidence?.booking?.court_id) !== expected.courtId || evidence?.booking?.status !== 'PENDING_CONFIRMATION'
    || evidence?.booking?.owner_confirmed !== false || evidence?.runtime?.session_timezone !== 'UTC'
    || evidence?.cancellation_contract?.deposit_transfer_status !== 'REQUIRED_USER_DECLARATION'
    || evidence?.cancellation_contract?.default_or_inference_forbidden !== true
    || !Number.isFinite(verifiedAt) || now < verifiedAt || now - verifiedAt > maxAgeMs) {
    throw new Error('BOOKING_V3_DEMO_BOOKING1_CANCELLATION_READINESS_INVALID');
  }
  return true;
}

export function assertCancellationManifest(manifest, now = Date.now(), expected = BOOKING1_CANCEL_TARGET) {
  const identity=manifest?.database_identity;
  const updatedAt=Date.parse(manifest?.updated_at);
  const created=manifest?.created_records?.bookings?.map(id).includes(expected.bookingId)===true;
  const baseline=manifest?.baseline_records?.bookings?.map(id).includes(expected.bookingId)===true;
  if(identity?.database!==expected.database||id(identity?.oid)!==expected.oid||identity?.fingerprint!==expected.fingerprint
    ||manifest?.status?.preflight!=='PASS'||manifest?.status?.lock!=='PASS'||manifest?.status?.runtime!=='RUNNING'
    ||manifest?.failures?.length||!Number.isFinite(updatedAt)||now<updatedAt||now-updatedAt>30_000||created===baseline) {
    throw new Error('BOOKING_V3_DEMO_BOOKING1_ACTIVE_MANIFEST_INVALID');
  }
  return true;
}

export function assertPendingDirectBooking(envelope, expected = BOOKING1_CANCEL_TARGET) {
  const row = envelope?.data;
  if (id(row?.id) !== expected.bookingId || id(row?.court?.id ?? row?.court_id) !== expected.courtId
    || row?.status !== 'PENDING_CONFIRMATION' || row?.booking_flow_version !== 3
    || row?.booking_flow_variant !== 'DIRECT_OWNER_CONTACT' || row?.confirmed_at !== null) {
    throw new Error('BOOKING_V3_DEMO_BOOKING1_PRECONDITION_INVALID');
  }
  return true;
}

export function assertCancellationResponse(envelope, declaration, expected = BOOKING1_CANCEL_TARGET) {
  const row = envelope?.data?.booking;
  if (id(row?.id) !== expected.bookingId || row?.status !== 'CANCELLED' || row?.cancelled_by !== 'CUSTOMER'
    || !row?.cancelled_at || row?.deposit_transfer_status !== declaration || envelope?.data?.refund !== null) {
    throw new Error('BOOKING_V3_DEMO_BOOKING1_CANCELLATION_RESPONSE_INVALID');
  }
  return true;
}
