import test from 'node:test';
import assert from 'node:assert/strict';
import { adminBookingListQuery } from '../src/modules/bookings/admin-validation.js';
import { createAdminBookingService } from '../src/modules/bookings/admin-service.js';

const now=new Date('2030-01-01T00:00:00.000Z');
const actor={id:'admin-session',user:{id:'9'}};
const row={id:50n,status:'PENDING_CONFIRMATION',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',
  start_at:new Date('2029-12-31T23:00:00Z'),end_at:new Date('2030-01-01T01:00:00Z'),total_amount:80000n,deposit_amount:24000n,
  remaining_amount:56000n,facility_name_snapshot:'Facility',facility_address_snapshot:'Address',facility_phone_snapshot:'0900000000',
  facility_zalo_snapshot:'0900000001',court_name_snapshot:'Court',create_request_id:'00000000-0000-4000-8000-000000000001',
  customer:{id:3n,full_name:'Customer'},court:{id:10n,facility:{id:20n,owner_id:2n}},reconciliationEvents:[]};
function db(){let findWhere,countWhere;return{calls:()=>({findWhere,countWhere}),$queryRaw:async()=>[{now}],authSession:{findUnique:async()=>({id:actor.id,user_id:9n,revoked_at:null,expires_at:new Date('2031-01-01'),user:{role:'ADMIN',status:'ACTIVE'}})},booking:{findMany:async args=>{findWhere=args.where;assert.deepEqual(args.orderBy,[{created_at:'desc'},{id:'desc'}]);return[row];},count:async({where})=>{countWhere=where;return 1;}}};}

test('Admin query validates composable status variant overdue and pagination',()=>{
  assert.deepEqual(adminBookingListQuery({}),{page:1,page_size:20});
  assert.deepEqual(adminBookingListQuery({page:'2',page_size:'50',status:'PENDING_CONFIRMATION',booking_flow_variant:'DIRECT_OWNER_CONTACT',overdue:'true'}),
    {page:2,page_size:50,status:'PENDING_CONFIRMATION',booking_flow_variant:'DIRECT_OWNER_CONTACT',overdue:true});
  assert.equal(adminBookingListQuery({overdue:'false'}).overdue,false);
  for(const query of [{overdue:'1'},{overdue:'TRUE'},{booking_flow_variant:'UNKNOWN'},{status:'UNKNOWN'},{where:'x'},{page:'0'},{page_size:'101'}])
    assert.throws(()=>adminBookingListQuery(query),error=>error.code==='VALIDATION_ERROR');
});

