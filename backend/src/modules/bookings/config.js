export const BOOKING_FLOW_V1 = 1;
export const BOOKING_FLOW_V2 = 2;
export const BOOKING_FLOW_V3 = 3;
export const BOOKING_V3_VARIANT_VIETQR = 'VIETQR_RECONCILIATION';
export const BOOKING_V3_VARIANT_DIRECT = 'DIRECT_OWNER_CONTACT';

export const bookingDomainConfig = Object.freeze({
  confirmationHoldMinutes: 30,
  transferClaimHoldMinutes: 15,
  paymentRecheckCooldownMinutes: 15,
});

export function bookingFlowVersion(value, { required = false } = {}) {
  if (required && (value === undefined || value === null || value === '')) {
    throw new Error('BOOKING_FLOW_VERSION_REQUIRED');
  }
  const parsed = Number(value ?? BOOKING_FLOW_V1);
  if (![BOOKING_FLOW_V1, BOOKING_FLOW_V2, BOOKING_FLOW_V3].includes(parsed)) {
    throw new Error('BOOKING_FLOW_VERSION must be 1, 2 or 3');
  }
  return parsed;
}

export function bookingV3FlowVariant(value, flowVersion) {
  if (flowVersion !== BOOKING_FLOW_V3) {
    if (value !== undefined && value !== null && value !== '') throw new Error('BOOKING_V3_FLOW_VARIANT_WITHOUT_V3');
    return null;
  }
  if (value !== BOOKING_V3_VARIANT_VIETQR && value !== BOOKING_V3_VARIANT_DIRECT) {
    throw new Error('BOOKING_V3_FLOW_VARIANT_REQUIRED');
  }
  return value;
}

export function bookingDirectPendingLimit(value) {
  const parsed = value === undefined || value === null || value === '' ? 2 : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) throw new Error('BOOKING_DIRECT_PENDING_LIMIT_INVALID');
  return parsed;
}

export function recurringV3DirectEnabled(value) {
  if (value === undefined || value === null || value === '') return false;
  if (value === '1') return true;
  if (value === '0') return false;
  throw new Error('RECURRING_V3_DIRECT_ENABLED_INVALID');
}
