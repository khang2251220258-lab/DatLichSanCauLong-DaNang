import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FACILITY_DEMO_CONTINUATION_CONFIRMATION, FACILITY_DEMO_DATA, assertContactFormSnapshot,
  assertExactContinuationState, assertFacilityContinuationArtifacts, assertFacilityContinuationManifest,
  assertFacilityDemoContinuationConfirmation,
} from '../scripts/live-facility-e2e-support.js';

const expected = { database:'booking_v3_demo', oid:'17552', fingerprint:'692edee3a38679452446790d', ownerId:'3',
  requestId:'1', facilityId:'1', courtId:'1', sourceRunId:'facility_demo_2ccc4d0e-f66b-40be-bcf4-0a671bd88d92' };
const validCheckpoint = { run_id:expected.sourceRunId, database_identity:{database:expected.database,oid:expected.oid,fingerprint:expected.fingerprint},
  owner_user_id:'3',owner_request_id:'1',exact_ids:{facility_id:'1',court_id:'1'},operations:{facility_create:{status:'VERIFIED'},
    court_create:{status:'VERIFIED'},contact_save:{status:'RESULT_UNKNOWN'},pricing_save:{status:'NOT_STARTED'},
    policy_save:{status:'NOT_STARTED'},facility_submit:{status:'NOT_STARTED'},facility_approve:{status:'NOT_STARTED'}} };
const validReconciliation = { run_id:expected.sourceRunId,reconciliation_status:'NOT_APPLIED_VERIFIED',original_checkpoint_status:'RESULT_UNKNOWN',
  original_checkpoint_preserved:true,authoritative_evidence:{browser_observer:'CONTACT_LOCATOR_FAILED_BEFORE_SAVE',
    contact_put_sent:false,facility_count:1,court_count:1} };

describe('Facility exact-ID continuation safety',()=>{
  it('requires a separate exact continuation confirmation',()=>{
    expect(assertFacilityDemoContinuationConfirmation(FACILITY_DEMO_CONTINUATION_CONFIRMATION)).toBe(true);
    expect(()=>assertFacilityDemoContinuationConfirmation('CREATE_ONE_DEMO_FACILITY_VIA_UI'))
      .toThrow('FACILITY_DEMO_CONTINUATION_WRITE_CONFIRMATION_MISSING');
  });
  it('accepts only the exact E51 checkpoint and NOT_APPLIED reconciliation',()=>{
    expect(assertFacilityContinuationArtifacts({checkpoint:validCheckpoint,reconciliation:validReconciliation},expected)).toBe(true);
    expect(()=>assertFacilityContinuationArtifacts({checkpoint:{...validCheckpoint,owner_user_id:'2'},reconciliation:validReconciliation},expected))
      .toThrow('FACILITY_DEMO_CONTINUATION_CHECKPOINT_INVALID');
    expect(()=>assertFacilityContinuationArtifacts({checkpoint:validCheckpoint,reconciliation:{...validReconciliation,reconciliation_status:'UNKNOWN'}},expected))
      .toThrow('FACILITY_DEMO_CONTINUATION_RECONCILIATION_INVALID');
  });
  it('requires exact created Facility #1 and Court #1 in the active manifest',()=>{
    expect(assertFacilityContinuationManifest({created_records:{facilities:['1'],courts:['1']}},expected)).toBe(true);
    expect(()=>assertFacilityContinuationManifest({created_records:{facilities:['2'],courts:['1']}},expected))
      .toThrow('FACILITY_DEMO_CONTINUATION_EXACT_IDS_MISSING');
  });
  it('requires Facility #1 DRAFT, Owner #3 and exact ACTIVE Court #1',()=>{
    const facility={data:{id:'1',owner_id:'3',name:FACILITY_DEMO_DATA.facility.name,status:'DRAFT'}};
    const courts={data:[{id:'1',facility_id:'1',name:FACILITY_DEMO_DATA.court.name,status:'ACTIVE'}]};
    expect(assertExactContinuationState({facility,courts},expected)).toBe(true);
    expect(()=>assertExactContinuationState({facility:{data:{...facility.data,status:'PENDING'}},courts},expected))
      .toThrow('FACILITY_DEMO_EXACT_FACILITY_MISMATCH');
    expect(()=>assertExactContinuationState({facility,courts:{data:[{...courts.data[0],id:'2'}]}},expected))
      .toThrow('FACILITY_DEMO_CONTINUATION_COURT_ID_MISMATCH');
  });
  it('fails closed for wrong contact route, missing/reset values and invalid form',()=>{
    const valid={facility_id:'1',pathname:'/owner/facilities/1/contact',heading_count:1,form_count:1,
      phone:FACILITY_DEMO_DATA.contact.phone,zalo_contact:FACILITY_DEMO_DATA.contact.zalo_contact,native_valid:true,save_enabled:true};
    expect(assertContactFormSnapshot(valid)).toBe(true);
    expect(()=>assertContactFormSnapshot({...valid,pathname:'/owner/facilities/2/contact'})).toThrow('FACILITY_DEMO_CONTACT_ROUTE_NOT_READY');
    expect(()=>assertContactFormSnapshot({...valid,form_count:0})).toThrow('FACILITY_DEMO_CONTACT_FORM_NOT_READY');
    expect(()=>assertContactFormSnapshot({...valid,zalo_contact:''})).toThrow('FACILITY_DEMO_CONTACT_VALUE_MISMATCH');
    expect(()=>assertContactFormSnapshot({...valid,native_valid:false})).toThrow('FACILITY_DEMO_CONTACT_FORM_INVALID');
  });
  it('continuation contains no Facility/Court creation or onboarding mutation and preserves order',async()=>{
    const runner=await readFile(resolve('scripts/run-live-facility-demo-continuation.js'),'utf8');
    expect(runner).not.toContain("pathname: '/api/v1/owner/facilities'");
    expect(runner).not.toMatch(/facilities\/\$\{[^}]+\}\/courts`,\s*\{\s*method:\s*'POST'/);
    expect(runner).not.toContain('/register');
    expect(runner).not.toMatch(/owner-requests[^\n]*method:\s*['"]POST/);
    const exactState=runner.indexOf('assertExactContinuationState');
    const contactIntent=runner.indexOf("mutate(owner, 'contact_save'");
    const submitIntent=runner.indexOf("mutate(owner, 'facility_submit'");
    const approvalIntent=runner.indexOf("mutate(admin, 'facility_approve'");
    expect(exactState).toBeGreaterThan(-1);expect(contactIntent).toBeGreaterThan(exactState);
    expect(submitIntent).toBeGreaterThan(contactIntent);expect(approvalIntent).toBeGreaterThan(submitIntent);
  });
  it('package exposes only the dedicated continuation command',async()=>{
    const pkg=JSON.parse(await readFile(resolve('package.json'),'utf8'));
    expect(pkg.scripts['test:e2e:facility-demo:continue']).toBe('node scripts/run-live-facility-demo-continuation.js');
  });
});
