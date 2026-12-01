import { expect, test } from 'vitest';
import { adminBookingCancelResponse, adminBookingDetailResponse, adminBookingListResponse, adminBookingResolutionResponse } from '../src/services/responseValidators';

const time='2030-01-01T00:00:00.000Z';
const direct={id:'50',status:'PENDING_CONFIRMATION',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',start_at:'2030-01-02T01:00:00.000Z',end_at:'2030-01-02T02:00:00.000Z',total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',facility_name_snapshot:'Facility',facility_address_snapshot:'Address',court_name_snapshot:'Court',create_request_id:'00000000-0000-4000-8000-000000000001',facility_contact:{phone:'0900000000',zalo:'0900000001'},customer:{id:'3',full_name:'Customer'},facility:{id:'20'},court:{id:'10'}};
const event={id:'1',actor_user_id:'9',action:'ADMIN_DIRECT_RESOLUTION_RECORDED',actor:{id:'9',full_name:'Admin'},previous_status:'PENDING_CONFIRMATION',next_status:'PENDING_CONFIRMATION',reason:'Follow up',resolution_outcome:'UNRESOLVED',created_at:time};
const envelope=(data,meta={})=>({data,meta:{server_time:time,...meta}});

test('strict Admin list accepts exact Direct DTO and rejects variants, extras and pagination drift',()=>{
  const validate=adminBookingListResponse({page:1,page_size:20,booking_flow_variant:'DIRECT_OWNER_CONTACT',overdue:true});
  const valid=envelope([direct],{page:1,page_size:20,total:1,booking_flow_variant:'DIRECT_OWNER_CONTACT',overdue:true});
  expect(validate(valid)).toBe(true);
  expect(validate({...valid,data:[{...direct,booking_flow_variant:'UNKNOWN'}]})).toBe(false);
  expect(validate({...valid,data:[{...direct,bank_bin_snapshot:'970415'}]})).toBe(false);
  expect(validate({...valid,meta:{...valid.meta,page:2}})).toBe(false);
});

test('strict Admin list preserves V1/V2 null variant and historical VietQR',()=>{
  const base=Object.fromEntries(Object.entries(direct).filter(([key])=>!['create_request_id','facility_contact'].includes(key)));
  const validate=adminBookingListResponse({page:1,page_size:20});
  expect(validate(envelope([{...base,booking_flow_version:1,booking_flow_variant:null}],{page:1,page_size:20,total:1}))).toBe(true);
  expect(validate(envelope([{...base,booking_flow_variant:'VIETQR_RECONCILIATION'}],{page:1,page_size:20,total:1}))).toBe(true);
});

test('strict Admin detail validates exact audit actor action outcome and booking id',()=>{
  const valid=envelope({...direct,reconciliation_history:[event]});
  expect(adminBookingDetailResponse('50')(valid)).toBe(true);
  expect(adminBookingDetailResponse('51')(valid)).toBe(false);
  expect(adminBookingDetailResponse('50')({...valid,data:{...valid.data,reconciliation_history:[{...event,action:'UNKNOWN'}]}})).toBe(false);
  expect(adminBookingDetailResponse('50')({...valid,data:{...valid.data,reconciliation_history:[{...event,resolution_outcome:'UNKNOWN'}]}})).toBe(false);
});

test('strict Admin mutation validators reject wrong IDs statuses outcomes and extra fields',()=>{
  const cancel=envelope({booking:{id:'50',status:'CANCELLED',cancelled_at:time,cancelled_by:'ADMIN',cancellation_reason:'Reason'}});
  expect(adminBookingCancelResponse('50')(cancel)).toBe(true);
  expect(adminBookingCancelResponse('51')(cancel)).toBe(false);
  expect(adminBookingCancelResponse('50')({...cancel,data:{booking:{...cancel.data.booking,extra:true}}})).toBe(false);
  const resolution=envelope({booking:{id:'50',status:'PENDING_CONFIRMATION'},resolution:{id:'2',resolution_outcome:'UNRESOLVED',reason:'Follow up',created_at:time}});
  expect(adminBookingResolutionResponse('50','UNRESOLVED')(resolution)).toBe(true);
  expect(adminBookingResolutionResponse('50','OFF_PLATFORM_REFUND_REQUIRED')(resolution)).toBe(false);
});

test('Admin detail rejects TERMS_V2 even if returned by the server',()=>{
  const terms={...direct,booking_contract:'TERMS_V2',deposit_amount:null,remaining_amount:null,
    facility_contact:{phone:'0900000000',zalo:null},reconciliation_history:[]};
  const validate=adminBookingDetailResponse('50');
  expect(validate(envelope(terms))).toBe(false);
  expect(validate(envelope({...terms,deposit_amount:'24000'}))).toBe(false);
});
