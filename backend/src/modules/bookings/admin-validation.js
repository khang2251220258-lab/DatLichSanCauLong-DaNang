import { AuthError, invalid } from '../auth/errors.js';
const STATUSES = new Set(['PENDING_PAYMENT','PENDING_CONFIRMATION','PAYMENT_ISSUE','CONFIRMED','COMPLETED','CANCELLED','REJECTED','EXPIRED']);
const VARIANTS = new Set(['DIRECT_OWNER_CONTACT','VIETQR_RECONCILIATION']);

export function adminBookingListQuery(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)
    || Object.keys(query).some(key => !['page','page_size','status','booking_flow_variant','overdue'].includes(key))) throw invalid();
  const integer = (value, fallback, max) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) throw invalid();
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed > max) throw invalid();
    return parsed;
  };
  if (query.status !== undefined && (typeof query.status !== 'string' || !STATUSES.has(query.status))) throw invalid();
  if (query.booking_flow_variant !== undefined
    && (typeof query.booking_flow_variant !== 'string' || !VARIANTS.has(query.booking_flow_variant))) throw invalid();
  if (query.overdue !== undefined && query.overdue !== 'true' && query.overdue !== 'false') throw invalid();
  return { page: integer(query.page,1,Number.MAX_SAFE_INTEGER), page_size: integer(query.page_size,20,100),
    ...(query.status ? { status:query.status } : {}),
    ...(query.booking_flow_variant ? { booking_flow_variant:query.booking_flow_variant } : {}),
    ...(query.overdue !== undefined ? { overdue:query.overdue === 'true' } : {}) };
}

const OUTCOMES = new Set(['NO_DEPOSIT_CONFIRMED', 'OFF_PLATFORM_REFUND_REQUIRED', 'OFF_PLATFORM_REFUND_RESOLVED', 'UNRESOLVED']);

function requiredReason(value) {
  if (typeof value !== 'string' || !value.trim()) throw new AuthError(422, 'RESOLUTION_REASON_REQUIRED',
    'Vui l\u00f2ng nh\u1eadp l\u00fd do x\u1eed l\u00fd.');
  const reason = value.trim();
  if ([...reason].length > 500) throw invalid();
  return reason;
}

export function directResolutionInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') throw invalid();
  if (body.action === 'CANCEL_PENDING') {
    if (Object.keys(body).length !== 2 || !Object.hasOwn(body, 'reason')) throw invalid();
    return { action: body.action, reason: requiredReason(body.reason) };
  }
  if (body.action === 'RECORD_RESOLUTION') {
    if (Object.keys(body).length !== 3 || !Object.hasOwn(body, 'reason') || !OUTCOMES.has(body.resolution_outcome)) throw invalid();
    return { action: body.action, resolution_outcome: body.resolution_outcome, reason: requiredReason(body.reason) };
  }
  throw invalid();
}

export function encodeAdminResolution({ resolution_outcome, reason }) {
  return JSON.stringify({ resolution_outcome, reason });
}

export function decodeAdminResolution(value) {
  try {
    const parsed = JSON.parse(value);
    if (!parsed || !OUTCOMES.has(parsed.resolution_outcome) || typeof parsed.reason !== 'string') return null;
    return parsed;
  } catch { return null; }
}
