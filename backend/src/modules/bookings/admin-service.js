import { AuthError } from '../auth/errors.js';
import { options, clock, missing, lockBookingSlotLocks } from './transaction.js';
import { BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT } from './config.js';
import { decodeAdminResolution, encodeAdminResolution } from './admin-validation.js';

const expired = () => new AuthError(401, 'SESSION_EXPIRED', 'Phi\u00ean \u0111\u0103ng nh\u1eadp kh\u00f4ng h\u1ee3p l\u1ec7 ho\u1eb7c \u0111\u00e3 h\u1ebft h\u1ea1n.');
const forbidden = () => new AuthError(403, 'FORBIDDEN', 'B\u1ea1n kh\u00f4ng c\u00f3 quy\u1ec1n th\u1ef1c hi\u1ec7n thao t\u00e1c n\u00e0y.');
const conflict = code => new AuthError(409, code, 'Tr\u1ea1ng th\u00e1i booking kh\u00f4ng cho ph\u00e9p thao t\u00e1c n\u00e0y.');
const include = { customer: { select: { id: true, full_name: true } }, court: { select: { id: true, facility: { select: { id: true, owner_id: true } } } },
  reconciliationEvents: { select: { id: true, actor_user_id: true, action: true, previous_status: true, next_status: true, reason: true, created_at: true,
    actor: { select: { id: true, full_name: true } } }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] } };
const identity = row => ({ id: String(row.id), status: row.status, booking_flow_version: row.booking_flow_version,
  ...(row.booking_contract==='TERMS_V2'?{booking_contract:row.booking_contract}:{}),
  booking_flow_variant: row.booking_flow_variant, start_at: row.start_at, end_at: row.end_at,
  total_amount: row.total_amount.toString(), deposit_amount: row.deposit_amount?.toString() ?? null, remaining_amount: row.remaining_amount?.toString() ?? null,
  facility_name_snapshot: row.facility_name_snapshot, facility_address_snapshot: row.facility_address_snapshot,
  court_name_snapshot: row.court_name_snapshot,
  ...(row.booking_flow_version === BOOKING_FLOW_V3 && row.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT ? {
    create_request_id: row.create_request_id,
    facility_contact: { phone: row.facility_phone_snapshot, zalo: row.facility_zalo_snapshot },
  } : {}),
  customer: { id: String(row.customer.id), full_name: row.customer.full_name },
  facility: { id: String(row.court.facility.id) }, court: { id: String(row.court.id) } });
const eventDto = event => ({ id: String(event.id), actor_user_id: String(event.actor_user_id), action: event.action,
  actor: { id: String(event.actor.id), full_name: event.actor.full_name },
  previous_status: event.previous_status, next_status: event.next_status, reason: event.action === 'ADMIN_DIRECT_RESOLUTION_RECORDED'
    ? decodeAdminResolution(event.reason)?.reason ?? null : event.reason,
  resolution_outcome: event.action === 'ADMIN_DIRECT_RESOLUTION_RECORDED' ? decodeAdminResolution(event.reason)?.resolution_outcome ?? null : null,
  created_at: event.created_at });

async function checkAdmin(tx, actor, now) {
  const session = await tx.authSession.findUnique({ where: { id: actor.id }, include: { user: true } });
  if (!session || session.user_id !== BigInt(actor.user.id) || session.revoked_at || session.expires_at <= now || session.user.status !== 'ACTIVE') throw expired();
  if (session.user.role !== 'ADMIN') throw forbidden();
}

