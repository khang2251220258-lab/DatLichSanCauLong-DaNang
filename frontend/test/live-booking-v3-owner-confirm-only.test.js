import { describe,expect,it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { OWNER_CONFIRM_ONLY_TARGET as target,OWNER_CONFIRM_ONLY_CONFIRMATION,OWNER_CONFIRM_ONLY_APPROVAL,SIMULATED_DEPOSIT_DECLARATION,
  assertOwnerConfirmOnlyApproval,assertBooking2Reconciliation,assertOwnerActor,assertPendingOwnerDetail,assertPendingManifest,
  assertConfirmedManifest,assertConfirmResponse,assertConfirmedOwnerDetail,waitForManifest } from '../scripts/live-booking-v3-owner-confirm-support.js';

const checkpoint={run_id:target.sourceRunId,create_request_id:target.createRequestId,operations:{booking_create:{status:'RESULT_UNKNOWN'},owner_confirm:{status:'NOT_STARTED'}}};
const evidence={run_id:target.sourceRunId,operation:'booking_create',reconciliation_status:'APPLIED_VERIFIED',verified_at:'2030-01-01T00:00:00.000Z',
  original_checkpoint_status:'RESULT_UNKNOWN',original_checkpoint_preserved:true,database_identity:{database:target.database,oid:target.oid,fingerprint:target.fingerprint},
  request:{create_request_id:target.createRequestId,customer_id:'3',court_id:'1',start_at:target.startAt,end_at:target.endAt},
  booking:{id:'2',status:'PENDING_CONFIRMATION',owner_confirmed:false},exact_ids:{booking_slot_ids:['3','4'],court_slot_locks:target.lockKeys,
    reconciliation_event_ids:['3'],notification_ids:['3']},historical_baseline:{booking_id:'1',status:'CANCELLED',active_locks:0,refunds:0},database_writes:'NONE'};
const identity={database:target.database,oid:target.oid,fingerprint:target.fingerprint};
const manifest={database_identity:identity,status:{preflight:'PASS',lock:'PASS',runtime:'RUNNING'},failures:[],updated_at:'2030-01-01T00:00:01.000Z',
  baseline_records:{bookings:['1'],booking_slots:['1','2'],court_slot_locks:['1:old-a','1:old-b'],booking_reconciliation_events:['1'],notifications:['1']},
  created_records:{bookings:['2'],booking_slots:['3','4'],court_slot_locks:[...target.lockKeys],booking_reconciliation_events:['2','3'],notifications:['2','3']}};
const detail={data:{id:'2',create_request_id:target.createRequestId,status:'PENDING_CONFIRMATION',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',
  court:{id:'1'},start_at:target.startAt,end_at:target.endAt,total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',confirmed_at:null,confirmed_by_user_id:null}};

describe('Booking #2 Owner-confirm-only continuation safety',()=>{
  it('requires independent exact approval and simulated-deposit declaration',()=>{
    const env={BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_CONFIRMATION:OWNER_CONFIRM_ONLY_CONFIRMATION,
      BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_APPROVAL:OWNER_CONFIRM_ONLY_APPROVAL,
      BOOKING_V3_DEMO_SIMULATED_DEPOSIT_DECLARATION:SIMULATED_DEPOSIT_DECLARATION};
    expect(assertOwnerConfirmOnlyApproval(env)).toBe(true);expect(()=>assertOwnerConfirmOnlyApproval({...env,BOOKING_V3_DEMO_SIMULATED_DEPOSIT_DECLARATION:'real'})).toThrow();
  });
  it('accepts only fresh exact reconciliation while preserving RESULT_UNKNOWN checkpoint',()=>{
    expect(assertBooking2Reconciliation(checkpoint,evidence,target,{now:Date.parse(evidence.verified_at)+1000})).toBe(true);
    expect(()=>assertBooking2Reconciliation(checkpoint,{...evidence,booking:{...evidence.booking,id:'3'}},target,{now:Date.parse(evidence.verified_at)+1000})).toThrow();
    expect(()=>assertBooking2Reconciliation({...checkpoint,create_request_id:crypto.randomUUID()},evidence,target,{now:Date.parse(evidence.verified_at)+1000})).toThrow();
    expect(()=>assertBooking2Reconciliation(checkpoint,evidence,target,{now:Date.parse(evidence.verified_at)+300001})).toThrow();
  });
  it('requires exact Owner #3 and exact pending Booking #2 UUID',()=>{
    const session={data:{user:{id:'3',capabilities:['CUSTOMER','OWNER']}}},profile={data:{id:'3'}};
    expect(assertOwnerActor(session,profile)).toBe(true);expect(()=>assertOwnerActor({data:{user:{id:'3',capabilities:['CUSTOMER']}}},profile)).toThrow();
    expect(assertPendingOwnerDetail(detail)).toBe(true);expect(()=>assertPendingOwnerDetail({...detail,data:{...detail.data,id:'3'}})).toThrow();
    expect(()=>assertPendingOwnerDetail({...detail,data:{...detail.data,status:'CONFIRMED'}})).toThrow();
  });
  it('requires exactly two locks and complete pending graph',()=>{
    expect(assertPendingManifest(manifest,target,{now:Date.parse(manifest.updated_at)+1})).toMatchObject({bookingLocation:'CREATED'});
    const postgresTextLocks={...manifest,created_records:{...manifest.created_records,court_slot_locks:[
      '1:2026-11-05 23:00:00+00','1:2026-11-05 23:30:00+00']}};
    expect(assertPendingManifest(postgresTextLocks,target,{now:Date.parse(manifest.updated_at)+1})).toMatchObject({bookingLocation:'CREATED'});
    expect(()=>assertPendingManifest({...manifest,created_records:{...manifest.created_records,court_slot_locks:target.lockKeys.slice(0,1)}},target,{now:Date.parse(manifest.updated_at)+1})).toThrow();
    expect(()=>assertPendingManifest({...manifest,created_records:{...manifest.created_records,court_slot_locks:[...target.lockKeys,'1:extra']}},target,{now:Date.parse(manifest.updated_at)+1})).toThrow();
    expect(()=>assertPendingManifest({...manifest,created_records:{...manifest.created_records,court_slot_locks:[
      '1:2026-11-05 23:00:00+00','1:2026-11-05 23:31:00+00']}},target,{now:Date.parse(manifest.updated_at)+1})).toThrow();
  });
  it('waits for a newer heartbeat and exact post-confirm delta with a bound',async()=>{
    const confirmed={...manifest,updated_at:'2030-01-01T00:00:03.000Z',created_records:{...manifest.created_records,
      booking_reconciliation_events:['2','3','4'],notifications:['2','3','4']}};
    expect(assertConfirmedManifest(manifest,confirmed)).toBeTruthy();let calls=0;
    await expect(waitForManifest(async()=>{calls+=1;return calls<2?manifest:confirmed},{afterUpdatedAt:Date.parse(manifest.updated_at),validate:value=>assertConfirmedManifest(manifest,value),timeoutMs:100,pollMs:1})).resolves.toBe(confirmed);
    await expect(waitForManifest(async()=>manifest,{afterUpdatedAt:Date.parse(manifest.updated_at),validate:()=>true,timeoutMs:5,pollMs:1})).rejects.toThrow('MANIFEST_WAIT_TIMEOUT');
  });
  it('validates exact confirmed response and detail',()=>{
    const response={data:{booking:{id:'2',status:'CONFIRMED',confirmed_at:'2030-01-01T00:00:02Z',confirmed_by_user_id:'3'}}};expect(assertConfirmResponse(response)).toBe(true);
    const confirmed={data:{...detail.data,status:'CONFIRMED',confirmed_at:'2030-01-01T00:00:02Z',confirmed_by_user_id:'3'}};expect(assertConfirmedOwnerDetail(confirmed)).toBe(true);
    expect(()=>assertConfirmResponse({data:{booking:{...response.data.booking,id:'3'}}})).toThrow();
  });
  it('runner has exactly one Owner confirm and no Customer create path or retry',async()=>{
    const source=await readFile(resolve('scripts/run-live-booking-v3-owner-confirm-only.js'),'utf8');
    expect(source.match(/pathname:`\/api\/v1\/owner\/bookings\/\$\{TARGET\.bookingId\}\/confirm`/g)).toHaveLength(1);
    expect(source).not.toMatch(/pathname:\s*['`]\/api\/v1\/bookings['`]|booking_create.*INTENT_RECORDED/i);
    expect(source).toMatch(/RESULT_UNKNOWN/);expect(source).not.toMatch(/booking_create.*INTENT_RECORDED/);
  });
  it('PowerShell wrapper fails before setting confirmation and cleans all gates',async()=>{
    const source=await readFile(resolve('scripts/run-live-booking-v3-owner-confirm-only.ps1'),'utf8');
    const approval=source.indexOf("if ($Approval -cne 'I_APPROVE_ONE_BOOKING_2_OWNER_CONFIRM_ONLY_RUN')"),set=source.indexOf('$env:BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_APPROVAL');
    expect(approval).toBeGreaterThan(-1);expect(set).toBeGreaterThan(approval);expect(source).toMatch(/SIMULATED_DEPOSIT_DECLARATION_MISSING/);
    expect(source).toMatch(/finally/);expect(source.match(/Remove-Item Env:BOOKING_V3_DEMO_/g)).toHaveLength(3);
  });
  it('verified wrapper isolates database secrets from Playwright and requires post-verification before PASS',async()=>{
    const source=await readFile(resolve('scripts/run-live-booking-v3-owner-confirm-verified.ps1'),'utf8');
    const pre=source.indexOf("'reconcile:booking-v3:demo-booking2'"),live=source.indexOf('npm.cmd run test:e2e:booking-v3-demo:owner-confirm-only');
    const post=source.indexOf("'verify:booking-v3:demo-booking2-post-confirm'"),pass=source.indexOf("Write-Host 'LIVE OWNER CONFIRM: PASS'");
    expect(pre).toBeGreaterThan(-1);expect(live).toBeGreaterThan(pre);expect(post).toBeGreaterThan(live);expect(pass).toBeGreaterThan(post);
    expect(source).toMatch(/ZeroFreeBSTR/);expect(source).toMatch(/SecureString.*Dispose|securePassword\.Dispose/);
    expect(source).toMatch(/Remove-Item Env:BOOKING_V3_DEMO_DATABASE_URL/);
    const isolation=source.indexOf('Assert-NoDatabaseCredential',pre);
    expect(isolation).toBeGreaterThan(pre);expect(isolation).toBeLessThan(live);
    expect(source).toMatch(/PLAYWRIGHT_DATABASE_CREDENTIAL_INHERITANCE_BLOCKED/);
    expect(source).toMatch(/DO NOT RETRY/);expect(source).not.toMatch(/test:e2e:booking-v3-demo\s/);
  });
  it('UI runner cannot report final PASS before PostgreSQL post-verification',async()=>{
    const source=await readFile(resolve('scripts/run-live-booking-v3-owner-confirm-only.js'),'utf8');
    expect(source).toMatch(/UI_CONFIRMED_AWAITING_POSTGRESQL/);expect(source).toMatch(/POSTGRESQL POST-CONFIRM VERIFICATION: REQUIRED/);
    expect(source).not.toMatch(/OWNER CONFIRM ONLY: PASS/);
  });
});
