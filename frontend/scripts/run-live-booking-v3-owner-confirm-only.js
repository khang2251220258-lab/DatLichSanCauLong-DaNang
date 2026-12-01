import { randomUUID } from 'node:crypto';
import { mkdir,readFile,readdir,stat,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { mutationState,readCheckpoint,writeCheckpointAtomic } from './live-owner-onboarding-support.js';
import { observeMutation,readMutationJson } from './live-facility-e2e-support.js';
import { assertHeadedLaunchOptions,manualCustomerLogin } from './live-auth-e2e-support.js';
import { OWNER_CONFIRM_ONLY_TARGET as TARGET,assertOwnerConfirmOnlyApproval,assertBooking2Reconciliation,
  assertOwnerActor,assertPendingOwnerDetail,assertPendingManifest,assertConfirmResponse,assertConfirmedOwnerDetail,
  assertConfirmedManifest,waitForManifest } from './live-booking-v3-owner-confirm-support.js';

const baseURL='http://localhost:5173',api='http://localhost:3000/api/v1';
const backendDir=resolve('../backend/.booking-v3-demo');
const sourceDir=resolve('test-results',TARGET.sourceRunId);
const reconciliationPath=resolve(backendDir,`${TARGET.sourceRunId}_reconciliation.json`);
const ownerCheckpointPath=resolve('test-results','owner_capability_recovery_46d6c709-6298-42ba-a7b4-6320b38df7c7','checkpoint.json');
const runId=`booking_v3_owner_confirm_only_${randomUUID()}`,evidenceDir=resolve('test-results',runId),checkpointPath=resolve(evidenceDir,'checkpoint.json');
let checkpoint,currentOperation,browser;
const result={run_id:runId,source_run_id:TARGET.sourceRunId,result:'NOT_RUN',booking_id:TARGET.bookingId,screenshots:[]};
const save=async value=>{checkpoint={...value,updated_at:new Date().toISOString()};await writeCheckpointAtomic(checkpointPath,checkpoint);};
const shot=async(page,name)=>{const path=resolve(evidenceDir,`${name}.png`);await page.screenshot({path,fullPage:true});result.screenshots.push(path);};
const get=async(context,path,code)=>readMutationJson(await context.request.get(`${api}${path}`),code);
async function servers(){const health=await fetch(`${api}/health`,{signal:AbortSignal.timeout(5000)});if(!health.ok||(await health.json())?.success!==true)throw new Error('BOOKING_V3_DEMO_BACKEND_UNAVAILABLE');if(!(await fetch(baseURL,{signal:AbortSignal.timeout(5000)})).ok)throw new Error('BOOKING_V3_DEMO_FRONTEND_UNAVAILABLE');}
async function latestManifest(){const files=(await readdir(backendDir)).filter(name=>/^demo_manual_[\w-]+\.json$/.test(name));const rows=await Promise.all(files.map(async name=>({name,info:await stat(resolve(backendDir,name))})));rows.sort((a,b)=>b.info.mtimeMs-a.info.mtimeMs);if(!rows.length)throw new Error('BOOKING_V3_DEMO_ACTIVE_MANIFEST_MISSING');return JSON.parse(await readFile(resolve(backendDir,rows[0].name),'utf8'));}
async function freshReconciliation(){const source=await readCheckpoint(resolve(sourceDir,'checkpoint.json'));const evidence=JSON.parse(await readFile(reconciliationPath,'utf8'));assertBooking2Reconciliation(source,evidence,TARGET,{now:Date.now()});return evidence;}
async function phase(name,details={}){await save({...checkpoint,phase:name,phase_details:details});}
async function begin(){if(checkpoint?.operations?.owner_confirm?.status!=='NOT_STARTED')throw new Error('BOOKING_V3_DEMO_BOOKING2_CONFIRM_RETRY_FORBIDDEN');currentOperation='owner_confirm';await save(mutationState(checkpoint,currentOperation,'INTENT_RECORDED',{simulation_declaration:'DEMO_ONLY_NO_REAL_TRANSFER'}));}
async function verified(details={}){await save(mutationState(checkpoint,'owner_confirm','VERIFIED',details));currentOperation=null;}

assertOwnerConfirmOnlyApproval(process.env);
await mkdir(evidenceDir,{recursive:true});
try{
  await servers();const reconciliation=await freshReconciliation();
  const ownerSource=await readCheckpoint(ownerCheckpointPath);
  if(ownerSource?.phase!=='COMPLETE'||String(ownerSource?.request_id)!=='1'||ownerSource?.operations?.capability?.status!=='VERIFIED'
    ||ownerSource?.operations?.capability?.owner!==true||ownerSource?.operations?.capability?.admin!==false||!ownerSource?.email)throw new Error('BOOKING_V3_DEMO_BOOKING2_OWNER_SOURCE_INVALID');
  const initialManifest=await latestManifest();const manifestState=assertPendingManifest(initialManifest);
  checkpoint={run_id:runId,source_run_id:TARGET.sourceRunId,database_identity:{database:TARGET.database,oid:TARGET.oid,fingerprint:TARGET.fingerprint},
    booking_id:TARGET.bookingId,create_request_id:TARGET.createRequestId,actor_user_id:TARGET.userId,
    reconciliation:{status:reconciliation.reconciliation_status,verified_at:reconciliation.verified_at},
    simulated_deposit:{scope:'DEMO_ONLY',real_transfer:false,declaration_verified:true},
    phase:'PREFLIGHT_VERIFIED',operations:{owner_confirm:{status:'NOT_STARTED'}},created_at:new Date().toISOString()};await save(checkpoint);

  const launchOptions=assertHeadedLaunchOptions({headless:false});browser=await chromium.launch(launchOptions);
  const context=await browser.newContext({viewport:{width:1280,height:800}}),page=await context.newPage();
  await manualCustomerLogin({page,context,baseURL,apiBaseURL:api,email:ownerSource.email,assertActor:assertOwnerActor,
    onPhase:(name,details)=>phase(name,details)});
  await freshReconciliation();
  const pending=await get(context,`/owner/bookings/${TARGET.bookingId}`,'BOOKING_V3_DEMO_BOOKING2_OWNER_DETAIL_FAILED');assertPendingOwnerDetail(pending);
  const before=await latestManifest();assertPendingManifest(before);
  await page.goto(`${baseURL}/owner/bookings/${TARGET.bookingId}`);
  await page.getByRole('button',{name:'Xác nhận đã nhận tiền cọc'}).click();
  await begin();
  const observed=await observeMutation(page,{method:'POST',pathname:`/api/v1/owner/bookings/${TARGET.bookingId}/confirm`,
    action:()=>page.getByRole('button',{name:'Xác nhận đã nhận tiền',exact:true}).click()});
  assertConfirmResponse(await readMutationJson(observed.response,'BOOKING_V3_DEMO_BOOKING2_CONFIRM_FAILED'));
  assertConfirmedOwnerDetail(await get(context,`/owner/bookings/${TARGET.bookingId}`,'BOOKING_V3_DEMO_BOOKING2_CONFIRMED_DETAIL_FAILED'));
  const after=await waitForManifest(latestManifest,{afterUpdatedAt:manifestState.updatedAt,validate:value=>assertConfirmedManifest(before,value)});
  await verified({booking_id:TARGET.bookingId,manifest_updated_at:after.updated_at});await shot(page,'01-booking-2-confirmed');
  await save({...checkpoint,phase:'UI_CONFIRM_VERIFIED_AWAITING_POSTGRESQL'});result.result='UI_CONFIRMED_AWAITING_POSTGRESQL';result.final_status='CONFIRMED';
  console.log('BOOKING V3 DEMO BOOKING #2 OWNER CONFIRM UI: VERIFIED');console.log('POSTGRESQL POST-CONFIRM VERIFICATION: REQUIRED');
}catch(error){
  if(checkpoint&&currentOperation)await save(mutationState(checkpoint,currentOperation,'RESULT_UNKNOWN',{safe_error:String(error?.message||error).slice(0,120)}));
  result.result='BLOCKED';result.error=String(error?.message||error).replace(/[^A-Z0-9_#/:. -]/gi,'_').slice(0,180);process.exitCode=1;
  console.error(`BOOKING V3 DEMO BOOKING #2 OWNER CONFIRM ONLY: BLOCKED\nSAFE ERROR: ${result.error}\nCHECKPOINT: ${checkpointPath}`);
}finally{await writeFile(resolve(evidenceDir,'result.json'),`${JSON.stringify(result,null,2)}\n`,{mode:0o600});await browser?.close().catch(()=>{});}
