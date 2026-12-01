import { createHash, randomUUID } from 'node:crypto';
import { supportedDistricts } from '../src/modules/facilities/districts.js';
import { assertDemoMigrationSet, demoPgConfig, demoTarget } from './booking-v3-demo-safety.js';
import { controlledDemoContact, parseCsv, validateDemoFacilityCsv } from './demo-facility-csv-import.js';

export const DEMO_DATASET_SHA256 = '2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08';
export const DEMO_IMPORT_CONFIRMATION = 'IMPORT_EXACT_DEMO_FACILITY_BATCH';
export const DEMO_NEW_APPLY_CONFIRMATION = 'I_APPROVE_ONE_NEW_EXACT_SUBSET_43_DEMO_IMPORT';
export const DEMO_OWNER_CONFIRMATION = 'I_APPROVE_OWNER_3_FOR_DEMO_CATALOG_IMPORT';
export const DEMO_OWNER_43_APPROVAL = 'I_APPROVE_OWNER_3_FOR_EXACT_43_DEMO_FACILITIES';
export const DEMO_IMPORT_LOCK_ID = 2026110502;
export const EXPECTED_IMPORT_COUNTS = Object.freeze({ facilities:50, courts:173, price_rules:50, cancellation_policies:50, facility_images:0 });
export const EXACT_SUBSET_43_SHA256 = '152178bdd41f00796beaa8d8cbad97c77570a0667a6ca22fb342ef80c806a4df';
export const EXACT_SUBSET_43_IDS = Object.freeze([
  'DEMO-FAC-001','DEMO-FAC-002','DEMO-FAC-003','DEMO-FAC-004','DEMO-FAC-005','DEMO-FAC-007','DEMO-FAC-008','DEMO-FAC-009','DEMO-FAC-010','DEMO-FAC-011','DEMO-FAC-012','DEMO-FAC-013','DEMO-FAC-014','DEMO-FAC-015','DEMO-FAC-016','DEMO-FAC-017','DEMO-FAC-018','DEMO-FAC-021','DEMO-FAC-022','DEMO-FAC-023','DEMO-FAC-024','DEMO-FAC-025','DEMO-FAC-026','DEMO-FAC-027','DEMO-FAC-028','DEMO-FAC-029','DEMO-FAC-030','DEMO-FAC-031','DEMO-FAC-032','DEMO-FAC-033','DEMO-FAC-034','DEMO-FAC-035','DEMO-FAC-037','DEMO-FAC-038','DEMO-FAC-039','DEMO-FAC-040','DEMO-FAC-041','DEMO-FAC-042','DEMO-FAC-043','DEMO-FAC-045','DEMO-FAC-047','DEMO-FAC-049','DEMO-FAC-050',
]);

const normalize = value => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('vi');
const keyOf = row => `${normalize(row.name)}|${normalize(row.address)}`;
const safeError = code => Object.assign(new Error(code), { code });
const asIds = values => [...new Set((values ?? []).map(String))].sort();
const timeValue = value => new Date(`1970-01-01T${value}:00.000Z`);
const hhmm = value => value instanceof Date ? `${String(value.getUTCHours()).padStart(2,'0')}:${String(value.getUTCMinutes()).padStart(2,'0')}` : String(value).slice(0,5);
const hash = raw => createHash('sha256').update(raw).digest('hex');

export function computeDemoSubsetManifestFingerprint(rawCsv, records) {
  const allIds=parseCsv(rawCsv).records.map(row=>row.demo_id).sort();
  const selectedIds=records.map(row=>row.source_key.toUpperCase()).sort();
  const selectedSet=new Set(selectedIds);
  const canonical={
    version:1, source_csv_sha256:DEMO_DATASET_SHA256, mode:'SUBSET',
    excluded_demo_ids:allIds.filter(id=>!selectedSet.has(id)),
    records:[...records].sort((a,b)=>a.source_key.localeCompare(b.source_key)).map(row=>({
      demo_id:row.source_key.toUpperCase(), court_count:row.courts.length, district:row.facility.district,
    })),
  };
  return hash(JSON.stringify(canonical));
}

