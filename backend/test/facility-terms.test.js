import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptedTermsSnapshot } from '../src/modules/bookings/facility-terms.js';
import { createBookingConfigurationService } from '../src/modules/facilities/booking-configuration/service.js';

const time = new Date('2026-11-25T10:00:00Z');
const actor = { id: 'session', user: { id: '7' } };

for (const exclusiveRoles of [false,true]) test(`Owner publishes terms and preserves revision on a no-op (exclusive=${exclusiveRoles})`, async () => {
  let row = { booking_terms_text: null, booking_terms_revision: null };
  let writes = 0;
  const db = {
    $transaction: fn => fn(db),
    $queryRaw: async () => [{ now: time }],
    authSession: { findUnique: async () => ({
      user_id: 7n, revoked_at: null, expires_at: new Date(+time + 1000),
      user: { role: exclusiveRoles?'OWNER':'CUSTOMER', ownerProfile: exclusiveRoles?null:{}, status: 'ACTIVE' },
    }) },
    facility: {
      findFirst: async ({ where }) => where.owner_id === 7n && where.id === 1n ? { status: 'ACTIVE' } : null,
      findUniqueOrThrow: async () => row,
      update: async ({ data }) => { writes++; row = data; return row; },
    },
  };
  const service = createBookingConfigurationService(db,{exclusiveRoles});
  await assert.rejects(service.putTerms(actor, 2n, { text: 'Terms' }), { code: 'RESOURCE_NOT_FOUND' });
  await assert.rejects(service.putTerms(actor, 1n, { text: '  ' }), { code: 'VALIDATION_ERROR' });
  const first = await service.putTerms(actor, 1n, { text: ' Terms ' });
  assert.equal(first.updated_at, time);
  assert.deepEqual(await service.putTerms(actor, 1n, { text: 'Terms' }), first);
  assert.notEqual((await service.putTerms(actor, 1n, { text: 'New terms' })).revision, first.revision);
  assert.equal(writes, 2);
});

test('acceptance uses authoritative stored text and rejects missing or stale consent', async () => {
  let terms = null;
  const db = { facility: { findUnique: async () => terms } };
  const input = { terms_accepted: true, terms_revision: 'current', terms_text: 'Client override' };
  await assert.rejects(acceptedTermsSnapshot(db, 1n, {}), { code: 'BOOKING_TERMS_ACCEPTANCE_REQUIRED' });
  await assert.rejects(acceptedTermsSnapshot(db, 1n, input), { code: 'BOOKING_TERMS_NOT_CONFIGURED' });
  terms = { booking_terms_text: 'Server terms', booking_terms_revision: 'current' };
  await assert.rejects(acceptedTermsSnapshot(db, 1n, { ...input, terms_revision: 'old' }), { code: 'BOOKING_TERMS_REVISION_STALE' });
  assert.deepEqual(await acceptedTermsSnapshot(db, 1n, input), {
    booking_contract: 'TERMS_V2', accepted_terms_text: 'Server terms', accepted_terms_revision: 'current',
  });
});

test('Terms HTTP configuration requires verified schema and exclusive Owner even while writers are off',async()=>{
  const {default:express}=await import('express');
  const {bookingConfigurationRoutes}=await import('../src/modules/facilities/booking-configuration/routes.js');
  const {apiError}=await import('../src/modules/auth/routes.js');
  const app=express(),csrf='a'.repeat(64),origin='http://localhost:5173';
  let role='OWNER', status='ACTIVE',writes=0;
  const db={$transaction:fn=>fn(db),$queryRaw:async()=>[{now:time}],
    authSession:{findUnique:async()=>({user_id:7n,expires_at:new Date(+time+1000),user:{role,status:'ACTIVE'}})},
    facility:{
      findFirst:async({where})=>where.id===1n&&where.owner_id===7n?{status,booking_terms_revision:null}:null,
      findUniqueOrThrow:async()=>({booking_terms_revision:null}),
      update:async({data})=>{writes++;return data;},
    },
  };
  const auth={session:async()=>({...actor,user:{id:'7',role,capabilities:[role]},csrf_token:csrf})};
  const service=createBookingConfigurationService(db,{exclusiveRoles:true});
  app.use(express.json());
  for(const [path,exclusiveRoles,bookingTermsV2SchemaVerified] of [['/on',true,true],['/no-schema',true,false],['/no-exclusive',false,true]])
    app.use(path,bookingConfigurationRoutes(service,auth,{frontendUrl:origin,exclusiveRoles,bookingTermsV2SchemaVerified,bookingTermsV2Enabled:false}));
  app.use(apiError);
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const get=(path,options)=>fetch('http://127.0.0.1:'+server.address().port+path,options);
  const put={method:'PUT',headers:{origin,'X-CSRF-Token':csrf,'Content-Type':'application/json'},body:JSON.stringify({text:'Fixture terms'})};
  try{
    for (const path of ['/no-schema','/no-exclusive']) assert.equal((await get(path+'/1/terms',put)).status,404);
    assert.equal((await get('/on/2/terms')).status,404);
    assert.equal((await get('/on/2/terms',put)).status,404);
    role='CUSTOMER';
    assert.equal((await get('/on/1/terms')).status,403);
    role='OWNER';
    assert.equal((await get('/on/1/terms')).status,200);
    for(const state of ['PENDING','SUSPENDED']){
      status=state;
      assert.equal((await get('/on/1/terms',put)).status,409);
    }
    assert.equal(writes,0);
    status='ACTIVE';
    assert.equal((await get('/on/1/terms',put)).status,200);
    assert.equal(writes,1);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
