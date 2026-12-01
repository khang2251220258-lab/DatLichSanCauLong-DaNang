import { expect, test } from 'vitest';
import { buildSelectiveCutover } from '../scripts/generate-selective-demo-catalog-cutover.js';

const importResult={mutation_result:'APPLIED_VERIFIED',dataset_sha256:'2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08',database_apply_approval_id:'43c5671d-6e34-41e5-868c-5b2d39d7a0a0',created:[{demo_id:'DEMO-FAC-005',facility_id:'6'},{demo_id:'DEMO-FAC-002',facility_id:'3'},{demo_id:'DEMO-FAC-007',facility_id:'7'},{demo_id:'DEMO-FAC-004',facility_id:'5'},{demo_id:'DEMO-FAC-018',facility_id:'18'}]};
const evidence=(records,activation_scope='EXACT_SINGLE_FACILITY_6')=>({version:1,producer:'booking-v3-demo-exact-five-cutover-verifier/v1',verification_mode:'GUARDED_READ_ONLY_AND_PUBLIC_API',activation_scope,dataset_sha256:importResult.dataset_sha256,import_approval_id:importResult.database_apply_approval_id,verified_at:new Date().toISOString(),database:{name:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d'},protected_historical_graph:{verified:true,fingerprint:'a'.repeat(64)},database_snapshot_consistent:true,database_writes:'NONE',records:records.map(row=>({...row,database_status:'ACTIVE',public_list_status:200,public_detail_status:200,public_list_verified:true,public_detail_verified:true}))});

test('builds an exact partial cutover from imported mapping and public ACTIVE evidence',()=>{const result=buildSelectiveCutover(importResult,evidence([{demo_id:'DEMO-FAC-005',facility_id:'6'}]));expect(result.records).toEqual([{demo_id:'DEMO-FAC-005',facility_id:'6',database_status:'ACTIVE',public_active_verified:true,public_list_verified:true,public_detail_verified:true}])});
test('blocks more than one mapping in exact single-facility evidence',()=>{expect(()=>buildSelectiveCutover(importResult,evidence([{demo_id:'DEMO-FAC-005',facility_id:'6'},{demo_id:'DEMO-FAC-002',facility_id:'3'}]))).toThrow('SELECTIVE_CUTOVER_SINGLE_SCOPE_INVALID')});
test('preserves legacy exact-five evidence contract',()=>{const rows=importResult.created;expect(buildSelectiveCutover(importResult,evidence(rows,'EXACT_FIVE')).records).toHaveLength(5)});
test.each([
  ['DRAFT',{database_status:'DRAFT'}],['PENDING',{database_status:'PENDING'}],['missing list',{public_list_verified:false}],['missing detail',{public_detail_status:404}],
])('blocks %s evidence',(_label,change)=>{const source=evidence([{demo_id:'DEMO-FAC-005',facility_id:'6'}]);Object.assign(source.records[0],change);expect(()=>buildSelectiveCutover(importResult,source)).toThrow('SELECTIVE_CUTOVER_RECORD_NOT_PUBLIC_ACTIVE')});
test('blocks guessed name/address mappings and mismatched exact IDs',()=>{expect(()=>buildSelectiveCutover(importResult,evidence([{demo_id:'DEMO-FAC-005',facility_id:'18'}]))).toThrow('SELECTIVE_CUTOVER_SINGLE_SCOPE_INVALID')});
test('blocks wrong database identity or dataset provenance',()=>{const source=evidence([{demo_id:'DEMO-FAC-005',facility_id:'6'}]);source.database.name='sanCauLong';expect(()=>buildSelectiveCutover(importResult,source)).toThrow('SELECTIVE_CUTOVER_EVIDENCE_INVALID')});
test.each([
  ['untrusted producer',source=>{source.producer='manual'}],
  ['unverified historical graph',source=>{source.protected_historical_graph.verified=false}],
  ['missing historical fingerprint',source=>{source.protected_historical_graph.fingerprint=null}],
  ['database changed',source=>{source.database_snapshot_consistent=false}],
  ['database writes',source=>{source.database_writes='UNKNOWN'}],
  ['stale evidence',source=>{source.verified_at=new Date(Date.now()-300001).toISOString()}],
])('blocks %s',(_label,mutate)=>{const source=evidence([{demo_id:'DEMO-FAC-005',facility_id:'6'}]);mutate(source);expect(()=>buildSelectiveCutover(importResult,source)).toThrow('SELECTIVE_CUTOVER_EVIDENCE_INVALID')});
