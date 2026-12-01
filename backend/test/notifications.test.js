import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotificationService } from '../src/modules/notifications/service.js';

test('series notifications map recipient-scoped records to the correct portal with writes disabled', async () => {
  const now = new Date('2026-11-25T00:00:00Z');
  for (const [type, destination] of [['BOOKING_SERIES_DIRECT_CREATED','/owner/booking-series/30'],
    ['BOOKING_SERIES_DIRECT_CUSTOMER_CANCELLED','/owner/booking-series/30'],
    ['BOOKING_SERIES_DIRECT_CONFIRMED','/booking-series/30'],
    ['BOOKING_SERIES_DIRECT_REJECTED','/booking-series/30'],
    ['BOOKING_SERIES_TERMS_OWNER_CANCELLED','/booking-series/30']]) {
    const db = { $queryRaw: async () => [{ now }], notification: {
      count: async () => 1,
      findMany: async ({ where, select }) => {
        assert.equal(where.recipient_id, 7n);
        assert.equal(select.booking_series_id, true);
        return [{ id: 1n,event_type:type,booking_series_id:30n,title:'Lịch cố định',message:'Đã cập nhật',created_at:now,read_at:null }];
      },
    } };
    const result = await createNotificationService(db, { bookingTermsV2SchemaVerified:true })
      .list({ user:{id:'7'} }, { page:1,page_size:20 });
    assert.equal(result.data[0].link, destination);
  }
});

test('one-time lifecycle notifications navigate by the action recipient',async()=>{
  for(const type of ['BOOKING_DIRECT_CONFIRMED','BOOKING_TERMS_REJECTED','BOOKING_DIRECT_OWNER_CANCELLED','BOOKING_DIRECT_CUSTOMER_CANCELLED']){
    const service=createNotificationService({notification:{
      findMany:async({where})=>[{...row,recipient_id:where.recipient_id,event_type:type}],
      count:async()=>1,
    },$queryRaw:async()=>[{now}]});
    const result=await service.list(actor,{page:1,page_size:20});
    assert.equal(result.data[0].link,type==='BOOKING_DIRECT_CUSTOMER_CANCELLED'?'/owner/bookings/9':'/bookings/9');
  }
});

const actor={user:{id:'7'}};
const now=new Date('2030-01-01T00:00:00Z');
const row={id:2n,recipient_id:7n,event_type:'BOOKING_V3_TRANSFER_CLAIMED',event_key:'x',title:'Title',message:'Message',booking_id:9n,read_at:null,created_at:now,updated_at:now};

test('notification list is isolated to the authenticated recipient and links by audience',async()=>{
  const seen=[];
  const service=createNotificationService({notification:{findMany:async args=>(seen.push(args),[row]),count:async args=>(seen.push(args),1)},$queryRaw:async()=>[{now}]});
  const result=await service.list(actor,{page:1,page_size:20});
  assert.deepEqual(seen.map(value=>value.where),[{recipient_id:7n},{recipient_id:7n}]);
  assert.equal(result.data[0].link,'/owner/bookings/9');
  assert.equal(result.meta.total,1);
});

test('mark read cannot mutate another account notification',async()=>{
  let updated=false;
  const service=createNotificationService({notification:{findFirst:async args=>{assert.deepEqual(args.where,{id:2n,recipient_id:7n});return null},update:async()=>{updated=true}},$queryRaw:async()=>[{now}]});
  await assert.rejects(service.markRead(actor,2n),error=>error.status===404);
  assert.equal(updated,false);
});

test('single mark-read preserves the timestamp set concurrently by mark-all',async()=>{
  const now=new Date('2026-11-25T01:00:00Z'),first=new Date(+now-1000);
  const actor={user:{id:'7'}};
  const row={id:3n,recipient_id:7n,event_type:'BOOKING_DIRECT_CREATED',title:'Fixture',message:'Fixture',created_at:first,read_at:null};
  let reads=0;
  const service=createNotificationService({
    $queryRaw:async()=>[{now}],
    notification:{
      findFirst:async ({where})=>{assert.deepEqual(where,{id:3n,recipient_id:7n});return {...row,read_at:reads++ ? first : null};},
      updateMany:async ({where})=>{assert.deepEqual(where,{id:3n,recipient_id:7n,read_at:null});return {count:0};},
    },
  });
  assert.equal((await service.markRead(actor,3n)).data.read_at,first);
});

test('facility lifecycle events link to the assigned Owner facility', async () => {
  for (const event_type of ['FACILITY_APPROVED','FACILITY_REJECTED','FACILITY_SUSPENDED']) {
    const service = createNotificationService({notification:{
      findMany:async({where})=>[{...row,recipient_id:where.recipient_id,event_type,booking_id:null,facility_id:44n}],
      count:async()=>1,
    },$queryRaw:async()=>[{now}]});
    const result = await service.list(actor,{page:1,page_size:20});
    assert.equal(result.data[0].link,'/owner/facilities/44');
  }
});
