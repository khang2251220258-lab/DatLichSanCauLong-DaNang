import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { assertDemoMigrationSet, demoPgConfig, demoTarget, inspectDemoTarget } from './booking-v3-demo-safety.js';

export const SELECTIVE_CUTOVER_PRODUCER = 'booking-v3-demo-exact-five-cutover-verifier/v1';
export const SELECTIVE_CUTOVER_MODE = 'GUARDED_READ_ONLY_AND_PUBLIC_API';
export const SELECTIVE_CUTOVER_IMPORT_APPROVAL_ID = '43c5671d-6e34-41e5-868c-5b2d39d7a0a0';
export const SELECTIVE_CUTOVER_DATASET_SHA256 = '2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08';
export const SELECTIVE_CUTOVER_BOOKING_RUN_ID = 'booking_v3_demo_cc0bb34f-08fa-4e72-b5cb-86617a10ec92';
export const SELECTIVE_CUTOVER_FAILED_IMPORT_PATH = resolve('.booking-v3-demo','demo_facility_import_e1c84d89-8bdb-49d5-9903-0f6c84ab19db.json.failed.json');
export const SELECTIVE_CUTOVER_RECONCILIATION_PATH = resolve('.booking-v3-demo',`${SELECTIVE_CUTOVER_BOOKING_RUN_ID}_reconciliation.json`);
export const SELECTIVE_CUTOVER_POST_CONFIRM_PATH = resolve('.booking-v3-demo',`${SELECTIVE_CUTOVER_BOOKING_RUN_ID}_post_confirm.json`);
export const SELECTIVE_CUTOVER_EXACT_FIVE = Object.freeze([
  Object.freeze({demo_id:'DEMO-FAC-005',facility_id:'6'}), Object.freeze({demo_id:'DEMO-FAC-002',facility_id:'3'}),
  Object.freeze({demo_id:'DEMO-FAC-007',facility_id:'7'}), Object.freeze({demo_id:'DEMO-FAC-004',facility_id:'5'}),
  Object.freeze({demo_id:'DEMO-FAC-018',facility_id:'18'}),
]);
export const SELECTIVE_CUTOVER_SINGLE = Object.freeze([
  Object.freeze({demo_id:'DEMO-FAC-005',facility_id:'6'}),
]);
const SINGLE_EXPECTED = Object.freeze({
  facility_id:'6', owner_id:'3', name:'Sân cầu lông Demo Đà Nẵng 05',
  address:'12 Trịnh Công Sơn, Hải Châu, Đà Nẵng', district:'Phường Hòa Cường',
  opening_time:'06:00:00', closing_time:'22:00:00', court_ids:Object.freeze(['16','17']),
  price_rule_id:'6', price_start_time:'06:00:00', price_end_time:'22:00:00', hourly_rate:'60000',
  cancellation_policy_id:'6', cutoff_hours:2,
});

const safeError=code=>Object.assign(new Error(code),{code});
const canonical=value=>JSON.stringify(value);
const fingerprint=value=>createHash('sha256').update(canonical(value)).digest('hex');
const value=(args,name)=>{const index=args.indexOf(name);if(index<0||!args[index+1])throw safeError(`SELECTIVE_CUTOVER_${name.slice(2).toUpperCase()}_REQUIRED`);return args[index+1]};

export function assertVerifiedImportResult(result) {
  if(!result||result.mutation_result!=='APPLIED_VERIFIED'||result.dataset_sha256!==SELECTIVE_CUTOVER_DATASET_SHA256
    ||result.database_apply_approval_id!==SELECTIVE_CUTOVER_IMPORT_APPROVAL_ID||!Array.isArray(result.created))throw safeError('SELECTIVE_CUTOVER_IMPORT_PROVENANCE_INVALID');
  const imported=new Map(result.created.map(row=>[String(row.demo_id),String(row.facility_id)]));
  if(SELECTIVE_CUTOVER_EXACT_FIVE.some(row=>imported.get(row.demo_id)!==row.facility_id))throw safeError('SELECTIVE_CUTOVER_EXACT_MAPPING_INVALID');
  return true;
}

