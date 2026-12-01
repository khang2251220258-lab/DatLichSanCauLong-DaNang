import assert from 'node:assert/strict';
import test from 'node:test';
import { existingRoot, resumeApproval, resumeEnvironment, validateResumeTarget } from '../scripts/resume-phase12-local-uat.js';
import { localUatConfig } from '../src/config/local-uat.js';
import { persistentRoot, persistentSetupApproval, persistentRuntimeApproval, persistentSetupPassword } from '../scripts/phase12-persistent-target.js';

test('resume pins the exact existing cluster and requires its own explicit approval',()=>{
  assert.doesNotThrow(()=>validateResumeTarget(resumeApproval,existingRoot));
  for(const target of [existingRoot+'\\data',existingRoot+'\\..','E:\\BOOKING_REHEARSAL\\phase11b-6f58d016-f790-4786-84b3-ba6147523e70']){
    assert.throws(()=>validateResumeTarget(resumeApproval,target),/PHASE12_RESUME_TARGET_BLOCKED/);
  }
  assert.throws(()=>validateResumeTarget('',existingRoot),/PHASE12_RESUME_TARGET_BLOCKED/);
});

test('resume preserves role and booking gates and rejects missing credential without inheriting providers',()=>{
  const directory=existingRoot+'\\data';
  const noCredential=resumeEnvironment({DATABASE_URL:'reject',CLOUDINARY_URL:'reject',RESEND_API_KEY:'reject'},directory);
  assert.throws(()=>localUatConfig(noCredential),/PHASE12_CONFIGURATION_BLOCKED/);
  for(const name of ['DATABASE_URL','DIRECT_URL','CLOUDINARY_URL','RESEND_API_KEY','GOOGLE_OAUTH_CLIENT_ID']){
    assert.equal(Object.hasOwn(noCredential,name),false);
  }
  const config=localUatConfig(resumeEnvironment({PHASE12_PG_PASSWORD:'0'.repeat(64)},directory));
  assert.deepEqual([config.host,config.port,config.database,config.user],['127.0.0.1',55433,'phase12_website_uat','phase12_local']);
  for(const name of ['EXCLUSIVE_ROLES_SCHEMA_VERIFIED','BOOKING_TERMS_V2_SCHEMA_VERIFIED','BOOKING_TERMS_V2_ENABLED','RECURRING_V3_DIRECT_ENABLED']){
    assert.equal(noCredential[name],'1');
  }
});

test('persistent setup approval cannot operate either existing cluster and runtime approval cannot switch target',()=>{
  assert.doesNotThrow(()=>validateResumeTarget(persistentRuntimeApproval,persistentRoot));
  assert.throws(()=>validateResumeTarget(persistentRuntimeApproval,existingRoot),/PHASE12_RESUME_TARGET_BLOCKED/);
  assert.throws(()=>validateResumeTarget(resumeApproval,persistentRoot),/PHASE12_RESUME_TARGET_BLOCKED/);
  assert.throws(()=>validateResumeTarget(persistentSetupApproval,persistentRoot),/PHASE12_RESUME_TARGET_BLOCKED/);
});

test('persistent setup requires a reusable operator password and never falls back to a generated value',()=>{
  assert.throws(()=>persistentSetupPassword({}),/PHASE12_PERSISTENT_PASSWORD_REQUIRED/);
  assert.throws(()=>persistentSetupPassword({PHASE12_PG_PASSWORD:'not-hex'}),/PHASE12_PERSISTENT_PASSWORD_REQUIRED/);
  assert.equal(persistentSetupPassword({PHASE12_PG_PASSWORD:'ab'.repeat(32)}),'ab'.repeat(32));
});
