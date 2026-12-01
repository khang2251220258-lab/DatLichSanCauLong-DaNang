import test from 'node:test';
import assert from 'node:assert/strict';
import { createTermsLifecycleService } from '../src/modules/bookings/terms-lifecycle.js';

for (const [action,role,from,to] of [
  ['confirm','OWNER','PENDING_CONFIRMATION','CONFIRMED'],
  ['reject','OWNER','PENDING_CONFIRMATION','REJECTED'],
  ['customerCancel','CUSTOMER','PENDING_CONFIRMATION','CANCELLED'],
  ['ownerCancel','OWNER','CONFIRMED','CANCELLED'],
]) test(`TERMS_V2 ${action} with create gate off`,async()=>{
  const now = new Date('2026-11-25T00:00Z');
  const owner = 2n, customer = 3n;
  const userId = role==='OWNER'?owner:customer;
  const actor={id:1n,user:{id:String(userId),capabilities:[role]}};
  const court={id:7n,facility_id:6n,facility:{id:6n,owner_id:owner}};
  const writes=[], locks=[], notifications=[];
  const row={customer_id:customer,status:from,start_at:new Date(+now+1000)};
  const tx={
    $queryRaw:async()=>[{now}],
    court:{findUnique:async()=>court},
    authSession:{findUnique:async()=>({user_id:userId,expires_at:new Date(+now+10000),user:{role:'CUSTOMER',status:'ACTIVE',ownerProfile:{user_id:owner}}})},
    booking:{findFirst:async()=>row,update:async({data})=>{writes.push(data);Object.assign(row,data);}},
    courtSlotLock:{deleteMany:async({where})=>locks.push(where)},
    notification:{create:async({data})=>notifications.push(data)},
  };
  const db={booking:{findFirst:async({where})=>{
    assert.equal(where.booking_contract,'TERMS_V2');
    assert.equal(where.booking_series_id,null);
    return {...row,court};
  }},$transaction:async fn=>fn(tx)};
  const run=createTermsLifecycleService(db,{bookingTermsV2SchemaVerified:true});
  if(action==='ownerCancel'){
    row.start_at=now;
    await assert.rejects(run(actor,11n,action,'Lý do'),{code:'BOOKING_START_ALREADY_PASSED'});
    row.start_at=new Date(+now+1000);
  }
  assert.equal((await run(actor,11n,action,'Lý do')).data.status,to);
  await assert.rejects(run(actor,11n,action,'Lý do'),{code:'INVALID_BOOKING_STATE'});
  assert.equal(writes.length,1);
  assert.equal(notifications.length,1);
  assert.deepEqual(locks,action==='confirm'?[]:[{bookingSlot:{booking_id:11n}}]);
});