export function createAdminBookingService(db, {bookingTermsV2SchemaVerified=false}={}) {
  const legacyScope = bookingTermsV2SchemaVerified ? { booking_contract: 'LEGACY' } : { deposit_amount: { gte: 0 } };
  const select={
    id:true,customer_id:true,court_id:true,status:true,booking_flow_version:true,booking_flow_variant:true,
    start_at:true,end_at:true,total_amount:true,deposit_amount:true,remaining_amount:true,
    facility_name_snapshot:true,facility_address_snapshot:true,court_name_snapshot:true,create_request_id:true,
    facility_phone_snapshot:true,facility_zalo_snapshot:true,...include,
    ...(bookingTermsV2SchemaVerified?{booking_contract:true}:{}),
  };
  return {
    async list(actor, query) {
      const now = await clock(db); await checkAdmin(db, actor, now);
      const filters = [
        ...(query.status ? [{ status:query.status }] : []),
        ...(query.booking_flow_variant ? [{ booking_flow_variant:query.booking_flow_variant }] : []),
        ...(query.overdue === true ? [{ booking_flow_version:BOOKING_FLOW_V3, booking_flow_variant:BOOKING_V3_VARIANT_DIRECT,
          status:'PENDING_CONFIRMATION', start_at:{ lte:now } }] : []),
        ...(query.overdue === false ? [{ NOT:{ booking_flow_version:BOOKING_FLOW_V3, booking_flow_variant:BOOKING_V3_VARIANT_DIRECT,
          status:'PENDING_CONFIRMATION', start_at:{ lte:now } } }] : []),
      ];
      const where = { ...legacyScope, ...(filters.length ? { AND:filters } : {}) };
      const [rows, total] = await Promise.all([db.booking.findMany({ where, select, orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.page_size, take: query.page_size }), db.booking.count({ where })]);
      return { data: rows.map(identity), meta: { server_time: now.toISOString(), ...query, total } };
    },
    async detail(actor, id) {
      const now = await clock(db); await checkAdmin(db, actor, now);
      const row = await db.booking.findFirst({ where: { id, ...legacyScope }, select });
      if (!row || row.booking_contract === 'TERMS_V2' || row.deposit_amount == null) throw missing();
      return { data: { ...identity(row), reconciliation_history: row.reconciliationEvents.map(eventDto) }, meta: { server_time: now.toISOString() } };
    },
    async resolve(actor, id, command) {
      const initial = await db.booking.findUnique({ where: { id }, select });
      if (!initial) throw missing();
      return db.$transaction(async tx => {
        const userIds = [...new Set([BigInt(actor.user.id), initial.customer_id, initial.court.facility.owner_id])].sort((a,b)=>a<b?-1:a>b?1:0);
        for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.court.facility.id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.court_id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id} FOR UPDATE`;
        await lockBookingSlotLocks(tx, id);
        const now = await clock(tx); await checkAdmin(tx, actor, now);
        const booking = await tx.booking.findUnique({ where: { id }, select });
        if (!booking || booking.court_id !== initial.court_id || booking.court.facility.id !== initial.court.facility.id) throw missing();
        if (booking.booking_contract==='TERMS_V2' || booking.deposit_amount===null) throw conflict('INVALID_BOOKING_FLOW');
        if (booking.booking_flow_version !== BOOKING_FLOW_V3 || booking.booking_flow_variant !== BOOKING_V3_VARIANT_DIRECT) throw conflict('INVALID_BOOKING_FLOW');
        if (command.action === 'CANCEL_PENDING') {
          if (booking.status !== 'PENDING_CONFIRMATION') throw conflict('INVALID_BOOKING_STATE');
          const updated = await tx.booking.update({ where: { id }, data: { status: 'CANCELLED', cancelled_at: now,
            cancelled_by: 'ADMIN', cancellation_reason: command.reason, updated_at: now }, select:{id:true,status:true,cancelled_at:true,cancelled_by:true,cancellation_reason:true} });
          await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: id } } });
          await tx.bookingReconciliationEvent.create({ data: { booking_id: id, actor_user_id: BigInt(actor.user.id),
            action: 'ADMIN_DIRECT_BOOKING_CANCELLED', previous_status: booking.status, next_status: 'CANCELLED', reason: command.reason, created_at: now } });
          for (const recipient_id of [booking.customer_id, booking.court.facility.owner_id]) await tx.notification.create({ data: {
            recipient_id, event_type: 'BOOKING_DIRECT_ADMIN_CANCELLED', event_key: `booking:${id}:direct-admin-cancel`,
            title: 'Admin \u0111\u00e3 h\u1ee7y booking', message: `Booking #${id} \u0111\u00e3 \u0111\u01b0\u1ee3c Admin x\u1eed l\u00fd h\u1ee7y.`,
            booking_id: id, facility_id: booking.court.facility.id, created_at: now, updated_at: now } });
          return { data: { booking: { id: String(updated.id), status: updated.status, cancelled_at: updated.cancelled_at,
            cancelled_by: updated.cancelled_by, cancellation_reason: updated.cancellation_reason } }, meta: { server_time: now.toISOString() } };
        }
        const encoded = encodeAdminResolution(command);
        const event = await tx.bookingReconciliationEvent.create({ data: { booking_id: id, actor_user_id: BigInt(actor.user.id),
          action: 'ADMIN_DIRECT_RESOLUTION_RECORDED', previous_status: booking.status, next_status: booking.status, reason: encoded, created_at: now } });
        for (const recipient_id of [booking.customer_id, booking.court.facility.owner_id]) await tx.notification.create({ data: {
          recipient_id, event_type: 'BOOKING_DIRECT_ADMIN_RESOLUTION', event_key: `booking:${id}:direct-admin-resolution:${event.id}`,
          title: 'Admin \u0111\u00e3 ghi nh\u1eadn x\u1eed l\u00fd', message: `Booking #${id} c\u00f3 c\u1eadp nh\u1eadt x\u1eed l\u00fd m\u1edbi.`,
          booking_id: id, facility_id: booking.court.facility.id, created_at: now, updated_at: now } });
        return { data: { booking: { id: String(booking.id), status: booking.status }, resolution: {
          id: String(event.id), resolution_outcome: command.resolution_outcome, reason: command.reason, created_at: event.created_at,
        } }, meta: { server_time: now.toISOString() } };
      }, options);
    },
  };
}
