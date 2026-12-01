import { expect, it } from 'vitest';
import {
  bookingV3MutationResponse,
  ownerDirectBookingConfirmResponse,
  ownerBookingV3ActionResponse,
  ownerV2BookingActionResponse,
} from '../src/services/responseValidators';

const now = '2026-10-28T01:00:00.000Z';
const customerBooking = {
  id:'91', court_id:'40', status:'PENDING_CONFIRMATION', booking_flow_version:3,
  start_at:'2026-10-29T02:00:00.000Z', end_at:'2026-10-29T03:00:00.000Z', expires_at:'2026-10-28T01:15:00.000Z',
  confirmation_expires_at:null, created_at:now, total_amount:'80000', deposit_amount:'24000', remaining_amount:'56000',
  facility_name_snapshot:'Facility', facility_address_snapshot:'Address', court_name_snapshot:'Court',
  transfer_claimed_at:now, payment_issue_reported_at:null, payment_issue_reason:null, payment_recheck_requested_at:null,
  payment_issue_closed_at:null, payment_issue_close_reason:null, cancellation_cutoff_hours_snapshot:2,
  confirmed_at:null, confirmed_by_user_id:null, completed_at:null, cancelled_at:null, cancelled_by:null, cancellation_reason:null,
  bank_name_snapshot:'Bank', bank_bin_snapshot:'970436', account_number_snapshot:'00123456789', account_holder_snapshot:'OWNER',
  facility_phone_snapshot:'0900000000', transfer_reference:'CLDN 91', qr_image_url:'data:image/png;base64,AA==', qr_image_expires_at:null,
  refund:null, slots:[],
};
const customerEnvelope = patch => ({ data:{...customerBooking,...patch}, meta:{server_time:now} });
const ownerEnvelope = patch => ({ data:{booking:{
  id:'91', status:'CONFIRMED', confirmed_at:now, confirmed_by_user_id:'10', rejected_at:null, rejection_reason:null, ...patch,
}}, meta:{server_time:now} });
const directOwnerEnvelope = patch => ({ data:{booking:{
  id:'91',status:'CONFIRMED',confirmed_at:now,confirmed_by_user_id:'10',cancelled_at:null,cancelled_by:null,cancellation_reason:null,...patch,
},refund:null},meta:{server_time:now} });

it('accepts strict customer claim and recheck responses for the expected V3 booking', () => {
  expect(bookingV3MutationResponse('91','PENDING_CONFIRMATION')(customerEnvelope({}))).toBe(true);
  expect(bookingV3MutationResponse('91','PAYMENT_ISSUE')(customerEnvelope({
    status:'PAYMENT_ISSUE', payment_issue_reported_at:now, payment_issue_reason:'Chưa nhận được tiền', payment_recheck_requested_at:now,
  }))).toBe(true);
});

it('rejects customer V3 mutation responses with wrong id, flow, status or missing required fields', () => {
  const validate = bookingV3MutationResponse('91','PENDING_CONFIRMATION');
  expect(validate(customerEnvelope({id:'92'}))).toBe(false);
  expect(validate(customerEnvelope({booking_flow_version:2}))).toBe(false);
  expect(validate(customerEnvelope({status:'PAYMENT_ISSUE'}))).toBe(false);
  const {bank_bin_snapshot: _missing, ...missing}=customerBooking;
  expect(validate({data:missing,meta:{server_time:now}})).toBe(false);
  expect(validate({...customerEnvelope({}),data:{...customerBooking,unexpected:true}})).toBe(false);
});

it('accepts each exact Owner V3 action status including PAYMENT_ISSUE', () => {
  expect(ownerBookingV3ActionResponse('91','CONFIRMED')(ownerEnvelope({}))).toBe(true);
  expect(ownerBookingV3ActionResponse('91','PAYMENT_ISSUE')(ownerEnvelope({
    status:'PAYMENT_ISSUE', confirmed_at:null, confirmed_by_user_id:null,
  }))).toBe(true);
  expect(ownerBookingV3ActionResponse('91','REJECTED')(ownerEnvelope({
    status:'REJECTED', confirmed_at:null, confirmed_by_user_id:null, rejected_at:now, rejection_reason:'Đã đối soát',
  }))).toBe(true);
});

it('rejects Owner V3 action responses with wrong id, action status or malformed metadata', () => {
  const issue = ownerBookingV3ActionResponse('91','PAYMENT_ISSUE');
  expect(issue(ownerEnvelope({id:'92',status:'PAYMENT_ISSUE',confirmed_at:null,confirmed_by_user_id:null}))).toBe(false);
  expect(issue(ownerEnvelope({status:'CONFIRMED'}))).toBe(false);
  expect(issue(ownerEnvelope({status:'PAYMENT_ISSUE',confirmed_at:null,confirmed_by_user_id:null,rejected_at:undefined}))).toBe(false);
  expect(issue({data:{booking:{id:'91',status:'PAYMENT_ISSUE'}},meta:{server_time:now}})).toBe(false);
  expect(ownerBookingV3ActionResponse('91','UNKNOWN')(ownerEnvelope({}))).toBe(false);
});

it('preserves the V2 action validator contract without accepting PAYMENT_ISSUE', () => {
  const validate = ownerV2BookingActionResponse('91');
  expect(validate(ownerEnvelope({}))).toBe(true);
  expect(validate(ownerEnvelope({status:'PAYMENT_ISSUE',confirmed_at:null,confirmed_by_user_id:null}))).toBe(false);
  expect(validate(ownerEnvelope({status:'REJECTED',confirmed_at:null,confirmed_by_user_id:null,rejected_at:now,rejection_reason:'Không khớp'}))).toBe(true);
});

it('accepts the exact Direct Owner confirmation response returned by the backend', () => {
  const validate=ownerDirectBookingConfirmResponse('91');
  expect(validate(directOwnerEnvelope({}))).toBe(true);
  expect(validate(directOwnerEnvelope({id:'92'}))).toBe(false);
  expect(validate({...directOwnerEnvelope({}),data:{...directOwnerEnvelope({}).data,unexpected:true}})).toBe(false);
  expect(validate(directOwnerEnvelope({cancelled_at:now}))).toBe(false);
});
