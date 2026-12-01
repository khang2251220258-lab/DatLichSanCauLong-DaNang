import test from 'node:test';
import assert from 'node:assert/strict';
import { assertBooking1CancellationPostRows, assertBooking1CancellationRows, booking1CancellationEvidence } from '../scripts/verify-booking-v3-demo-booking1-cancellation.js';

const date = value => new Date(value);
const rows = () => ({
  sessionTimezone:'UTC', transactionReadOnly:'on',
  user:{id:'3',role:'CUSTOMER',status:'ACTIVE'},ownerProfile:{user_id:'3',approved_request_id:'1'},ownerRequest:{id:'1',user_id:'3',status:'APPROVED'},
  booking:{ id:'1',customer_id:'3',court_id:'1',facility_id:'1',owner_id:'3',status:'PENDING_CONFIRMATION',booking_flow_version:3,
    booking_flow_variant:'DIRECT_OWNER_CONTACT',start_at:date('2026-11-04T23:00:00.000Z'),end_at:date('2026-11-05T00:00:00.000Z'),
    total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',cancellation_cutoff_hours_snapshot:2,
    confirmed_at:null,confirmed_by_user_id:null,cancelled_at:null,cancelled_by:null,rejected_at:null,transfer_claimed_at:null },
  slots:[
    {id:'1',booking_id:'1',court_id:'1',start_at:date('2026-11-04T23:00:00.000Z'),end_at:date('2026-11-04T23:30:00.000Z')},
    {id:'2',booking_id:'1',court_id:'1',start_at:date('2026-11-04T23:30:00.000Z'),end_at:date('2026-11-05T00:00:00.000Z')},
  ],
  locks:[
    {court_id:'1',booking_slot_id:'1',start_at:date('2026-11-04T23:00:00.000Z')},
    {court_id:'1',booking_slot_id:'2',start_at:date('2026-11-04T23:30:00.000Z')},
  ],
  events:[{id:'1',action:'CUSTOMER_DIRECT_BOOKING_CREATED'}], notifications:[{id:'1',event_type:'BOOKING_DIRECT_CREATED'}],
  paymentProofCount:0,refundCount:0,
});

test('accepts only the exact pending Direct graph under an UTC read-only transaction', () => {
  assert.equal(assertBooking1CancellationRows(rows()), true);
});

test('fails closed for non-UTC runtime, confirmation, slot or lock drift', () => {
  for (const mutate of [
    value => { value.sessionTimezone='Asia/Ho_Chi_Minh'; },
    value => { value.booking.confirmed_at=date('2026-11-04T20:00:00Z'); },
    value => { value.slots[1].start_at=date('2026-11-04T23:31:00Z'); },
    value => { value.locks.pop(); },
  ]) { const value=rows(); mutate(value); assert.throws(() => assertBooking1CancellationRows(value)); }
});

test('does not infer deposit transfer status and reports cutoff separately from Direct pending eligibility', () => {
  const value=rows();
  const evidence=booking1CancellationEvidence({database:'booking_v3_demo',databaseOid:'17552',fingerprint:'692edee3a38679452446790d'},value,date('2026-11-05T01:00:00Z'));
  assert.equal(evidence.booking.cutoff_relation_to_verification_time,'AT_OR_AFTER');
  assert.equal(evidence.cancellation_contract.direct_pending_cancellation_allowed_without_confirmed_cutoff,true);
  assert.equal(evidence.cancellation_contract.deposit_transfer_status,'REQUIRED_USER_DECLARATION');
  assert.equal(evidence.cancellation_contract.default_or_inference_forbidden,true);
  assert.equal(evidence.database_writes,'NONE');
});

test('post-cancellation verifier preserves slots, requires zero locks and exact audit evidence',()=>{
  const value=rows();value.booking.status='CANCELLED';value.booking.cancelled_at=date('2026-11-04T21:00:00Z');value.booking.cancelled_by='CUSTOMER';value.locks=[];
  value.events.push({id:'2',action:'CUSTOMER_DIRECT_BOOKING_CANCELLED'});value.notifications.push({id:'2',event_type:'BOOKING_DIRECT_CUSTOMER_CANCELLED'});
  assert.equal(assertBooking1CancellationPostRows(value),true);
  value.locks.push({court_id:'1',booking_slot_id:'1',start_at:date('2026-11-04T23:00:00Z')});
  assert.throws(()=>assertBooking1CancellationPostRows(value),/POST_CANCEL_LOCKS_INVALID/);
});
