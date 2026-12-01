import { expect, it } from 'vitest';
import { recurringQuoteResponse } from '../src/services/responseValidators';
import { bookingCreateResponse, bookingDetailResponse, bookingListResponse, customerDirectPendingCancellationResponse, ownerBookingDetailResponse, ownerDirectPendingCancellationResponse, ownerFacilityContactReadResponse, ownerFacilityContactResponse } from '../src/services/responseValidators';

const now='2026-10-29T00:00:00.000Z';
const direct={ id:'10',court_id:'2',status:'PENDING_CONFIRMATION',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',
  start_at:'2026-11-01T01:00:00.000Z',end_at:'2026-11-01T02:00:00.000Z',expires_at:null,confirmation_expires_at:null,created_at:now,
  total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',facility_name_snapshot:'Facility',facility_address_snapshot:'Address',court_name_snapshot:'Court',
  create_request_id:'123e4567-e89b-42d3-a456-426614174000',facility_contact:{phone:'0901234567',zalo:'0907654321'},
  cancellation_cutoff_hours_snapshot:2,confirmed_at:null,confirmed_by_user_id:null,completed_at:null,cancelled_at:null,cancelled_by:null,cancellation_reason:null,
  refund:null,slots:[],reconciliation_history:[{id:'1',action:'CUSTOMER_DIRECT_BOOKING_CREATED',previous_status:'PENDING_CONFIRMATION',next_status:'PENDING_CONFIRMATION',reason:null,created_at:now,actor:{id:'8',full_name:'Customer'}}] };
