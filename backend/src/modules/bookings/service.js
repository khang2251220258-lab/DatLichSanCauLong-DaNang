import { legacyBankSnapshotInput } from './legacy-bank.js';
import { acceptedTermsSnapshot } from './facility-terms.js';
import { fail, validateTime, priceSlots, confirmedCancellationError } from './rules.js';
import { summaryFields, detailFields, present } from './dto.js';

import { options, clock, missing, courtInclude, actorCheck, lockCourt, lockBookingSlotLocks, expire, isExpiredHold } from './transaction.js';
import { BOOKING_FLOW_V1, BOOKING_FLOW_V2, BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT,
  BOOKING_V3_VARIANT_VIETQR, bookingDirectPendingLimit, bookingDomainConfig, bookingV3FlowVariant } from './config.js';
import { buildVietqrPayload, renderVietqrDataUrl, validateVietqrAccount } from '../payments/vietqr.js';
import { assertFacilityBookingEligible, readFacilityBookingEligibility } from './facility-eligibility.js';
const envelope = async (row, now, storage) => {
  const data = present(row, now, storage);
  if (row.booking_flow_version === BOOKING_FLOW_V3 && row.booking_flow_variant !== BOOKING_V3_VARIANT_DIRECT) {
    const payload = buildVietqrPayload({ bank_bin: row.bank_bin_snapshot, account_number: row.account_number_snapshot,
      amount: row.deposit_amount.toString(), transfer_reference: row.transfer_reference_snapshot });
    data.qr_image_url = await renderVietqrDataUrl(payload);
    data.qr_image_expires_at = null;
  }
  return { data, meta: { server_time: now.toISOString() } };
};
const replayMarker = Symbol('booking-create-idempotent-replay');
const markReplay = response => Object.defineProperty(response, replayMarker, { value: true, enumerable: false });
export const createBookingHttpStatus = response => response?.[replayMarker] ? 200 : 201;
const directContactValue = value => typeof value === 'string' && /^\+?[0-9]{8,15}$/.test(value);
const sameCanonicalCreate = (booking, input) => booking.court_id === input.court_id
  && +booking.start_at === +input.start_at && +booking.end_at === +input.end_at;
