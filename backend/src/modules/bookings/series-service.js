import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { acceptedTermsSnapshot, readBookingTerms } from './facility-terms.js';
import { assertDirectPendingBudget } from './direct-pending-budget.js';
import { legacyBankSnapshotInput } from './legacy-bank.js';
import { assertFacilityBookingEligible, readFacilityBookingEligibility } from './facility-eligibility.js';
import { fail, minute, local, priceSlots, confirmedCancellationError } from './rules.js';
import { options, clock, missing, courtInclude, actorCheck, lockCourt, expire } from './transaction.js';
import { isSlotConflict } from './service.js';
import { BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT, bookingDomainConfig } from './config.js';
import { AuthError } from '../auth/errors.js';
import { seriesReference } from './series-validation.js';

const txOptions = { ...options, timeout: 60000 };
const quoteOptions = { ...options, isolationLevel: 'RepeatableRead' };
const id = value => String(value);
const money = value => value?.toString() ?? null;
// Prior to Migration 9 every series is V2. JSON lookup avoids binding a missing column.
const listFlowVersion = Prisma.sql`COALESCE((to_jsonb(bs)->>'booking_flow_version')::smallint, 2)`;
const listColumns = Prisma.sql`bs.id, bs.status, bs.weekday, bs.starts_on, bs.ends_on, bs.start_time, bs.end_time,
  bs.occurrence_count, bs.total_amount, bs.deposit_amount, bs.remaining_amount, bs.confirmation_expires_at,
  bs.created_at, bs.facility_id, bs.court_id, bs.facility_name_snapshot, bs.facility_address_snapshot,
  bs.court_name_snapshot, bs.bank_name_snapshot, bs.account_number_snapshot, bs.account_holder_snapshot,
  bs.qr_image_path_snapshot, bs.confirmed_at, bs.confirmed_by_user_id, bs.rejected_at, bs.rejection_reason,
  ${listFlowVersion} AS booking_flow_version, to_jsonb(bs)->>'booking_flow_variant' AS booking_flow_variant,
  to_jsonb(bs)->>'create_request_id' AS create_request_id, to_jsonb(bs)->>'booking_contract' AS booking_contract,
  to_jsonb(bs)->>'facility_phone_snapshot' AS facility_phone_snapshot, to_jsonb(bs)->>'facility_zalo_snapshot' AS facility_zalo_snapshot,
  to_jsonb(bs)->>'accepted_terms_text' AS accepted_terms_text, to_jsonb(bs)->>'accepted_terms_revision' AS accepted_terms_revision,
  to_jsonb(bs)->>'terms_accepted_at' AS terms_accepted_at, to_jsonb(bs)->>'cancelled_at' AS cancelled_at,
  to_jsonb(bs)->>'cancelled_by' AS cancelled_by, to_jsonb(bs)->>'cancellation_reason' AS cancellation_reason,
  to_jsonb(bs)->>'deposit_transfer_status' AS deposit_transfer_status`;
function aggregatePrices(rows, totalOnly) {
  const sum = key => rows.reduce((total, row) => total + BigInt(row.priced[key]), 0n);
  const total = sum('total_amount');
  const deposit = totalOnly ? null : sum('deposit_amount');
  const remaining = totalOnly ? null : sum('remaining_amount');
  if ([total, deposit, remaining].some(value => value !== null && value > 999999999999n)) {
    throw fail('BOOKING_AMOUNT_TOO_LARGE', 422);
  }
  return { total_amount: money(total), deposit_amount: money(deposit), remaining_amount: money(remaining) };
}
const isoDate = value => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
const hhmm = value => (value instanceof Date ? value.toISOString().slice(11, 16) : String(value).slice(0, 5));
const invalidState = code => new AuthError(409, code, code === 'BOOKING_EXPIRED' ? 'Lịch cố định đã hết hạn xác nhận.' : 'Trạng thái lịch cố định không cho phép thao tác này.');