export function validateDemoBatchApproval(rawCsv, approval, env = {}) {
  if (hash(rawCsv) !== DEMO_DATASET_SHA256) throw safeError('DEMO_IMPORT_DATASET_HASH_MISMATCH');
  if (!approval || approval.version !== 1 || approval.dataset_sha256 !== DEMO_DATASET_SHA256
    || approval.approved_for_demo_import !== true || approval.approved_for_production_import !== false) {
    throw safeError('DEMO_IMPORT_APPROVAL_DOCUMENT_INVALID');
  }
  if (!['FULL', 'SUBSET'].includes(approval.mode) || String(approval.owner_user_id) !== '3') {
    throw safeError('DEMO_IMPORT_APPROVAL_SCOPE_INVALID');
  }
  const ownerApproval=approval.mode==='SUBSET'?DEMO_OWNER_43_APPROVAL:DEMO_OWNER_CONFIRMATION;
  if (approval.owner_assignment_approved !== true
    || approval.owner_assignment_confirmation !== ownerApproval
    || approval.admin_activation_approved !== false) throw safeError('DEMO_IMPORT_OWNER_APPROVAL_REQUIRED');
  const parsed = parseCsv(rawCsv), allIds = parsed.records.map(row => row.demo_id), selected = asIds(approval.approved_demo_ids);
  if (!selected.length || selected.some(id => !allIds.includes(id))) throw safeError('DEMO_IMPORT_APPROVED_IDS_INVALID');
  if(approval.mode==='SUBSET'&&(JSON.stringify(selected)!==JSON.stringify(EXACT_SUBSET_43_IDS)
    ||approval.subset_manifest_sha256!==EXACT_SUBSET_43_SHA256)) throw safeError('DEMO_IMPORT_EXACT_SUBSET_43_REQUIRED');
  if (approval.mode === 'FULL' && (selected.length !== allIds.length || selected.some((id, index) => id !== [...allIds].sort()[index]))) {
    throw safeError('DEMO_IMPORT_FULL_BATCH_INCOMPLETE');
  }
  const overrides = approval.district_overrides ?? {};
  for (const [id, district] of Object.entries(overrides)) {
    if (!selected.includes(id) || !supportedDistricts.includes(String(district).trim().normalize('NFC'))) {
      throw safeError('DEMO_IMPORT_DISTRICT_OVERRIDE_INVALID');
    }
  }
  const contact = controlledDemoContact(env);
  if (!contact.configured || !contact.phone || !contact.zalo_contact) throw safeError('DEMO_IMPORT_CONTACT_REQUIRED');
  const databaseApplyApprovalId=String(approval.database_apply_approval_id??'').trim().toLowerCase() || null;
  return Object.freeze({ parsed, selected, overrides, contact, databaseApplyApprovalId });
}

