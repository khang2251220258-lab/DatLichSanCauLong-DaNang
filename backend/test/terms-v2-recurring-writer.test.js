import test from 'node:test';
import assert from 'node:assert/strict';
import { createBookingSeriesService } from '../src/modules/bookings/series-service.js';
import { recurringDirectCreateInput } from '../src/modules/bookings/series-validation.js';

const now = new Date('2026-11-24T00:00:00Z');
const revision = '123e4567-e89b-42d3-a456-426614174000';
const actor = { id: 'session', user: { id: '3' } };
const input = recurringDirectCreateInput({
  court_id: '16', weekday: 2, start_date: '2026-11-24', end_date: '2026-12-15',
  start_time: '18:00', end_time: '18:30', create_request_id: '123e4567-e89b-42d3-a456-426614174001',
  terms_accepted: true, terms_revision: revision,
}, { termsV2: true });

function fixture({ phone = '0123456789', failure, pending = 0, write = true, schema = true, transaction, exclusiveRoles = false } = {}) {
  const state = { series: null, children: [], slots: [], locks: [], notifications: [], termsReads: 0, budgetReads: 0 };
  const facility = { id: 6n, owner_id: 2n, phone, zalo_contact: null, status: 'ACTIVE', name: 'Facility', address: 'Address',
    opening_time: new Date('1970-01-01T06:00Z'), closing_time: new Date('1970-01-01T22:00Z'), owner: { user: { status: 'ACTIVE' } } };
  const court = { id: 16n, facility_id: 6n, facility, status: 'ACTIVE', name: 'Court' };
  const tx = {
    $queryRaw: async strings => {
      const sql = strings.join(' ');
      if (sql.includes('AS now')) return [{ now }];
      if (sql.includes("to_jsonb(f)->>'booking_eligibility'")) return [{ booking_eligibility: 'BOOKABLE', data_classification: null }];
      return [];
    },
    $executeRaw: async () => 0,
    authSession: { findUnique: async () => ({ user_id: 3n, expires_at: new Date(+now + 60000), user: { status: 'ACTIVE', role: 'CUSTOMER' } }) },
    court: { findUnique: async () => court },
    facility: { findUnique: async () => { state.termsReads++; return state.terms; } },
    bookingSeries: {
      findFirst: async ({ where }) => state.series && (where.facility
        ? where.facility.owner_id === facility.owner_id : state.series.customer_id === where.customer_id) ? state.series : null,
      findUnique: async () => state.series,
      count: async () => { state.budgetReads++; return pending; },
      create: async ({ data }) => (state.series = { ...data, id: 25n, terms_accepted_at: now, bookings: state.children }),
    },
    booking: {
      count: async () => 0,
      createManyAndReturn: async ({ data }) => {
        if (failure === 'children') throw new Error('child write failed');
        state.children.push(...data.map((item, index) => ({ ...item, id: BigInt(index + 1), terms_accepted_at: new Date(+now + index + 1) })));
        return state.children;
      },
    },
    courtBlock: { findMany: async () => [] },
    cancellationPolicy: { findUnique: async () => null },
    priceRule: { findMany: async () => [{ start_time: facility.opening_time, end_time: facility.closing_time, hourly_rate: '60000' }] },
    bookingSlot: { createMany: async ({ data }) => { state.slots = data; }, findMany: async () => state.slots.map((slot, i) => ({ ...slot, id: BigInt(i + 10) })) },
    courtSlotLock: { createMany: async ({ data }) => {
      if (failure === 'lock') throw Object.assign(new Error('slot conflict'), { code: 'P2002', meta: { target: 'court_slot_locks_pkey' } });
      state.locks = data;
    } },
    bookingReconciliationEvent: { createMany: async () => assert.fail('unexpected financial reconciliation') },
    notification: { create: async ({ data }) => state.notifications.push(data) },
  };
  state.terms = { booking_terms_text: 'Published', booking_terms_revision: revision };
  const db = { court: tx.court, bookingSeries:tx.bookingSeries,
    $transaction: async callback => transaction ? transaction(callback,tx) : callback(tx) };
  return { state, tx, writer: createBookingSeriesService(db, null, { bookingTermsV2Enabled: write,
    bookingTermsV2SchemaVerified: schema, recurringV3DirectEnabled: write, exclusiveRoles }) };
}