function childDto(row, series, now) {
  const deadline = row.cancellation_cutoff_hours_snapshot == null ? null : new Date(+row.start_at-row.cancellation_cutoff_hours_snapshot*3600000);
  const block = series.booking_contract==='TERMS_V2'||series.status!=='CONFIRMED'||row.status!=='CONFIRMED'?'INVALID_BOOKING_STATE'
    : row.cancellation_cutoff_hours_snapshot==null?'CANCELLATION_POLICY_NOT_CONFIGURED'
      : now&&now>=deadline?'CANCELLATION_DEADLINE_PASSED':null;
  return { booking_id:id(row.id),start_at:row.start_at,end_at:row.end_at,total_amount:money(row.total_amount),deposit_amount:money(row.deposit_amount),remaining_amount:money(row.remaining_amount),status:row.status,
    can_cancel:block===null,cancellation_deadline:deadline,cancellation_block_reason:block,cancelled_at:row.cancelled_at??null,cancelled_by:row.cancelled_by??null,cancellation_reason:row.cancellation_reason??null,
    refund:row.refund?{id:id(row.refund.id),booking_id:id(row.refund.booking_id),amount:money(row.refund.amount),status:row.refund.status,reason:row.refund.reason,requested_at:row.refund.requested_at,proof_submitted_at:row.refund.proof_submitted_at,confirmed_at:row.refund.confirmed_at,refunded_at:row.refund.refunded_at}:null };
}
function seriesDto(row, children = row.bookings || [], storage = null, serverTime = null) {
  const direct = row.booking_flow_version === BOOKING_FLOW_V3 && row.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT;
  const qrExpiresAt = row.qr_image_path_snapshot && storage && serverTime
    ? new Date(serverTime.getTime() + 300000)
    : null;
  return { id: id(row.id), status: row.status,
    ...(row.booking_contract === 'TERMS_V2' ? { booking_contract: row.booking_contract,
      accepted_terms: { text: row.accepted_terms_text, revision: row.accepted_terms_revision, accepted_at: row.terms_accepted_at } } : {}),
    booking_flow_version: row.booking_flow_version ?? 2,
    booking_flow_variant: row.booking_flow_variant ?? null, create_request_id: row.create_request_id ?? null,
    weekday: row.weekday, start_date: isoDate(row.starts_on), end_date: isoDate(row.ends_on),
    start_time: hhmm(row.start_time), end_time: hhmm(row.end_time), occurrence_count: row.occurrence_count,
    total_amount: money(row.total_amount), deposit_amount: money(row.deposit_amount), remaining_amount: money(row.remaining_amount),
    confirmation_expires_at: row.confirmation_expires_at, transfer_reference: direct ? null : seriesReference(row.id), created_at: row.created_at,
    facility: { id: id(row.facility_id), name: row.facility_name_snapshot, address: row.facility_address_snapshot },
    court: { id: id(row.court_id), name: row.court_name_snapshot },
    contact: direct ? { phone: row.facility_phone_snapshot, zalo: row.facility_zalo_snapshot ?? null } : null,
    bank: direct ? null : { bank_name: row.bank_name_snapshot, account_number: row.account_number_snapshot, account_holder: row.account_holder_snapshot,
      has_qr_image: Boolean(row.qr_image_path_snapshot),
      qr_image_url: qrExpiresAt ? storage.privateUrl(row.qr_image_path_snapshot, 'image/png', Math.floor(qrExpiresAt.getTime() / 1000)) : null,
      qr_image_expires_at: qrExpiresAt?.toISOString() ?? null },
    confirmed_at: row.confirmed_at, confirmed_by_user_id: row.confirmed_by_user_id == null ? null : id(row.confirmed_by_user_id),
    rejected_at: row.rejected_at, rejection_reason: row.rejection_reason,
    cancelled_at: row.cancelled_at ?? null, cancelled_by: row.cancelled_by ?? null,
    cancellation_reason: row.cancellation_reason ?? null, deposit_transfer_status: row.deposit_transfer_status ?? null,
    occurrences: children.map(child=>childDto(child,row,serverTime)) };
}
const childInclude={refund:{select:{id:true,booking_id:true,amount:true,status:true,reason:true,requested_at:true,proof_submitted_at:true,confirmed_at:true,refunded_at:true}}};
const overlaps = (row, occurrence) => row.start_at < occurrence.end_at && row.end_at > occurrence.start_at;
const effective = (row, now) => row.status === 'CONFIRMED' ||
  (row.booking_flow_version === 1 && row.status === 'PENDING_CONFIRMATION') ||
  (row.booking_flow_version === 1 && row.status === 'PENDING_PAYMENT' && row.expires_at > now) ||
  (row.booking_flow_version === 2 && row.status === 'PENDING_CONFIRMATION' && row.confirmation_expires_at > now) ||
  (row.booking_flow_version === 3 && row.booking_flow_variant === 'DIRECT_OWNER_CONTACT' && ['PENDING_CONFIRMATION','PAYMENT_ISSUE'].includes(row.status)) ||
  (row.booking_flow_version === 3 && row.booking_flow_variant !== 'DIRECT_OWNER_CONTACT' && row.status === 'PENDING_PAYMENT' && row.expires_at > now);

const quoteOccurrence = row => ({ start_at:row.occurrence.start_at,end_at:row.occurrence.end_at,total_amount:money(row.priced.total_amount),deposit_amount:money(row.priced.deposit_amount),remaining_amount:money(row.priced.remaining_amount) });

