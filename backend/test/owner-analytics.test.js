import test from 'node:test';
import assert from 'node:assert/strict';
import { courtsQuery, overviewQuery } from '../src/modules/analytics/owner-validation.js';
import { createOwnerAnalyticsService, overviewFactsSql, overviewCapacitySql, courtsSql } from '../src/modules/analytics/owner-service.js';
import express from 'express';
import { ownerAnalyticsRoutes } from '../src/modules/analytics/owner-routes.js';
import { apiError } from '../src/modules/auth/routes.js';

test('exclusive analytics routes reject incompatible or missing sessions before querying aggregates',async()=>{
  let session, reads=0;
  const app=express();
  app.use(ownerAnalyticsRoutes({overview:async()=>{reads++;return {data:{ok:true}};}},
    {session:async()=>session},{exclusiveRoles:true}));
  app.use(apiError);
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const request=()=>fetch(`http://127.0.0.1:${server.address().port}/overview?from=2026-01-01&to=2026-01-31`);
    for(const role of ['CUSTOMER','ADMIN']){
      session={user:{id:'7',role,capabilities:['OWNER']}};
      assert.equal((await request()).status,403);
    }
    session=null;
    assert.equal((await request()).status,401);
    assert.equal(reads,0);
    session={user:{id:'7',role:'OWNER',capabilities:['OWNER']}};
    assert.equal((await request()).status,200);
    assert.equal(reads,1);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

const actor = { user: { id: '7', capabilities: ['CUSTOMER', 'OWNER'] } };
const input = { from: '2026-01-01', to: '2026-01-31', facility_id: null };

test('Owner Analytics query validation is strict and enforces inclusive 366-day range', () => {
  assert.deepEqual(overviewQuery({ from: '2024-01-01', to: '2024-12-31' }), { from: '2024-01-01', to: '2024-12-31', facility_id: null });
  for (const query of [
    {},
    { from: '2026-02-30', to: '2026-03-01' },
    { from: '2026-02-02', to: '2026-02-01' },
    { from: '2024-01-01', to: '2025-01-01' },
    { from: '2026-01-01', to: '2026-01-01', owner_id: '1' },
    { from: ['2026-01-01'], to: '2026-01-01' },
    { from: '2026-01-01', to: '2026-01-01', facility_id: '0' },
  ]) assert.throws(() => overviewQuery(query), { status: 422, code: 'VALIDATION_ERROR' });
});

test('Court Analytics pagination defaults and limits are validated', () => {
  assert.deepEqual(courtsQuery({ from: '2026-01-01', to: '2026-01-01' }), { ...input, to: '2026-01-01', page: 1, page_size: 20 });
  assert.equal(courtsQuery({ from: '2026-01-01', to: '2026-01-01', page: '2', page_size: '100' }).page, 2);
  assert.throws(() => courtsQuery({ from: '2026-01-01', to: '2026-01-01', page_size: '101' }), { status: 422 });
  assert.equal(courtsQuery({from:'2026-01-01',to:'2026-01-01',court_id:'42'}).court_id,42n);
  assert.throws(() => courtsQuery({from:'2026-01-01',to:'2026-01-01',court_id:['42','43']}), {status:422});
});

test('Overview uses exactly two independent statements and normalizes aggregate DTO', async () => {
  let calls = 0;
  const db = { $queryRaw: async () => {
    calls++;
    if (calls === 1) return [{ facility_exists: true, server_time: new Date('2026-01-01T00:00:00Z'),
      summary: { confirmed_booking_count: 1, completed_booking_count: 0, cancelled_booking_count: 0, confirmed_hours: '0.5', confirmed_booking_value: '100000', confirmed_deposit_amount: '30000', refunded_deposit_amount: '0', net_known_deposit_amount: '30000' },
      monthly_trend: [{ month: '2026-01', confirmed_count: 1, cancelled_count: 0, confirmed_booking_value: '100000' }],
      weekday_bookings: Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, confirmed_count: i === 3 ? 1 : 0 })) }];
    return [{ facility_exists: true, capacity_slots: 2, occupied_slots: 1,
      daily_capacity: [{ date: '2026-01-01', capacity_slots: 2, occupied_slots: 1, blocked_slots: 0, available_slots: 1 }],
      weekday_capacity: Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, capacity_slots: i === 3 ? 2 : 0, occupied_slots: i === 3 ? 1 : 0, blocked_slots: 0, available_slots: i === 3 ? 1 : 0, utilization_rate: i === 3 ? '50' : null })),
      hourly_heatmap: [{ weekday: 4, start_time: '18:00', capacity_slots: 2, occupied_slots: 1, blocked_slots: 0, available_slots: 1, utilization_rate: '50' }] }];
  } };
  const result = await createOwnerAnalyticsService(db).overview(actor, input);
  assert.equal(calls, 2);
  assert.equal(result.data.summary.utilization_rate, '50');
  assert.equal(result.data.weekday_usage.length, 7);
  assert.equal(result.data.weekday_usage[3].confirmed_count, 1);
});