test('exclusive recurring writer performs no writes for wrong roles and inactive sessions',async()=>{
  for(const [role,status,revoked_at,http] of [
    ['OWNER','ACTIVE',null,403],['ADMIN','ACTIVE',null,403],
    ['CUSTOMER','LOCKED',null,401],['CUSTOMER','ACTIVE',now,401],
  ]){
    const {writer,state,tx}=fixture({exclusiveRoles:true});
    const session=await tx.authSession.findUnique();
    tx.authSession.findUnique=async()=>({...session,revoked_at,user:{...session.user,role,status}});
    await assert.rejects(writer.create({...actor,user:{...actor.user,role:'CUSTOMER'}},input),{status:http});
    assert.equal(state.series,null);
    for(const key of ['children','slots','locks','notifications'])assert.deepEqual(state[key],[]);
  }
});

test('exclusive series mutations recheck authoritative role and session before writing',async()=>{
  const source = fixture({ exclusiveRoles: true });
  await source.writer.create(actor,input);
  const {writer,state,tx}=fixture({write:false,exclusiveRoles:true});
  state.series=structuredClone(source.state.series);
  const owner={...actor,user:{id:'2',role:'OWNER'}};
  const session={user_id:2n,expires_at:new Date(+now+60000),user:{role:'CUSTOMER',status:'ACTIVE',ownerProfile:{}}};
  tx.authSession.findUnique=async()=>session;
  let writes=0;
  tx.bookingSeries.update=async({data})=>{writes++;Object.assign(state.series,data);};
  tx.booking.updateMany=async()=>{};
  for(const role of ['CUSTOMER','ADMIN']){
    session.user.role=role;
    await assert.rejects(writer.confirm(owner,state.series.id),{status:403});
  }
  session.user.role='OWNER';
  session.user.status='LOCKED';
  await assert.rejects(writer.confirm(owner,state.series.id),{status:401});
  session.user.status='ACTIVE';
  session.revoked_at=now;
  await assert.rejects(writer.confirm(owner,state.series.id),{status:401});
  session.revoked_at=null;
  await assert.rejects(writer.confirm({...owner,user:{id:'9'}},state.series.id),{status:404});
  assert.equal(writes,0);
  assert.equal(state.notifications.length,0);
  assert.equal((await writer.confirm(owner,state.series.id)).data.status,'CONFIRMED');
  assert.equal(writes,1);
});

test('Customer detail uses a nested projection and reads a TERMS_V2 agreement with writes off', async () => {
  const source = fixture({ exclusiveRoles: true });
  await source.writer.create(actor, input);
  const { writer, state, tx } = fixture({write:false});
  state.series = {...source.state.series, facility:{owner_id:2n}};
  const originalRead = tx.bookingSeries.findUnique;
  tx.bookingSeries.findUnique = async ({ select }) => {
    assert.equal(select.accepted_terms_revision, true);
    assert.equal(select.bookings.select.deposit_amount, true);
    assert.equal(Object.hasOwn(select.bookings, 'include'), false);
    return originalRead();
  };
  const result = await writer.customerDetail(actor, state.series.id);
  assert.equal(result.data.accepted_terms.revision, revision);
  assert.equal(result.data.occurrences[0].deposit_amount, null);
  await assert.rejects(writer.customerDetail({...actor,user:{id:'4'}}, state.series.id), {status:404});
});

test('legacy series detail selects old columns and retains existing expiry behavior', async () => {
  const source = fixture({ exclusiveRoles: true });
  await source.writer.create(actor, input);
  const { writer, state, tx } = fixture({write:false,schema:false});
  state.series = {...source.state.series, booking_flow_version:2, booking_flow_variant:null, booking_contract:undefined,
    confirmation_expires_at:now, deposit_amount:'36000',remaining_amount:'84000',
    facility:{owner_id:2n}, bank_name_snapshot:'Test bank',account_number_snapshot:'123',account_holder_snapshot:'Test'};
  tx.bookingSeries.updateMany = async () => { state.series.status = 'EXPIRED'; };
  tx.booking.updateMany = async () => { for (const row of state.series.bookings) row.status = 'EXPIRED'; };
  tx.courtSlotLock.deleteMany = async () => {};
  tx.bookingSeries.findUnique = async ({select}) => {
    assert.equal(Object.hasOwn(select,'booking_contract'), false);
    assert.equal(Object.hasOwn(select,'booking_flow_version'), false);
    return state.series;
  };
  const result = await writer.customerDetail(actor, state.series.id);
  assert.equal(result.data.status,'EXPIRED');
  assert.equal(result.data.deposit_amount,'36000');
  assert.equal(result.data.occurrences[0].status,'EXPIRED');
});