test('Admin overdue true uses DB time and identical count/data filters without mutation',async()=>{
  const mock=db(),service=createAdminBookingService(mock);
  const result=await service.list(actor,{page:1,page_size:20,status:'PENDING_CONFIRMATION',booking_flow_variant:'DIRECT_OWNER_CONTACT',overdue:true});
  const calls=mock.calls();assert.deepEqual(calls.findWhere,calls.countWhere);
  assert.deepEqual(calls.findWhere.AND,[{status:'PENDING_CONFIRMATION'},{booking_flow_variant:'DIRECT_OWNER_CONTACT'},
    {booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',status:'PENDING_CONFIRMATION',start_at:{lte:now}}]);
  assert.equal(result.meta.overdue,true);assert.equal(result.data[0].booking_flow_variant,'DIRECT_OWNER_CONTACT');
});

test('Admin overdue false excludes only overdue Direct pending; no filter preserves legacy scope',async()=>{
  const excluded=db();await createAdminBookingService(excluded).list(actor,{page:1,page_size:20,overdue:false});
  assert.deepEqual(excluded.calls().findWhere,{deposit_amount:{gte:0},AND:[{NOT:{booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',status:'PENDING_CONFIRMATION',start_at:{lte:now}}}]});
  const all=db();await createAdminBookingService(all).list(actor,{page:1,page_size:20});
  assert.deepEqual(all.calls().findWhere,{deposit_amount:{gte:0}});assert.deepEqual(all.calls().countWhere,{deposit_amount:{gte:0}});
});

test('Admin excludes TERMS_V2 from lists, totals, detail and legacy mutations',async()=>{
  const mock=db();
  const terms={...row,customer_id:3n,court_id:10n,booking_contract:'TERMS_V2',deposit_amount:null,remaining_amount:null,facility_zalo_snapshot:null};
  mock.booking.findUnique=async ({select})=>{assert.equal(select.booking_contract,true);return terms;};
  mock.booking.update=()=>assert.fail('unexpected booking mutation');
  mock.$transaction=fn=>fn(mock);
  const service=createAdminBookingService(mock,{bookingTermsV2SchemaVerified:true});
  mock.booking.findFirst=async ({where})=>{assert.deepEqual(where,{id:50n,booking_contract:'LEGACY'});return null;};
  await assert.rejects(service.detail(actor,50n),{status:404});
  await service.list(actor,{page:2,page_size:10});
  assert.deepEqual(mock.calls(),{findWhere:{booking_contract:'LEGACY'},countWhere:{booking_contract:'LEGACY'}});
  await assert.rejects(service.resolve(actor,50n,{action:'CANCEL_PENDING',reason:'Fixture'}),{code:'INVALID_BOOKING_FLOW'});
});

test('Admin HTTP support restricts Terms list, filters, detail and mutation while aggregate remains available',async()=>{
  const {default:express}=await import('express');
  const {adminBookingRoutes}=await import('../src/modules/bookings/admin-routes.js');
  const {adminAnalyticsRoutes}=await import('../src/modules/analytics/admin-routes.js');
  const {apiError}=await import('../src/modules/auth/routes.js');
  const mock=db(),legacy={...row,booking_contract:'LEGACY'},terms={...row,id:51n,booking_contract:'TERMS_V2',deposit_amount:null};
  const records=[legacy,terms];
  const matches=(where,value)=>records.filter(item=>item.booking_contract===where.booking_contract && (value===undefined||item.id===value));
  mock.booking.findMany=async({where,skip,take})=>matches(where).slice(skip,skip+take);
  mock.booking.count=async({where})=>matches(where).length;
  mock.booking.findFirst=async({where})=>matches(where,where.id)[0];
  mock.booking.findUnique=async({where})=>records.find(item=>item.id===where.id);
  mock.booking.update=()=>assert.fail('unexpected mutation');
  mock.$transaction=fn=>fn(mock);
  const origin='http://localhost:5173',csrf='a'.repeat(64);
  const user={...actor.user,role:'ADMIN',capabilities:['ADMIN']};
  const auth={session:async()=>({...actor,user,csrf_token:csrf})};
  const app=express();
  app.use(express.json());
  app.use('/bookings',adminBookingRoutes(createAdminBookingService(mock,{bookingTermsV2SchemaVerified:true}),auth,{frontendUrl:origin}));
  app.use('/analytics',adminAnalyticsRoutes(async()=>({data:{occurrences:2}}),auth));
  app.use(apiError);
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const get=(path,options)=>fetch('http://127.0.0.1:'+server.address().port+path,options);
  try {
    const list=await (await get('/bookings?page=1&page_size=1&booking_flow_variant=DIRECT_OWNER_CONTACT')).json();
    assert.equal(list.meta.total,1);
    assert.deepEqual(list.data.map(item=>item.id),['50']);
    assert.equal((await get('/bookings?q=51')).status,422);
    assert.equal((await get('/bookings/51')).status,404);
    assert.equal((await get('/bookings/50')).status,200);
    assert.equal((await get('/bookings/51/direct-resolution',{method:'POST',headers:{origin,'X-CSRF-Token':csrf,'Content-Type':'application/json'},body:JSON.stringify({action:'CANCEL_PENDING',reason:'Fixture'})})).status,409);
    assert.equal((await get('/analytics/overview?from=2026-11-01&to=2026-11-30')).status,200);
    user.capabilities=['CUSTOMER'];
    assert.equal((await get('/bookings/50')).status,403);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
