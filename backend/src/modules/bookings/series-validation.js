import { invalid } from '../auth/errors.js';
import { AuthError } from '../auth/errors.js';
import { createRequestId, requestId, directCancellationInput, termsAcceptanceInput } from './rules.js';
import { expandRecurrence } from '../facilities/recurring/recurrence.js';
import { pagination } from '../users/owner-requests/validation.js';

export function recurringBookingInput(body) {
  const keys = ['court_id', 'weekday', 'start_date', 'end_date', 'start_time', 'end_time'];
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== keys.length || Object.keys(body).some(key => !keys.includes(key))) throw invalid();
  if (!Number.isInteger(body.weekday)) throw invalid();
  const value = { court_id: requestId(body.court_id), weekday: body.weekday, start_date: body.start_date,
    end_date: body.end_date, start_time: body.start_time, end_time: body.end_time };
  return { ...value, occurrences: expandRecurrence(value) };
}
export function recurringDirectCreateInput(body, { termsV2 = false } = {}) {
  const keys = ['court_id', 'weekday', 'start_date', 'end_date', 'start_time', 'end_time', 'create_request_id'];
  if (termsV2) keys.push('terms_accepted', 'terms_revision');
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== keys.length || Object.keys(body).some(key => !keys.includes(key))) throw invalid();
  const recurring = recurringBookingInput(Object.fromEntries(Object.entries(body)
    .filter(([key]) => !['create_request_id', 'terms_accepted', 'terms_revision'].includes(key))));
  return { ...recurring, create_request_id: createRequestId(body.create_request_id),
    ...(termsV2 ? termsAcceptanceInput(body) : {}) };
}
export function recurringQuoteQuery(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) throw invalid();
  const keys = ['court_id', 'weekday', 'start_date', 'end_date', 'start_time', 'end_time'];
  if (Object.keys(query).length !== keys.length || Object.keys(query).some(key => !keys.includes(key)) || !/^\d+$/.test(query.weekday ?? '')) throw invalid();
  return recurringBookingInput({ ...query, weekday: Number(query.weekday) });
}
export function seriesListQuery(query) {
  if (Object.keys(query).some(key => !['page', 'page_size', 'status'].includes(key))) throw invalid();
  const result = pagination(Object.fromEntries(Object.entries(query).filter(([key]) => key !== 'status')));
  if (query.status !== undefined) {
    if (!['PENDING_CONFIRMATION', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'CANCELLED'].includes(query.status)) throw invalid();
    result.status = query.status;
  }
  return result;
}
export const seriesCreateRequestId = createRequestId;
export function seriesCancellationInput(body) {
  if (body && Object.hasOwn(body,'deposit_transfer_status')) return directCancellationInput(body);
  if (!body || Object.keys(body).length !== 1 || typeof body.reason !== 'string') throw invalid();
  const reason = body.reason.trim();
  if (!reason || [...reason].length > 500) throw invalid();
  return {reason};
}
export const seriesReference = id => `CLDNS ${String(id)}`;

export function seriesRejectInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !Object.hasOwn(body, 'rejection_reason')) throw invalid();
  if (typeof body.rejection_reason !== 'string' || !body.rejection_reason.trim()) {
    throw new AuthError(422, 'REJECTION_REASON_REQUIRED', 'Vui lòng nhập lý do từ chối.');
  }
  const reason = body.rejection_reason.trim();
  if ([...reason].length > 500) throw invalid();
  return reason;
}