const ids = rows => rows.map(row=>String(row.id)).sort((left,right)=>Number(left)-Number(right));
const exactIds = (actual,expected) => actual.length===expected.length&&actual.every((id,index)=>id===expected[index]);
const exactIdentity = identity => identity?.database==='booking_v3_demo'&&String(identity?.oid)==='17552'
  &&identity?.fingerprint==='692edee3a38679452446790d';
const assertSnapshotIdentity = row => {
  const address=String(row?.server_address||'').toLowerCase();
  if(row?.database_name!=='booking_v3_demo'||row?.database_user!=='booking_v3_demo_runner'||row?.schema_name!=='public'
    ||row?.read_only!=='on'||String(row?.database_oid)!=='17552'||Number(row?.server_port)!==5432
    ||!['127.0.0.1','::1'].includes(address))throw safeError('SELECTIVE_CUTOVER_DATABASE_IDENTITY_MISMATCH');
  return Object.freeze({database:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d',host:address,port:5432,user:'booking_v3_demo_runner'});
};
const activationRows = expected => {
  if(expected==='DRAFT')return Object.freeze([]);
  if(expected==='ACTIVE')return SELECTIVE_CUTOVER_EXACT_FIVE;
  if(!Array.isArray(expected)||expected.length!==1||expected[0]?.demo_id!==SELECTIVE_CUTOVER_SINGLE[0].demo_id
    ||String(expected[0]?.facility_id)!==SELECTIVE_CUTOVER_SINGLE[0].facility_id)throw safeError('SELECTIVE_CUTOVER_ACTIVATED_SUBSET_INVALID');
  return SELECTIVE_CUTOVER_SINGLE;
};
const expectedStatusMap = expected => {
  const active=new Set(activationRows(expected).map(row=>row.facility_id));
  return new Map(SELECTIVE_CUTOVER_EXACT_FIVE.map(row=>[row.facility_id,active.has(row.facility_id)?'ACTIVE':'DRAFT']));
};

export function buildSelectiveCutoverBaseline(importResult,reconciliation,postConfirm,failedImport) {
  assertVerifiedImportResult(importResult);
  if(importResult.created.length!==43||importResult.expected_counts?.facilities!==43||importResult.expected_counts?.courts!==143
    ||importResult.expected_counts?.price_rules!==43||importResult.expected_counts?.cancellation_policies!==43
    ||importResult.owner_user_id!=='3'||importResult.database_writes!=='EXACT_BATCH_CREATED')throw safeError('SELECTIVE_CUTOVER_IMPORT_GRAPH_INVALID');
  if(failedImport?.operation!=='DEMO_FACILITY_IMPORT'||failedImport?.state!=='FAILED_BEFORE_COMMIT_VERIFICATION'
    ||failedImport?.mutation_result!=='RESULT_UNKNOWN'||failedImport?.safe_error!=='P2010'
    ||failedImport?.dataset_sha256!==SELECTIVE_CUTOVER_DATASET_SHA256||failedImport?.owner_user_id!=='3'
    ||failedImport?.expected_counts?.facilities!==43||failedImport?.expected_counts?.courts!==143
    ||failedImport?.expected_counts?.price_rules!==43||failedImport?.expected_counts?.cancellation_policies!==43
    ||failedImport?.approved_demo_ids?.join(',')!==importResult.created.map(row=>row.demo_id).join(','))
    throw safeError('SELECTIVE_CUTOVER_FAILED_IMPORT_PROVENANCE_INVALID');
  if(reconciliation?.run_id!==SELECTIVE_CUTOVER_BOOKING_RUN_ID||reconciliation?.operation!=='booking_create'
    ||reconciliation?.reconciliation_status!=='APPLIED_VERIFIED'||reconciliation?.original_checkpoint_status!=='RESULT_UNKNOWN'
    ||reconciliation?.original_checkpoint_preserved!==true||reconciliation?.database_writes!=='NONE'||!exactIdentity(reconciliation?.database_identity)
    ||reconciliation?.booking?.id!=='2'||reconciliation?.exact_ids?.booking_slot_ids?.join(',')!=='3,4'
    ||reconciliation?.exact_ids?.reconciliation_event_ids?.join(',')!=='3'||reconciliation?.exact_ids?.notification_ids?.join(',')!=='3')
    throw safeError('SELECTIVE_CUTOVER_CREATE_RECONCILIATION_INVALID');
  const graph=postConfirm?.graph;
  if(postConfirm?.run_id!==SELECTIVE_CUTOVER_BOOKING_RUN_ID||postConfirm?.operation!=='owner_confirm'
    ||postConfirm?.verification_status!=='PASS'||postConfirm?.database_writes!=='NONE'||!exactIdentity(postConfirm?.database_identity)
    ||postConfirm?.booking?.id!=='2'||postConfirm?.booking?.status!=='CONFIRMED'||postConfirm?.booking?.confirmed_by_user_id!=='3'
    ||postConfirm?.exact_ids?.booking_slot_ids?.join(',')!=='3,4'||postConfirm?.exact_ids?.reconciliation_event_ids?.join(',')!=='3,4'
    ||postConfirm?.exact_ids?.notification_ids?.join(',')!=='3,4'||postConfirm?.historical_baseline?.booking_id!=='1'
    ||postConfirm?.historical_baseline?.status!=='CANCELLED'||postConfirm?.historical_baseline?.booking_slot_ids?.join(',')!=='1,2'
    ||postConfirm?.historical_baseline?.active_locks!==0||postConfirm?.simulated_deposit?.scope!=='DEMO_ONLY'
    ||postConfirm?.simulated_deposit?.real_transfer!==false||postConfirm?.simulated_deposit?.declaration_verified!==true
    ||graph?.bookings!==2||graph?.slots!==4||graph?.locks!==2||graph?.events!==4||graph?.notifications!==4||graph?.refunds!==0
    ||graph?.facilities!==1||graph?.courts!==1||graph?.price_rules!==1||graph?.policies!==1)
    throw safeError('SELECTIVE_CUTOVER_POST_CONFIRM_PROVENANCE_INVALID');
  const facilityIds=['1'],courtIds=['1'],priceRuleIds=['1'],policyIds=['1'];
  const facilityById=new Map([['1',{owner_id:'3',status:'ACTIVE'}]]),courtById=new Map([['1',{facility_id:'1'}]]);
  const priceRuleById=new Map([['1',{facility_id:'1'}]]),policyById=new Map([['1',{facility_id:'1'}]]);
  for(const row of importResult.created){
    const facilityId=String(row.facility_id),rowCourtIds=(row.court_ids||[]).map(String),rowPriceIds=(row.price_rule_ids||[]).map(String),policyId=String(row.cancellation_policy_id||'');
    if(!/^[1-9]\d*$/.test(facilityId)||!rowCourtIds.length||rowPriceIds.length!==1||!/^[1-9]\d*$/.test(policyId)
      ||facilityById.has(facilityId)||rowCourtIds.some(id=>courtById.has(id))||priceRuleById.has(rowPriceIds[0])||policyById.has(policyId))
      throw safeError('SELECTIVE_CUTOVER_IMPORT_EXACT_IDS_INVALID');
    facilityIds.push(facilityId);facilityById.set(facilityId,{owner_id:'3',status:'DRAFT'});
    for(const id of rowCourtIds){courtIds.push(id);courtById.set(id,{facility_id:facilityId})}
    priceRuleIds.push(rowPriceIds[0]);priceRuleById.set(rowPriceIds[0],{facility_id:facilityId});
    policyIds.push(policyId);policyById.set(policyId,{facility_id:facilityId});
  }
  if(facilityIds.length!==44||courtIds.length!==144||priceRuleIds.length!==44||policyIds.length!==44)
    throw safeError('SELECTIVE_CUTOVER_IMPORT_COUNTS_INVALID');
  return Object.freeze({facilityIds:Object.freeze(facilityIds.sort((a,b)=>Number(a)-Number(b))),courtIds:Object.freeze(courtIds.sort((a,b)=>Number(a)-Number(b))),
    priceRuleIds:Object.freeze(priceRuleIds.sort((a,b)=>Number(a)-Number(b))),policyIds:Object.freeze(policyIds.sort((a,b)=>Number(a)-Number(b)),),
    facilityById,courtById,priceRuleById,policyById,
    resolved_historical_mutations:Object.freeze(['FAILED_IMPORT_P2010_EXPLAINED_BY_EXACT_APPLIED_BATCH','BOOKING_2_CREATE_APPLIED_VERIFIED','BOOKING_2_OWNER_CONFIRM_VERIFIED']),
    unresolved_mutations:'NONE_BY_EXACT_TRUSTED_GRAPH'});
}

export function assertSelectiveCutoverCurrentGraph(rows,baseline,expectedStatus='ACTIVE') {
  const statuses=expectedStatusMap(expectedStatus);
  if(!exactIds(ids(rows.facilities||[]),baseline.facilityIds)||!exactIds(ids(rows.courts||[]),baseline.courtIds)
    ||!exactIds(ids(rows.priceRules||[]),baseline.priceRuleIds)||!exactIds(ids(rows.policies||[]),baseline.policyIds))
    throw safeError('SELECTIVE_CUTOVER_UNEXPECTED_CATALOG_GRAPH');
  if(rows.facilities.some(row=>{const expected=baseline.facilityById.get(String(row.id));return String(row.owner_id)!==expected?.owner_id
      ||row.status!==(statuses.get(String(row.id))||expected?.status)}))throw safeError('SELECTIVE_CUTOVER_FACILITY_GRAPH_INVALID');
  if(rows.courts.some(row=>String(row.facility_id)!==baseline.courtById.get(String(row.id))?.facility_id||row.status!=='ACTIVE')
    ||rows.priceRules.some(row=>String(row.facility_id)!==baseline.priceRuleById.get(String(row.id))?.facility_id)
    ||rows.policies.some(row=>String(row.facility_id)!==baseline.policyById.get(String(row.id))?.facility_id))
    throw safeError('SELECTIVE_CUTOVER_CHILD_GRAPH_INVALID');
  if(!exactIds(ids(rows.bookings||[]),['1','2'])||rows.bookings[0]?.status!=='CANCELLED'||String(rows.bookings[0]?.customer_id)!=='3'
    ||String(rows.bookings[0]?.court_id)!=='1'||rows.bookings[1]?.status!=='CONFIRMED'||String(rows.bookings[1]?.customer_id)!=='3'
    ||String(rows.bookings[1]?.court_id)!=='1'||String(rows.bookings[1]?.confirmed_by_user_id)!=='3')throw safeError('SELECTIVE_CUTOVER_BOOKING_GRAPH_INVALID');
  if(!exactIds(ids(rows.slots||[]),['1','2','3','4'])||rows.slots.some(row=>String(row.court_id)!=='1'
    ||String(row.booking_id)!==(Number(row.id)<=2?'1':'2')))throw safeError('SELECTIVE_CUTOVER_SLOT_GRAPH_INVALID');
  if(rows.locks?.length!==2||rows.locks.map(row=>String(row.booking_slot_id)).sort().join(',')!=='3,4'
    ||rows.locks.some(row=>String(row.court_id)!=='1'))throw safeError('SELECTIVE_CUTOVER_LOCK_GRAPH_INVALID');
  if(rows.events?.map(row=>`${row.id}:${row.booking_id}:${row.action}`).join(',')!=='1:1:CUSTOMER_DIRECT_BOOKING_CREATED,2:1:CUSTOMER_DIRECT_BOOKING_CANCELLED,3:2:CUSTOMER_DIRECT_BOOKING_CREATED,4:2:OWNER_DIRECT_DEPOSIT_CONFIRMED'
    ||rows.notifications?.map(row=>`${row.id}:${row.booking_id}:${row.event_type}`).join(',')!=='1:1:BOOKING_DIRECT_CREATED,2:1:BOOKING_DIRECT_CUSTOMER_CANCELLED,3:2:BOOKING_DIRECT_CREATED,4:2:BOOKING_DIRECT_CONFIRMED'
    ||rows.refunds?.length!==0)throw safeError('SELECTIVE_CUTOVER_RECONCILIATION_GRAPH_INVALID');
  return true;
}

async function rollback(client, original) {
  try { await client.query('ROLLBACK'); }
  catch { throw safeError('SELECTIVE_CUTOVER_ROLLBACK_FAILED'); }
  if(original) throw original;
}

export async function readExactFiveSnapshot(client, importResult, expectedStatus='ACTIVE', provenance) {
  const baseline=buildSelectiveCutoverBaseline(importResult,provenance?.reconciliation,provenance?.postConfirm,provenance?.failedImport);
  const statuses=expectedStatusMap(expectedStatus);
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  let output; let failure;
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const identity=assertSnapshotIdentity((await client.query(`SELECT current_database() AS database_name,current_user AS database_user,
      current_schema() AS schema_name,current_setting('transaction_read_only') AS read_only,host(inet_server_addr()) AS server_address,
      inet_server_port() AS server_port,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid`)).rows[0]);
    assertDemoMigrationSet((await client.query('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at')).rows);
    const owner=(await client.query(`SELECT u.id::text AS id,u.role,u.status,(op.user_id IS NOT NULL) AS owner_profile
      FROM users u LEFT JOIN owner_profiles op ON op.user_id=u.id WHERE u.id=3`)).rows[0];
    if(!owner||owner.role!=='CUSTOMER'||owner.status!=='ACTIVE'||owner.owner_profile!==true)throw safeError('SELECTIVE_CUTOVER_OWNER_INVALID');
    const exactFiveIds=SELECTIVE_CUTOVER_EXACT_FIVE.map(row=>Number(row.facility_id));
    const facilities=(await client.query(`SELECT f.id::text AS facility_id,f.owner_id::text AS owner_id,f.status,
      f.name,f.address,f.district,f.opening_time::text,f.closing_time::text,
      (btrim(f.name)<>'' AND btrim(f.address)<>'' AND btrim(f.district)<>'' AND btrim(f.phone)<>'' AND f.opening_time<f.closing_time) AS core_valid,
      (SELECT count(*)::int FROM courts c WHERE c.facility_id=f.id AND c.status='ACTIVE') AS active_courts,
      (SELECT count(*)::int FROM price_rules pr WHERE pr.facility_id=f.id) AS price_rules,
      (SELECT count(*)::int FROM cancellation_policies cp WHERE cp.facility_id=f.id) AS cancellation_policies
      FROM facilities f WHERE f.id=ANY($1::bigint[]) ORDER BY f.id`,[exactFiveIds])).rows;
    if(facilities.length!==5||facilities.some(row=>row.owner_id!=='3'||row.status!==statuses.get(row.facility_id)||row.core_valid!==true
      ||row.active_courts<1||row.price_rules<1||row.cancellation_policies!==1))throw safeError(typeof expectedStatus==='string'
        ?`SELECTIVE_CUTOVER_EXACT_FIVE_NOT_${expectedStatus}`:'SELECTIVE_CUTOVER_EXACT_FIVE_STATUS_OR_CORE_INVALID');
    if(Array.isArray(expectedStatus)){
      const facility=facilities.find(row=>row.facility_id===SINGLE_EXPECTED.facility_id);
      if(!facility||facility.name!==SINGLE_EXPECTED.name||facility.address!==SINGLE_EXPECTED.address||facility.district!==SINGLE_EXPECTED.district
        ||facility.opening_time!==SINGLE_EXPECTED.opening_time||facility.closing_time!==SINGLE_EXPECTED.closing_time)
        throw safeError('SELECTIVE_CUTOVER_SINGLE_CORE_MISMATCH');
      const children=(await client.query(`SELECT
        (SELECT jsonb_agg(jsonb_build_object('id',id::text,'facility_id',facility_id::text,'status',status,'name',name) ORDER BY id) FROM courts WHERE facility_id=6) AS courts,
        (SELECT jsonb_agg(jsonb_build_object('id',id::text,'facility_id',facility_id::text,'start_time',start_time::text,'end_time',end_time::text,'hourly_rate',hourly_rate::text) ORDER BY id) FROM price_rules WHERE facility_id=6) AS price_rules,
        (SELECT jsonb_agg(jsonb_build_object('id',id::text,'facility_id',facility_id::text,'cutoff_hours',cutoff_hours) ORDER BY id) FROM cancellation_policies WHERE facility_id=6) AS policies`)).rows[0];
      const courts=children?.courts||[],prices=children?.price_rules||[],policies=children?.policies||[];
      if(courts.map(row=>row.id).join(',')!==SINGLE_EXPECTED.court_ids.join(',')||courts.some(row=>row.facility_id!=='6'||row.status!=='ACTIVE')
        ||prices.length!==1||prices[0].id!==SINGLE_EXPECTED.price_rule_id||prices[0].facility_id!=='6'
        ||prices[0].start_time!==SINGLE_EXPECTED.price_start_time||prices[0].end_time!==SINGLE_EXPECTED.price_end_time||prices[0].hourly_rate!==SINGLE_EXPECTED.hourly_rate
        ||policies.length!==1||policies[0].id!==SINGLE_EXPECTED.cancellation_policy_id||policies[0].facility_id!=='6'||Number(policies[0].cutoff_hours)!==SINGLE_EXPECTED.cutoff_hours)
        throw safeError('SELECTIVE_CUTOVER_SINGLE_CHILD_GRAPH_INVALID');
    }
    const historical=(await client.query(`SELECT
      (SELECT jsonb_build_object('id',id::text,'owner_id',owner_id::text,'status',status) FROM facilities WHERE id=1) AS facility,
      (SELECT jsonb_build_object('id',id::text,'facility_id',facility_id::text,'status',status) FROM courts WHERE id=1) AS court,
      (SELECT jsonb_build_object('id',id::text,'customer_id',customer_id::text,'court_id',court_id::text,'status',status,'confirmed_by_user_id',confirmed_by_user_id::text) FROM bookings WHERE id=1) AS booking_1,
      (SELECT jsonb_build_object('id',id::text,'customer_id',customer_id::text,'court_id',court_id::text,'status',status,'confirmed_by_user_id',confirmed_by_user_id::text) FROM bookings WHERE id=2) AS booking_2`)).rows[0];
    if(historical.facility?.id!=='1'||historical.facility.owner_id!=='3'||historical.facility.status!=='ACTIVE'
      ||historical.court?.id!=='1'||historical.court.facility_id!=='1'||historical.court.status!=='ACTIVE'
      ||historical.booking_1?.id!=='1'||historical.booking_1.customer_id!=='3'||historical.booking_1.court_id!=='1'||historical.booking_1.status!=='CANCELLED'
      ||historical.booking_2?.id!=='2'||historical.booking_2.customer_id!=='3'||historical.booking_2.court_id!=='1'||historical.booking_2.status!=='CONFIRMED'||historical.booking_2.confirmed_by_user_id!=='3')throw safeError('SELECTIVE_CUTOVER_HISTORICAL_GRAPH_INVALID');
    const current={
      facilities:(await client.query('SELECT id::text,owner_id::text,status FROM public.facilities ORDER BY id')).rows,
      courts:(await client.query('SELECT id::text,facility_id::text,status FROM public.courts ORDER BY id')).rows,
      priceRules:(await client.query('SELECT id::text,facility_id::text FROM public.price_rules ORDER BY id')).rows,
      policies:(await client.query('SELECT id::text,facility_id::text FROM public.cancellation_policies ORDER BY id')).rows,
      bookings:(await client.query('SELECT id::text,customer_id::text,court_id::text,status,confirmed_by_user_id::text FROM public.bookings ORDER BY id')).rows,
      slots:(await client.query(`SELECT s.id::text,s.booking_id::text,b.court_id::text FROM public.booking_slots s
        JOIN public.bookings b ON b.id=s.booking_id ORDER BY s.id`)).rows,
      locks:(await client.query('SELECT court_id::text,start_at,booking_slot_id::text FROM public.court_slot_locks ORDER BY court_id,start_at')).rows,
      events:(await client.query('SELECT id::text,booking_id::text,action FROM public.booking_reconciliation_events ORDER BY id')).rows,
      notifications:(await client.query('SELECT id::text,booking_id::text,event_type FROM public.notifications ORDER BY id')).rows,
      refunds:(await client.query('SELECT id::text,booking_id::text FROM public.refunds ORDER BY id')).rows,
    };
    assertSelectiveCutoverCurrentGraph(current,baseline,expectedStatus);
    output=Object.freeze({identity,owner:Object.freeze(owner),facilities:Object.freeze(facilities.map(Object.freeze)),historical:Object.freeze(historical),
      accepted_graph:Object.freeze({facilities:44,courts:144,price_rules:44,cancellation_policies:44,bookings:2,slots:4,locks:2,events:4,notifications:4,refunds:0}),
      resolved_historical_mutations:baseline.resolved_historical_mutations,
      unresolved_mutations:baseline.unresolved_mutations});
  } catch(error){failure=error;}
  await rollback(client,failure);
  return output;
}

export async function verifyPublicExactFive(fetchImpl, apiBase, activated='ACTIVE') {
  if(apiBase!=='http://localhost:3000/api/v1')throw safeError('SELECTIVE_CUTOVER_PUBLIC_API_TARGET_INVALID');
  const active=activationRows(activated),activeIds=new Set(active.map(row=>row.facility_id));
  const listResponse=await fetchImpl(`${apiBase}/facilities?page=1&page_size=100`,{headers:{Accept:'application/json'}});
  if(listResponse.status!==200)throw safeError('SELECTIVE_CUTOVER_PUBLIC_LIST_STATUS_INVALID');
  const list=await listResponse.json().catch(()=>null),listed=(list?.data||[]).map(row=>String(row.id));
  if(active.some(row=>!listed.includes(row.facility_id)))throw safeError('SELECTIVE_CUTOVER_PUBLIC_LIST_ID_MISSING');
  if(active.some(row=>listed.filter(id=>id===row.facility_id).length!==1)
    ||SELECTIVE_CUTOVER_EXACT_FIVE.some(row=>!activeIds.has(row.facility_id)&&listed.includes(row.facility_id)))throw safeError('SELECTIVE_CUTOVER_PUBLIC_LIST_SCOPE_INVALID');
  const records=[];
  for(const row of SELECTIVE_CUTOVER_EXACT_FIVE){
    const response=await fetchImpl(`${apiBase}/facilities/${row.facility_id}`,{headers:{Accept:'application/json'}});
    const body=await response.json().catch(()=>null);
    if(!activeIds.has(row.facility_id)){if(response.status!==404)throw safeError('SELECTIVE_CUTOVER_INACTIVE_FACILITY_PUBLIC');continue;}
    if(response.status!==200||String(body?.data?.id)!==row.facility_id||!Array.isArray(body.data.courts)||!body.data.courts.length
      ||!Array.isArray(body.data.price_rules)||!body.data.price_rules.length||!body.data.cancellation_policy)throw safeError('SELECTIVE_CUTOVER_PUBLIC_DETAIL_INVALID');
    if(active.length===1&&(body.data.name!==SINGLE_EXPECTED.name
      ||body.data.courts.map(item=>String(item.id)).sort((a,b)=>Number(a)-Number(b)).join(',')!==SINGLE_EXPECTED.court_ids.join(',')
      ||body.data.price_rules.length!==1||String(body.data.price_rules[0].id)!==SINGLE_EXPECTED.price_rule_id
      ||body.data.price_rules[0].start_time!=='06:00'||body.data.price_rules[0].end_time!=='22:00'
      ||String(body.data.price_rules[0].hourly_rate)!==SINGLE_EXPECTED.hourly_rate
      ||Number(body.data.cancellation_policy.cutoff_hours)!==SINGLE_EXPECTED.cutoff_hours))throw safeError('SELECTIVE_CUTOVER_PUBLIC_SINGLE_CONFIGURATION_INVALID');
    records.push(Object.freeze({...row,database_status:'ACTIVE',public_list_status:200,public_detail_status:200,public_list_verified:true,public_detail_verified:true}));
  }
  return Object.freeze(records);
}

export async function produceSelectiveCutoverEvidence({client,importResult,provenance,fetchImpl=fetch,apiBase,activated='ACTIVE'}) {
  const before=await readExactFiveSnapshot(client,importResult,activated,provenance), records=await verifyPublicExactFive(fetchImpl,apiBase,activated), after=await readExactFiveSnapshot(client,importResult,activated,provenance);
  const beforeHash=fingerprint(before), afterHash=fingerprint(after);
  if(beforeHash!==afterHash)throw safeError('SELECTIVE_CUTOVER_DATABASE_CHANGED_DURING_VERIFICATION');
  return Object.freeze({version:1,producer:SELECTIVE_CUTOVER_PRODUCER,verification_mode:SELECTIVE_CUTOVER_MODE,
    activation_scope:activationRows(activated).length===1?'EXACT_SINGLE_FACILITY_6':'EXACT_FIVE',
    dataset_sha256:SELECTIVE_CUTOVER_DATASET_SHA256,import_approval_id:SELECTIVE_CUTOVER_IMPORT_APPROVAL_ID,verified_at:new Date().toISOString(),
    database:{name:'booking_v3_demo',oid:'17552',fingerprint:'692edee3a38679452446790d'},
    protected_historical_graph:{verified:true,fingerprint:fingerprint(before.historical)},database_snapshot_consistent:true,records,database_writes:'NONE'});
}

export async function main(args=process.argv.slice(2),env=process.env,deps={}) {
  const importResult=JSON.parse(await readFile(resolve(value(args,'--import-result')),'utf8'));
  const provenance={
    failedImport:JSON.parse(await (deps.readFile||readFile)(deps.failedImportPath||SELECTIVE_CUTOVER_FAILED_IMPORT_PATH,'utf8')),
    reconciliation:JSON.parse(await (deps.readFile||readFile)(deps.reconciliationPath||SELECTIVE_CUTOVER_RECONCILIATION_PATH,'utf8')),
    postConfirm:JSON.parse(await (deps.readFile||readFile)(deps.postConfirmPath||SELECTIVE_CUTOVER_POST_CONFIRM_PATH,'utf8')),
  };
  const precheck=args.includes('--precheck'), requested=args.filter(value=>value==='--activated-demo-id'), activatedDemoId=args[args.indexOf('--activated-demo-id')+1];
  if(requested.length>1||(requested.length===1&&activatedDemoId!=='DEMO-FAC-005'))throw safeError('SELECTIVE_CUTOVER_ACTIVATED_SUBSET_INVALID');
  if(precheck&&requested.length)throw safeError('SELECTIVE_CUTOVER_PRECHECK_SUBSET_FORBIDDEN');
  const activated=requested.length?SELECTIVE_CUTOVER_SINGLE:'ACTIVE', output=precheck?null:resolve(value(args,'--output')), apiBase=String(env.BOOKING_V3_DEMO_PUBLIC_API_BASE_URL||'');
  const target=demoTarget(env), client=new (deps.ClientClass||Client)(demoPgConfig(env));
  await client.connect();
  try {
    await inspectDemoTarget(client,target);
    if(precheck)return {mode:'EXACT_FIVE_ACTIVATION_PRECHECK',status:'PASS',expected_status:'DRAFT',snapshot:await readExactFiveSnapshot(client,importResult,'DRAFT',provenance),database_writes:'NONE'};
    const evidence=await produceSelectiveCutoverEvidence({client,importResult,provenance,fetchImpl:deps.fetchImpl||fetch,apiBase,activated});
    await writeFile(output,`${JSON.stringify(evidence,null,2)}\n`,{flag:'wx',mode:0o600}); return evidence;
  }
  finally { await client.end(); }
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  try{const result=await main();if(result.mode==='EXACT_FIVE_ACTIVATION_PRECHECK'){
    console.log('SELECTIVE CUTOVER PRECHECK: PASS');
    for(const row of result.snapshot.facilities)console.log(`FACILITY #${row.facility_id}: ${row.status} VERIFIED`);
    console.log(`UNRESOLVED MUTATIONS: ${result.snapshot.unresolved_mutations}`);
    console.log('DATABASE WRITES: NONE');
  }else console.log(`SELECTIVE CUTOVER EVIDENCE: PASS\nRECORDS: ${result.records.length}\nDATABASE WRITES: NONE`)}
  catch(error){console.error(`SELECTIVE CUTOVER EVIDENCE: BLOCKED\nSAFE ERROR: ${error.code||'SELECTIVE_CUTOVER_EVIDENCE_FAILED'}\nDATABASE WRITES: NONE`);process.exitCode=1}
}