test('Court performance uses one statement, preserves pagination and rejects foreign facility', async () => {
  let calls = 0;
  const good = { $queryRaw: async () => { calls++; return [{ facility_exists: true, total: 1,
    server_time: new Date('2026-01-01T00:00:00Z'), items: [{ court_id: '8', court_name: 'A', facility_id: '9', facility_name: 'F', confirmed_booking_count: 1, confirmed_hours: '1.0', confirmed_booking_value: '100000', capacity_slots: 2, occupied_slots: 2, blocked_slots: 0, available_slots: 0, utilization_rate: '100' }] }]; } };
  const result = await createOwnerAnalyticsService(good).courts(actor, { ...input, page: 1, page_size: 20 });
  assert.equal(calls, 1);
  assert.deepEqual(Object.keys(result.meta).sort(), ['graduation_demo_analytics','page','page_size','server_time','total']);
  assert.equal(result.data[0].court_id, '8');
  const foreign = { $queryRaw: async () => [{ facility_exists: false, total: 0, items: [], server_time: new Date() }] };
  await assert.rejects(createOwnerAnalyticsService(foreign).courts(actor, { ...input, facility_id: 99n, page: 1, page_size: 20 }), { status: 404, code: 'RESOURCE_NOT_FOUND' });
});

test('Capacity invariant fails closed instead of returning negative availability', async () => {
  const db = { $queryRaw: async () => [{ facility_exists: true, total: 1, server_time: new Date(), items: [{ capacity_slots: 0, occupied_slots: 1, available_slots: -1 }] }] };
  await assert.rejects(createOwnerAnalyticsService(db).courts(actor, { ...input, page: 1, page_size: 20 }), /OWNER_ANALYTICS_CAPACITY_INVARIANT/);
});

test('exclusive overview returns booking values without legacy financial aggregates',()=>{
  const query={from:'2026-11-01',to:'2026-11-30',facility_id:null};
  const exclusive=overviewFactsSql(7n,query,{exclusiveRoles:true}).sql;
  assert.match(exclusive,/total_booking_value/);
  assert.match(exclusive,/completed_booking_value/);
  assert.doesNotMatch(exclusive,/deposit_amount|JOIN refunds|JOIN booking_series/);
  assert.match(overviewFactsSql(7n,query).sql,/net_known_deposit_amount/);
});

test('all exclusive Owner aggregates apply identical marker exclusions and owned Facility/Court scope',()=>{
  const input={from:'2026-11-01',to:'2026-11-30',facility_id:4n,court_id:5n,page:1,page_size:20};
  for(const sql of [overviewFactsSql,overviewCapacitySql,courtsSql]){
    const query=sql(7n,input,{exclusiveRoles:true});
    assert.match(query.sql,/SYNTHETIC_GRADUATION_DEMO/);
    assert.match(query.sql,/PREVIEW_ONLY/);
    assert.match(query.sql,/f\.owner_id\s*=/);
    for(const id of [4n,5n,7n]) assert.ok(query.values.includes(id));
    assert.doesNotMatch(sql(7n,input).sql,/SYNTHETIC_GRADUATION_DEMO/);
  }
});

test('Owner insights and Admin overview expose the effective demo flag without changing metrics', async () => {
  const { createOccurrenceInsightsService } = await import('../src/modules/analytics/occurrence-insights.js');
  const time=new Date('2026-12-01T00:00:00Z');
  for (const admin of [false,true]) {
    const db={$transaction:callback=>callback({
      authSession:{findUnique:async()=>({user_id:7n,expires_at:new Date(+time+60000),user:{role:admin?'ADMIN':'OWNER',status:'ACTIVE'}})},
      $queryRaw:async sql=>Array.isArray(sql)?[{now:time}]:sql.sql.includes('AS scope_valid')?
        [{scope_valid:true,server_time:time,groups:[],current:{occurrences:2,cancelled:1},previous:null}]:[{groups:[]}],
    })};
    const actor={id:1n,user:{id:'7'}};
    const input={from:'2026-12-01',to:'2026-12-29',facility_id:null};
    const off=await createOccurrenceInsightsService(db,{exclusiveRoles:true})(actor,input,admin);
    const on=await createOccurrenceInsightsService(db,{exclusiveRoles:true,graduationDemoAnalytics:true})(actor,input,admin);
    assert.deepEqual(off.meta,{server_time:time.toISOString(),graduation_demo_analytics:false});
    assert.deepEqual(on.meta,{server_time:time.toISOString(),graduation_demo_analytics:true});
    assert.deepEqual(on.data,off.data);
  }
});
