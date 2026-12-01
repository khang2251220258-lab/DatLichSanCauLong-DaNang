import { AuthError } from '../auth/errors.js';

const missing = () => new AuthError(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy thông báo.');
const ownerEvents = ['BOOKING_V3_TRANSFER_CLAIMED','BOOKING_V3_RECHECK_REQUESTED','BOOKING_DIRECT_CREATED','BOOKING_DIRECT_CUSTOMER_CANCELLED'];
const dto = row => ({ id:String(row.id), event_type:row.event_type, title:row.title, message:row.message,
  read_at:row.read_at, created_at:row.created_at, link:row.booking_series_id
    ? (['BOOKING_SERIES_DIRECT_CREATED','BOOKING_SERIES_DIRECT_CUSTOMER_CANCELLED'].includes(row.event_type)
      ? `/owner/booking-series/${row.booking_series_id}` : `/booking-series/${row.booking_series_id}`)
    : row.booking_id
    ? (ownerEvents.includes(row.event_type) || row.facility?.owner_id === row.recipient_id
      ? `/owner/bookings/${row.booking_id}` : `/bookings/${row.booking_id}`) : row.facility_id && ['FACILITY_APPROVED','FACILITY_REJECTED','FACILITY_SUSPENDED'].includes(row.event_type)
      ? '/owner/facilities/' + row.facility_id : null });
export function createNotificationService(db, { bookingTermsV2SchemaVerified = false } = {}) {
  const select = { id:true,event_type:true,title:true,message:true,read_at:true,created_at:true,booking_id:true,facility_id:true,recipient_id:true,
    facility:{select:{owner_id:true}}, ...(bookingTermsV2SchemaVerified ? {booking_series_id:true} : {}) };
  return {
    async list(actor, { page, page_size }) {
      const where={recipient_id:BigInt(actor.user.id)};
      const [rows,total,now]=await Promise.all([
        db.notification.findMany({where,select,orderBy:[{created_at:'desc'},{id:'desc'}],skip:(page-1)*page_size,take:page_size}),
        db.notification.count({where}),db.$queryRaw`SELECT clock_timestamp() AS now`,
      ]);
      return {data:rows.map(dto),meta:{page,page_size,total,server_time:now[0].now.toISOString()}};
    },
    async markAllRead(actor) {
      const now=(await db.$queryRaw`SELECT clock_timestamp() AS now`)[0].now;
      const {count}=await db.notification.updateMany({
        where:{recipient_id:BigInt(actor.user.id),read_at:null},data:{read_at:now,updated_at:now},
      });
      return {data:{updated_count:count},meta:{server_time:now.toISOString()}};
    },
    async markRead(actor,id) {
      const where={id,recipient_id:BigInt(actor.user.id)};
      const row=await db.notification.findFirst({where,select});
      if(!row) throw missing();
      if(row.read_at) return {data:dto(row),meta:{server_time:new Date(row.read_at).toISOString()}};
      const now=(await db.$queryRaw`SELECT clock_timestamp() AS now`)[0].now;
      await db.notification.updateMany({where:{...where,read_at:null},data:{read_at:now,updated_at:now}});
      const updated=await db.notification.findFirst({where,select});
      if(!updated) throw missing();
      return {data:dto(updated),meta:{server_time:now.toISOString()}};
    },
  };
}
