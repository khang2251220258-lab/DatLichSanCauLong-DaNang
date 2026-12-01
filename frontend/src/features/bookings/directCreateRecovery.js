const KEY = 'bookingV3DirectCreate';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

import { bookingV3Variant, DIRECT_OWNER_CONTACT } from '../../config/bookingFlow';

export const directCreateEnabled = () => bookingV3Variant === DIRECT_OWNER_CONTACT;
const intentOf = draft => ({ facility_id:String(draft.facility.id), court_id:String(draft.selection.court_id), start_at:draft.selection.start_at, end_at:draft.selection.end_at, ...(draft.termsRequired ? {terms_revision:draft.bookingTerms?.revision} : {}) });
const valid = value => value && UUID.test(value.create_request_id || '') && ['pending','unknown'].includes(value.outcome)
  && value.intent && ['facility_id','court_id','start_at','end_at'].every(key => typeof value.intent[key] === 'string');

const write=value=>history.replaceState({...history.state,[KEY]:value},'');
export function readDirectCreate(){const value=history.state?.[KEY];return valid(value)?value:null;}
export const directRecoveryDiagnosticsEnabled=(env=import.meta.env)=>env.DEV===true;
const RETRY_APPROVAL='I_APPROVE_RETRY_OLD_CREATE_REQUEST_IN_GUARDED_DEMO';
export const directRecoveryRetryEnabled=(env=import.meta.env)=>env.DEV===true
  && env.VITE_BOOKING_V3_DEMO_RETRY_APPROVAL===RETRY_APPROVAL;
export function directRecoveryRetryCheck(record,{facilityId,user,now=Date.now(),env=import.meta.env}={}){
  if(!directRecoveryRetryEnabled(env))return{allowed:false,reason:'GUARDED_DEMO_APPROVAL_REQUIRED'};
  if(!valid(record)||record.outcome!=='unknown'||record.intent.terms_revision)return{allowed:false,reason:'RECOVERY_RECORD_INVALID'};
  if(!directCreateMatchesFacility(record,facilityId))return{allowed:false,reason:'FACILITY_MISMATCH'};
  if(!user?.capabilities?.includes('CUSTOMER'))return{allowed:false,reason:'CUSTOMER_SESSION_REQUIRED'};
  const start=Date.parse(record.intent.start_at),end=Date.parse(record.intent.end_at);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return{allowed:false,reason:'RECOVERY_INTENT_INVALID'};
  if(start<=now)return{allowed:false,reason:'BOOKING_IN_PAST'};
  return{allowed:true,reason:null};
}
export function directRecoveryRetryPayload(record){
  if(!valid(record)||record.outcome!=='unknown'||record.intent.terms_revision)throw new Error('DIRECT_RECOVERY_RETRY_INVALID');
  return Object.freeze({court_id:record.intent.court_id,start_at:record.intent.start_at,end_at:record.intent.end_at,create_request_id:record.create_request_id});
}
export function inspectDirectCreateRecovery(){
  const value=history.state?.[KEY],intent=value?.intent;
  const text=field=>typeof field==='string'?field:null;
  return Object.freeze({
    exists:value!==null&&value!==undefined,
    record_valid:valid(value),
    uuid_valid:UUID.test(value?.create_request_id||''),
    outcome:text(value?.outcome),
    facility_id:text(intent?.facility_id),
    court_id:text(intent?.court_id),
    start_at:text(intent?.start_at),
    end_at:text(intent?.end_at),
  });
}
export function prepareDirectCreate(draft){const intent=intentOf(draft),current=readDirectCreate();if(current&&JSON.stringify(current.intent)===JSON.stringify(intent))return current;const value={create_request_id:crypto.randomUUID(),outcome:'pending',intent};write(value);return value;}
export function markDirectCreate(record,outcome){const value={...record,outcome};write(value);return value;}
export function clearDirectCreate(record){const current=readDirectCreate();if(!record||current?.create_request_id===record.create_request_id)write(null);}
export const directCreateMatchesFacility=(record,facilityId)=>record?.intent.facility_id===String(facilityId);
export function directRecoveryFailureMessage(error){
  if(error?.status===404)return 'Chưa tìm thấy booking theo mã yêu cầu cũ. Trạng thái chưa được xóa để tránh tạo trùng khi kết quả POST trước đó chưa rõ.';
  return 'Chưa thể xác minh kết quả từ máy chủ. Mã yêu cầu cũ vẫn được giữ và hệ thống không gửi lại POST tạo booking.';
}