const envelope=data=>({data,meta:{server_time:now}});
it('validates TERMS_V2 quotes without assigning a deposit',()=>{
  const intent={court_id:'2',weekday:7,start_date:'2026-11-01',end_date:'2026-11-01',start_time:'08:00',end_time:'09:00'};
  const amounts={total_amount:'80000',deposit_amount:null,remaining_amount:null};
  const quote={...intent,...amounts,booking_contract:'TERMS_V2',terms_available:true,
    booking_terms:{text:'Terms',revision:direct.create_request_id},occurrence_count:1,
    occurrences:[{...amounts,start_at:direct.start_at,end_at:direct.end_at}]};
  const validate=recurringQuoteResponse(intent);
  expect(validate(envelope(quote))).toBe(true);
  expect(validate(envelope({...quote,deposit_amount:'0'}))).toBe(false);
  expect(validate(envelope({...quote,booking_terms:{text:'Terms',revision:'invalid'}}))).toBe(false);
});
it('accepts historical TERMS_V2 detail without a creation flag and rejects contradictory fields',()=>{
  const terms={...direct,booking_contract:'TERMS_V2',deposit_amount:null,remaining_amount:null,
    rejected_at:null,rejection_reason:null,
    facility_contact:{phone:'0901234567',zalo:null},accepted_terms:{text:'Điều khoản',revision:direct.create_request_id,accepted_at:now}};
  expect(bookingDetailResponse(envelope(terms))).toBe(true);
  expect(bookingCreateResponse(envelope(terms))).toBe(true);
  expect(bookingDetailResponse(envelope({...terms,accepted_terms:undefined}))).toBe(false);
  expect(bookingDetailResponse(envelope({...terms,accepted_terms:{...terms.accepted_terms,revision:'invalid'}}))).toBe(false);
  expect(bookingDetailResponse(envelope({...terms,deposit_amount:'0'}))).toBe(false);
});
it('accepts strict Direct create/detail and rejects leakage or malformed variants',()=>{
  expect(bookingDetailResponse(envelope(direct))).toBe(true);
  expect(bookingCreateResponse(envelope(direct))).toBe(true);
  expect(bookingDetailResponse(envelope({...direct,bank_bin_snapshot:'970436'}))).toBe(false);
  expect(bookingDetailResponse(envelope({...direct,booking_flow_variant:'UNKNOWN'}))).toBe(false);
  expect(bookingDetailResponse(envelope({...direct,facility_contact:{phone:'javascript:x',zalo:'0907654321'}}))).toBe(false);
});
it('accepts the exact Direct Customer list summary and rejects the former detail-field leakage',()=>{
  const detailOnly=new Set(['cancellation_cutoff_hours_snapshot','confirmed_at','confirmed_by_user_id','completed_at','cancelled_at',
    'cancelled_by','cancellation_reason','refund','slots','reconciliation_history']);
  const summary=Object.fromEntries(Object.entries(direct).filter(([key])=>!detailOnly.has(key)));
  const list={data:[summary],meta:{server_time:now,page:1,page_size:20,total:1}};
  expect(bookingListResponse(list)).toBe(true);
  expect(bookingListResponse({...list,data:[{...summary,confirmed_by_user_id:null}]})).toBe(false);
  const terms={...summary,booking_contract:'TERMS_V2',deposit_amount:null,remaining_amount:null,
    facility_contact:{phone:summary.facility_contact.phone,zalo:null},rejected_at:null,rejection_reason:null,
    accepted_terms:{text:'Điều khoản',revision:direct.create_request_id,accepted_at:now}};
  expect(bookingListResponse({...list,data:[summary,terms]})).toBe(true);
  for(const patch of [{deposit_amount:'0'},{accepted_terms:null},{facility_contact:{phone:null,zalo:null}},{slots:[]}]) {
    expect(bookingListResponse({...list,data:[{...terms,...patch}]})).toBe(false);
  }
});
it('validates Owner contact response exactly',()=>{
  expect(ownerFacilityContactResponse(envelope({phone:'0901234567',zalo_contact:'+84907654321'}))).toBe(true);
  expect(ownerFacilityContactReadResponse(envelope({phone:'0901234567',zalo_contact:null}))).toBe(true);
  expect(ownerFacilityContactResponse(envelope({phone:'0901234567',zalo_contact:null}))).toBe(false);
  expect(ownerFacilityContactResponse(envelope({phone:'0901234567',zalo_contact:'https://zalo.me/x'}))).toBe(false);
  expect(ownerFacilityContactResponse(envelope({phone:'0901234567',zalo_contact:'0907654321',bank:'secret'}))).toBe(false);
});
it('accepts the strict Owner Direct detail and rejects VietQR-only field leakage',()=>{
  const ownerDirect={id:direct.id,status:direct.status,booking_flow_version:direct.booking_flow_version,
    booking_flow_variant:direct.booking_flow_variant,confirmation_expires_at:null,start_at:direct.start_at,end_at:direct.end_at,
    total_amount:direct.total_amount,deposit_amount:direct.deposit_amount,created_at:direct.created_at,
    customer:{id:'8',full_name:'Customer',phone:null},facility:{id:'20',name:'Facility'},court:{id:'2',name:'Court'},refund:null,
    remaining_amount:direct.remaining_amount,confirmed_at:null,completed_at:null,confirmed_by_user_id:null,rejected_at:null,
    rejection_reason:null,cancelled_at:null,cancelled_by:null,cancellation_reason:null,slots:[],
    create_request_id:direct.create_request_id,facility_contact:direct.facility_contact,reconciliation_history:direct.reconciliation_history};
  expect(ownerBookingDetailResponse(envelope(ownerDirect))).toBe(true);
  expect(ownerBookingDetailResponse(envelope({...ownerDirect,transfer_reference:null}))).toBe(false);
  expect(ownerBookingDetailResponse(envelope({...ownerDirect,cancelled_at:now,cancelled_by:'ADMIN',cancellation_reason:'Admin resolution'}))).toBe(true);
});
it('accepts Owner cancellation of unpaid Direct pending without inventing a Refund',()=>{
  const cancelled={id:'10',status:'CANCELLED',cancelled_by:'OWNER',cancellation_reason:'Không thể phục vụ khung giờ',cancelled_at:now};
  const validate=ownerDirectPendingCancellationResponse('10');
  expect(validate(envelope({booking:cancelled,refund:null}))).toBe(true);
  expect(validate(envelope({booking:{...cancelled,id:'11'},refund:null}))).toBe(false);
  expect(validate(envelope({booking:{...cancelled,cancellation_reason:'   '},refund:null}))).toBe(false);
  expect(validate(envelope({booking:cancelled,refund:{id:'1'}}))).toBe(false);
});

it('accepts only the exact Customer Direct pending cancellation declaration',()=>{
  const cancelled={id:'10',status:'CANCELLED',cancelled_by:'CUSTOMER',cancellation_reason:'Không tiếp tục đặt sân',cancelled_at:now,deposit_transfer_status:'NOT_TRANSFERRED'};
  const validate=customerDirectPendingCancellationResponse('10','NOT_TRANSFERRED');
  expect(validate(envelope({booking:cancelled,refund:null}))).toBe(true);
  expect(validate(envelope({booking:{...cancelled,deposit_transfer_status:'TRANSFERRED_UNCONFIRMED'},refund:null}))).toBe(false);
  expect(validate(envelope({booking:{...cancelled,cancellation_reason:'   '},refund:null}))).toBe(false);
  expect(validate(envelope({booking:{...cancelled,unexpected:true},refund:null}))).toBe(false);
});