export function isSlotConflict(error) {
  if (error.code !== 'P2002') return false;
  if (error.meta?.modelName && error.meta.modelName !== 'CourtSlotLock') return false;
  const target = error.meta?.target, cause = error.meta?.driverAdapterError?.cause;
  return target === 'court_slot_locks_pkey' ||
    (Array.isArray(target) && target.length === 2 && target.includes('court_id') && target.includes('start_at')) ||
    (cause?.constraint?.index === 'court_slot_locks_pkey' && (!cause.table || cause.table === 'court_slot_locks'));
}
export function creationLifecycle(flowVersion, now, confirmationHoldMinutes = bookingDomainConfig.confirmationHoldMinutes, flowVariant = null) {
  if (flowVersion === BOOKING_FLOW_V3 && flowVariant === BOOKING_V3_VARIANT_DIRECT) return { status: 'PENDING_CONFIRMATION', expires_at: null, confirmation_expires_at: null };
  if (flowVersion === BOOKING_FLOW_V3) return { status: 'PENDING_PAYMENT', expires_at: new Date(+now + bookingDomainConfig.transferClaimHoldMinutes * 60000), confirmation_expires_at: null };
  return flowVersion === BOOKING_FLOW_V2
    ? { status: 'PENDING_CONFIRMATION', expires_at: now, confirmation_expires_at: new Date(+now + confirmationHoldMinutes * 60000) }
    : { status: 'PENDING_PAYMENT', expires_at: new Date(+now + 300000), confirmation_expires_at: null };
}
export function createBookingService(db, qrStorage, config = {}) {
  const flowVersion = config.flowVersion ?? BOOKING_FLOW_V1;
  const flowVariant = bookingV3FlowVariant(config.flowVariant, flowVersion);
  const directContact = flowVersion === BOOKING_FLOW_V3 && flowVariant === BOOKING_V3_VARIANT_DIRECT;
  const termsV2 = config.bookingTermsV2Enabled === true;
  const termsSchema = config.bookingTermsV2SchemaVerified === true;
  if (termsV2 && !termsSchema) throw new Error('TERMS_V2_SCHEMA_NOT_VERIFIED');
  if (termsV2 && config.exclusiveRoles !== true) throw new Error('TERMS_V2_REQUIRES_EXCLUSIVE_ROLES');
  if (termsV2 && !directContact) throw new Error('TERMS_V2_REQUIRES_DIRECT');
  const createFields = termsSchema ? { ...detailFields, booking_contract: true, accepted_terms_revision: true,
    accepted_terms_text: true, terms_accepted_at: true, rejected_at:true, rejection_reason:true } : detailFields;
  const directPendingLimit = bookingDirectPendingLimit(config.directPendingLimit);
  const confirmationHoldMinutes = config.confirmationHoldMinutes ?? bookingDomainConfig.confirmationHoldMinutes;
  if (![BOOKING_FLOW_V1, BOOKING_FLOW_V2, BOOKING_FLOW_V3].includes(flowVersion)) throw new Error('BOOKING_FLOW_VERSION_INVALID');
  return {
    async create(actor, input) {
      if (termsSchema && !termsV2) throw fail('BOOKING_CREATION_DISABLED', 503);
      const initial = await db.court.findUnique({ where: { id: input.court_id }, include: courtInclude });
      if (!initial) throw missing();
      try {
        return await db.$transaction(async tx => {
          const court = await lockCourt(tx, actor, initial), facility = court.facility;
          const now = await clock(tx);
          await actorCheck(tx, actor, now);
          let terms = {};
          if (!termsV2) {
            Object.assign(facility, await readFacilityBookingEligibility(tx, facility.id));
            assertFacilityBookingEligible(facility);
          }
          if (directContact) {
            const existing = await tx.booking.findFirst({ where: {
              customer_id: BigInt(actor.user.id), booking_flow_version: BOOKING_FLOW_V3,
              booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, create_request_id: input.create_request_id,
            }, select: { id: true, court_id: true, start_at: true, end_at: true,
              ...(termsV2 ? { booking_contract: true, accepted_terms_revision: true } : {}) } });
            if (existing) {
              if (!sameCanonicalCreate(existing, input) || (termsV2 && (existing.booking_contract !== 'TERMS_V2'
                || input.terms_accepted !== true || existing.accepted_terms_revision !== input.terms_revision))) throw fail('IDEMPOTENCY_KEY_REUSED');
              return markReplay(await envelope(await tx.booking.findUnique({ where: { id: existing.id }, select: createFields }), now, qrStorage));
            }
            if (termsV2) {
              Object.assign(facility, await readFacilityBookingEligibility(tx, facility.id));
              assertFacilityBookingEligible(facility);
              terms = await acceptedTermsSnapshot(tx, facility.id, input);
            }
            if (termsV2 || config.recurringV3DirectEnabled === true) {
              await assertDirectPendingBudget(tx, BigInt(actor.user.id), 1);
            } else {
              const pending = await tx.booking.count({ where: {
              customer_id: BigInt(actor.user.id), booking_flow_version: BOOKING_FLOW_V3,
              booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, status: 'PENDING_CONFIRMATION',
            } });
              if (pending >= directPendingLimit) throw fail('PENDING_BOOKING_LIMIT_REACHED');
            }
          }
          const related = await tx.$queryRaw`SELECT id, status, booking_flow_version, booking_flow_variant, expires_at, confirmation_expires_at FROM bookings
            WHERE court_id = ${court.id} AND (
              (booking_flow_version = 1 AND status = 'PENDING_PAYMENT')
              OR (booking_flow_version = 2 AND status = 'PENDING_CONFIRMATION')
              OR (booking_flow_version = 3 AND status = 'PENDING_PAYMENT')
              OR (start_at < ${input.end_at} AND end_at > ${input.start_at})
            )
            ORDER BY id ASC FOR UPDATE`;
          if (facility.status !== 'ACTIVE' || facility.owner.user.status !== 'ACTIVE') throw fail('FACILITY_UNAVAILABLE');
          if (court.status !== 'ACTIVE') throw fail('COURT_UNAVAILABLE');
          validateTime(input, facility, now);
          if (flowVersion === BOOKING_FLOW_V3 && flowVariant === BOOKING_V3_VARIANT_VIETQR
              && input.start_at <= new Date(+now + bookingDomainConfig.transferClaimHoldMinutes * 60000)) {
            throw fail('PAYMENT_WINDOW_TOO_SHORT', 422);
          }
          if (directContact && (!directContactValue(facility.phone)
            || ((!termsV2 || facility.zalo_contact != null) && !directContactValue(facility.zalo_contact)))) throw fail('DIRECT_CONTACT_NOT_CONFIGURED');
          await expire(tx, related, now);
          const range = { court_id: court.id, start_at: { lt: input.end_at }, end_at: { gt: input.start_at } };
          const occupied = await tx.booking.count({ where: { ...range, OR: [
            { status: 'CONFIRMED' },
            { booking_flow_version: BOOKING_FLOW_V1, status: 'PENDING_CONFIRMATION' },
            { booking_flow_version: BOOKING_FLOW_V1, status: 'PENDING_PAYMENT', expires_at: { gt: now } },
            { booking_flow_version: BOOKING_FLOW_V2, status: 'PENDING_CONFIRMATION', confirmation_expires_at: { gt: now } },
            { booking_flow_version: BOOKING_FLOW_V3, status: { in: ['PENDING_PAYMENT', 'PENDING_CONFIRMATION', 'PAYMENT_ISSUE'] } },
          ] } });
          if (occupied || await tx.courtBlock.count({ where: range })) throw fail('SLOT_UNAVAILABLE');
          const rules = await tx.priceRule.findMany({ where: { facility_id: facility.id } });
          const { slots, ...amounts } = priceSlots(input, rules, { totalOnly: termsV2 });
          let bank = null;
          if (!directContact) {
            bank = await tx.bankAccount.findUnique({ where: { facility_id: facility.id } });
            if (!bank) throw fail('BANK_ACCOUNT_NOT_CONFIGURED');
            try { legacyBankSnapshotInput({ bank_name: bank.bank_name, account_number: bank.account_number, account_holder: bank.account_holder }); }
            catch { throw fail('BANK_ACCOUNT_NOT_CONFIGURED'); }
            if (flowVersion === BOOKING_FLOW_V3) {
              try { validateVietqrAccount(bank); } catch { throw fail('BANK_ACCOUNT_NOT_CONFIGURED'); }
            }
          }
          const policy = await tx.cancellationPolicy.findUnique({ where: { facility_id: facility.id } });
          const lifecycle = creationLifecycle(flowVersion, now, confirmationHoldMinutes, flowVariant);
          const booking = await tx.booking.create({ data: {
            ...terms,
            customer_id: BigInt(actor.user.id), court_id: court.id, start_at: input.start_at, end_at: input.end_at,
            booking_flow_version: flowVersion, booking_flow_variant: flowVariant,
            create_request_id: directContact ? input.create_request_id : null,
            status: lifecycle.status,
            created_at: now,
            // V2 never reads this legacy field; it remains non-null for backward schema compatibility.
            expires_at: lifecycle.expires_at,
            confirmation_expires_at: lifecycle.confirmation_expires_at,
            ...amounts,
            facility_name_snapshot: facility.name, facility_address_snapshot: facility.address, court_name_snapshot: court.name,
            facility_phone_snapshot: flowVersion === BOOKING_FLOW_V3 ? facility.phone : null,
            facility_zalo_snapshot: directContact ? facility.zalo_contact : null,
            bank_name_snapshot: bank?.bank_name ?? null, bank_bin_snapshot: flowVersion === BOOKING_FLOW_V3 && !directContact ? bank.bank_bin : null,
            account_number_snapshot: bank?.account_number ?? null, account_holder_snapshot: bank?.account_holder ?? null,
            transfer_reference_snapshot: flowVersion === BOOKING_FLOW_V3 && !directContact ? 'CLDN PENDING' : null,
            qr_image_path_snapshot: bank?.qr_image_path ?? null, cancellation_cutoff_hours_snapshot: policy?.cutoff_hours ?? null,
          }, select: { id: true } });
          if (flowVersion === BOOKING_FLOW_V3 && !directContact) await tx.booking.update({ where: { id: booking.id }, data: { transfer_reference_snapshot: `CLDN ${booking.id}` } });
          await tx.bookingSlot.createMany({ data: slots.map(slot => ({ ...slot, booking_id: booking.id, created_at: now, updated_at: now })) });
          const savedSlots = await tx.bookingSlot.findMany({ where: { booking_id: booking.id }, select: { id: true, start_at: true }, orderBy: { start_at: 'asc' } });
          await tx.courtSlotLock.createMany({ data: savedSlots.map(slot => ({ court_id: court.id, start_at: slot.start_at, booking_slot_id: slot.id, created_at: now, updated_at: now })) });
          if (directContact) {
            if (!termsV2) await tx.bookingReconciliationEvent.create({ data: {
              booking_id: booking.id, actor_user_id: BigInt(actor.user.id), action: 'CUSTOMER_DIRECT_BOOKING_CREATED',
              previous_status: 'PENDING_CONFIRMATION', next_status: 'PENDING_CONFIRMATION', created_at: now,
            } });
            await tx.notification.create({ data: {
              recipient_id: facility.owner_id, event_type: 'BOOKING_DIRECT_CREATED', event_key: `booking:${booking.id}:direct-created`,
              title: 'C\u00f3 booking m\u1edbi ch\u1edd x\u1eed l\u00fd',
              message: termsV2 ? `Booking #${booking.id} đang chờ chủ sân xác nhận.`
                : `Booking #${booking.id} \u0111ang ch\u1edd x\u00e1c nh\u1eadn ti\u1ec1n c\u1ecdc.`,
              booking_id: booking.id, facility_id: facility.id, created_at: now, updated_at: now,
            } });
          }
          return await envelope(await tx.booking.findUnique({ where: { id: booking.id }, select: createFields }), now, qrStorage);
        }, options);
      } catch (error) {
        if (isSlotConflict(error)) throw fail('SLOT_UNAVAILABLE');
        throw error;
      }
    },
    async byCreateRequest(actor, createRequestId) {
      return db.$transaction(async tx => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const now = await clock(tx);
        await actorCheck(tx, actor, now);
        const row = await tx.booking.findFirst({ where: {
          customer_id: BigInt(actor.user.id), booking_flow_version: BOOKING_FLOW_V3,
          booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, create_request_id: createRequestId,
        }, select: createFields });
        if (!row) throw missing();
        return envelope(row, now, qrStorage);
      }, { ...options, isolationLevel: 'RepeatableRead' });
    },
    async detail(actor, id) {
      const initial = await db.booking.findFirst({ where: { id, customer_id: BigInt(actor.user.id) },
        select: { court_id: true, court: { include: courtInclude } } });
      if (!initial) throw missing();
      return db.$transaction(async tx => {
        await lockCourt(tx, actor, initial.court);
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id} FOR UPDATE`;
        const now = await clock(tx);
        await actorCheck(tx, actor, now);
        const row = await tx.booking.findFirst({ where: { id, customer_id: BigInt(actor.user.id), court_id: initial.court_id },
          select: { id: true, booking_flow_version: true, booking_flow_variant: true, status: true, expires_at: true, confirmation_expires_at: true } });
        if (!row) throw missing();
        await expire(tx, [row], now);
        return await envelope(await tx.booking.findUnique({ where: { id }, select: createFields }), now, qrStorage);
      }, options);
    },
    async cancel(actor, id, reason) {
      const initial = await db.booking.findFirst({ where: { id, customer_id: BigInt(actor.user.id) }, include: { court: { include: courtInclude } } });
      if (!initial) throw missing();
      const result = await db.$transaction(async tx => {
        await lockCourt(tx, actor, initial.court);
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM payment_proofs WHERE booking_id = ${id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM refunds WHERE booking_id = ${id} FOR UPDATE`;
        await lockBookingSlotLocks(tx, id);
        const now = await clock(tx);
        await actorCheck(tx, actor, now);
        const booking = await tx.booking.findFirst({ where: { id, customer_id: BigInt(actor.user.id), court_id: initial.court_id } });
        if (!booking) throw missing();
        if (booking.booking_contract === 'TERMS_V2' || booking.deposit_amount === null) return { error: 'INVALID_BOOKING_FLOW' };
        const direct = booking.booking_flow_version === BOOKING_FLOW_V3 && booking.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT;
        if (direct && booking.status === 'PENDING_CONFIRMATION') {
          if (!reason || typeof reason !== 'object') return { error: 'CANCELLATION_REASON_REQUIRED' };
          const action = reason.deposit_transfer_status === 'TRANSFERRED_UNCONFIRMED'
            ? 'CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED' : 'CUSTOMER_DIRECT_BOOKING_CANCELLED';
          const cancelled = await tx.booking.update({ where: { id }, data: {
            status: 'CANCELLED', cancelled_at: now, cancelled_by: 'CUSTOMER', cancellation_reason: reason.reason, updated_at: now,
          } });
          await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: id } } });
          await tx.bookingReconciliationEvent.create({ data: {
            booking_id: id, actor_user_id: BigInt(actor.user.id), action,
            previous_status: 'PENDING_CONFIRMATION', next_status: 'CANCELLED', reason: reason.reason, created_at: now,
          } });
          await tx.notification.create({ data: {
            recipient_id: initial.court.facility.owner_id, event_type: 'BOOKING_DIRECT_CUSTOMER_CANCELLED',
            event_key: `booking:${id}:direct-customer-cancelled`, title: 'Kh\u00e1ch h\u00e0ng \u0111\u00e3 h\u1ee7y booking',
            message: reason.deposit_transfer_status === 'TRANSFERRED_UNCONFIRMED'
              ? `Booking #${id} \u0111\u00e3 h\u1ee7y; kh\u00e1ch khai b\u00e1o \u0111\u00e3 chuy\u1ec3n c\u1ecdc v\u00e0 c\u1ea7n \u0111\u1ed1i so\u00e1t.`
              : `Booking #${id} \u0111\u00e3 \u0111\u01b0\u1ee3c kh\u00e1ch h\u00e0ng h\u1ee7y.`,
            booking_id: id, facility_id: initial.court.facility.id, created_at: now, updated_at: now,
          } });
          return { data: { booking: {
            id: String(cancelled.id), status: cancelled.status, cancelled_by: cancelled.cancelled_by,
            cancellation_reason: cancelled.cancellation_reason, cancelled_at: cancelled.cancelled_at,
            deposit_transfer_status: reason.deposit_transfer_status,
          }, refund: null }, meta: { server_time: now.toISOString() } };
        }
        if (direct && typeof reason === 'object') return { error: 'INVALID_BOOKING_STATE' };
        if (!direct && typeof reason === 'object') return { error: 'INVALID_BOOKING_FLOW' };
        if (isExpiredHold(booking, now)) {
          await expire(tx, [booking], now);
          return { error: 'BOOKING_EXPIRED' };
        }
        if (booking.status === 'EXPIRED') return { error: 'BOOKING_EXPIRED' };
        if (booking.status === 'PENDING_CONFIRMATION') return { error: 'CANCELLATION_NOT_ALLOWED' };
        const proof = await tx.paymentProof.findUnique({ where: { booking_id: id } });
        if (booking.status === 'CONFIRMED') {
          const eligibilityError = confirmedCancellationError(booking, now);
          if (eligibilityError) return { error: eligibilityError };
          const paymentConfirmed = booking.booking_flow_version === 1
            ? proof?.status === 'APPROVED'
            : booking.booking_flow_version === 2
              ? booking.confirmed_at && booking.confirmed_by_user_id
              : booking.booking_flow_version === 3 && booking.confirmed_at && booking.confirmed_by_user_id
                && await tx.bookingReconciliationEvent.count({ where: { booking_id: id,
                  action: booking.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT
                    ? 'OWNER_DIRECT_DEPOSIT_CONFIRMED' : 'OWNER_PAYMENT_CONFIRMED' } }) === 1;
          if (!paymentConfirmed) return { error: 'INCONSISTENT_PAYMENT_STATE' };
          if (await tx.refund.findUnique({ where: { booking_id: id } })) return { error: 'INCONSISTENT_PAYMENT_STATE' };
          const cancelled = await tx.booking.update({ where: { id }, data: {
            status: 'CANCELLED', cancelled_at: now, cancelled_by: 'CUSTOMER', cancellation_reason: reason, updated_at: now,
          } });
          const refund = await tx.refund.create({ data: {
            booking_id: id, amount: booking.deposit_amount, status: 'PENDING',
            reason: reason || 'Khách hàng hủy booking theo chính sách.', requested_at: now, created_at: now, updated_at: now,
          } });
          await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: id } } });
          return { data: { booking: {
            id: String(cancelled.id), status: cancelled.status, cancelled_by: cancelled.cancelled_by,
            cancellation_reason: cancelled.cancellation_reason, cancelled_at: cancelled.cancelled_at,
          }, refund: { id: String(refund.id), booking_id: String(refund.booking_id), amount: refund.amount.toString(), status: refund.status, requested_at: refund.requested_at } }, meta: { server_time: now.toISOString() } };
        }
        if (booking.status !== 'PENDING_PAYMENT') return { error: 'INVALID_BOOKING_STATE' };
        if (proof) return { error: 'CANCELLATION_NOT_ALLOWED' };
        const cancelled = await tx.booking.update({ where: { id }, data: {
          status: 'CANCELLED', cancelled_at: now, cancelled_by: 'CUSTOMER', cancellation_reason: reason, updated_at: now,
        } });
        await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: id } } });
        return { data: { booking: {
          id: String(cancelled.id), status: cancelled.status, cancelled_by: cancelled.cancelled_by,
          cancellation_reason: cancelled.cancellation_reason, cancelled_at: cancelled.cancelled_at,
        }, refund: null }, meta: { server_time: now.toISOString() } };
      }, options);
      if (result.error) throw fail(result.error);
      return result;
    },
    async claimTransfer(actor, id) {
      const initial = await db.booking.findFirst({ where: { id, customer_id: BigInt(actor.user.id) }, include: { court: { include: courtInclude } } });
      if (!initial) throw missing();
      const result = await db.$transaction(async tx => {
        await lockCourt(tx, actor, initial.court);
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id} FOR UPDATE`;
        const now = await clock(tx); await actorCheck(tx, actor, now);
        const booking = await tx.booking.findFirst({ where: { id, customer_id: BigInt(actor.user.id), court_id: initial.court_id } });
        if (!booking) throw missing();
        if (booking.booking_contract === 'TERMS_V2' || booking.booking_flow_version !== BOOKING_FLOW_V3
          || booking.booking_flow_variant !== BOOKING_V3_VARIANT_VIETQR) return { error: 'INVALID_BOOKING_FLOW' };
        if (booking.status === 'PENDING_CONFIRMATION' && booking.transfer_claimed_at) return await envelope(await tx.booking.findUnique({ where: { id }, select: detailFields }), now, qrStorage);
        if (isExpiredHold(booking, now)) { await expire(tx, [booking], now); return { error: 'BOOKING_EXPIRED' }; }
        if (booking.status !== 'PENDING_PAYMENT') return { error: 'INVALID_BOOKING_STATE' };
        await tx.booking.update({ where: { id }, data: { status: 'PENDING_CONFIRMATION', transfer_claimed_at: now, updated_at: now } });
        await tx.bookingReconciliationEvent.create({ data: { booking_id: id, actor_user_id: BigInt(actor.user.id), action: 'CUSTOMER_TRANSFER_CLAIMED', previous_status: 'PENDING_PAYMENT', next_status: 'PENDING_CONFIRMATION', created_at: now } });
        await tx.notification.create({ data: { recipient_id: initial.court.facility.owner_id, event_type: 'BOOKING_V3_TRANSFER_CLAIMED', event_key: `booking:${id}:transfer-claimed`, title: 'Khach hang khai bao da chuyen khoan', message: `Booking #${id} dang cho doi soat tien coc.`, booking_id: id, created_at: now, updated_at: now } });
        return await envelope(await tx.booking.findUnique({ where: { id }, select: detailFields }), now, qrStorage);
      }, options);
      if (result.error) throw fail(result.error);
      return result;
    },
    async requestPaymentRecheck(actor, id) {
      const initial = await db.booking.findFirst({ where: { id, customer_id: BigInt(actor.user.id) }, include: { court: { include: courtInclude } } });
      if (!initial) throw missing();
      const result = await db.$transaction(async tx => {
        await lockCourt(tx, actor, initial.court);
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id} FOR UPDATE`;
        const now = await clock(tx); await actorCheck(tx, actor, now);
        const booking = await tx.booking.findFirst({ where: { id, customer_id: BigInt(actor.user.id), court_id: initial.court_id } });
        if (!booking) throw missing();
        if (booking.booking_contract === 'TERMS_V2') return { error: 'INVALID_BOOKING_FLOW' };
        if (booking.booking_flow_version !== BOOKING_FLOW_V3 || booking.booking_flow_variant !== BOOKING_V3_VARIANT_VIETQR
            || booking.status !== 'PAYMENT_ISSUE') return { error: 'INVALID_BOOKING_STATE' };
        const cooldown = bookingDomainConfig.paymentRecheckCooldownMinutes * 60000;
        if (booking.payment_recheck_requested_at && +now < +booking.payment_recheck_requested_at + cooldown) return { error: 'PAYMENT_RECHECK_RATE_LIMITED' };
        await tx.booking.update({ where: { id }, data: { payment_recheck_requested_at: now, updated_at: now } });
        await tx.bookingReconciliationEvent.create({ data: { booking_id: id, actor_user_id: BigInt(actor.user.id), action: 'CUSTOMER_RECHECK_REQUESTED', previous_status: 'PAYMENT_ISSUE', next_status: 'PAYMENT_ISSUE', created_at: now } });
        await tx.notification.create({ data: { recipient_id: initial.court.facility.owner_id, event_type: 'BOOKING_V3_RECHECK_REQUESTED', event_key: `booking:${id}:recheck:${now.toISOString().slice(0,16)}`, title: 'Yeu cau kiem tra lai giao dich', message: `Vui long doi soat lai booking #${id}.`, booking_id: id, created_at: now, updated_at: now } });
        return await envelope(await tx.booking.findUnique({ where: { id }, select: detailFields }), now, qrStorage);
      }, options);
      if (result.error) throw fail(result.error);
      return result;
    },
    list(actor, query) {
      return db.$transaction(async tx => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const now = await clock(tx);
        await actorCheck(tx, actor, now);
        const where = { customer_id: BigInt(actor.user.id) };
        const select = termsSchema ? { ...summaryFields, booking_contract:true, accepted_terms_text:true,
          accepted_terms_revision:true, terms_accepted_at:true, rejected_at:true, rejection_reason:true } : summaryFields;
        const rows = await tx.booking.findMany({ where, select, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.page_size, take: query.page_size });
        const total = await tx.booking.count({ where });
        return { data: rows.map(row => present(row, now)), meta: { server_time: now.toISOString(), ...query, total } };
      }, { ...options, isolationLevel: 'RepeatableRead' });
    },
  };
}
import { assertDirectPendingBudget } from './direct-pending-budget.js';
