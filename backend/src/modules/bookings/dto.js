import { transferReference } from './transfer-reference.js';
import { BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT } from './config.js';

export const summaryFields = Object.fromEntries([
  'id', 'court_id', 'status', 'booking_flow_version', 'booking_flow_variant', 'start_at', 'end_at', 'expires_at', 'confirmation_expires_at', 'created_at',
  'total_amount', 'deposit_amount', 'remaining_amount', 'facility_name_snapshot', 'facility_address_snapshot', 'court_name_snapshot',
  'create_request_id', 'facility_phone_snapshot', 'facility_zalo_snapshot',
  'transfer_claimed_at', 'payment_issue_reported_at', 'payment_issue_reason', 'payment_recheck_requested_at',
  'payment_issue_closed_at', 'payment_issue_close_reason',
].map(k => [k, true]));
export const detailFields = { ...summaryFields, cancellation_cutoff_hours_snapshot: true,
  create_request_id: true,
  confirmed_at: true, confirmed_by_user_id: true, completed_at: true,
  cancelled_at: true, cancelled_by: true, cancellation_reason: true,
  bank_name_snapshot: true, bank_bin_snapshot: true, account_number_snapshot: true, account_holder_snapshot: true, facility_phone_snapshot: true,
  facility_zalo_snapshot: true,
  transfer_reference_snapshot: true,
  qr_image_path_snapshot: true,
  refund: { select: { id: true, booking_id: true, amount: true, status: true, reason: true, requested_at: true,
    proof_submitted_at: true, confirmed_at: true, refunded_at: true } },
  reconciliationEvents: { select: { id: true, action: true, previous_status: true, next_status: true, reason: true, created_at: true,
    actor: { select: { id: true, full_name: true } } }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
  slots: { select: { start_at: true, end_at: true, hourly_rate_snapshot: true, slot_amount: true }, orderBy: { start_at: 'asc' } } };
export function present(row, now, storage) {
  const safe = { ...row };
  for (const key of ['booking_contract', 'accepted_terms_text', 'accepted_terms_revision', 'terms_accepted_at','rejected_at','rejection_reason']) delete safe[key];
  const reconciliationEvents = row.reconciliationEvents;
  delete safe.reconciliationEvents;
  const direct = row.booking_flow_version === BOOKING_FLOW_V3 && row.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT;
  if (row.booking_flow_version !== BOOKING_FLOW_V3) {
    for (const key of ['booking_flow_variant', 'create_request_id', 'facility_phone_snapshot', 'facility_zalo_snapshot', 'bank_bin_snapshot', 'transfer_reference_snapshot', 'transfer_claimed_at', 'payment_issue_reported_at', 'payment_issue_reason',
      'payment_recheck_requested_at', 'payment_issue_closed_at', 'payment_issue_close_reason']) delete safe[key];
  } else if (direct) {
    for (const key of ['bank_name_snapshot', 'bank_bin_snapshot', 'account_number_snapshot', 'account_holder_snapshot', 'transfer_reference_snapshot',
      'transfer_claimed_at', 'payment_issue_reported_at', 'payment_issue_reason', 'payment_recheck_requested_at', 'payment_issue_closed_at', 'payment_issue_close_reason']) delete safe[key];
    safe.facility_contact = { phone: row.facility_phone_snapshot, zalo: row.facility_zalo_snapshot };
    delete safe.facility_phone_snapshot;
    delete safe.facility_zalo_snapshot;
  } else {
    delete safe.create_request_id;
    delete safe.facility_zalo_snapshot;
  }
  const qrPath = safe.qr_image_path_snapshot;
  delete safe.qr_image_path_snapshot;
  const qrExpiresAt = qrPath ? new Date(now.getTime() + 300000) : null;
  const v1Expired = row.booking_flow_version === 1 && row.status === 'PENDING_PAYMENT' && row.expires_at <= now;
  const v2Expired = row.booking_flow_version === 2 && row.status === 'PENDING_CONFIRMATION'
    && row.confirmation_expires_at !== null && row.confirmation_expires_at <= now;
  return { ...safe, id: String(row.id), court_id: String(row.court_id),
    ...(Object.hasOwn(row, 'confirmed_by_user_id') ? {
      confirmed_by_user_id: row.confirmed_by_user_id == null ? null : String(row.confirmed_by_user_id),
    } : {}),
    status: v1Expired || v2Expired ? 'EXPIRED' : row.status,
    total_amount: row.total_amount.toString(), deposit_amount: row.deposit_amount?.toString() ?? null, remaining_amount: row.remaining_amount?.toString() ?? null,
    ...(row.booking_contract === 'TERMS_V2' ? { booking_contract: row.booking_contract,
      rejected_at:row.rejected_at??null,rejection_reason:row.rejection_reason??null,
      accepted_terms: { text: row.accepted_terms_text, revision: row.accepted_terms_revision, accepted_at: row.terms_accepted_at } } : {}),
    ...(Object.hasOwn(row, 'bank_name_snapshot') && !direct ? {
      transfer_reference: row.booking_flow_version === BOOKING_FLOW_V3 ? row.transfer_reference_snapshot
        : row.booking_flow_version === 2 ? transferReference(row.id) : null,
    } : {}),
    ...(Object.hasOwn(row, 'qr_image_path_snapshot') && !direct ? {
      qr_image_url: qrPath && storage ? storage.privateUrl(qrPath, 'image/png', Math.floor(qrExpiresAt.getTime() / 1000)) : null,
      qr_image_expires_at: qrExpiresAt?.toISOString() ?? null,
    } : {}),
    ...(Object.hasOwn(row, 'refund') ? { refund: row.refund ? { ...row.refund, id: String(row.refund.id), booking_id: String(row.refund.booking_id), amount: row.refund.amount.toString() } : null } : {}),
    ...(row.slots ? { slots: row.slots.map(s => ({ ...s, hourly_rate_snapshot: s.hourly_rate_snapshot.toString(), slot_amount: s.slot_amount.toString() })) } : {}),
    ...(direct && reconciliationEvents ? { reconciliation_history: reconciliationEvents.map(event => ({
      id: String(event.id), action: event.action, previous_status: event.previous_status, next_status: event.next_status,
      reason: event.reason, created_at: event.created_at,
      actor: { id: String(event.actor.id), full_name: event.actor.full_name },
    })) } : {}) };
}
