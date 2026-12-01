import test from 'node:test';
import assert from 'node:assert/strict';
import { createCourtService } from '../src/modules/courts/service.js';

const actor = {id:1n,user:{id:'2'}};
const now = new Date('2026-11-25T00:00:00Z');
const range = {start_at:new Date(+now+3600000),end_at:new Date(+now+7200000),reason:'Maintenance'};
function fixture({role='OWNER',conflict=false,abort=false} = {}) {
  const committed = [];
  const db = {
    court:{findFirst:async () => ({facility_id:3n})},
    async $transaction(work) {
      const pending=[];
      const output = await work({
        $queryRaw:async () => [{now}],
        authSession:{findUnique:async () => ({user_id:2n,expires_at:new Date(+now+60000),user:{status:'ACTIVE',role}})},
        court:{findFirst:async () => ({id:4n})},
        courtSlotLock:{findFirst:async ({where}) => {
          assert.deepEqual(where,{court_id:4n,start_at:{lt:range.end_at},bookingSlot:{end_at:{gt:range.start_at}}});
          return conflict ? {court_id:4n} : null;
        }},
        courtBlock:{
          create:async ({data}) => { pending.push(data); return {id:5n,...data}; },
          deleteMany:async ({where}) => { pending.push(where); return {count:1}; },
        },
      });
      if (abort) throw new Error('commit failed (mock)');
      committed.push(...pending);
      return output;
    },
  };
  return {service:createCourtService(db,{exclusiveRoles:true}),committed};
}
test('block denies wrong role and preserves every overlapping slot lock',async()=>{
  for (const [config,code] of [[{role:'ADMIN'},'FORBIDDEN'],[{conflict:true},'COURT_BLOCK_CONFLICT']]) {
    const {service,committed} = fixture(config);
    await assert.rejects(service.createBlock(actor,4n,range),{code});
    assert.deepEqual(committed,[]);
  }
});
test('block completion failure leaks no change in the transaction mock',async()=>{
  const {service,committed} = fixture({abort:true});
  await assert.rejects(service.createBlock(actor,4n,range),/commit failed/);
  assert.deepEqual(committed,[]);
});
test('unblock deletes only the identified block on the selected court',async()=>{
  const {service,committed} = fixture();
  assert.deepEqual(await service.removeBlock(actor,4n,5n),{id:'5',deleted:true});
  assert.deepEqual(committed,[{id:5n,court_id:4n}]);
});