export function buildGuardedDemoImportPlan(rawCsv, approval, env = {}) {
  const approved = validateDemoBatchApproval(rawCsv, approval, env);
  const base = validateDemoFacilityCsv(rawCsv, { ownerUserId:'3', contact:approved.contact });
  if (!base.csv_valid) throw safeError('DEMO_IMPORT_CSV_INVALID');
  const selected = base.mapped_records.filter(row => approved.selected.includes(row.source_key.toUpperCase())).map(row => {
    const id = row.source_key.toUpperCase();
    const district = approved.overrides[id] || row.facility.district;
    if (!district || !supportedDistricts.includes(district)) throw safeError('DEMO_IMPORT_DISTRICT_NOT_VERIFIED');
    return Object.freeze({ ...row, facility:Object.freeze({ ...row.facility, district }) });
  });
  const counts = {
    facilities:selected.length,
    courts:selected.reduce((sum, row) => sum + row.courts.length, 0),
    price_rules:selected.reduce((sum, row) => sum + row.price_rules.length, 0),
    cancellation_policies:selected.length,
    facility_images:0,
  };
  const subsetManifestSha256=approval.mode==='SUBSET'?computeDemoSubsetManifestFingerprint(rawCsv,selected):null;
  if(approval.mode==='SUBSET'&&approval.subset_manifest_sha256!==subsetManifestSha256) throw safeError('DEMO_IMPORT_SUBSET_MANIFEST_MISMATCH');
  if (approval.mode === 'FULL' && JSON.stringify(counts) !== JSON.stringify(EXPECTED_IMPORT_COUNTS)) {
    throw safeError('DEMO_IMPORT_GRAPH_COUNT_MISMATCH');
  }
  return Object.freeze({
    version:1, dataset_sha256:DEMO_DATASET_SHA256, mode:approval.mode, owner_user_id:'3',
    subset_manifest_sha256:subsetManifestSha256,
    database_apply_approval_id:approved.databaseApplyApprovalId,
    approved_demo_ids:Object.freeze([...approved.selected]), counts:Object.freeze(counts),
    records:Object.freeze(selected), production_import_forbidden:true,
  });
}

export function assertDemoImportApplyAuthorization(env = {}, approval = {}) {
  demoTarget(env);
  const ownerConfirmation=approval.mode==='SUBSET'?DEMO_OWNER_43_APPROVAL:DEMO_OWNER_CONFIRMATION;
  const approvalId=String(approval.database_apply_approval_id??'').trim().toLowerCase();
  const environmentApprovalId=String(env.BOOKING_V3_DEMO_FACILITY_IMPORT_APPROVAL_ID??'').trim().toLowerCase();
  if (env.BOOKING_V3_DEMO_FACILITY_IMPORT_CONFIRMATION !== DEMO_IMPORT_CONFIRMATION
    || env.BOOKING_V3_DEMO_FACILITY_IMPORT_NEW_APPROVAL !== DEMO_NEW_APPLY_CONFIRMATION
    || env.BOOKING_V3_DEMO_FACILITY_IMPORT_OWNER_CONFIRMATION !== ownerConfirmation
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(approvalId)
    || environmentApprovalId !== approvalId
    || approval.database_apply_approved !== true) {
    throw safeError('DEMO_IMPORT_APPLY_APPROVAL_REQUIRED');
  }
  controlledDemoContact(env);
  return true;
}

export function createDemoImportIntent(plan, runId = `demo_facility_import_${randomUUID()}`) {
  return Object.freeze({
    version:1, run_id:runId, operation:'DEMO_FACILITY_IMPORT', state:'INTENT_RECORDED',
    created_at:new Date().toISOString(), dataset_sha256:plan.dataset_sha256, mode:plan.mode,
    owner_user_id:plan.owner_user_id, approved_demo_ids:plan.approved_demo_ids, expected_counts:plan.counts,
    subset_manifest_sha256:plan.subset_manifest_sha256,
    database_apply_approval_id:plan.database_apply_approval_id,
    mutation_result:'NOT_STARTED', production_import_forbidden:true,
  });
}

function assertRuntimeIdentity(identity, target) {
  const address = String(identity?.server_address || '').toLowerCase();
  if (identity?.database_name !== 'booking_v3_demo' || identity?.database_user !== 'booking_v3_demo_runner'
    || String(identity?.database_oid) !== '17552' || String(identity?.database_oid) !== target.expectedDatabaseOid
    || Number(identity?.server_port) !== 5432 || !['127.0.0.1','::1'].includes(address)
    || identity?.schema_name !== 'public' || identity?.timezone !== 'UTC') throw safeError('DEMO_IMPORT_DATABASE_IDENTITY_MISMATCH');
}