async function expireSeries(tx, series, now) {
  if (!series || series.booking_flow_version === BOOKING_FLOW_V3 || series.status !== 'PENDING_CONFIRMATION' || series.confirmation_expires_at > now) return false;
  const childIds = (series.bookings || await tx.booking.findMany({ where: { booking_series_id: series.id }, select: { id: true } })).map(row => row.id);
  await tx.bookingSeries.updateMany({ where: { id: series.id, status: 'PENDING_CONFIRMATION', confirmation_expires_at: { lte: now } }, data: { status: 'EXPIRED', updated_at: now } });
  await tx.booking.updateMany({ where: { id: { in: childIds }, status: 'PENDING_CONFIRMATION' }, data: { status: 'EXPIRED', expired_at: now, updated_at: now } });
  await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: { in: childIds } } } });
  return true;
}
function ownerSessionCheck(exclusiveRoles) {
 return async function checkOwner(tx, actor, now) {
  const session = await tx.authSession.findUnique({ where: { id: actor.id }, include: { user: { include: { ownerProfile: { select: { user_id: true } } } } } });
  if (!session || session.user_id !== BigInt(actor.user.id) || session.revoked_at || session.expires_at <= now || session.user.status !== 'ACTIVE') throw new AuthError(401, 'SESSION_EXPIRED', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
  const allowed = exclusiveRoles ? session.user.role === 'OWNER' : session.user.role === 'CUSTOMER' && Boolean(session.user.ownerProfile);
  if (!allowed) throw new AuthError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
 };
}
export function createBookingSeriesService(db, qrStorage, config = {}) {
  const checkOwner = ownerSessionCheck(config.exclusiveRoles === true);
  const holdMinutes = config.confirmationHoldMinutes ?? bookingDomainConfig.confirmationHoldMinutes;
  const termsV2 = config.bookingTermsV2Enabled === true;
  if (termsV2 && config.bookingTermsV2SchemaVerified !== true) throw new Error('TERMS_V2_SCHEMA_NOT_VERIFIED');
  if (termsV2 && config.exclusiveRoles !== true) throw new Error('TERMS_V2_REQUIRES_EXCLUSIVE_ROLES');
  const directEnabled = config.recurringV3DirectEnabled === true && termsV2 && config.exclusiveRoles === true;
  const cancellationClock = config.cancellationClock ?? clock;
  const termsColumns = config.bookingTermsV2SchemaVerified === true ? {
    booking_contract:true,booking_flow_version:true,booking_flow_variant:true,create_request_id:true,
    accepted_terms_text:true,accepted_terms_revision:true,terms_accepted_at:true,
    facility_phone_snapshot:true,facility_zalo_snapshot:true,cancelled_at:true,cancelled_by:true,
    cancellation_reason:true,deposit_transfer_status:true,
  } : {};
  const seriesDetailSelect = {
    id:true,status:true,weekday:true,starts_on:true,ends_on:true,start_time:true,end_time:true,
    occurrence_count:true,total_amount:true,deposit_amount:true,remaining_amount:true,confirmation_expires_at:true,created_at:true,
    facility_id:true,court_id:true,facility_name_snapshot:true,facility_address_snapshot:true,court_name_snapshot:true,
    bank_name_snapshot:true,account_number_snapshot:true,account_holder_snapshot:true,qr_image_path_snapshot:true,
    confirmed_at:true,confirmed_by_user_id:true,rejected_at:true,rejection_reason:true,...termsColumns,
    bookings:{orderBy:{start_at:'asc'},select:{
      id:true,start_at:true,end_at:true,total_amount:true,deposit_amount:true,remaining_amount:true,status:true,
      cancellation_cutoff_hours_snapshot:true,cancelled_at:true,cancelled_by:true,cancellation_reason:true,...childInclude,
    }},
  };
  async function initialCustomer(actor, seriesId) {
    const row = await db.bookingSeries.findFirst({ where: { id: seriesId, customer_id: BigInt(actor.user.id) },
      select: { facility_id:true, court_id:true, facility:{select:{owner_id:true}} } });
    if (!row) throw missing(); return row;
  }
  async function initialOwner(actor, seriesId) {
    const row = await db.bookingSeries.findFirst({ where: { id: seriesId, facility: { owner_id: BigInt(actor.user.id) } },
      select: { customer_id:true, facility_id:true, court_id:true } });
    if (!row) throw missing(); return row;
  }
  async function ownerAction(actor, seriesId, action, reason, occurrenceId = null) {
    const initial = await initialOwner(actor, seriesId);
    const result = await db.$transaction(async tx => {
      const userIds = [...new Set([BigInt(actor.user.id), initial.customer_id])].sort((a,b)=>a<b?-1:a>b?1:0);
      for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${initial.facility_id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM courts WHERE id = ${initial.court_id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM booking_series WHERE id = ${seriesId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM bookings WHERE booking_series_id = ${seriesId} ORDER BY id FOR UPDATE`;
      const now = await clock(tx); await checkOwner(tx, actor, now);
      const series = await tx.bookingSeries.findFirst({ where: { id: seriesId, facility: { owner_id: BigInt(actor.user.id) } }, include: { bookings: { orderBy: { start_at: 'asc' } } } });
      if (!series || series.facility_id !== initial.facility_id || series.court_id !== initial.court_id) throw missing();
      if (action === 'cancel') {
        if (config.bookingTermsV2SchemaVerified !== true || series.booking_contract !== 'TERMS_V2') throw fail('INVALID_BOOKING_FLOW');
        if (occurrenceId !== null && !series.bookings.some(row=>row.id===occurrenceId)) throw missing();
        if (series.status !== 'CONFIRMED') throw invalidState('INVALID_SERIES_STATE');
        const eligible = series.bookings.filter(row => row.booking_contract === 'TERMS_V2' && row.status === 'CONFIRMED'
          && row.start_at > now && (occurrenceId === null || row.id === occurrenceId));
        if (!eligible.length) throw fail('NO_ELIGIBLE_OCCURRENCES');
        const ids = eligible.map(row=>row.id);
        const data = {status:'CANCELLED',cancelled_at:now,cancelled_by:'OWNER',cancellation_reason:reason,updated_at:now};
        await tx.booking.updateMany({where:{id:{in:ids},booking_series_id:seriesId},data});
        await tx.courtSlotLock.deleteMany({where:{bookingSlot:{booking_id:{in:ids}}}});
        const allCancelled = series.bookings.every(row=>row.status==='CANCELLED'||ids.includes(row.id));
        if (allCancelled) await tx.bookingSeries.update({where:{id:seriesId},data,select:{id:true}});
        await tx.notification.create({data:{recipient_id:series.customer_id,event_type:'BOOKING_SERIES_TERMS_OWNER_CANCELLED',
          event_key:`booking-series:${seriesId}:owner-cancel:${ids[0]}`,
          title:'Chủ sân đã hủy buổi đặt',message:`Đã hủy ${ids.length} buổi trong lịch cố định #${seriesId}.`,
          booking_series_id:seriesId,facility_id:series.facility_id,created_at:now,updated_at:now},select:{id:true}});
        return {data:{id:String(seriesId),status:allCancelled?'CANCELLED':'CONFIRMED',
          cancelled_booking_ids:ids.map(String),cancelled_count:ids.length,preserved_count:series.bookings.length-ids.length},
        meta:{server_time:now.toISOString()}};
      }
      if (await expireSeries(tx, series, now)) return { error: 'BOOKING_EXPIRED' };
      if (series.status !== 'PENDING_CONFIRMATION' || series.bookings.length !== series.occurrence_count || series.bookings.some(row => row.status !== 'PENDING_CONFIRMATION')) throw invalidState('INVALID_SERIES_STATE');
      const direct = series.booking_flow_version === BOOKING_FLOW_V3 && series.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT;
      const terms = series.booking_contract === 'TERMS_V2';
      if (terms && config.bookingTermsV2SchemaVerified !== true) throw fail('TERMS_V2_SCHEMA_NOT_VERIFIED',503);
      if (terms && series.bookings.some(row => row.booking_contract !== 'TERMS_V2')) throw invalidState('INVALID_SERIES_STATE');
      if (direct && action === 'confirm' && series.bookings.some(row => row.start_at <= now)) return { error: 'SERIES_CONFIRMATION_DEADLINE_PASSED' };
      const status = action === 'confirm' ? 'CONFIRMED' : 'REJECTED';
      await tx.bookingSeries.update({ where: { id: series.id }, data: action === 'confirm'
        ? { status, confirmed_at: now, confirmed_by_user_id: BigInt(actor.user.id), updated_at: now }
        : { status, rejected_at: now, rejection_reason: reason, updated_at: now } });
      await tx.booking.updateMany({ where: { booking_series_id: series.id, status: 'PENDING_CONFIRMATION' }, data: action === 'confirm'
        ? { status, confirmed_at: now, confirmed_by_user_id: BigInt(actor.user.id), updated_at: now }
        : { status, rejected_at: now, rejection_reason: reason, updated_at: now } });
      if (action === 'reject') await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking: { booking_series_id: series.id } } } });
      if (direct) {
        if (!terms) await tx.bookingReconciliationEvent.createMany({ data: series.bookings.map(row => ({
          booking_id: row.id, actor_user_id: BigInt(actor.user.id),
          action: action === 'confirm' ? 'OWNER_DIRECT_DEPOSIT_CONFIRMED' : 'OWNER_DIRECT_BOOKING_CANCELLED',
          previous_status: 'PENDING_CONFIRMATION', next_status: status, reason: reason ?? null, created_at: now,
        })) });
        await tx.notification.create({ data: {
          recipient_id: series.customer_id,
          event_type: action === 'confirm' ? 'BOOKING_SERIES_DIRECT_CONFIRMED' : 'BOOKING_SERIES_DIRECT_REJECTED',
          event_key: `booking-series:${series.id}:${action === 'confirm' ? 'confirmed' : 'rejected'}`,
          title: action === 'confirm' ? 'Lịch cố định đã được xác nhận' : 'Lịch cố định đã bị từ chối',
          message: action === 'confirm' ? `Lịch cố định #${series.id} đã được chủ sân xác nhận.` : `Lịch cố định #${series.id} đã bị chủ sân từ chối.`,
          booking_series_id: series.id, facility_id: series.facility_id, created_at: now, updated_at: now,
        } });
      }
      const updated = await tx.bookingSeries.findUnique({ where: { id: series.id }, include: { bookings: { orderBy: { start_at: 'asc' } } } });
      return { data: seriesDto(updated,updated.bookings,qrStorage,now), meta: { server_time: now.toISOString() } };
    }, txOptions);
    if (result.error) throw invalidState(result.error); return result;
  }
  return {
    async quote(actor,input){
      if (termsV2 && !directEnabled) throw fail('RECURRING_V3_NOT_ENABLED', 409);
      return db.$transaction(async tx=>{
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const now=await clock(tx);await actorCheck(tx,actor,now);
        const court=await tx.court.findUnique({where:{id:input.court_id},include:courtInclude});
        if(!court)throw missing();
        const facility=court.facility;Object.assign(facility,await readFacilityBookingEligibility(tx,facility.id));assertFacilityBookingEligible(facility);
        if(facility.status!=='ACTIVE'||facility.owner.user.status!=='ACTIVE')throw fail('FACILITY_UNAVAILABLE');
        if(court.status!=='ACTIVE')throw fail('COURT_UNAVAILABLE');
        const first=input.occurrences[0],last=input.occurrences.at(-1);
        if(first.start_at<=now)throw fail('BOOKING_IN_PAST',422);
        if(minute(local(first.start_at))<minute(facility.opening_time)||minute(local(first.end_at))>minute(facility.closing_time))throw fail('INVALID_TIME_RANGE',422);
        const related=await tx.booking.findMany({where:{court_id:court.id,start_at:{lt:last.end_at},end_at:{gt:first.start_at}},select:{status:true,booking_flow_version:true,booking_flow_variant:true,expires_at:true,confirmation_expires_at:true,start_at:true,end_at:true}});
        if(related.some(row=>effective(row,now)&&input.occurrences.some(occurrence=>overlaps(row,occurrence))))throw fail('SLOT_UNAVAILABLE');
        const blocks=await tx.courtBlock.findMany({where:{court_id:court.id,start_at:{lt:last.end_at},end_at:{gt:first.start_at}},select:{start_at:true,end_at:true}});
        if(blocks.some(row=>input.occurrences.some(occurrence=>overlaps(row,occurrence))))throw fail('SLOT_UNAVAILABLE');
        const rules=await tx.priceRule.findMany({where:{facility_id:facility.id},select:{start_time:true,end_time:true,hourly_rate:true}});
        const priced=input.occurrences.map(occurrence=>({occurrence,priced:priceSlots(occurrence,rules,{totalOnly:termsV2})}));
        const totals=aggregatePrices(priced,termsV2);
        const terms = config.bookingTermsV2Enabled === true ? await readBookingTerms(tx, facility.id) : null;
        return{data:{court_id:id(court.id),weekday:input.weekday,start_date:input.start_date,end_date:input.end_date,start_time:input.start_time,end_time:input.end_time,occurrence_count:priced.length,occurrences:priced.map(quoteOccurrence),...totals,...(termsV2 ? { booking_contract: 'TERMS_V2', booking_terms: terms, terms_available: terms !== null } : {})},meta:{server_time:now.toISOString()}};
      },quoteOptions);
    },
    async cancelOccurrence(actor,seriesId,bookingId,reason){
      const initial=await db.bookingSeries.findFirst({where:{id:seriesId,customer_id:BigInt(actor.user.id),bookings:{some:{id:bookingId,customer_id:BigInt(actor.user.id)}}},select:{id:true,customer_id:true,facility_id:true,court_id:true,facility:{select:{owner_id:true}}}});
      if(!initial)throw missing();
      const result=await db.$transaction(async tx=>{
        const userIds=[...new Set([BigInt(actor.user.id),initial.facility.owner_id])].sort((a,b)=>a<b?-1:a>b?1:0);
        for(const userId of userIds)await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM facilities WHERE id=${initial.facility_id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM courts WHERE id=${initial.court_id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM booking_series WHERE id=${seriesId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM bookings WHERE id=${bookingId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM payment_proofs WHERE booking_id=${bookingId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM refunds WHERE booking_id=${bookingId} FOR UPDATE`;
        const now=await cancellationClock(tx);await actorCheck(tx,actor,now);
        const series=await tx.bookingSeries.findFirst({where:{id:seriesId,customer_id:BigInt(actor.user.id)},select:{id:true,status:true,confirmed_at:true,confirmed_by_user_id:true,facility_id:true,court_id:true}});
        const child=await tx.booking.findFirst({
          where:{id:bookingId,customer_id:BigInt(actor.user.id),booking_series_id:seriesId},
          select:{court_id:true,booking_flow_version:true,booking_series_id:true,status:true,confirmed_at:true,confirmed_by_user_id:true,
            start_at:true,cancellation_cutoff_hours_snapshot:true,deposit_amount:true,paymentProof:{select:{id:true}},refund:{select:{id:true}}},
        });
        if(!series||!child||series.facility_id!==initial.facility_id||series.court_id!==initial.court_id||child.court_id!==initial.court_id)throw missing();
        if(series.status!=='CONFIRMED'||child.status!=='CONFIRMED')return{error:'INVALID_BOOKING_STATE'};
        if(child.booking_flow_version!==2||child.booking_series_id===null||!series.confirmed_at||!series.confirmed_by_user_id||!child.confirmed_at||!child.confirmed_by_user_id||child.confirmed_by_user_id!==series.confirmed_by_user_id||+child.confirmed_at!==+series.confirmed_at||child.paymentProof||child.refund)return{error:'INCONSISTENT_PAYMENT_STATE'};
        const eligibility=confirmedCancellationError(child,now);if(eligibility)return{error:eligibility};
        const cancelled=await tx.booking.update({where:{id:bookingId},data:{status:'CANCELLED',cancelled_at:now,cancelled_by:'CUSTOMER',cancellation_reason:reason,updated_at:now}});
        const refund=await tx.refund.create({data:{booking_id:bookingId,amount:child.deposit_amount,status:'PENDING',reason:reason||'Khách hàng hủy một buổi trong lịch cố định theo chính sách.',requested_at:now,created_at:now,updated_at:now}});
        await tx.courtSlotLock.deleteMany({where:{bookingSlot:{booking_id:bookingId}}});
        return{data:{series:{id:id(series.id),status:series.status},occurrence:childDto({...cancelled,refund},series,now)},meta:{server_time:now.toISOString()}};
      },txOptions);
      if(result.error)throw fail(result.error);return result;
    },
    async create(actor, input) {
      if (!directEnabled) throw fail('RECURRING_V3_NOT_ENABLED', 409);
      const initial = await db.court.findUnique({ where: { id: input.court_id }, include: courtInclude });
      if (!initial) throw missing();
      const sameIntent = row => row.court_id === input.court_id && row.weekday === input.weekday
        && isoDate(row.starts_on) === input.start_date && isoDate(row.ends_on) === input.end_date
        && hhmm(row.start_time) === input.start_time && hhmm(row.end_time) === input.end_time;
      try {
        return await db.$transaction(async tx => {
          const court = await lockCourt(tx, actor, initial), facility = court.facility;
          const first = input.occurrences[0], last = input.occurrences.at(-1);
          const now = await clock(tx); await actorCheck(tx, actor, now);
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${BigInt(actor.user.id)} FOR UPDATE`;
          const replay = await tx.bookingSeries.findFirst({ where: {
            customer_id: BigInt(actor.user.id), booking_flow_version: BOOKING_FLOW_V3,
            booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, create_request_id: input.create_request_id,
          }, include: { bookings: { orderBy: { start_at: 'asc' } } } });
          if (replay) {
            if (!sameIntent(replay) || replay.booking_contract !== 'TERMS_V2'
              || input.terms_accepted !== true || replay.accepted_terms_revision !== input.terms_revision) throw fail('CREATE_REQUEST_ID_CONFLICT', 409);
            return { data: seriesDto(replay, replay.bookings, qrStorage, now), meta: { server_time: now.toISOString(), idempotent_replay: true } };
          }
          await tx.$queryRaw`SELECT bs.id FROM booking_series bs
            WHERE bs.court_id = ${court.id} AND bs.status = 'PENDING_CONFIRMATION'
              AND (bs.booking_flow_version = 2 AND bs.confirmation_expires_at <= clock_timestamp() OR EXISTS (
                SELECT 1 FROM bookings b WHERE b.booking_series_id = bs.id AND b.start_at < ${last.end_at} AND b.end_at > ${first.start_at}
              )) ORDER BY bs.id FOR UPDATE`;
          const related = await tx.$queryRaw`SELECT id, status, booking_flow_version, booking_flow_variant, expires_at, confirmation_expires_at, start_at, end_at, booking_series_id
            FROM bookings WHERE court_id = ${court.id} AND ((booking_flow_version = 1 AND status = 'PENDING_PAYMENT') OR
              (booking_flow_version = 2 AND status = 'PENDING_CONFIRMATION') OR
              (booking_flow_version = 3 AND status IN ('PENDING_PAYMENT','PENDING_CONFIRMATION','PAYMENT_ISSUE')) OR
              (start_at < ${last.end_at} AND end_at > ${first.start_at})) ORDER BY id FOR UPDATE`;
          Object.assign(facility, await readFacilityBookingEligibility(tx, facility.id));
          assertFacilityBookingEligible(facility);
          if (facility.status !== 'ACTIVE' || facility.owner.user.status !== 'ACTIVE') throw fail('FACILITY_UNAVAILABLE');
          if (court.status !== 'ACTIVE') throw fail('COURT_UNAVAILABLE');
          const contactValid = value => typeof value === 'string' && /^\+?[0-9]{8,15}$/.test(value);
          if (!contactValid(facility.phone) || (facility.zalo_contact != null && !contactValid(facility.zalo_contact))) throw fail('DIRECT_CONTACT_NOT_CONFIGURED');
          const terms = await acceptedTermsSnapshot(tx, facility.id, input);
          if (first.start_at <= now) throw fail('BOOKING_IN_PAST', 422);
          if (minute(local(first.start_at)) < minute(facility.opening_time) || minute(local(first.end_at)) > minute(facility.closing_time)) throw fail('INVALID_TIME_RANGE', 422);
          const staleSeriesIds = [...new Set(related.filter(row => row.booking_series_id && row.booking_flow_version === 2 && row.status === 'PENDING_CONFIRMATION' && row.confirmation_expires_at <= now).map(row => row.booking_series_id))];
          if (staleSeriesIds.length) await tx.bookingSeries.updateMany({ where: { id: { in: staleSeriesIds }, booking_flow_version: 2, status: 'PENDING_CONFIRMATION', confirmation_expires_at: { lte: now } }, data: { status: 'EXPIRED', updated_at: now } });
          await expire(tx, related, now);
          if (related.some(row => effective(row, now) && input.occurrences.some(occurrence => overlaps(row, occurrence)))) throw fail('SLOT_UNAVAILABLE');
          const blocks = await tx.courtBlock.findMany({ where: { court_id: court.id, start_at: { lt: last.end_at }, end_at: { gt: first.start_at } } });
          if (blocks.some(row => input.occurrences.some(occurrence => overlaps(row, occurrence)))) throw fail('SLOT_UNAVAILABLE');
          await assertDirectPendingBudget(tx, BigInt(actor.user.id), input.occurrences.length);
          const rules = await tx.priceRule.findMany({ where: { facility_id: facility.id } });
          const priced = input.occurrences.map(occurrence => ({ occurrence, priced: priceSlots(occurrence, rules, { totalOnly: true }) }));
          const policy = await tx.cancellationPolicy.findUnique({ where: { facility_id: facility.id } });
          const totals = aggregatePrices(priced, true);
          const series = await tx.bookingSeries.create({ data: { customer_id: BigInt(actor.user.id), facility_id: facility.id, court_id: court.id,
            booking_flow_version: BOOKING_FLOW_V3, booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, create_request_id: input.create_request_id,
            weekday: input.weekday, start_time: new Date(`1970-01-01T${input.start_time}:00Z`), end_time: new Date(`1970-01-01T${input.end_time}:00Z`),
            starts_on: new Date(`${input.start_date}T00:00:00Z`), ends_on: new Date(`${input.end_date}T00:00:00Z`), occurrence_count: priced.length,
            status:'PENDING_CONFIRMATION', confirmation_expires_at:null, ...totals, ...terms,
            bank_name_snapshot:null,account_number_snapshot:null,account_holder_snapshot:null,qr_image_path_snapshot:null,
            facility_phone_snapshot:facility.phone,facility_zalo_snapshot:facility.zalo_contact??null,
            facility_name_snapshot:facility.name,facility_address_snapshot:facility.address,court_name_snapshot:court.name,created_at:now,updated_at:now } });
          const children = await tx.booking.createManyAndReturn({ data: priced.map(row => ({ customer_id:BigInt(actor.user.id),court_id:court.id,booking_series_id:series.id,status:'PENDING_CONFIRMATION',
            booking_flow_version:BOOKING_FLOW_V3,booking_flow_variant:BOOKING_V3_VARIANT_DIRECT,create_request_id:randomUUID(),...terms,
            start_at:row.occurrence.start_at,end_at:row.occurrence.end_at,expires_at:null,confirmation_expires_at:null,...Object.fromEntries(Object.entries(row.priced).filter(([key])=>key!=='slots')),
            cancellation_cutoff_hours_snapshot:policy?.cutoff_hours??null,bank_name_snapshot:null,account_number_snapshot:null,account_holder_snapshot:null,qr_image_path_snapshot:null,
            facility_phone_snapshot:facility.phone,facility_zalo_snapshot:facility.zalo_contact??null,
            facility_name_snapshot:facility.name,facility_address_snapshot:facility.address,court_name_snapshot:court.name,created_at:now,updated_at:now })), select: { id:true,start_at:true } });
          const childByStart = new Map(children.map(row => [+row.start_at, row.id]));
          await tx.bookingSlot.createMany({ data: priced.flatMap(row => row.priced.slots.map(slot=>({...slot,booking_id:childByStart.get(+row.occurrence.start_at),created_at:now,updated_at:now}))) });
          const saved = await tx.bookingSlot.findMany({ where: { booking: { booking_series_id: series.id } }, select: { id:true,start_at:true }, orderBy:{start_at:'asc'} });
          await tx.courtSlotLock.createMany({ data:saved.map(slot=>({court_id:court.id,start_at:slot.start_at,booking_slot_id:slot.id,created_at:now,updated_at:now})) });
          await tx.notification.create({ data: { recipient_id:facility.owner_id,event_type:'BOOKING_SERIES_DIRECT_CREATED',event_key:`booking-series:${series.id}:direct-created`,
            title:'Có lịch cố định mới chờ xử lý',message:`Lịch cố định #${series.id} đang chờ chủ sân xác nhận.`,booking_series_id:series.id,facility_id:facility.id,created_at:now,updated_at:now } });
          const current = await tx.bookingSeries.findUnique({ where:{id:series.id},include:{bookings:{orderBy:{start_at:'asc'}}} });
          return { data:seriesDto(current, current.bookings, qrStorage, now),meta:{server_time:now.toISOString(),idempotent_replay:false} };
        },txOptions);
      } catch(error){
        if(isSlotConflict(error))throw fail('SLOT_UNAVAILABLE');
        throw error;
      }
    },
    async byCreateRequest(actor, createRequestId) {
      // The recovery key itself was added after the legacy series baseline.
      if (config.bookingTermsV2SchemaVerified !== true) throw missing();
      return db.$transaction(async tx => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const now = await clock(tx); await actorCheck(tx, actor, now);
        const row = await tx.bookingSeries.findFirst({ where: {
          customer_id: BigInt(actor.user.id), booking_flow_version: BOOKING_FLOW_V3,
          booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, create_request_id: createRequestId,
        }, select: {
          id:true,status:true,booking_flow_version:true,booking_flow_variant:true,booking_contract:true,create_request_id:true,
          accepted_terms_text:true,accepted_terms_revision:true,terms_accepted_at:true,
          weekday:true,starts_on:true,ends_on:true,start_time:true,end_time:true,occurrence_count:true,created_at:true,
          total_amount:true,deposit_amount:true,remaining_amount:true,confirmation_expires_at:true,
          facility_id:true,court_id:true,facility_name_snapshot:true,facility_address_snapshot:true,court_name_snapshot:true,
          facility_phone_snapshot:true,facility_zalo_snapshot:true,bank_name_snapshot:true,account_number_snapshot:true,
          account_holder_snapshot:true,qr_image_path_snapshot:true,confirmed_at:true,confirmed_by_user_id:true,
          rejected_at:true,rejection_reason:true,cancelled_at:true,cancelled_by:true,cancellation_reason:true,deposit_transfer_status:true,
          bookings:{orderBy:{start_at:'asc'},select:{
            id:true,start_at:true,end_at:true,total_amount:true,deposit_amount:true,remaining_amount:true,status:true,
            cancellation_cutoff_hours_snapshot:true,cancelled_at:true,cancelled_by:true,cancellation_reason:true,...childInclude,
          }},
        } });
        if (!row) throw missing();
        return { data: seriesDto(row, row.bookings, qrStorage, now), meta: { server_time: now.toISOString() } };
      }, quoteOptions);
    },
    async cancelSeries(actor, seriesId, input) {
      const initial = await initialCustomer(actor, seriesId);
      const result = await db.$transaction(async tx => {
        const userIds = [...new Set([BigInt(actor.user.id), initial.facility.owner_id])].sort((a,b)=>a<b?-1:a>b?1:0);
        for (const userId of userIds) await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM facilities WHERE id=${initial.facility_id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM courts WHERE id=${initial.court_id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM booking_series WHERE id=${seriesId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM bookings WHERE booking_series_id=${seriesId} ORDER BY id FOR UPDATE`;
        const now = await clock(tx); await actorCheck(tx, actor, now);
        const row = await tx.bookingSeries.findFirst({ where: { id:seriesId,customer_id:BigInt(actor.user.id) }, include:{bookings:{orderBy:{start_at:'asc'}}} });
        if (!row) throw missing();
        const terms = row.booking_contract === 'TERMS_V2';
        if (terms && config.bookingTermsV2SchemaVerified !== true) throw fail('TERMS_V2_SCHEMA_NOT_VERIFIED',503);
        if (terms && (input.deposit_transfer_status !== undefined
          || row.bookings.some(child => child.booking_contract !== 'TERMS_V2'))) return {error:'INVALID_SERIES_STATE'};
        if (!terms && input.deposit_transfer_status === undefined) return {error:'INVALID_BOOKING_FLOW'};
        if (row.booking_flow_version !== BOOKING_FLOW_V3 || row.booking_flow_variant !== BOOKING_V3_VARIANT_DIRECT
          || row.status !== 'PENDING_CONFIRMATION' || row.bookings.length !== row.occurrence_count
          || row.bookings.some(child => child.status !== 'PENDING_CONFIRMATION')) return { error:'INVALID_SERIES_STATE' };
        await tx.bookingSeries.update({ where:{id:seriesId}, data:{status:'CANCELLED',cancelled_at:now,cancelled_by:'CUSTOMER',
          cancellation_reason:input.reason,deposit_transfer_status:terms?null:input.deposit_transfer_status,updated_at:now} });
        await tx.booking.updateMany({ where:{booking_series_id:seriesId,status:'PENDING_CONFIRMATION'}, data:{status:'CANCELLED',cancelled_at:now,cancelled_by:'CUSTOMER',cancellation_reason:input.reason,updated_at:now} });
        await tx.courtSlotLock.deleteMany({where:{bookingSlot:{booking:{booking_series_id:seriesId}}}});
        if (!terms) await tx.bookingReconciliationEvent.createMany({data:row.bookings.map(child=>({booking_id:child.id,actor_user_id:BigInt(actor.user.id),
          action:input.deposit_transfer_status==='TRANSFERRED_UNCONFIRMED'?'CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED':'CUSTOMER_DIRECT_BOOKING_CANCELLED',
          previous_status:'PENDING_CONFIRMATION',next_status:'CANCELLED',reason:input.reason,created_at:now}))});
        await tx.notification.create({data:{recipient_id:initial.facility.owner_id,event_type:'BOOKING_SERIES_DIRECT_CUSTOMER_CANCELLED',
          event_key:`booking-series:${seriesId}:customer-cancelled`,title:'Khách hàng đã hủy lịch cố định',
          message:input.deposit_transfer_status==='TRANSFERRED_UNCONFIRMED'?`Lịch cố định #${seriesId} đã hủy; khách khai báo đã chuyển cọc và cần đối soát.`:`Lịch cố định #${seriesId} đã được khách hàng hủy.`,
          booking_series_id:seriesId,facility_id:initial.facility_id,created_at:now,updated_at:now}});
        const updated=await tx.bookingSeries.findUnique({where:{id:seriesId},include:{bookings:{include:childInclude,orderBy:{start_at:'asc'}}}});
        return {data:seriesDto(updated,updated.bookings,qrStorage,now),meta:{server_time:now.toISOString()}};
      },txOptions);
      if(result.error)throw fail(result.error);return result;
    },
    async ownerList(actor, query) {
      const now=await clock(db);await checkOwner(db,actor,now);const status=query.status==='EXPIRED'?Prisma.sql`AND (bs.status='EXPIRED' OR (${listFlowVersion}=2 AND bs.status='PENDING_CONFIRMATION' AND bs.confirmation_expires_at <= ${now}))`:query.status==='PENDING_CONFIRMATION'?Prisma.sql`AND bs.status='PENDING_CONFIRMATION' AND (${listFlowVersion}=3 OR bs.confirmation_expires_at > ${now})`:query.status?Prisma.sql`AND bs.status = ${query.status}`:Prisma.empty,offset=(query.page-1)*query.page_size;
      const [result]=await db.$queryRaw`WITH owned AS MATERIALIZED (SELECT ${listColumns},u.full_name customer_name,u.phone customer_phone,
        CASE WHEN ${listFlowVersion}=2 AND bs.status='PENDING_CONFIRMATION' AND bs.confirmation_expires_at <= ${now} THEN 'EXPIRED' ELSE bs.status END effective_status
        FROM booking_series bs JOIN facilities f ON f.id=bs.facility_id JOIN users u ON u.id=bs.customer_id WHERE f.owner_id=${BigInt(actor.user.id)} ${status}),
        page AS MATERIALIZED (SELECT * FROM owned ORDER BY created_at DESC,id DESC OFFSET ${offset} LIMIT ${query.page_size})
        SELECT (SELECT count(*)::int FROM owned) total,COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC,p.id DESC) FILTER(WHERE p.id IS NOT NULL),'[]'::jsonb) items FROM (SELECT 1) seed LEFT JOIN page p ON true`;
      return {data:result.items.map(row=>({...seriesDto({...row,status:row.effective_status},[]),customer:{full_name:row.customer_name,phone:row.customer_phone}})),meta:{server_time:now.toISOString(),page:query.page,page_size:query.page_size,total:result.total}};
    },
    async ownerDetail(actor, seriesId) { const initial=await initialOwner(actor,seriesId);return db.$transaction(async tx=>{const ids=[BigInt(actor.user.id),initial.customer_id].sort((a,b)=>a<b?-1:a>b?1:0);for(const userId of [...new Set(ids)])await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;await tx.$queryRaw`SELECT id FROM facilities WHERE id=${initial.facility_id} FOR UPDATE`;await tx.$queryRaw`SELECT id FROM courts WHERE id=${initial.court_id} FOR UPDATE`;await tx.$queryRaw`SELECT id FROM booking_series WHERE id=${seriesId} FOR UPDATE`;await tx.$queryRaw`SELECT id FROM bookings WHERE booking_series_id=${seriesId} ORDER BY id FOR UPDATE`;const now=await clock(tx);await checkOwner(tx,actor,now);let row=await tx.bookingSeries.findFirst({where:{id:seriesId,facility:{owner_id:BigInt(actor.user.id)}},select:{...seriesDetailSelect,customer:{select:{full_name:true,phone:true}}}});if(!row)throw missing();if(row.confirmation_expires_at===null&&config.bookingTermsV2SchemaVerified!==true)throw fail('SERIES_SCHEMA_NOT_VERIFIED',503);await expireSeries(tx,row,now);row=await tx.bookingSeries.findUnique({where:{id:seriesId},select:{...seriesDetailSelect,customer:{select:{full_name:true,phone:true}}}});return {data:{...seriesDto(row,row.bookings,qrStorage,now),customer:row.customer},meta:{server_time:now.toISOString()}}},txOptions); },
    async customerList(actor, query) {
      const now=await clock(db);await actorCheck(db,actor,now);const status=query.status==='EXPIRED'?Prisma.sql`AND (bs.status='EXPIRED' OR (${listFlowVersion}=2 AND bs.status='PENDING_CONFIRMATION' AND bs.confirmation_expires_at <= ${now}))`:query.status==='PENDING_CONFIRMATION'?Prisma.sql`AND bs.status='PENDING_CONFIRMATION' AND (${listFlowVersion}=3 OR bs.confirmation_expires_at > ${now})`:query.status?Prisma.sql`AND bs.status = ${query.status}`:Prisma.empty,offset=(query.page-1)*query.page_size;
      const [result]=await db.$queryRaw`WITH mine AS MATERIALIZED (SELECT ${listColumns},
        CASE WHEN ${listFlowVersion}=2 AND bs.status='PENDING_CONFIRMATION' AND bs.confirmation_expires_at <= ${now} THEN 'EXPIRED' ELSE bs.status END effective_status
        FROM booking_series bs WHERE bs.customer_id=${BigInt(actor.user.id)} ${status}),
        page AS MATERIALIZED (SELECT * FROM mine ORDER BY created_at DESC,id DESC OFFSET ${offset} LIMIT ${query.page_size})
        SELECT (SELECT count(*)::int FROM mine) total,COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC,p.id DESC) FILTER(WHERE p.id IS NOT NULL),'[]'::jsonb) items FROM (SELECT 1) seed LEFT JOIN page p ON true`;
      return {data:result.items.map(row=>seriesDto({...row,status:row.effective_status},[])),meta:{server_time:now.toISOString(),page:query.page,page_size:query.page_size,total:result.total}};
    },
    async customerDetail(actor, seriesId) {
      const initial=await initialCustomer(actor,seriesId);
      return db.$transaction(async tx=>{const ids=[BigInt(actor.user.id),initial.facility.owner_id].filter(Boolean).sort((a,b)=>a<b?-1:a>b?1:0);for(const userId of [...new Set(ids)])await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;await tx.$queryRaw`SELECT id FROM facilities WHERE id=${initial.facility_id} FOR UPDATE`;await tx.$queryRaw`SELECT id FROM courts WHERE id=${initial.court_id} FOR UPDATE`;await tx.$queryRaw`SELECT id FROM booking_series WHERE id=${seriesId} FOR UPDATE`;await tx.$queryRaw`SELECT id FROM bookings WHERE booking_series_id=${seriesId} ORDER BY id FOR UPDATE`;const now=await clock(tx);await actorCheck(tx,actor,now);let row=await tx.bookingSeries.findFirst({where:{id:seriesId,customer_id:BigInt(actor.user.id)},select:seriesDetailSelect});if(!row)throw missing();if(row.confirmation_expires_at===null&&config.bookingTermsV2SchemaVerified!==true)throw fail('SERIES_SCHEMA_NOT_VERIFIED',503);await expireSeries(tx,row,now);row=await tx.bookingSeries.findUnique({where:{id:seriesId},select:seriesDetailSelect});return {data:seriesDto(row,row.bookings,qrStorage,now),meta:{server_time:now.toISOString()}}},txOptions);
    },
    confirm:(actor,id)=>ownerAction(actor,id,'confirm'), reject:(actor,id,reason)=>ownerAction(actor,id,'reject',reason),
    ownerCancel:(actor,id,reason,occurrenceId)=>ownerAction(actor,id,'cancel',reason,occurrenceId),
  };
}
