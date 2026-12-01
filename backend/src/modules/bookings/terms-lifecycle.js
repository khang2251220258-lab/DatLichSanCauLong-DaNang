import { Router } from 'express';
import { AuthError, invalid } from '../auth/errors.js';
import { authenticate, requireOrigin, requireCsrf } from '../auth/middleware.js';
import { actorCheck, clock, courtInclude, lockCourt, lockBookingSlotLocks, missing, options } from './transaction.js';
import { emptyMutationInput, fail, requestId } from './rules.js';

const actionRoles = { confirm:'OWNER', reject:'OWNER', ownerCancel:'OWNER', customerCancel:'CUSTOMER' };

export function lifecycleReason(body) {
  if (!body || Object.keys(body).length !== 1 || typeof body.reason !== 'string') throw invalid();
  const reason = body.reason.trim();
  if (!reason || [...reason].length > 500) throw invalid();
  return reason;
}

export function createTermsLifecycleService(db, config) {
  return async (actor, id, action, reason) => {
    if (config.bookingTermsV2SchemaVerified !== true) throw fail('TERMS_V2_SCHEMA_NOT_VERIFIED', 503);
    const role = actionRoles[action];
    if (!role || !actor.user.capabilities.includes(role)) throw new AuthError(403,'FORBIDDEN','Không có quyền thao tác.');
    if (action !== 'confirm') reason = lifecycleReason({reason});
    const userId = BigInt(actor.user.id);
    const scope = role === 'OWNER' ? {court:{facility:{owner_id:userId}}} : {customer_id:userId};
    const where = {id, booking_series_id:null, booking_contract:'TERMS_V2', ...scope};
    const initial = await db.booking.findFirst({where,select:{customer_id:true,court:{include:courtInclude}}});
    if (!initial) throw missing();
    return db.$transaction(async tx => {
      const court = await lockCourt(tx,actor,initial.court,[initial.customer_id]);
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id} FOR UPDATE`;
      await lockBookingSlotLocks(tx,id);
      const now = await clock(tx);
      if (role === 'OWNER' && config.exclusiveRoles === true) {
        const session = await tx.authSession.findUnique({where:{id:actor.id},include:{user:true}});
        if (!session || session.user_id !== userId || session.revoked_at || session.expires_at <= now
          || session.user.status !== 'ACTIVE' || session.user.role !== 'OWNER' || court.facility.owner_id !== userId) throw missing();
      } else {
        await actorCheck(tx,actor,now);
      }
      if (role === 'OWNER' && config.exclusiveRoles !== true) {
        const session = await tx.authSession.findUnique({where:{id:actor.id},select:{user:{select:{ownerProfile:{select:{user_id:true}}}}}});
        if (court.facility.owner_id !== userId || !session?.user.ownerProfile) throw missing();
      }
      const row = await tx.booking.findFirst({where:{...where,court_id:court.id},select:{status:true,start_at:true,customer_id:true}});
      if (!row || row.customer_id !== initial.customer_id) throw missing();
      const expected = action === 'ownerCancel' ? 'CONFIRMED' : 'PENDING_CONFIRMATION';
      if (row.status !== expected) throw fail('INVALID_BOOKING_STATE');
      if ((action === 'confirm' || action === 'ownerCancel') && row.start_at <= now) throw fail('BOOKING_START_ALREADY_PASSED');
      const status = action === 'confirm' ? 'CONFIRMED' : action === 'reject' ? 'REJECTED' : 'CANCELLED';
      const data = action === 'confirm' ? {confirmed_at:now,confirmed_by_user_id:userId}
        : action === 'reject' ? {rejected_at:now,rejection_reason:reason}
          : {cancelled_at:now,cancelled_by:role,cancellation_reason:reason};
      await tx.booking.update({where:{id},data:{...data,status,updated_at:now},select:{id:true}});
      if (status !== 'CONFIRMED') await tx.courtSlotLock.deleteMany({where:{bookingSlot:{booking_id:id}}});
      const event = {confirmed:'BOOKING_DIRECT_CONFIRMED',rejected:'BOOKING_TERMS_REJECTED',
        ownerCancel:'BOOKING_DIRECT_OWNER_CANCELLED',customerCancel:'BOOKING_DIRECT_CUSTOMER_CANCELLED'};
      const eventType = action === 'confirm' ? event.confirmed : action === 'reject' ? event.rejected : event[action];
      const title = status === 'CONFIRMED' ? 'Lịch đặt đã được xác nhận' : status === 'REJECTED' ? 'Lịch đặt đã bị từ chối' : 'Lịch đặt đã bị hủy';
      await tx.notification.create({data:{recipient_id:role === 'OWNER' ? row.customer_id : court.facility.owner_id,
        event_type:eventType,event_key:`booking:${id}:terms:${status}`,title,message:title,booking_id:id,
        facility_id:court.facility.id,created_at:now,updated_at:now},select:{id:true}});
      return {data:{id:String(id),status,booking_contract:'TERMS_V2',
        confirmed_at:data.confirmed_at??null,rejected_at:data.rejected_at??null,rejection_reason:data.rejection_reason??null,
        cancelled_at:data.cancelled_at??null,cancelled_by:data.cancelled_by??null,cancellation_reason:data.cancellation_reason??null},
      meta:{server_time:now.toISOString()}};
    },options);
  };
}

export function termsLifecycleRoutes(actionService, auth, config, owner) {
  const router = Router();
  const actions = owner ? [['confirm','confirm'],['reject','reject'],['cancel','ownerCancel']] : [['cancel','customerCancel']];
  for (const [path,action] of actions) router.post(`/:id/terms/${path}`,authenticate(auth),
    requireOrigin(config.frontendUrl),requireCsrf,async(req,res)=>{
      if (Object.keys(req.query).length) throw invalid();
      const reason = action === 'confirm' ? emptyMutationInput(req.body) : lifecycleReason(req.body);
      res.json(await actionService(req.auth,requestId(req.params.id),action,reason));
    });
  return router;
}