async function protectedGraph(tx) {
  // A Prisma interactive transaction is pinned to one pg client. Keep these
  // reads sequential so the adapter never queues concurrent client.query()
  // calls on that same connection.
  const facility=await tx.facility.findUnique({ where:{ id:1n }, select:{ id:true, owner_id:true, status:true } });
  const court=await tx.court.findUnique({ where:{ id:1n }, select:{ id:true, facility_id:true, status:true } });
  const bookings=await tx.booking.findMany({ where:{ id:{ in:[1n,2n] } }, orderBy:{ id:'asc' }, select:{ id:true, status:true, court_id:true, customer_id:true } });
  const graph=JSON.parse(JSON.stringify({ facility, court, bookings }, (_, value) => typeof value === 'bigint' ? value.toString() : value));
  if(graph.facility?.id!=='1'||graph.facility?.owner_id!=='3'||graph.facility?.status!=='ACTIVE'
    ||graph.court?.id!=='1'||graph.court?.facility_id!=='1'||graph.court?.status!=='ACTIVE'
    ||graph.bookings?.length!==2||graph.bookings[0]?.id!=='1'||graph.bookings[0]?.status!=='CANCELLED'
    ||graph.bookings[1]?.id!=='2'||graph.bookings[1]?.status!=='CONFIRMED'
    ||graph.bookings.some(row=>row.customer_id!=='3'||row.court_id!=='1')) throw safeError('DEMO_IMPORT_HISTORICAL_BASELINE_INVALID');
  return JSON.stringify(graph);
}

export async function readDemoImportReadiness(db, target, plan) {
  const rollbackSentinel=Object.assign(new Error('DEMO_IMPORT_READINESS_ROLLBACK'),{code:'DEMO_IMPORT_READINESS_ROLLBACK'});
  let readiness;
  try {
    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const [identity] = await tx.$queryRawUnsafe(`SELECT current_database() AS database_name,current_user AS database_user,
        current_schema() AS schema_name,current_setting('TimeZone') AS timezone,host(inet_server_addr()) AS server_address,
        inet_server_port() AS server_port,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid`);
      assertRuntimeIdentity(identity, target);
      const migrations = await tx.$queryRawUnsafe('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
      assertDemoMigrationSet(migrations);
      const owner = await tx.user.findUnique({ where:{ id:3n }, select:{ role:true, status:true } });
      const ownerProfile = await tx.ownerProfile.findUnique({ where:{ user_id:3n }, select:{ user_id:true } });
      if (!owner || owner.role !== 'CUSTOMER' || owner.status !== 'ACTIVE' || !ownerProfile) throw safeError('DEMO_IMPORT_OWNER_NOT_ELIGIBLE');
      const inventory = await tx.facility.findMany({ select:{ id:true, name:true, address:true } });
      const currentNames = new Map(inventory.map(row => [normalize(row.name), String(row.id)]));
      const currentAddresses = new Map(inventory.map(row => [normalize(row.address), String(row.id)]));
      const collisions = plan.records.flatMap(row => {
        const facilityId=currentNames.get(normalize(row.facility.name)) ?? currentAddresses.get(normalize(row.facility.address));
        return facilityId ? [{ demo_id:row.source_key.toUpperCase(), facility_id:facilityId }] : [];
      });
      if (collisions.length) throw safeError('DEMO_IMPORT_INVENTORY_COLLISION');
      const baselineGraph = await protectedGraph(tx);
      readiness=Object.freeze({
        identity:Object.freeze({ database:'booking_v3_demo', oid:'17552', fingerprint:target.fingerprint }),
        owner_id:'3',
        inventory_count:inventory.length,
        collisions,
        protected_graph:baselineGraph,
        historical_baseline:'VERIFIED',
        unresolved_mutations:'NONE_BY_EXACT_GRAPH',
        database_writes:'NONE'
      });
      // Throwing from the managed callback makes Prisma issue ROLLBACK on the
      // same connection. Only this per-call object identity is handled below.
      throw rollbackSentinel;
    }, { isolationLevel:'RepeatableRead' });
  } catch(error) {
    if(error!==rollbackSentinel) throw error;
  }
  if(!readiness) throw safeError('DEMO_IMPORT_READINESS_RESULT_MISSING');
  return readiness;
}

