import { AuthError } from '../auth/errors.js';
import { Prisma } from '@prisma/client';
import { options, clock, missing, expire, lockBookingSlotLocks } from '../bookings/transaction.js';
import { transferReference } from '../bookings/transfer-reference.js';
import { BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT, BOOKING_V3_VARIANT_VIETQR } from '../bookings/config.js';

const forbidden = () => new AuthError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
const expired = () => new AuthError(401, 'SESSION_EXPIRED', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
const conflict = code => new AuthError(409, code, code === 'INVALID_PROOF_STATE'
  ? 'Trạng thái minh chứng không cho phép thao tác này.' : 'Trạng thái booking không cho phép thao tác này.');
const inconsistent = () => new AuthError(409, 'INCONSISTENT_PAYMENT_STATE', 'Trạng thái thanh toán của booking không nhất quán.');

const ownerWhere = actor => ({ court: { facility: { owner_id: BigInt(actor.user.id) } } });
const bookingInclude = {
  customer: { select: { id: true, full_name: true, phone: true } },
  court: { select: { id: true, name: true, facility: { select: { id: true, name: true, owner_id: true } } } },
  slots: { select: { start_at: true, end_at: true, hourly_rate_snapshot: true, slot_amount: true }, orderBy: { start_at: 'asc' } },
  paymentProof: { select: { id: true, status: true, submitted_at: true, reviewed_at: true, rejection_reason: true } },
  refund: { select: { id: true, booking_id: true, amount: true, status: true, reason: true, requested_at: true,
    proof_submitted_at: true, confirmed_at: true, refunded_at: true } },
  reconciliationEvents: { select: { id: true, action: true, previous_status: true, next_status: true, reason: true, created_at: true,
    actor: { select: { id: true, full_name: true } } }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
};
const proofInclude = {
  booking: { include: { customer: { select: { id: true, full_name: true, phone: true } },
    court: { select: { id: true, name: true, facility: { select: { id: true, name: true, owner_id: true } } } } } },
};
const id = value => String(value);
const money = value => value?.toString() ?? null;
const customerDto = row => ({ id: id(row.id), full_name: row.full_name, phone: row.phone });
const proofSummary = row => row ? ({ id: id(row.id), status: row.status, submitted_at: row.submitted_at,
  reviewed_at: row.reviewed_at, rejection_reason: row.rejection_reason }) : null;
const instant = value => value == null ? null : new Date(value);
const rawBookingDto = row => {
  const direct = row.booking_flow_version === BOOKING_FLOW_V3 && row.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT;
  const value = { ...row, start_at: instant(row.start_at), end_at: instant(row.end_at),
    transfer_reference: [2, 3].includes(row.booking_flow_version) && !direct ? transferReference(row.id) : null,
    created_at: instant(row.created_at), payment_proof: row.payment_proof ? {
      ...row.payment_proof, submitted_at: instant(row.payment_proof.submitted_at), reviewed_at: instant(row.payment_proof.reviewed_at),
    } : null };
  if (direct) { delete value.transfer_reference; delete value.payment_proof; }
  else { delete value.create_request_id; delete value.facility_contact; }
  if (value.booking_contract === null) delete value.booking_contract;
  return value;
};
function bookingDto(row, detail = false) {
  const direct = row.booking_flow_version === BOOKING_FLOW_V3 && row.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT;
  const value = {
    id: id(row.id), status: row.status, booking_flow_version: row.booking_flow_version,
    booking_flow_variant: row.booking_flow_variant,
    ...(!direct ? { transfer_reference: [2, 3].includes(row.booking_flow_version) ? transferReference(row.id) : null } : {}),
    confirmation_expires_at: row.confirmation_expires_at, start_at: row.start_at, end_at: row.end_at,
    total_amount: money(row.total_amount), deposit_amount: money(row.deposit_amount), created_at: row.created_at,
    customer: customerDto(row.customer),
    facility: { id: id(row.court.facility.id), name: row.facility_name_snapshot },
    court: { id: id(row.court.id), name: row.court_name_snapshot },
    ...(!direct ? { payment_proof: proofSummary(row.paymentProof) } : {}),
    refund: row.refund ? { ...row.refund, id: id(row.refund.id), booking_id: id(row.refund.booking_id), amount: money(row.refund.amount) } : null,
  };
  if (direct) Object.assign(value, { create_request_id: row.create_request_id,
    facility_contact: { phone: row.facility_phone_snapshot, zalo: row.facility_zalo_snapshot } });
  if (detail) Object.assign(value, {
    ...(row.booking_contract === 'TERMS_V2' ? {booking_contract:row.booking_contract,
      accepted_terms:{text:row.accepted_terms_text,revision:row.accepted_terms_revision,accepted_at:row.terms_accepted_at}} : {}),
    remaining_amount: money(row.remaining_amount), confirmed_at: row.confirmed_at, completed_at: row.completed_at,
    confirmed_by_user_id: row.confirmed_by_user_id == null ? null : id(row.confirmed_by_user_id), rejected_at: row.rejected_at,
    rejection_reason: row.rejection_reason, cancelled_at: row.cancelled_at, cancelled_by: row.cancelled_by, cancellation_reason: row.cancellation_reason,
    slots: row.slots.map(slot => ({ start_at: slot.start_at, end_at: slot.end_at,
      hourly_rate_snapshot: money(slot.hourly_rate_snapshot), slot_amount: money(slot.slot_amount) })),
  });
  if (detail && row.booking_flow_version === 3 && !direct) Object.assign(value, {
    transfer_claimed_at: row.transfer_claimed_at, payment_issue_reported_at: row.payment_issue_reported_at,
    payment_issue_reason: row.payment_issue_reason, payment_recheck_requested_at: row.payment_recheck_requested_at,
    payment_issue_closed_at: row.payment_issue_closed_at, payment_issue_close_reason: row.payment_issue_close_reason,
    reconciliation_history: row.reconciliationEvents.map(event => ({ id: id(event.id), action: event.action,
      previous_status: event.previous_status, next_status: event.next_status, reason: event.reason, created_at: event.created_at,
      actor: { id: id(event.actor.id), full_name: event.actor.full_name } })),
  });
  if (detail && direct) value.reconciliation_history = row.reconciliationEvents.map(event => ({ id: id(event.id), action: event.action,
    previous_status: event.previous_status, next_status: event.next_status, reason: event.reason, created_at: event.created_at,
    actor: { id: id(event.actor.id), full_name: event.actor.full_name } }));
  return value;
}
function proofDto(row, image) {
  return {
    id: id(row.id), status: row.status, submitted_at: row.submitted_at, reviewed_at: row.reviewed_at,
    rejection_reason: row.rejection_reason,
    ...(image || {}),
    booking: {
      id: id(row.booking.id), status: row.booking.status, start_at: row.booking.start_at, end_at: row.booking.end_at,
      total_amount: money(row.booking.total_amount), deposit_amount: money(row.booking.deposit_amount),
      remaining_amount: money(row.booking.remaining_amount),
    },
    customer: customerDto(row.booking.customer),
    facility: { id: id(row.booking.court.facility.id), name: row.booking.facility_name_snapshot },
    court: { id: id(row.booking.court.id), name: row.booking.court_name_snapshot },
  };
}
async function validateOwnerSession(db, actor, now, exclusiveRoles) {
  const session = await db.authSession.findUnique({ where: { id: actor.id }, include: { user: { include: { ownerProfile: { select: { user_id: true } } } } } });
  if (!session || session.user_id !== BigInt(actor.user.id) || session.revoked_at || session.expires_at <= now || session.user.status !== 'ACTIVE') throw expired();
  if (exclusiveRoles ? session.user.role !== 'OWNER' : session.user.role !== 'CUSTOMER' || !session.user.ownerProfile) throw forbidden();
}

export function createOwnerPaymentService(db, storage, {exclusiveRoles=false} = {}) {
  const checkOwner = (tx,actor,now) => validateOwnerSession(tx,actor,now,exclusiveRoles);
  async function initialBooking(actor, bookingId) {
    const row = await db.booking.findFirst({ where: { id: bookingId, ...ownerWhere(actor) }, include: bookingInclude });
    if (!row) throw missing();
    return row;
  }
  async function initialProof(actor, proofId) {
    const row = await db.paymentProof.findFirst({ where: { id: proofId, booking: ownerWhere(actor) }, include: proofInclude });
    if (!row) throw missing();
    return row;
  }
  async function lockContext(tx, actor, initial) {
    const userIds = [...new Set([BigInt(actor.user.id), initial.booking.customer_id])].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.booking.court.facility.id} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.booking.court_id} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${initial.booking_id} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM payment_proofs WHERE id = ${initial.id} FOR UPDATE`;
    const now = await clock(tx);
    await checkOwner(tx, actor, now);
    const proof = await tx.paymentProof.findFirst({ where: { id: initial.id, booking_id: initial.booking_id, booking: ownerWhere(actor) }, include: proofInclude });
    if (!proof || proof.booking.court_id !== initial.booking.court_id || proof.booking.court.facility.id !== initial.booking.court.facility.id) throw missing();
    return { proof, now };
  }
  async function review(actor, proofId, action, reason) {
    const initial = await initialProof(actor, proofId);
    return db.$transaction(async tx => {
      const { proof, now } = await lockContext(tx, actor, initial);
      if (proof.booking.booking_contract === 'TERMS_V2') throw conflict('INVALID_BOOKING_FLOW');
      if (proof.booking.status !== 'PENDING_CONFIRMATION') throw conflict('INVALID_BOOKING_STATE');
      if (proof.status !== 'SUBMITTED') throw conflict('INVALID_PROOF_STATE');
      const status = action === 'confirm' ? 'APPROVED' : 'REJECTED';
      const updatedProof = await tx.paymentProof.update({ where: { id: proof.id }, data: {
        status, reviewed_by: BigInt(actor.user.id), reviewed_at: now,
        rejection_reason: action === 'reject' ? reason : null, updated_at: now,
      } });
      const updatedBooking = await tx.booking.update({ where: { id: proof.booking_id }, data: action === 'confirm'
        ? { status: 'CONFIRMED', confirmed_at: now, confirmed_by_user_id: BigInt(actor.user.id), updated_at: now }
        : { status: 'REJECTED', rejected_at: now, rejection_reason: reason, updated_at: now } });
      if (action === 'reject') await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: proof.booking_id } } });
      return { data: {
        proof: { id: id(updatedProof.id), status: updatedProof.status, reviewed_at: updatedProof.reviewed_at, rejection_reason: updatedProof.rejection_reason },
        booking: { id: id(updatedBooking.id), status: updatedBooking.status, confirmed_at: updatedBooking.confirmed_at,
          rejected_at: updatedBooking.rejected_at, rejection_reason: updatedBooking.rejection_reason },
      }, meta: { server_time: now.toISOString() } };
    }, options);
  }
  async function reviewV2Booking(actor, bookingId, action, reason) {
    const initial = await initialBooking(actor, bookingId);
    const result = await db.$transaction(async tx => {
      const userIds = [...new Set([BigInt(actor.user.id), initial.customer_id])]
        .sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.court.facility.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.court_id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId} FOR UPDATE`;
      const now = await clock(tx);
      await checkOwner(tx, actor, now);
      const booking = await tx.booking.findFirst({ where: { id: bookingId, ...ownerWhere(actor) }, include: bookingInclude });
      if (!booking || booking.court_id !== initial.court_id || booking.court.facility.id !== initial.court.facility.id) throw missing();
      if (booking.booking_flow_version !== 2) throw conflict('INVALID_BOOKING_FLOW');
      if (booking.status === 'PENDING_CONFIRMATION' && booking.confirmation_expires_at <= now) {
        await expire(tx, [booking], now);
        return { error: 'BOOKING_EXPIRED' };
      }
      if (booking.status !== 'PENDING_CONFIRMATION') throw conflict('INVALID_BOOKING_STATE');
      const updated = await tx.booking.update({ where: { id: booking.id }, data: action === 'confirm'
        ? { status: 'CONFIRMED', confirmed_at: now, confirmed_by_user_id: BigInt(actor.user.id), updated_at: now }
        : { status: 'REJECTED', rejected_at: now, rejection_reason: reason, updated_at: now } });
      if (action === 'reject') await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: booking.id } } });
      return { data: { booking: {
        id: id(updated.id), status: updated.status, confirmed_at: updated.confirmed_at,
        confirmed_by_user_id: updated.confirmed_by_user_id == null ? null : id(updated.confirmed_by_user_id),
        rejected_at: updated.rejected_at, rejection_reason: updated.rejection_reason,
      } }, meta: { server_time: now.toISOString() } };
    }, options);
    if (result.error) throw conflict(result.error);
    return result;
  }
  async function reconcileV3(actor, bookingId, action, reason = null) {
    const initial = await initialBooking(actor, bookingId);
    return db.$transaction(async tx => {
      const userIds = [...new Set([BigInt(actor.user.id), initial.customer_id])].sort((a,b)=>a<b?-1:a>b?1:0);
      for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.court.facility.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.court_id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId} FOR UPDATE`;
      const now = await clock(tx); await checkOwner(tx, actor, now);
      const booking = await tx.booking.findFirst({ where: { id: bookingId, ...ownerWhere(actor) }, include: bookingInclude });
      if (!booking || booking.booking_contract === 'TERMS_V2' || booking.booking_flow_version !== 3 || booking.booking_flow_variant !== BOOKING_V3_VARIANT_VIETQR ||
          booking.court_id !== initial.court_id) throw conflict('INVALID_BOOKING_FLOW');
      let data, next, eventAction, notification;
      if (action === 'confirm') {
        if (!['PENDING_CONFIRMATION', 'PAYMENT_ISSUE'].includes(booking.status) || !booking.transfer_claimed_at) throw conflict('INVALID_BOOKING_STATE');
        next = 'CONFIRMED'; eventAction = 'OWNER_PAYMENT_CONFIRMED';
        data = { status: next, confirmed_at: now, confirmed_by_user_id: BigInt(actor.user.id), updated_at: now };
        notification = ['Da xac nhan tien coc', `Chu san da xac nhan tien coc booking #${bookingId}.`];
      } else if (action === 'not-received') {
        if (booking.status !== 'PENDING_CONFIRMATION' || !booking.transfer_claimed_at) throw conflict('INVALID_BOOKING_STATE');
        next = 'PAYMENT_ISSUE'; eventAction = 'OWNER_PAYMENT_NOT_RECEIVED';
        data = { status: next, payment_issue_reported_at: now, payment_issue_reason: reason, updated_at: now };
        notification = ['Chua doi soat duoc tien coc', `Booking #${bookingId} can kiem tra lai giao dich.`];
      } else {
        if (booking.status !== 'PAYMENT_ISSUE' || !booking.transfer_claimed_at) throw conflict('INVALID_BOOKING_STATE');
        next = 'REJECTED'; eventAction = 'OWNER_PAYMENT_ISSUE_CLOSED';
        data = { status: next, rejected_at: now, rejection_reason: reason, payment_issue_closed_at: now, payment_issue_close_reason: reason, updated_at: now };
        notification = ['Da dong yeu cau doi soat', `Booking #${bookingId} da duoc dong sau khi doi soat.`];
      }
      const updated = await tx.booking.update({ where: { id: booking.id }, data });
      await tx.bookingReconciliationEvent.create({ data: { booking_id: booking.id, actor_user_id: BigInt(actor.user.id), action: eventAction, previous_status: booking.status, next_status: next, reason, created_at: now } });
      await tx.notification.create({ data: { recipient_id: booking.customer_id, event_type: `BOOKING_V3_${eventAction}`, event_key: `booking:${booking.id}:${eventAction.toLowerCase()}`, title: notification[0], message: notification[1], booking_id: booking.id, created_at: now, updated_at: now } });
      if (next === 'REJECTED') await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: booking.id } } });
      return { data: { booking: { id: id(updated.id), status: updated.status, confirmed_at: updated.confirmed_at, confirmed_by_user_id: updated.confirmed_by_user_id == null ? null : id(updated.confirmed_by_user_id), rejected_at: updated.rejected_at, rejection_reason: updated.rejection_reason } }, meta: { server_time: now.toISOString() } };
    }, options);
  }
  async function directOwnerAction(actor, bookingId, action, reason = null) {
    const initial = await initialBooking(actor, bookingId);
    return db.$transaction(async tx => {
      const userIds = [...new Set([BigInt(actor.user.id), initial.customer_id])].sort((a,b)=>a<b?-1:a>b?1:0);
      for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.court.facility.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.court_id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId} FOR UPDATE`;
      await lockBookingSlotLocks(tx, bookingId);
      const now = await clock(tx);
      await checkOwner(tx, actor, now);
      const booking = await tx.booking.findFirst({ where: { id: bookingId, ...ownerWhere(actor) }, include: bookingInclude });
      if (!booking || booking.court_id !== initial.court_id || booking.court.facility.id !== initial.court.facility.id) throw missing();
      if (booking.booking_flow_version !== BOOKING_FLOW_V3 || booking.booking_flow_variant !== BOOKING_V3_VARIANT_DIRECT) throw conflict('INVALID_BOOKING_FLOW');
      if (booking.booking_contract === 'TERMS_V2' || booking.deposit_amount === null) throw conflict('INVALID_BOOKING_FLOW');
      if (booking.status !== 'PENDING_CONFIRMATION') throw conflict('INVALID_BOOKING_STATE');
      if (action === 'confirm' && now >= booking.start_at) throw conflict('BOOKING_START_ALREADY_PASSED');
      const next = action === 'confirm' ? 'CONFIRMED' : 'CANCELLED';
      const updated = await tx.booking.update({ where: { id: booking.id }, data: action === 'confirm'
        ? { status: next, confirmed_at: now, confirmed_by_user_id: BigInt(actor.user.id), updated_at: now }
        : { status: next, cancelled_at: now, cancelled_by: 'OWNER', cancellation_reason: reason, updated_at: now } });
      if (action === 'cancel') await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: booking.id } } });
      const eventAction = action === 'confirm' ? 'OWNER_DIRECT_DEPOSIT_CONFIRMED' : 'OWNER_DIRECT_BOOKING_CANCELLED';
      await tx.bookingReconciliationEvent.create({ data: { booking_id: booking.id, actor_user_id: BigInt(actor.user.id),
        action: eventAction, previous_status: booking.status, next_status: next, reason, created_at: now } });
      await tx.notification.create({ data: { recipient_id: booking.customer_id,
        event_type: action === 'confirm' ? 'BOOKING_DIRECT_CONFIRMED' : 'BOOKING_DIRECT_OWNER_CANCELLED',
        event_key: `booking:${booking.id}:direct-owner-${action}`, title: action === 'confirm'
          ? 'Ch\u1ee7 s\u00e2n \u0111\u00e3 x\u00e1c nh\u1eadn ti\u1ec1n c\u1ecdc' : 'Ch\u1ee7 s\u00e2n \u0111\u00e3 h\u1ee7y booking',
        message: action === 'confirm' ? `Booking #${booking.id} \u0111\u00e3 \u0111\u01b0\u1ee3c x\u00e1c nh\u1eadn.`
          : `Booking #${booking.id} \u0111\u00e3 \u0111\u01b0\u1ee3c ch\u1ee7 s\u00e2n h\u1ee7y.`,
        booking_id: booking.id, facility_id: booking.court.facility.id, created_at: now, updated_at: now } });
      return { data: { booking: { id: id(updated.id), status: updated.status,
        confirmed_at: updated.confirmed_at, confirmed_by_user_id: updated.confirmed_by_user_id == null ? null : id(updated.confirmed_by_user_id),
        cancelled_at: updated.cancelled_at, cancelled_by: updated.cancelled_by, cancellation_reason: updated.cancellation_reason },
        refund: null }, meta: { server_time: now.toISOString() } };
    }, options);
  }
  return {
    async list(actor, query) {
      const now = await clock(db); await checkOwner(db, actor, now);
      const status = query.status ? Prisma.sql`AND b.status = ${query.status}` : Prisma.empty;
      const offset = (query.page - 1) * query.page_size;
      const [result] = await db.$queryRaw`
          WITH owned AS MATERIALIZED (
            SELECT b.id, b.status, b.booking_flow_version, b.booking_flow_variant, b.create_request_id,
              b.facility_phone_snapshot, b.facility_zalo_snapshot, b.confirmation_expires_at,
              b.start_at, b.end_at, b.total_amount, b.deposit_amount, b.created_at,
              b.facility_name_snapshot, b.court_name_snapshot, b.customer_id, b.court_id, c.facility_id
            FROM bookings b JOIN courts c ON c.id = b.court_id JOIN facilities f ON f.id = c.facility_id
            WHERE f.owner_id = ${BigInt(actor.user.id)} ${status}
          ), page AS MATERIALIZED (
            SELECT * FROM owned ORDER BY created_at DESC, id DESC OFFSET ${offset} LIMIT ${query.page_size}
          )
          SELECT (SELECT count(*)::int FROM owned) AS total,
            COALESCE(jsonb_agg(jsonb_build_object(
              'id', p.id::text, 'status', p.status, 'booking_flow_version', p.booking_flow_version,
              'booking_flow_variant', p.booking_flow_variant,
              'booking_contract', to_jsonb(contract_booking)->>'booking_contract',
              'create_request_id', p.create_request_id,
              'facility_contact', CASE WHEN p.booking_flow_variant = 'DIRECT_OWNER_CONTACT' THEN jsonb_build_object(
                'phone', p.facility_phone_snapshot, 'zalo', p.facility_zalo_snapshot) ELSE NULL END,
              'confirmation_expires_at', p.confirmation_expires_at, 'start_at', p.start_at, 'end_at', p.end_at,
              'total_amount', p.total_amount::text, 'deposit_amount', p.deposit_amount::text, 'created_at', p.created_at,
              'customer', jsonb_build_object('id', customer.id::text, 'full_name', customer.full_name, 'phone', customer.phone),
              'facility', jsonb_build_object('id', p.facility_id::text, 'name', p.facility_name_snapshot),
              'court', jsonb_build_object('id', p.court_id::text, 'name', p.court_name_snapshot),
              'payment_proof', CASE WHEN p.booking_flow_variant = 'DIRECT_OWNER_CONTACT' THEN NULL WHEN proof.id IS NULL THEN NULL ELSE jsonb_build_object(
                'id', proof.id::text, 'status', proof.status, 'submitted_at', proof.submitted_at,
                'reviewed_at', proof.reviewed_at, 'rejection_reason', proof.rejection_reason) END
            ) ORDER BY p.created_at DESC, p.id DESC) FILTER (WHERE p.id IS NOT NULL), '[]'::jsonb) AS items
          FROM (SELECT 1) seed LEFT JOIN page p ON true
          LEFT JOIN bookings contract_booking ON contract_booking.id = p.id
          LEFT JOIN users customer ON customer.id = p.customer_id
          LEFT JOIN payment_proofs proof ON proof.booking_id = p.id`;
      return { data: result.items.map(rawBookingDto), meta: { server_time: now.toISOString(), page: query.page, page_size: query.page_size, total: result.total } };
    },
    async bookingDetail(actor, bookingId) {
      const initial = await initialBooking(actor, bookingId);
      return db.$transaction(async tx => {
        const userIds = [...new Set([BigInt(actor.user.id), initial.customer_id])]
          .sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
        for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.court.facility.id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.court_id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId} FOR UPDATE`;
        const now = await clock(tx); await checkOwner(tx, actor, now);
        const row = await tx.booking.findFirst({ where: { id: bookingId, ...ownerWhere(actor) }, include: bookingInclude });
        if (!row || row.court_id !== initial.court_id) throw missing();
        await expire(tx, [row], now);
        const current = await tx.booking.findFirst({ where: { id: bookingId, ...ownerWhere(actor) }, include: bookingInclude });
        return { data: bookingDto(current, true), meta: { server_time: now.toISOString() } };
      }, options);
    },
    async cancelBooking(actor, bookingId, reason) {
      const initial = await initialBooking(actor, bookingId);
      try {
        return await db.$transaction(async tx => {
          const userIds = [...new Set([BigInt(actor.user.id), initial.customer_id])]
            .sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
          for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.court.facility.id} FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.court_id} FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId} FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM payment_proofs WHERE booking_id = ${bookingId} FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM refunds WHERE booking_id = ${bookingId} FOR UPDATE`;
          await lockBookingSlotLocks(tx, bookingId);
          const now = await clock(tx);
          await checkOwner(tx, actor, now);
          const booking = await tx.booking.findFirst({ where: { id: bookingId, ...ownerWhere(actor) }, include: bookingInclude });
          if (!booking || booking.court_id !== initial.court_id || booking.court.facility.id !== initial.court.facility.id) throw missing();
          if (booking.booking_contract === 'TERMS_V2' || booking.deposit_amount === null) throw conflict('INVALID_BOOKING_FLOW');
          if (booking.booking_flow_version === BOOKING_FLOW_V3 && booking.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT
              && booking.status === 'PENDING_CONFIRMATION') {
            if (!reason || typeof reason !== 'object' || reason.deposit_received !== false) throw conflict('DEPOSIT_RECEIVED_REQUIRES_CONFIRMED_CANCELLATION');
            const cancelled = await tx.booking.update({ where: { id: booking.id }, data: {
              status: 'CANCELLED', cancelled_by: 'OWNER', cancellation_reason: reason.reason, cancelled_at: now, updated_at: now,
            } });
            await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: booking.id } } });
            await tx.bookingReconciliationEvent.create({ data: { booking_id: booking.id, actor_user_id: BigInt(actor.user.id),
              action: 'OWNER_DIRECT_BOOKING_CANCELLED', previous_status: 'PENDING_CONFIRMATION', next_status: 'CANCELLED', reason: reason.reason, created_at: now } });
            await tx.notification.create({ data: { recipient_id: booking.customer_id, event_type: 'BOOKING_DIRECT_OWNER_CANCELLED',
              event_key: `booking:${booking.id}:direct-owner-cancel`, title: 'Ch\u1ee7 s\u00e2n \u0111\u00e3 h\u1ee7y booking',
              message: `Booking #${booking.id} \u0111\u00e3 \u0111\u01b0\u1ee3c ch\u1ee7 s\u00e2n h\u1ee7y.`, booking_id: booking.id,
              facility_id: booking.court.facility.id, created_at: now, updated_at: now } });
            return { data: { booking: { id: id(cancelled.id), status: cancelled.status, cancelled_by: cancelled.cancelled_by,
              cancellation_reason: cancelled.cancellation_reason, cancelled_at: cancelled.cancelled_at }, refund: null }, meta: { server_time: now.toISOString() } };
          }
          if (booking.booking_flow_version === BOOKING_FLOW_V3 && booking.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT
              && typeof reason === 'object') throw conflict('INVALID_BOOKING_STATE');
          if (booking.status !== 'CONFIRMED') throw conflict('INVALID_BOOKING_STATE');
          const paymentConfirmed = booking.booking_flow_version === 1
            ? booking.paymentProof?.status === 'APPROVED'
            : booking.booking_flow_version === 2
              ? booking.confirmed_at && booking.confirmed_by_user_id
              : booking.booking_flow_version === 3 && booking.confirmed_at && booking.confirmed_by_user_id
                && booking.reconciliationEvents.some(event => event.action === (booking.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT
                  ? 'OWNER_DIRECT_DEPOSIT_CONFIRMED' : 'OWNER_PAYMENT_CONFIRMED'));
          if (!paymentConfirmed || booking.refund) throw inconsistent();
          const cancelled = await tx.booking.update({ where: { id: booking.id }, data: {
            status: 'CANCELLED', cancelled_by: 'OWNER', cancellation_reason: reason,
            cancelled_at: now, updated_at: now,
          } });
          const refund = await tx.refund.create({ data: {
            booking_id: booking.id, amount: booking.deposit_amount, status: 'PENDING', reason,
            requested_at: now, created_at: now, updated_at: now,
          } });
          await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: booking.id } } });
          return { data: {
            booking: { id: id(cancelled.id), status: cancelled.status, cancelled_by: cancelled.cancelled_by,
              cancellation_reason: cancelled.cancellation_reason, cancelled_at: cancelled.cancelled_at },
            refund: { id: id(refund.id), booking_id: id(refund.booking_id), amount: money(refund.amount),
              status: refund.status, requested_at: refund.requested_at },
          }, meta: { server_time: now.toISOString() } };
        }, options);
      } catch (error) {
        if (error.code === 'P2002' && error.meta?.modelName === 'Refund') throw inconsistent();
        throw error;
      }
    },
    async completeBooking(actor, bookingId) {
      const initial = await initialBooking(actor, bookingId);
      return db.$transaction(async tx => {
        const userIds = [...new Set([BigInt(actor.user.id), initial.customer_id])]
          .sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
        for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.court.facility.id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.court_id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId} FOR UPDATE`;
        const now = await clock(tx);
        await checkOwner(tx, actor, now);
        const booking = await tx.booking.findFirst({ where: { id: bookingId, ...ownerWhere(actor) }, include: bookingInclude });
        if (!booking || booking.court_id !== initial.court_id || booking.court.facility.id !== initial.court.facility.id) throw missing();
        if (booking.status !== 'CONFIRMED') throw conflict('INVALID_BOOKING_STATE');
        if (now < booking.end_at) throw conflict('BOOKING_NOT_ENDED');
        const completed = await tx.booking.update({ where: { id: booking.id }, data: {
          status: 'COMPLETED', completed_at: now, updated_at: now,
        } });
        await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: booking.id } } });
        return { data: { booking: { id: id(completed.id), status: completed.status, completed_at: completed.completed_at } },
          meta: { server_time: now.toISOString() } };
      }, options);
    },
    async proofDetail(actor, proofId) {
      const now = await clock(db); await checkOwner(db, actor, now);
      const row = await initialProof(actor, proofId);
      storage.ready();
      const expiresAt = new Date(now.getTime() + 300000);
      const proof_image_url = storage.privateUrl(row.image_path, row.mime_type, Math.floor(expiresAt.getTime() / 1000));
      return { data: proofDto(row, { proof_image_url, proof_image_expires_at: expiresAt.toISOString() }), meta: { server_time: now.toISOString() } };
    },
    confirm: (actor, proofId) => review(actor, proofId, 'confirm'),
    reject: (actor, proofId, reason) => review(actor, proofId, 'reject', reason),
    confirmV2Booking: (actor, bookingId) => reviewV2Booking(actor, bookingId, 'confirm'),
    async confirmBooking(actor, bookingId) {
      const booking = await initialBooking(actor, bookingId);
      return booking.booking_flow_version === BOOKING_FLOW_V3 && booking.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT
        ? directOwnerAction(actor, bookingId, 'confirm') : reviewV2Booking(actor, bookingId, 'confirm');
    },
    rejectV2Booking: (actor, bookingId, reason) => reviewV2Booking(actor, bookingId, 'reject', reason),
    confirmV3Booking: (actor, bookingId) => reconcileV3(actor, bookingId, 'confirm'),
    reportV3PaymentIssue: (actor, bookingId, reason) => reconcileV3(actor, bookingId, 'not-received', reason),
    closeV3PaymentIssue: (actor, bookingId, reason) => reconcileV3(actor, bookingId, 'close', reason),
  };
}