test('Owner detail shares the historical projection and rejects another Owner', async () => {
  const source = fixture({ exclusiveRoles: true });
  await source.writer.create(actor, input);
  const { writer, state, tx } = fixture({write:false});
  state.series = {...source.state.series, customer:{full_name:'Customer',phone:null}};
  tx.authSession.findUnique = async () => ({ user_id:2n, expires_at:new Date(+now+60000),
    user:{status:'ACTIVE',role:'CUSTOMER',ownerProfile:{}} });
  tx.bookingSeries.findUnique = async ({select}) => {
    assert.equal(select.customer.select.full_name,true);
    assert.equal(select.accepted_terms_revision,true);
    return state.series;
  };
  const result = await writer.ownerDetail({...actor,user:{id:'2'}}, state.series.id);
  assert.equal(result.data.accepted_terms.revision, revision);
  assert.equal(result.data.customer.full_name,'Customer');
  await assert.rejects(writer.ownerDetail({...actor,user:{id:'4'}}, state.series.id), {status:404});
});

test('TERMS_V2 series actions preserve started occurrences and skip financial reconciliation', async () => {
  const source = fixture({ exclusiveRoles: true });
  await source.writer.create(actor, input);
  const {writer,state,tx}=fixture({write:false});
  state.series=source.state.series;
  const owner={...actor,user:{id:'2'}};
  tx.authSession.findUnique=async()=>({user_id:2n,expires_at:new Date(+now+60000),user:{status:'ACTIVE',role:'CUSTOMER',ownerProfile:{}}});
  tx.bookingSeries.update=async({data})=>Object.assign(state.series,data);
  tx.booking.updateMany=async({where,data})=>{
    for(const row of state.series.bookings) if(!where.id || where.id.in.includes(row.id))Object.assign(row,data);
  };
  tx.bookingReconciliationEvent.createMany=()=>assert.fail('unexpected financial reconciliation');
  const released=[];
  tx.courtSlotLock.deleteMany=async({where})=>released.push(where);
  await writer.confirm(owner,state.series.id);
  assert.equal(state.series.status,'CONFIRMED');
  assert.equal(released.length,0);
  state.series.bookings[0].start_at=now;
  state.series.bookings[1].status='COMPLETED';
  const result=await writer.ownerCancel(owner,state.series.id,'Court maintenance');
  assert.deepEqual(result.data.cancelled_booking_ids,['3','4']);
  assert.equal(result.data.preserved_count,2);
  assert.equal(state.series.status,'CONFIRMED');
  assert.deepEqual(released,[{bookingSlot:{booking_id:{in:[3n,4n]}}}]);
  await assert.rejects(writer.ownerCancel(owner,state.series.id,'Court maintenance'),{code:'NO_ELIGIBLE_OCCURRENCES'});
  assert.equal(state.notifications.length,2);
});

for (const stage of ['booking update','lock release','aggregate update','transaction completion']) {
  test(`TERMS_V2 bulk cancellation propagates failure at ${stage} without publishing staged state`, async () => {
    const source = fixture({ exclusiveRoles: true });
    await source.writer.create(actor,input);
    const original = structuredClone(source.state.series);
    original.status='CONFIRMED';
    original.bookings.forEach(row=>{row.status='CONFIRMED';});
    const baseline={series:original,locks:[1n,2n,3n,4n,99n],notifications:[]};
    let committed=structuredClone(baseline), failure=stage;
    const calls=[];
    const error=new Error(stage);
    const step=name=>{calls.push(name);if(failure===name)throw error;};
    const {writer,state}=fixture({write:false,transaction:async(callback,tx)=>{
      // An in-memory commit buffer checks service orchestration, not PostgreSQL rollback.
      const draft=structuredClone(committed);
      const financial=()=>assert.fail('unexpected financial write');
      const result=await callback({...tx,
        authSession:{findUnique:async()=>({user_id:2n,expires_at:new Date(+now+60000),user:{status:'ACTIVE',role:'CUSTOMER',ownerProfile:{}}})},
        bookingSeries:{findFirst:async()=>draft.series,update:async({data})=>{step('aggregate update');Object.assign(draft.series,data);}},
        booking:{updateMany:async({where,data})=>{step('booking update');for(const row of draft.series.bookings)if(where.id.in.includes(row.id))Object.assign(row,data);}},
        courtSlotLock:{deleteMany:async({where})=>{step('lock release');draft.locks=draft.locks.filter(id=>!where.bookingSlot.booking_id.in.includes(id));}},
        notification:{create:async({data})=>{step('notification');draft.notifications.push(data);}},
        refund:{create:financial},paymentProof:{create:financial},bookingReconciliationEvent:{createMany:financial},
      });
      step('transaction completion');
      committed=draft;
      state.series=committed.series;
      return result;
    }});
    state.series=committed.series;
    const owner={...actor,user:{id:'2'}};
    const cancel=()=>writer.ownerCancel(owner,original.id,'Maintenance');
    await assert.rejects(cancel(),actual=>actual===error);
    const sequence=['booking update','lock release','aggregate update','notification','transaction completion'];
    assert.deepEqual(calls,sequence.slice(0,sequence.indexOf(stage)+1));
    assert.deepEqual(committed,baseline);
    failure=null;
    const result=await cancel();
    assert.deepEqual(result.data.cancelled_booking_ids,['1','2','3','4']);
    assert.equal(committed.series.status,'CANCELLED');
    assert.ok(committed.series.bookings.every(row=>row.status==='CANCELLED'));
    assert.deepEqual(committed.locks,[99n]);
    assert.equal(committed.notifications.length,1);
    await assert.rejects(cancel(),{code:'INVALID_SERIES_STATE'});
    assert.equal(committed.notifications.length,1);
    assert.deepEqual(committed.locks,[99n]);
  });
}

