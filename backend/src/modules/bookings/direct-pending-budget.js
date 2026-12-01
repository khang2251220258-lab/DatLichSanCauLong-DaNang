import { BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT } from './config.js';
import { fail } from './rules.js';

// Both writers must hold the Customer row lock before checking this budget.
export async function assertDirectPendingBudget(tx, customerId, incomingOccurrences) {
  const where = {
    customer_id: customerId,
    booking_flow_version: BOOKING_FLOW_V3,
    booking_flow_variant: BOOKING_V3_VARIANT_DIRECT,
    status: 'PENDING_CONFIRMATION',
  };
  const singles = await tx.booking.count({ where: { ...where, booking_series_id: null } });
  const series = await tx.bookingSeries.count({ where });
  if (singles + series >= 2) throw fail('PENDING_BOOKING_LIMIT_REACHED');
  const children = await tx.booking.count({ where: { ...where, booking_series_id: { not: null } } });
  const pendingOccurrences = singles + children;
  if (pendingOccurrences + incomingOccurrences > 14) throw fail('PENDING_OCCURRENCE_LIMIT_REACHED');
}
