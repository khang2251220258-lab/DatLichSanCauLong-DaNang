import { AuthError } from '../auth/errors.js';
import { BOOKING_FLOW_V1, BOOKING_FLOW_V2, BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT } from './config.js';

export const options = { isolationLevel: 'ReadCommitted', maxWait: 20000, timeout: 20000 };
export const clock = async tx => (await tx.$queryRaw`SELECT clock_timestamp() AS now`)[0].now;
export const missing = () => new AuthError(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy tài nguyên.');
const denied = () => new AuthError(401, 'SESSION_EXPIRED', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
// Keep Booking reads compatible with the seven-migration demo baseline. Optional
// Facility presentation metadata introduced by Migration 8 is read separately
// through to_jsonb(), so Prisma must not select those physical columns here.
export const courtInclude = { facility: { select: {
  id: true, owner_id: true, name: true, address: true, phone: true, zalo_contact: true,
  opening_time: true, closing_time: true, status: true,
  owner: { include: { user: true } },
} } };
export async function actorCheck(tx, actor, now) {
  const session = await tx.authSession.findUnique({ where: { id: actor.id }, include: { user: true } });
  if (!session || session.user_id !== BigInt(actor.user.id) || session.revoked_at || session.expires_at <= now || session.user.status !== 'ACTIVE') throw denied();
  if (session.user.role !== 'CUSTOMER') throw new AuthError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
}
export async function lockCourt(tx, actor, initial, additionalUserIds = []) {
  const ids = [...new Set([BigInt(actor.user.id), initial.facility.owner_id, ...additionalUserIds])].sort((a,b) => a < b ? -1 : a > b ? 1 : 0);
  for (const id of ids) await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.facility_id} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.id} FOR UPDATE`;
  const court = await tx.court.findUnique({ where: { id: initial.id }, include: courtInclude });
  if (!court || court.facility_id !== initial.facility_id || court.facility.owner_id !== initial.facility.owner_id) throw missing();
  return court;
}
export async function lockBookingSlotLocks(tx, bookingId) {
  return tx.$queryRaw`SELECT csl.court_id, csl.start_at
    FROM court_slot_locks csl
    JOIN booking_slots bs ON bs.id = csl.booking_slot_id
    WHERE bs.booking_id = ${bookingId}
    ORDER BY csl.court_id ASC, csl.start_at ASC
    FOR UPDATE OF csl`;
}
export function isExpiredHold(booking, now) {
  const version = booking.booking_flow_version ?? BOOKING_FLOW_V1;
  return version === BOOKING_FLOW_V1
    ? booking.status === 'PENDING_PAYMENT' && booking.expires_at <= now
    : version === BOOKING_FLOW_V2
      ? booking.status === 'PENDING_CONFIRMATION' && booking.confirmation_expires_at !== null && booking.confirmation_expires_at <= now
      : version === BOOKING_FLOW_V3 && booking.booking_flow_variant !== BOOKING_V3_VARIANT_DIRECT
        && booking.status === 'PENDING_PAYMENT' && booking.expires_at !== null && booking.expires_at <= now;
}
export async function expire(tx, bookings, now) {
  const ids = bookings.filter(booking => isExpiredHold(booking, now)).map(booking => booking.id);
  if (!ids.length) return;
  await tx.booking.updateMany({ where: { id: { in: ids }, OR: [
    { booking_flow_version: BOOKING_FLOW_V1, status: 'PENDING_PAYMENT', expires_at: { lte: now } },
    { booking_flow_version: BOOKING_FLOW_V2, status: 'PENDING_CONFIRMATION', confirmation_expires_at: { lte: now } },
    { booking_flow_version: BOOKING_FLOW_V3, booking_flow_variant: { not: BOOKING_V3_VARIANT_DIRECT }, status: 'PENDING_PAYMENT', expires_at: { lte: now } },
  ] }, data: { status: 'EXPIRED', expired_at: now } });
  await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: { in: ids } } } });
}