for (const action of ['reject','customerCancel','occurrence']) test(`TERMS_V2 series ${action} targets only its own occurrences`,async()=>{
  const source = fixture({ exclusiveRoles: true });
  await source.writer.create(actor,input);
  const {writer,state,tx}=fixture({write:false});
  state.series={...source.state.series,facility:{owner_id:2n}};
  const customer=action==='customerCancel';
  const userId=customer?3n:2n;
  const user={...actor,user:{id:String(userId)}};
  tx.authSession.findUnique=async()=>({user_id:userId,expires_at:new Date(+now+60000),user:{status:'ACTIVE',role:'CUSTOMER',ownerProfile:{}}});
  tx.bookingSeries.update=async({data})=>Object.assign(state.series,data);
  tx.booking.updateMany=async({where,data})=>{
    for(const row of state.series.bookings) if(!where.id||where.id.in.includes(row.id))Object.assign(row,data);
  };
  tx.bookingReconciliationEvent.createMany=()=>assert.fail('financial write');
  const released=[];
  tx.courtSlotLock.deleteMany=async({where})=>released.push(where);
  const id=state.series.id;
  if(action==='occurrence'){
    const {data:confirmed}=await writer.confirm(user,id);
    assert.equal(confirmed.status,'CONFIRMED');
    assert.deepEqual(confirmed.occurrences.map(row=>row.booking_id),['1','2','3','4']);
    assert.ok(confirmed.occurrences.every(row=>row.status==='CONFIRMED'));
    assert.deepEqual(released,[]);
    const [startedId,selectedId]=confirmed.occurrences.map(row=>BigInt(row.booking_id));
    state.series.bookings[0].start_at=now;
    await assert.rejects(writer.ownerCancel(user,id,'Maintenance',startedId),{code:'NO_ELIGIBLE_OCCURRENCES'});
    await assert.rejects(writer.ownerCancel(user,id,'Maintenance',99n),{status:404});
    const result=await writer.ownerCancel(user,id,'Maintenance',selectedId);
    assert.deepEqual(result.data.cancelled_booking_ids,['2']);
    assert.deepEqual(released,[{bookingSlot:{booking_id:{in:[2n]}}}]);
    assert.equal(state.series.status,'CONFIRMED');
    assert.deepEqual(state.series.bookings.map(row=>row.status),['CONFIRMED','CANCELLED','CONFIRMED','CONFIRMED']);
    assert.equal(state.series.bookings[1].cancelled_by,'OWNER');
    assert.equal(state.series.bookings[1].cancellation_reason,'Maintenance');
  } else {
    const invoke=customer?()=>writer.cancelSeries(user,id,{reason:'Reason'}):()=>writer.reject(user,id,'Reason');
    const status=customer?'CANCELLED':'REJECTED';
    await invoke();
    assert.equal(state.series.status,status);
    assert.ok(state.series.bookings.every(row=>row.status===status));
    await assert.rejects(invoke(),{code:'INVALID_SERIES_STATE'});
    assert.equal(released.length,1);
  }
  assert.deepEqual(state.notifications.map(row=>row.event_type), action==='occurrence'
    ? ['BOOKING_SERIES_DIRECT_CONFIRMED','BOOKING_SERIES_TERMS_OWNER_CANCELLED']
    : [customer?'BOOKING_SERIES_DIRECT_CUSTOMER_CANCELLED':'BOOKING_SERIES_DIRECT_REJECTED']);
});

