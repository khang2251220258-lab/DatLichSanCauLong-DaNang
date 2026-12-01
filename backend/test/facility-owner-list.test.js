import test from 'node:test';
import assert from 'node:assert/strict';
import { createFacilityService } from '../src/modules/facilities/service.js';

const at = value => new Date(`1970-01-01T${value}:00.000Z`);
const row = (id, courts) => ({
  id: BigInt(id), owner_id: 10n, name: `Facility ${id}`, address: `Address ${id}`, district: 'Phường Hải Châu',
  latitude: null, longitude: null, phone: '0900000000', zalo_contact: null, description: null, opening_time: at('06:00'), closing_time: at('22:00'),
  status: 'DRAFT', submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null,
  suspended_at: null, suspension_reason: null, created_at: new Date('2026-10-01T00:00:00.000Z'), updated_at: new Date('2026-10-01T00:00:00.000Z'),
  _count: { courts },
});

test('Owner Facility list returns authoritative per-Facility court_count in its existing paginated query', async () => {
  const calls = [], rows = [row(31, 0), row(32, 4)];
  const db = {
    court: { count: async () => { throw new Error('Owner Facility list must not count Courts per Facility'); } },
    $transaction: async work => work({
      facility: {
        findMany: async input => { calls.push({ type: 'findMany', input }); return rows; },
        count: async input => { calls.push({ type: 'count', input }); return 7; },
      },
    }),
  };

  const result = await createFacilityService(db).list({ user: { id: '10' } }, { page: 2, page_size: 2 }, false);

  assert.deepEqual(result.items.map(item => [item.id, item.court_count]), [['31', 0], ['32', 4]]);
  assert.equal(result.total, 7);
  const find = calls.find(call => call.type === 'findMany').input;
  assert.deepEqual(find.where, { owner_id: 10n });
  assert.equal(find.skip, 2);
  assert.equal(find.take, 2);
  assert.deepEqual(find.select._count, { select: { courts: true } });
  for (const migration8Field of ['external_key','data_classification','booking_eligibility','demo_disclosure'])
    assert.equal(Object.hasOwn(find.select,migration8Field),false);
  assert.deepEqual(calls.find(call => call.type === 'count').input.where, { owner_id: 10n });
});

test('Owner Facility list keeps ownership, filters and pagination on the legacy-safe select', async () => {
  const calls=[];
  const db={$transaction:async work=>work({facility:{
    findMany:async input=>{calls.push(input);return [];},count:async()=>0,
  }})};
  const result=await createFacilityService(db).list({user:{id:'10'}},{page:3,page_size:5,status:'DRAFT',q:'Demo'},false);
  assert.deepEqual(result,{items:[],total:0});
  const query=calls[0];
  assert.equal(query.skip,10);assert.equal(query.take,5);
  assert.equal(query.where.owner_id,10n);assert.equal(query.where.status,'DRAFT');
  assert.deepEqual(query.where.OR,[
    {name:{contains:'Demo',mode:'insensitive'}},{address:{contains:'Demo',mode:'insensitive'}},{district:{contains:'Demo',mode:'insensitive'}},
  ]);
  assert.equal(query.select._count.select.courts,true);
});

test('Admin Facility list uses the same core select without Owner-only court count', async () => {
  let query;
  const db={$transaction:async work=>work({facility:{findMany:async input=>{query=input;return [];},count:async()=>0}})};
  await createFacilityService(db).list({user:{id:'1'}},{page:1,page_size:20,owner_id:10n},true);
  assert.equal(query.where.owner_id,10n);assert.equal(Object.hasOwn(query.select,'_count'),false);
  for (const migration8Field of ['external_key','data_classification','booking_eligibility','demo_disclosure'])
    assert.equal(Object.hasOwn(query.select,migration8Field),false);
});

test('Owner Facility detail keeps ownership in the database predicate and anti-enumerates foreign IDs', async () => {
  let query;
  const db={facility:{findFirst:async input=>{query=input;return null;}}};
  await assert.rejects(createFacilityService(db).detail({user:{id:'10'}},99n,false),error=>error.status===404&&error.code==='RESOURCE_NOT_FOUND');
  assert.deepEqual(query.where,{id:99n,owner_id:10n});
  for (const migration8Field of ['external_key','data_classification','booking_eligibility','demo_disclosure'])
    assert.equal(Object.hasOwn(query.select,migration8Field),false);
});
test('exclusive facility service rejects historical OwnerProfile and owner self-creation',async()=>{
  const now=new Date();
  let queried=0;
  const db={authSession:{findUnique:async()=>({user_id:2n,expires_at:new Date(+now+10000),
    user:{role:'CUSTOMER',status:'ACTIVE',ownerProfile:{}}})},$queryRaw:async()=>[{now}],
    facility:{findFirst:async()=>{queried++;}}};
  const service=createFacilityService(db,undefined,{exclusiveRoles:true});
  const actor={id:1n,user:{id:'2'}};
  await assert.rejects(service.detail(actor,3n,false),{status:403});
  await assert.rejects(service.create(actor,{}),{status:403});
  assert.equal(queried,0);
});

for (const [action, initialStatus, eventType] of [
  ['approve','PENDING','FACILITY_APPROVED'],
  ['reject','PENDING','FACILITY_REJECTED'],
  ['suspend','ACTIVE','FACILITY_SUSPENDED'],
]) test('Facility '+action+' commits one Owner notification and rolls back on notification failure', async () => {
  const time = new Date('2026-11-26T03:00:00Z');
  const start = {...row(44, 0), district:'Phường Hải Châu',status:initialStatus};
  let current = start, events = [], failNotification = true;
  const db = {facility:{findFirst:async()=>({owner_id:10n})},$transaction:async work=>{
    let draft = current;
    const pending = [];
    const result = await work({
      $queryRaw:async()=>[{now:time}],
      authSession:{findUnique:async()=>({user_id:1n,expires_at:new Date(+time+60000),user:{role:'ADMIN',status:'ACTIVE'}})},
      user:{findUnique:async()=>({role:'OWNER',status:'ACTIVE',ownerProfile:{user_id:10n}})},
      facility:{
        findFirst:async()=>draft,
        update:async({data})=>(draft={...draft,...data}),
      },
      notification:{create:async({data})=>{
        if (failNotification) throw new Error('notification write failed');
        pending.push(data);
      }},
    });
    current=draft;
    events.push(...pending);
    return result;
  }};
  const service=createFacilityService(db,undefined,{
    exclusiveRoles:true,bookingTermsV2SchemaVerified:true,
  });
  const admin={id:'session',user:{id:'1'}};
  await assert.rejects(service.transition(admin,44n,action,'Reason'),/notification write failed/);
  assert.equal(current.status,initialStatus);
  assert.deepEqual(events,[]);
  failNotification=false;
  await service.transition(admin,44n,action,'Reason');
  await assert.rejects(service.transition(admin,44n,action,'Reason'),{code:'INVALID_FACILITY_STATE'});
  assert.equal(events.length,1);
  assert.equal(events[0].event_type,eventType);
  assert.equal(events[0].recipient_id,10n);
  assert.equal(events[0].facility_id,44n);
});
