import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerPaymentRoutes } from '../src/modules/payments/owner-routes.js';
import { refundRoutes } from '../src/modules/refunds/routes.js';
import { createOwnerPaymentService } from '../src/modules/payments/owner-service.js';
import { createRefundService } from '../src/modules/refunds/service.js';

const origin='http://localhost:5173', csrf='f'.repeat(64);
function invoke(router,url,headers={}) {
  return new Promise((resolve,reject)=>{
    const req={url,method:'POST',headers:{origin,...headers},query:{},body:{},get:()=>csrf};
    const res={set(){return this;},json(){reject(new Error('Unexpected success'));}};
    router.handle(req,res,error=>error ? reject(error) : resolve());
  });
}
test('registered financial route guards reject absent sessions and wrong roles before service access',async()=>{
  const service=new Proxy({}, {get:()=>assert.fail('unexpected service call')});
  for (const [router,path,unauthorized] of [
    [ownerPaymentRoutes,'/payments/7/confirm','CUSTOMER'],
    [ownerPaymentRoutes,'/bookings/7/payment-confirm','ADMIN'],
    [refundRoutes,'/7/confirm','OWNER'],
  ]) {
    await assert.rejects(invoke(router(service,{session:async()=>null},{frontendUrl:origin}),path),{status:401});
    const session={csrf_token:csrf,user:{capabilities:[unauthorized],id:'9'}};
    await assert.rejects(invoke(router(service,{session:async()=>session},{frontendUrl:origin}),path),{status:403});
  }
});
test('registered routes pass owner-scoped payment and customer-scoped refund checks with no writes',async()=>{
  const noWrite=()=>assert.fail('unexpected transaction or storage access');
  let proofWhere,refundWhere;
  const db={$transaction:noWrite,paymentProof:{findFirst:async args=>{proofWhere=args.where;return null;}},
    refund:{findFirst:async args=>{refundWhere=args.where;return null;}}};
  const storage=new Proxy({}, {get:noWrite});
  const auth=role=>({session:async()=>({csrf_token:csrf,user:{id:'9',capabilities:[role]}})});
  const config={frontendUrl:origin,exclusiveRoles:true};
  const pay=ownerPaymentRoutes(createOwnerPaymentService(db,storage,config),auth('OWNER'),config);
  const refunds=refundRoutes(createRefundService(db,storage,console,config),auth('CUSTOMER'),config);
  await assert.rejects(invoke(pay,'/payments/7/confirm'),{status:404});
  await assert.rejects(invoke(refunds,'/7/confirm'),{status:404});
  assert.equal(proofWhere.booking.court.facility.owner_id,9n);
  assert.equal(refundWhere.booking.customer_id,9n);
});