export async function applyGuardedDemoImport(db, target, plan, readiness) {
  return db.$transaction(async tx => {
    // pg_advisory_xact_lock returns PostgreSQL void. Execute it without asking
    // Prisma to deserialize a result row (which can surface as P2010).
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${DEMO_IMPORT_LOCK_ID})`);
    const [identity] = await tx.$queryRawUnsafe(`SELECT current_database() AS database_name,current_user AS database_user,
      current_schema() AS schema_name,current_setting('TimeZone') AS timezone,host(inet_server_addr()) AS server_address,
      inet_server_port() AS server_port,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid`);
    assertRuntimeIdentity(identity, target);
    const migrations = await tx.$queryRawUnsafe('SELECT migration_name,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
    assertDemoMigrationSet(migrations);
    await tx.$queryRawUnsafe('SELECT id FROM users WHERE id=3 FOR UPDATE');
    const owner = await tx.user.findUnique({ where:{ id:3n }, select:{ role:true, status:true } });
    const ownerProfile = await tx.ownerProfile.findUnique({ where:{ user_id:3n }, select:{ user_id:true } });
    if (!owner || owner.status !== 'ACTIVE' || owner.role !== 'CUSTOMER' || !ownerProfile) throw safeError('DEMO_IMPORT_OWNER_NOT_ELIGIBLE');
    const inventory = await tx.facility.findMany({ select:{ id:true, name:true, address:true } });
    const currentNames = new Set(inventory.map(row=>normalize(row.name)));
    const currentAddresses = new Set(inventory.map(row=>normalize(row.address)));
    if (plan.records.some(row => currentNames.has(normalize(row.facility.name)) || currentAddresses.has(normalize(row.facility.address)))) throw safeError('DEMO_IMPORT_CONCURRENT_COLLISION');
    if (await protectedGraph(tx) !== readiness.protected_graph) throw safeError('DEMO_IMPORT_PROTECTED_GRAPH_CHANGED');
    const [clock] = await tx.$queryRawUnsafe('SELECT clock_timestamp() AS now');
    const created = [];
    for (const record of plan.records) {
      const core = record.facility;
      const facility = await tx.facility.create({ data:{ owner_id:3n, name:core.name, address:core.address, district:core.district,
        latitude:null, longitude:null, phone:core.phone, zalo_contact:core.zalo_contact, description:core.description,
        opening_time:timeValue(core.opening_time), closing_time:timeValue(core.closing_time), status:'DRAFT', created_at:clock.now }, select:{ id:true } });
      const courts = [];
      for (const court of record.courts) courts.push(await tx.court.create({ data:{ facility_id:facility.id, name:court.name, description:court.description, status:'ACTIVE', created_at:clock.now }, select:{ id:true } }));
      const priceRules = [];
      for (const rule of record.price_rules) priceRules.push(await tx.priceRule.create({ data:{ facility_id:facility.id, start_time:timeValue(rule.start_time), end_time:timeValue(rule.end_time), hourly_rate:rule.hourly_rate, created_at:clock.now }, select:{ id:true } }));
      const policy = await tx.cancellationPolicy.create({ data:{ facility_id:facility.id, cutoff_hours:record.cancellation_policy.cutoff_hours, created_at:clock.now }, select:{ id:true } });
      created.push({ demo_id:record.source_key.toUpperCase(), facility_id:String(facility.id), court_ids:courts.map(row=>String(row.id)), price_rule_ids:priceRules.map(row=>String(row.id)), cancellation_policy_id:String(policy.id) });
    }
    if (await protectedGraph(tx) !== readiness.protected_graph) throw safeError('DEMO_IMPORT_PROTECTED_GRAPH_MUTATED');
    return created;
  }, { isolationLevel:'Serializable', maxWait:20000, timeout:120000 });
}

export function classifyDemoImportRecovery(plan, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return Object.freeze({ classification:'NOT_APPLIED_VERIFIED' });
  const byDemo = new Map(rows.map(row => [String(row.demo_id).toUpperCase(), row]));
  const exact = plan.records.every(record => {
    const row = byDemo.get(record.source_key.toUpperCase());
    return row && row.owner_id === '3' && row.status === 'DRAFT' && row.name === record.facility.name
      && row.address === record.facility.address && row.district === record.facility.district
      && row.phone === record.facility.phone && row.zalo_contact === record.facility.zalo_contact
      && JSON.stringify(row.courts) === JSON.stringify(record.courts.map(court=>({name:court.name,status:'ACTIVE'})).sort((a,b)=>a.name.localeCompare(b.name,'vi')))
      && JSON.stringify(row.price_rules) === JSON.stringify(record.price_rules.map(rule=>({start_time:rule.start_time,end_time:rule.end_time,hourly_rate:String(rule.hourly_rate)})).sort((a,b)=>a.start_time.localeCompare(b.start_time)))
      && Number(row.cancellation_cutoff_hours) === record.cancellation_policy.cutoff_hours && Number(row.image_count) === 0;
  });
  if (exact && rows.length === plan.records.length) return Object.freeze({ classification:'APPLIED_VERIFIED', facilities:rows.length });
  return Object.freeze({ classification:'RESULT_UNKNOWN' });
}

export function classifyDemoPublicCutover(plan, rows) {
  if (!Array.isArray(rows) || rows.length !== plan.records.length) return Object.freeze({ classification:'PUBLIC_GRAPH_NOT_VERIFIED' });
  const draftShape=rows.map(row=>({...row,status:'DRAFT'}));
  const graph=classifyDemoImportRecovery(plan,draftShape);
  if(graph.classification!=='APPLIED_VERIFIED'||rows.some(row=>row.status!=='ACTIVE')) return Object.freeze({ classification:'PUBLIC_GRAPH_NOT_VERIFIED' });
  return Object.freeze({ classification:'PUBLIC_ACTIVE_VERIFIED', facilities:rows.length });
}

export function buildVerifiedCatalogCutover(plan, rows, recovery) {
  if (recovery.classification !== 'APPLIED_VERIFIED') throw safeError('DEMO_IMPORT_CUTOVER_REQUIRES_VERIFIED_GRAPH');
  return Object.freeze({
    version:1, dataset_sha256:plan.dataset_sha256, verified:true,
    // Import creates DRAFT records. Visibility remains false until a later
    // read-only verifier proves each exact Facility is public ACTIVE.
    records:Object.freeze(rows.map(row => Object.freeze({ demo_id:row.demo_id, facility_id:row.facility_id, public_active_verified:row.status==='ACTIVE' }))),
  });
}

export function summarizeVerifiedDemoGraph(rows) {
  return Object.freeze(rows.map(row => Object.freeze({
    demo_id:row.demo_id, facility_id:row.facility_id, owner_id:row.owner_id, status:row.status,
    court_count:row.courts.length, price_rule_count:row.price_rules.length,
    cancellation_policy_present:row.cancellation_cutoff_hours !== null, image_count:row.image_count,
  })));
}

export async function readExactDemoImportGraph(db, target, plan) {
  const rollbackSentinel=Object.assign(new Error('DEMO_IMPORT_RECONCILIATION_ROLLBACK'),{code:'DEMO_IMPORT_RECONCILIATION_ROLLBACK'});
  let rows;
  try {
    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const [identity] = await tx.$queryRawUnsafe(`SELECT current_database() AS database_name,current_user AS database_user,
        current_schema() AS schema_name,current_setting('TimeZone') AS timezone,host(inet_server_addr()) AS server_address,
        inet_server_port() AS server_port,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid`);
      assertRuntimeIdentity(identity, target);
      await protectedGraph(tx);
      const names = plan.records.map(row => row.facility.name), addresses = plan.records.map(row => row.facility.address);
      const facilities = await tx.facility.findMany({
        where:{ OR:[{ name:{ in:names } },{ address:{ in:addresses } }] },
        select:{ id:true, owner_id:true, status:true, name:true, address:true, district:true, phone:true, zalo_contact:true },
      });
      // Prisma can fan relation includes out as concurrent client.query() calls.
      // A transaction is pinned to one pg client, so load every relation in a
      // separate awaited bulk query and assemble the graph in memory.
      const facilityIds=facilities.map(facility=>facility.id);
      const courts=facilityIds.length?await tx.court.findMany({ where:{ facility_id:{ in:facilityIds } }, select:{ id:true, facility_id:true, name:true, status:true } }):[];
      const priceRules=facilityIds.length?await tx.priceRule.findMany({ where:{ facility_id:{ in:facilityIds } }, select:{ id:true, facility_id:true, start_time:true, end_time:true, hourly_rate:true } }):[];
      const cancellationPolicies=facilityIds.length?await tx.cancellationPolicy.findMany({ where:{ facility_id:{ in:facilityIds } }, select:{ id:true, facility_id:true, cutoff_hours:true } }):[];
      const images=facilityIds.length?await tx.facilityImage.findMany({ where:{ facility_id:{ in:facilityIds } }, select:{ id:true, facility_id:true } }):[];
      const byFacility=(values,id)=>values.filter(value=>String(value.facility_id)===String(id));
      const expectedByKey = new Map(plan.records.map(row => [keyOf(row.facility), row]));
      const expectedByName = new Map(plan.records.map(row => [normalize(row.facility.name), row]));
      const expectedByAddress = new Map(plan.records.map(row => [normalize(row.facility.address), row]));
      rows=facilities.flatMap(facility => {
        const expected=expectedByKey.get(keyOf(facility))??expectedByName.get(normalize(facility.name))??expectedByAddress.get(normalize(facility.address));
        if (!expected) return [];
        return [{ demo_id:expected.source_key.toUpperCase(), facility_id:String(facility.id), owner_id:String(facility.owner_id), status:facility.status,
          name:facility.name, address:facility.address, district:facility.district, phone:facility.phone, zalo_contact:facility.zalo_contact,
          courts:byFacility(courts,facility.id).map(court=>({name:court.name,status:court.status})).sort((a,b)=>a.name.localeCompare(b.name,'vi')),
          price_rules:byFacility(priceRules,facility.id).map(rule=>({start_time:hhmm(rule.start_time),end_time:hhmm(rule.end_time),hourly_rate:String(rule.hourly_rate)})).sort((a,b)=>a.start_time.localeCompare(b.start_time)),
          cancellation_cutoff_hours:byFacility(cancellationPolicies,facility.id)[0]?.cutoff_hours ?? null,
          image_count:byFacility(images,facility.id).length }];
      });
      throw rollbackSentinel;
    }, { isolationLevel:'RepeatableRead' });
  } catch(error) {
    if(error!==rollbackSentinel) throw error;
  }
  if(!rows) throw safeError('DEMO_IMPORT_RECONCILIATION_RESULT_MISSING');
  return rows;
}

export async function createDemoImportDatabase(env = process.env) {
  const target = demoTarget(env);
  const [{ PrismaClient }, { PrismaPg }] = await Promise.all([import('@prisma/client'), import('@prisma/adapter-pg')]);
  return { target, db:new PrismaClient({ adapter:new PrismaPg(demoPgConfig(env)), log:[] }) };
}
