import assert from 'node:assert/strict';
import test from 'node:test';
import { createOwnerPaymentService } from '../src/modules/payments/owner-service.js';
import { createRefundService } from '../src/modules/refunds/service.js';

const now = new Date('2026-11-25T00:00:00Z');
const owner = { id: 1n, user: { id: '2' } };
const customer = { id: 2n, user: { id: '3' } };
const actorSession = actor => ({
  user_id: BigInt(actor.user.id), expires_at: new Date(+now + 60000),
  user: { status: 'ACTIVE', role: 'CUSTOMER', ownerProfile: actor === owner ? {} : null },
});

test('exclusive Owner financial entry points reject historical OwnerProfile before writes or storage',async()=>{
  const booking={id:7n,customer_id:3n,court_id:6n,court:{facility:{id:5n,owner_id:2n}}};
  const child={id:8n,booking_id:7n,booking};
  const unexpected=()=>assert.fail('unexpected write or storage call');
  const tx={$queryRaw:async()=>[{now}],authSession:{findUnique:async()=>actorSession(owner)},
    paymentProof:{findFirst:async()=>child,update:unexpected},
    refund:{findFirst:async()=>child,update:unexpected},
    booking:{update:unexpected},notification:{create:unexpected}};
  const db={...tx,$transaction:async fn=>fn(tx)};
  const storage={ready:unexpected,upload:unexpected,destroy:unexpected};
  await assert.rejects(createOwnerPaymentService(db,storage,{exclusiveRoles:true}).confirm(owner,8n),{status:403});
  await assert.rejects(createRefundService(db,storage,console,{exclusiveRoles:true}).submit(owner,8n,{}),{status:403});
});

test('exclusive financial endpoints reject locked and revoked Owner before side effects', async()=>{
  const booking={id:7n,customer_id:3n,court_id:6n,court:{facility:{id:5n,owner_id:2n}}};
  const child={id:8n,booking_id:7n,booking};
  const forbidden=()=>assert.fail('unexpected write or storage call');
  for (const state of [{status:'LOCKED',revoked_at:null},{status:'ACTIVE',revoked_at:now}]) {
    const session={...actorSession(owner),revoked_at:state.revoked_at,user:{role:'OWNER',status:state.status}};
    const tx={$queryRaw:async()=>[{now}],authSession:{findUnique:async()=>session},
      booking:{findFirst:async()=>booking,update:forbidden},
      paymentProof:{findFirst:async()=>child,update:forbidden},
      refund:{findFirst:async()=>child,update:forbidden},
      notification:{create:forbidden},bookingReconciliationEvent:{create:forbidden}};
    const db={...tx,$transaction:fn=>fn(tx)};
    const storage={ready:forbidden,upload:forbidden,destroy:forbidden};
    const pay=createOwnerPaymentService(db,storage,{exclusiveRoles:true});
    const refund=createRefundService(db,storage,console,{exclusiveRoles:true});
    await assert.rejects(pay.confirm(owner,8n),{status:401});
    await assert.rejects(pay.confirmV3Booking(owner,7n),{status:401});
    await assert.rejects(refund.submit(owner,8n,{}),{status:401});
  }
});

for (const [name, actor, code, invoke] of [
  ['proof approval', owner, 'INVALID_BOOKING_FLOW', (payment) => payment.confirm(owner, 8n)],
  ['VietQR confirmation', owner, 'INVALID_BOOKING_FLOW', (payment) => payment.confirmV3Booking(owner, 7n)],
  ['VietQR report issue', owner, 'INVALID_BOOKING_FLOW', (payment) => payment.reportV3PaymentIssue(owner, 7n, 'Reason')],
  ['VietQR close issue', owner, 'INVALID_BOOKING_FLOW', (payment) => payment.closeV3PaymentIssue(owner, 7n, 'Reason')],
  ['refund proof submission', owner, 'INCONSISTENT_PAYMENT_STATE', (_payment, refund) => refund.submit(owner, 8n, {})],
  ['refund confirmation', customer, 'INCONSISTENT_PAYMENT_STATE', (_payment, refund) => refund.confirm(customer, 8n)],
]) test(`TERMS_V2 rejects ${name} under lock before financial side effects`, async () => {
  const writes = [];
  const write = name => async () => { writes.push(name); assert.fail(name); };
  // Deliberately retain otherwise actionable legacy evidence to isolate the discriminator.
  const isRefund = name.startsWith('refund');
  const confirmingRefund = actor === customer;
  const booking = {
    id: 7n, customer_id: 3n, court_id: 6n, booking_contract: 'TERMS_V2',
    booking_flow_version: isRefund ? 1 : 3, booking_flow_variant: 'VIETQR_RECONCILIATION',
    status: isRefund ? 'CANCELLED' : name.endsWith('close issue') ? 'PAYMENT_ISSUE' : 'PENDING_CONFIRMATION',
    transfer_claimed_at: now, deposit_amount: '9000', paymentProof: { status: 'APPROVED' },
    court: { facility: { id: 5n, owner_id: 2n } },
  };
  const child = { id: 8n, booking_id: 7n, booking, amount: '9000',
    status: isRefund ? confirmingRefund ? 'PROOF_SUBMITTED' : 'PENDING' : 'SUBMITTED',
    proof_image_path: confirmingRefund ? 'fixture' : null,
    proof_mime_type: confirmingRefund ? 'image/png' : null,
    proof_size_bytes: confirmingRefund ? 10n : null, proof_submitted_at: confirmingRefund ? now : null };
  const model = (key, row) => ({findFirst:async()=>structuredClone(row), update:write(key+'.update'),create:write(key+'.create')});
  let transactions = 0;
  const tx = {
    $queryRaw: async () => [{ now }], $executeRaw: write('execute'),
    authSession: { findUnique: async () => actorSession(actor) },
    booking:model('booking',booking), paymentProof:model('proof',child), refund:model('refund',child),
    notification:{create:write('notification')}, bookingReconciliationEvent:{create:write('reconciliation')},
    courtSlotLock:{deleteMany:write('slot locks')},
  };
  const db = {...tx,$transaction:async fn=>{transactions++;return fn(tx);}};
  const storage = {ready:write('storage.ready'), upload:write('storage.upload'), destroy:write('storage.destroy')};
  await assert.rejects(invoke(createOwnerPaymentService(db,storage),createRefundService(db,storage)),{code});
  assert.equal(transactions,1);
  assert.deepEqual(writes,[]);
});