test('recurring recovery stays available on the verified schema with both write gates off', async () => {
  const source = fixture({ exclusiveRoles: true });
  await source.writer.create(actor, input);
  const offline = fixture({ write: false });
  offline.state.series = source.state.series;
  const result = await offline.writer.byCreateRequest(actor, input.create_request_id);
  assert.equal(result.data.accepted_terms.revision, revision);
  assert.equal(result.data.occurrences.length, 4);
  assert.equal(result.data.deposit_amount, null);
  await assert.rejects(offline.writer.create(actor, input), { code: 'RECURRING_V3_NOT_ENABLED' });
  await assert.rejects(fixture({ write: false, schema: false }).writer.byCreateRequest(actor, input.create_request_id), { status: 404 });
});

test('recurring writer snapshots four occurrences and replays the original agreement', async () => {
  const { writer, state } = fixture({ exclusiveRoles: true });
  const result = await writer.create(actor, input);
  assert.equal(result.data.total_amount, '120000');
  assert.equal(result.data.deposit_amount, null);
  assert.equal(result.data.remaining_amount, null);
  assert.equal(result.data.contact.zalo, null);
  assert.equal(state.children.length, 4);
  for (const row of [state.series, ...state.children]) {
    assert.equal(row.booking_contract, 'TERMS_V2');
    assert.equal(row.accepted_terms_revision, revision);
    assert.equal(row.accepted_terms_text, 'Published');
    assert.equal(row.deposit_amount, null);
  }
  state.terms = { booking_terms_text: 'New terms', booking_terms_revision: input.create_request_id };
  assert.equal((await writer.create(actor, input)).meta.idempotent_replay, true);
  await assert.rejects(writer.create(actor, { ...input, terms_revision: input.create_request_id }), { code: 'CREATE_REQUEST_ID_CONFLICT' });
  await assert.rejects(writer.create(actor, { ...input, end_date: '2026-12-22' }), { code: 'CREATE_REQUEST_ID_CONFLICT' });
  await assert.rejects(writer.byCreateRequest({ ...actor, user: { id: '4' } }, input.create_request_id), { status: 401 });
  assert.equal(state.termsReads, 1);
  assert.equal(state.budgetReads, 1);
  assert.equal(state.slots.length, 4);
  assert.equal(state.locks.length, 4);
  assert.equal(state.notifications.length, 1);
});

test('recurring writer rejects stale terms, missing acceptance, missing phone and budget overflow', async () => {
  for (const [options, changes, code] of [
    [{}, { terms_revision: input.create_request_id }, 'BOOKING_TERMS_REVISION_STALE'],
    [{}, { terms_accepted: false }, 'BOOKING_TERMS_ACCEPTANCE_REQUIRED'],
    [{ phone: '' }, {}, 'DIRECT_CONTACT_NOT_CONFIGURED'],
    [{ pending: 2 }, {}, 'PENDING_BOOKING_LIMIT_REACHED'],
  ]) {
    const { writer, state } = fixture({ ...options, exclusiveRoles: true });
    await assert.rejects(writer.create(actor, { ...input, ...changes }), { code });
    assert.equal(state.series, null);
    assert.equal(state.notifications.length, 0);
  }
});

test('child and slot-lock errors abort the transaction callback before notification', async () => {
  for (const [failure, expected] of [['children', /child write failed/], ['lock', { code: 'SLOT_UNAVAILABLE' }]]) {
    const { writer, state } = fixture({ failure, exclusiveRoles: true });
    await assert.rejects(writer.create(actor, input), expected);
    assert.equal(state.notifications.length, 0);
  }
});

test('a CourtBlock on one occurrence rejects the entire recurring request before persistence',async()=>{
  const {writer,state,tx}=fixture({ exclusiveRoles: true });
  tx.courtBlock.findMany=async ({where})=>{
    assert.equal(where.court_id,16n);
    const {start_at,end_at}=input.occurrences[1];
    return [{start_at,end_at}];
  };
  await assert.rejects(writer.create(actor,input),{code:'SLOT_UNAVAILABLE'});
  assert.equal(state.series,null);
  for (const key of ['children','slots','locks','notifications']) assert.deepEqual(state[key],[]);
});

test('recurring Terms writer rejects legacy roles and quote rejects a closed writer', async () => {
  assert.throws(() => fixture(), /TERMS_V2_REQUIRES_EXCLUSIVE_ROLES/);
  const service = createBookingSeriesService({}, null, {
    exclusiveRoles:true, bookingTermsV2Enabled:true, bookingTermsV2SchemaVerified:true,
  });
  await assert.rejects(service.quote(actor,input), {code:'RECURRING_V3_NOT_ENABLED'});
  await assert.rejects(service.create(actor,input), {code:'RECURRING_V3_NOT_ENABLED'});
});
