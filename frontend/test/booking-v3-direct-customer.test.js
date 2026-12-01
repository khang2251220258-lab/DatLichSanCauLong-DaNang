import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { clearDirectCreate, directCreateMatchesFacility, directRecoveryDiagnosticsEnabled, directRecoveryFailureMessage, directRecoveryRetryCheck, directRecoveryRetryEnabled, directRecoveryRetryPayload, inspectDirectCreateRecovery, markDirectCreate, prepareDirectCreate, readDirectCreate } from '../src/features/bookings/directCreateRecovery';

const uuid='123e4567-e89b-42d3-a456-426614174000';
const draft={facility:{id:'10'},selection:{court_id:'20',start_at:'2026-11-10T10:00:00.000Z',end_at:'2026-11-10T11:00:00.000Z'}};

describe('Booking V3 Direct create recovery',()=>{
  afterEach(()=>{history.replaceState({},'');vi.unstubAllGlobals();});
  it('reuses one stable request id for the same intent, including after reread',()=>{
    vi.stubGlobal('crypto',{randomUUID:vi.fn(()=>uuid)});
    const first=prepareDirectCreate(draft),second=prepareDirectCreate(draft);
    expect(first.create_request_id).toBe(uuid);
    expect(second).toEqual(first);
    expect(crypto.randomUUID).toHaveBeenCalledTimes(1);
    expect(readDirectCreate()).toEqual(first);
  });
  it('records an unknown outcome without storing booking or credential data',()=>{
    vi.stubGlobal('crypto',{randomUUID:()=>uuid});
    const value=markDirectCreate(prepareDirectCreate(draft),'unknown');
    expect(value.outcome).toBe('unknown');
    expect(directCreateMatchesFacility(value,'10')).toBe(true);
    expect(JSON.stringify(history.state)).not.toMatch(/password|token|DATABASE_URL/i);
  });
  it('clears only the matching operation',()=>{
    vi.stubGlobal('crypto',{randomUUID:()=>uuid});
    const value=prepareDirectCreate(draft);
    clearDirectCreate({...value,create_request_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'});
    expect(readDirectCreate()).not.toBeNull();
    clearDirectCreate(value);
    expect(readDirectCreate()).toBeNull();
  });
  it('rejects malformed recovery storage fail-closed',()=>{
    history.replaceState({bookingV3DirectCreate:{create_request_id:'bad',outcome:'unknown'}},'');
    expect(readDirectCreate()).toBeNull();
  });
  it('explains recovery lookup failures without suggesting that the request is safe to recreate',()=>{
    expect(directRecoveryFailureMessage({status:404})).toMatch(/Chưa tìm thấy booking.*chưa được xóa.*tránh tạo trùng/);
    expect(directRecoveryFailureMessage({status:0,code:'NETWORK_ERROR'})).toMatch(/Chưa thể xác minh.*không gửi lại POST/);
  });
  it('exposes only a redacted development diagnostic summary',()=>{
    vi.stubGlobal('crypto',{randomUUID:()=>uuid});
    markDirectCreate(prepareDirectCreate(draft),'unknown');
    const summary=inspectDirectCreateRecovery();
    expect(summary).toEqual({exists:true,record_valid:true,uuid_valid:true,outcome:'unknown',facility_id:'10',court_id:'20',start_at:draft.selection.start_at,end_at:draft.selection.end_at});
    expect(JSON.stringify(summary)).not.toContain(uuid);
    expect(directRecoveryDiagnosticsEnabled({DEV:true})).toBe(true);
    expect(directRecoveryDiagnosticsEnabled({DEV:false,PROD:true})).toBe(false);
  });
  it('reports malformed recovery metadata without exposing its raw value',()=>{
    history.replaceState({bookingV3DirectCreate:{create_request_id:'bad',outcome:'broken',intent:{facility_id:'10'}}},'');
    expect(inspectDirectCreateRecovery()).toEqual({exists:true,record_valid:false,uuid_valid:false,outcome:'broken',facility_id:'10',court_id:null,start_at:null,end_at:null});
  });
  it('enables retry only for an explicitly approved development guarded-demo session',()=>{
    const env={DEV:true,VITE_BOOKING_V3_DEMO_RETRY_APPROVAL:'I_APPROVE_RETRY_OLD_CREATE_REQUEST_IN_GUARDED_DEMO'};
    expect(directRecoveryRetryEnabled(env)).toBe(true);
    expect(directRecoveryRetryEnabled({...env,DEV:false,PROD:true})).toBe(false);
    expect(directRecoveryRetryEnabled({DEV:true})).toBe(false);
  });
  it('reuses the exact unknown UUID and canonical intent without changing history state',()=>{
    const env={DEV:true,VITE_BOOKING_V3_DEMO_RETRY_APPROVAL:'I_APPROVE_RETRY_OLD_CREATE_REQUEST_IN_GUARDED_DEMO'};
    vi.stubGlobal('crypto',{randomUUID:()=>uuid});
    const record=markDirectCreate(prepareDirectCreate(draft),'unknown'),before=JSON.stringify(history.state);
    expect(directRecoveryRetryCheck(record,{facilityId:'10',user:{capabilities:['CUSTOMER']},now:Date.parse(draft.selection.start_at)-1,env})).toEqual({allowed:true,reason:null});
    expect(directRecoveryRetryPayload(record)).toEqual({court_id:'20',start_at:draft.selection.start_at,end_at:draft.selection.end_at,create_request_id:uuid});
    expect(JSON.stringify(history.state)).toBe(before);
  });
  it('blocks expired intent, mismatched Facility, non-Customer and non-unknown recovery',()=>{
    const env={DEV:true,VITE_BOOKING_V3_DEMO_RETRY_APPROVAL:'I_APPROVE_RETRY_OLD_CREATE_REQUEST_IN_GUARDED_DEMO'};
    vi.stubGlobal('crypto',{randomUUID:()=>uuid});const record=markDirectCreate(prepareDirectCreate(draft),'unknown'),customer={capabilities:['CUSTOMER']};
    expect(directRecoveryRetryCheck(record,{facilityId:'10',user:customer,now:Date.parse(draft.selection.start_at),env}).reason).toBe('BOOKING_IN_PAST');
    expect(directRecoveryRetryCheck(record,{facilityId:'11',user:customer,now:0,env}).reason).toBe('FACILITY_MISMATCH');
    expect(directRecoveryRetryCheck(record,{facilityId:'10',user:{capabilities:['ADMIN']},now:0,env}).reason).toBe('CUSTOMER_SESSION_REQUIRED');
    expect(directRecoveryRetryCheck({...record,outcome:'pending'},{facilityId:'10',user:customer,now:0,env}).reason).toBe('RECOVERY_RECORD_INVALID');
  });
  it('keeps the development retry behind a fresh recovery GET before its single explicit POST',()=>{
    const source=readFileSync('src/features/bookings/BookingConfirmPage.jsx','utf8');
    const retry=source.indexOf('async function retryOldRequest()'),get=source.indexOf("auth.request('/bookings/by-create-request/",retry),post=source.indexOf("auth.request('/bookings',{method:'POST'",retry);
    expect(retry).toBeGreaterThan(0);expect(get).toBeGreaterThan(retry);expect(post).toBeGreaterThan(get);
    expect(source.slice(retry,post)).toMatch(/failure\.status!==404/);
    expect(source).toContain('Thử lại yêu cầu cũ');
  });
});
