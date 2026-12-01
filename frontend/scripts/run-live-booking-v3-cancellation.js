import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { mutationState, writeCheckpointAtomic } from './live-owner-onboarding-support.js';
import { observeMutation, readMutationJson } from './live-facility-e2e-support.js';
import { assertBookingActor } from './live-booking-v3-e2e-support.js';
import { assertHeadedLaunchOptions, manualCustomerLogin } from './live-auth-e2e-support.js';
import { BOOKING1_CANCEL_TARGET as TARGET, assertBooking1CancelConfirmation, assertCancellationManifest, assertCancellationReadiness,
  assertCancellationResponse, assertPendingDirectBooking, assertTransferDeclaration } from './live-booking-v3-cancellation-support.js';

const api='http://localhost:3000/api/v1',baseURL='http://localhost:5173';
const readinessPath=resolve('../backend/.booking-v3-demo/booking_v3_booking_1_cancellation_readiness.json');
const manifestDir=resolve('../backend/.booking-v3-demo');
const ownerCheckpointPath=resolve('test-results/owner_capability_recovery_46d6c709-6298-42ba-a7b4-6320b38df7c7/checkpoint.json');
const runId=`booking_v3_cancel_1_${randomUUID()}`,dir=resolve('test-results',runId),checkpointPath=resolve(dir,'checkpoint.json');
const declaration=assertTransferDeclaration(process.env.BOOKING_V3_DEMO_BOOKING1_TRANSFER_STATUS);
assertBooking1CancelConfirmation(process.env.BOOKING_V3_DEMO_BOOKING1_CANCEL_CONFIRMATION);
let checkpoint,browser,currentOperation=null;
const result={run_id:runId,result:'NOT_RUN',booking_id:'1',screenshots:[]};
const save=async value=>{checkpoint={...value,updated_at:new Date().toISOString()};await writeCheckpointAtomic(checkpointPath,checkpoint);};
const get=async(context,path,code)=>readMutationJson(await context.request.get(`${api}${path}`),code);
async function assertActiveLauncher(){const files=(await readdir(manifestDir)).filter(name=>/^demo_manual_[\w-]+\.json$/.test(name));const rows=await Promise.all(files.map(async name=>({name,info:await stat(resolve(manifestDir,name))})));rows.sort((a,b)=>b.info.mtimeMs-a.info.mtimeMs);if(!rows.length)throw new Error('BOOKING_V3_DEMO_ACTIVE_MANIFEST_MISSING');const manifest=JSON.parse(await readFile(resolve(manifestDir,rows[0].name),'utf8'));assertCancellationManifest(manifest);return rows[0].name;}
try{
  const ownerCheckpoint=JSON.parse(await readFile(ownerCheckpointPath,'utf8'));
  if(ownerCheckpoint?.phase!=='COMPLETE'||String(ownerCheckpoint?.request_id)!=='1'||ownerCheckpoint?.operations?.capability?.owner!==true||!ownerCheckpoint?.email) throw new Error('BOOKING_V3_DEMO_BOOKING1_ACTOR_PROVENANCE_INVALID');
  const health=await fetch(`${api}/health`,{signal:AbortSignal.timeout(5000)});if(!health.ok)throw new Error('BOOKING_V3_DEMO_BACKEND_UNAVAILABLE');
  if(!(await fetch(baseURL,{signal:AbortSignal.timeout(5000)})).ok)throw new Error('BOOKING_V3_DEMO_FRONTEND_UNAVAILABLE');
  const launcherManifest=await assertActiveLauncher();
  await mkdir(dir,{recursive:true});await save({run_id:runId,phase:'RUNTIME_PREFLIGHT_VERIFIED',launcher_manifest:launcherManifest,database_identity:{database:TARGET.database,oid:TARGET.oid,fingerprint:TARGET.fingerprint},actor_user_id:'3',booking_id:'1',deposit_transfer_declaration:declaration,auth:{status:'NOT_STARTED'},operations:{booking_cancel:{status:'NOT_STARTED'}},created_at:new Date().toISOString()});
  browser=await chromium.launch(assertHeadedLaunchOptions({headless:false}));const context=await browser.newContext({viewport:{width:1280,height:800}});const page=await context.newPage();
  await manualCustomerLogin({page,context,baseURL,apiBaseURL:api,email:ownerCheckpoint.email,assertActor:assertBookingActor,
    onPhase:async(status,details)=>save({...checkpoint,phase:status,auth:{status,...details}})});
  const readiness=JSON.parse(await readFile(readinessPath,'utf8'));assertCancellationReadiness(readiness);
  await assertActiveLauncher();await save({...checkpoint,phase:'AUTH_AND_FRESH_READINESS_VERIFIED'});
  assertPendingDirectBooking(await get(context,'/bookings/1','BOOKING1_DETAIL_FAILED'));
  await page.goto(`${baseURL}/bookings/1`);await page.getByRole('button',{name:'Hủy đặt sân'}).click();
  await page.locator('#direct-cancel-reason').fill('Hủy booking demo lệch múi giờ sau khi đã xác minh exact-ID.');
  await page.locator(`input[name="direct-transfer"][value="${declaration}"]`).check();
  currentOperation='booking_cancel';await save(mutationState(checkpoint,currentOperation,'INTENT_RECORDED'));
  const observed=await observeMutation(page,{method:'POST',pathname:'/api/v1/bookings/1/cancel',action:()=>page.getByRole('button',{name:'Xác nhận hủy',exact:true}).click()});
  const body=await readMutationJson(observed.response,'BOOKING1_CANCEL_FAILED');assertCancellationResponse(body,declaration);
  const current=await get(context,'/bookings/1','BOOKING1_CANCEL_POST_READ_FAILED');if(current?.data?.status!=='CANCELLED')throw new Error('BOOKING1_CANCEL_POST_STATE_INVALID');
  await save(mutationState(checkpoint,currentOperation,'VERIFIED',{status:'CANCELLED'}));currentOperation=null;
  const screenshot=resolve(dir,'01-booking-cancelled.png');await page.screenshot({path:screenshot,fullPage:true});result.screenshots.push(screenshot);
  await save({...checkpoint,phase:'COMPLETE'});result.result='PASS';console.log('BOOKING V3 DEMO BOOKING #1 CANCELLATION: PASS');
}catch(error){if(checkpoint&&currentOperation)await save(mutationState(checkpoint,currentOperation,'RESULT_UNKNOWN',{safe_error:String(error?.message||error).slice(0,120)}));result.result='BLOCKED';result.error=String(error?.message||error).replace(/[^A-Z0-9_ .:/#-]/gi,'_').slice(0,180);if(error?.loginOutcome)result.login_outcome=error.loginOutcome;process.exitCode=1;console.error(`BOOKING V3 DEMO BOOKING #1 CANCELLATION: BLOCKED\nSAFE ERROR: ${result.error}`);}finally{await mkdir(dir,{recursive:true});await writeFile(resolve(dir,'result.json'),`${JSON.stringify(result,null,2)}\n`,{mode:0o600});await browser?.close().catch(()=>{});}
