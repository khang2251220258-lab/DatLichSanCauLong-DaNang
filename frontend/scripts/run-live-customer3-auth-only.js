import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { assertBookingActor } from './live-booking-v3-e2e-support.js';
import { assertCustomer3AuthOnlyConfirmation, assertHeadedLaunchOptions, manualCustomerLogin } from './live-auth-e2e-support.js';
import { writeCheckpointAtomic } from './live-owner-onboarding-support.js';

assertCustomer3AuthOnlyConfirmation(process.env.BOOKING_V3_DEMO_AUTH_ONLY_CONFIRMATION);
const baseURL='http://localhost:5173',api='http://localhost:3000/api/v1';
const source=resolve('test-results/owner_capability_recovery_46d6c709-6298-42ba-a7b4-6320b38df7c7/checkpoint.json');
const runId=`customer3_auth_only_${randomUUID()}`,dir=resolve('test-results',runId),checkpointPath=resolve(dir,'checkpoint.json');
const result={run_id:runId,result:'NOT_RUN',customer_id:'3',database_mutations:['AuthSession created only if login succeeds'],screenshots:[]};
let checkpoint,browser;
const save=async value=>{checkpoint={...value,updated_at:new Date().toISOString()};await writeCheckpointAtomic(checkpointPath,checkpoint);};
await mkdir(dir,{recursive:true});
try{
  const provenance=JSON.parse(await readFile(source,'utf8'));if(provenance?.phase!=='COMPLETE'||provenance?.operations?.capability?.owner!==true||!provenance?.email)throw new Error('CUSTOMER3_AUTH_PROVENANCE_INVALID');
  if(!(await fetch('http://127.0.0.1:3000/api/v1/health',{signal:AbortSignal.timeout(5000)})).ok||!(await fetch(baseURL,{signal:AbortSignal.timeout(5000)})).ok)throw new Error('CUSTOMER3_AUTH_RUNTIME_UNAVAILABLE');
  await save({run_id:runId,phase:'AUTH_ONLY_PREFLIGHT',customer_id:'3',auth:{status:'NOT_STARTED'},created_at:new Date().toISOString()});
  browser=await chromium.launch(assertHeadedLaunchOptions({headless:false}));const context=await browser.newContext({viewport:{width:1280,height:800}});const page=await context.newPage();
  await manualCustomerLogin({page,context,baseURL,apiBaseURL:api,email:provenance.email,assertActor:assertBookingActor,
    onPhase:async(status,details)=>save({...checkpoint,phase:status,auth:{status,...details}})});
  await save({...checkpoint,phase:'AUTH_ONLY_COMPLETE'});result.result='PASS';console.log('CUSTOMER #3 AUTH-ONLY: PASS');
}catch(error){result.result='BLOCKED';result.error=String(error?.message||error).replace(/[^A-Z0-9_ .:/#-]/gi,'_').slice(0,180);if(error?.loginOutcome)result.login_outcome=error.loginOutcome;process.exitCode=1;console.error(`CUSTOMER #3 AUTH-ONLY: BLOCKED\nSAFE ERROR: ${result.error}`);}finally{await writeFile(resolve(dir,'result.json'),`${JSON.stringify(result,null,2)}\n`,{mode:0o600});await browser?.close().catch(()=>{});}
