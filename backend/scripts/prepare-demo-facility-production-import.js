import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_PROJECT_REF = 'bbjziuzimhvqqxzmsenq';
const EXPECTED_HOST = `db.${EXPECTED_PROJECT_REF}.supabase.co`;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const readJson = (path, expectedHash) => {
  const bytes = readFileSync(resolve(path));
  if (!/^[a-f0-9]{64}$/u.test(expectedHash || '') || sha256(bytes) !== expectedHash) fail('DEMO_IMPORT_HASH_MISMATCH');
  try { return JSON.parse(bytes); } catch { fail('DEMO_IMPORT_JSON_INVALID'); }
};

export function prepareDemoFacilityImport({ datasetPath, datasetSha256, assignmentsPath, assignmentsSha256,
  inventoryPath, inventorySha256, processedPath, processedSha256, outputPath, projectRef, host, database,
  ownerExternalKey, permissionAttestation, dryRun }) {
  if (dryRun !== true) fail('DEMO_IMPORT_DRY_RUN_REQUIRED');
  if (projectRef !== EXPECTED_PROJECT_REF || host !== EXPECTED_HOST || database !== 'postgres') fail('DEMO_IMPORT_TARGET_INVALID');
  if (!/^GRADUATION-DEMO-OWNER-[A-Z0-9_-]{4,80}$/u.test(ownerExternalKey || '')) fail('DEMO_IMPORT_OWNER_INVALID');
  const dataset = readJson(datasetPath, datasetSha256);
  const assignments = readJson(assignmentsPath, assignmentsSha256);
  const inventory = readJson(inventoryPath, inventorySha256);
  const processed = readJson(processedPath, processedSha256);
  const facilities = dataset.facilities || [];
  const courts = facilities.flatMap(facility => facility.courts || []);
  const images = assignments.records || [];
  const sourceAssets = inventory.records || [];
  const derivatives = processed.records || [];
  const facilityKeys = facilities.map(item => item.external_key);
  const courtKeys = courts.map(item => item.external_key);
  if (facilities.length !== 50 || courts.length !== 173 || images.length !== 100
    || sourceAssets.length !== 46 || derivatives.length !== 92
    || new Set(facilityKeys).size !== 50 || new Set(courtKeys).size !== 173
    || facilities.some(item => item.classification !== 'SYNTHETIC_GRADUATION_DEMO'
      || item.booking_eligibility !== 'PREVIEW_ONLY' || item.production_import_allowed !== false
      || item.contact?.phone !== null || item.contact?.zalo !== null || item.contact?.email !== null)
    || images.some(item => !facilityKeys.includes(item.facility_external_key)
      || !['COVER','GALLERY'].includes(item.role) || item.technical_status !== 'READY')
    || sourceAssets.some(item => item.decode_status !== 'PASS' || item.technical_safety !== 'PASS')
    || derivatives.some(item => item.technical_status !== 'READY' || !/^[a-f0-9]{64}$/u.test(item.sha256 || '')))
    fail('DEMO_IMPORT_DATASET_INVALID');
  const grouped = Map.groupBy(images, item => item.facility_external_key);
  if (facilityKeys.some(key => grouped.get(key)?.length !== 2
    || new Set(grouped.get(key).map(item => item.asset_key)).size !== 2)) fail('DEMO_IMPORT_ASSIGNMENT_INVALID');
  const derivativeKeys = new Set(derivatives.map(item => `${item.asset_key}:${item.role}`));
  if (images.some(item => !derivativeKeys.has(`${item.asset_key}:${item.role}`))) fail('DEMO_IMPORT_DERIVATIVE_MISSING');
  if (permissionAttestation !== 'USER_ATTESTED_PERMISSION') fail('DEMO_IMPORT_PERMISSION_ATTESTATION_REQUIRED');
  const plan = Object.freeze({
    version: 1, kind: 'DEMO_FACILITY_PRODUCTION_IMPORT_DRY_RUN', status: 'PREPARED_NO_DATABASE_ACCESS',
    target: { project_ref: projectRef, host, database }, owner_external_key: ownerExternalKey,
    hashes: { dataset_sha256: datasetSha256, assignments_sha256: assignmentsSha256,
      source_inventory_sha256: inventorySha256, processed_manifest_sha256: processedSha256 },
    counts: { facilities: 50, courts: 173, source_images: 46, processed_derivatives: 92, facility_image_assignments: 100 },
    required_migration_state: 'CURRENT_8_OF_8', batch_id: `demo-facilities-${datasetSha256.slice(0,12)}-${assignmentsSha256.slice(0,12)}`,
    permission_status: permissionAttestation,
    publication_gate: 'BLOCKED_UNTIL_SEPARATELY_APPROVED_CLOUDINARY_UPLOAD_AND_PERMISSION_SCOPE_CONFIRMATION',
    idempotency: { facility_key: 'facilities.external_key', image_asset_key: 'image_assets.external_key',
      facility_image_key: ['facility_id','sort_order'], strategy: 'UPSERT_BY_STABLE_EXTERNAL_KEYS', deletes: 'NONE' },
    transaction_plan: 'One bounded database transaction after identity, migration, dedicated owner and Cloudinary manifest verification; upsert owner mapping, image assets, Facilities, Courts, configuration and FacilityImages in dependency order; re-read exact counts and rollback on any mismatch.',
    rollback_plan: 'Before commit export the touched stable keys and pre-change rows to a separately approved encrypted artifact; on failure use transaction rollback; after commit recovery is a separately approved key-scoped compensating transaction and never an uncontrolled delete.',
    audit_plan: 'Record batch id, input hashes, target identity fingerprint, migration state, stable keys, inserted/updated counts and final relationship counts without credentials or personal data.',
    cloudinary_public_ids: 'REQUIRED_FROM_SEPARATELY_APPROVED_UPLOAD_MANIFEST',
    database_accessed: false, database_writes: 'NONE', generated_at: new Date().toISOString(),
  });
  writeFileSync(resolve(outputPath), `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx' });
  return plan;
}

function args(argv) {
  const result = {};
  for (let index=0; index<argv.length; index+=1) {
    const key=argv[index];
    if (key==='--dry-run') result.dryRun=true;
    else if (key.startsWith('--')) result[key.slice(2).replaceAll('-','_')]=argv[++index];
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const value=args(process.argv.slice(2));
    prepareDemoFacilityImport({ datasetPath:value.dataset, datasetSha256:value.dataset_sha256,
      assignmentsPath:value.assignments, assignmentsSha256:value.assignments_sha256, outputPath:value.output,
      inventoryPath:value.inventory, inventorySha256:value.inventory_sha256,
      processedPath:value.processed, processedSha256:value.processed_sha256,
      projectRef:value.project_ref, host:value.host, database:value.database, ownerExternalKey:value.owner_external_key,
      permissionAttestation:value.permission_attestation, dryRun:value.dryRun });
    console.log('DEMO FACILITY IMPORT DRY RUN: PREPARED');
    console.log('DATABASE ACCESSED: NO'); console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('DEMO FACILITY IMPORT DRY RUN: BLOCKED');
    console.error(`SAFE ERROR: ${String(error?.code || 'DEMO_IMPORT_FAILED').replace(/[^A-Z0-9_]/gu,'_')}`);
    console.error('DATABASE ACCESSED: NO'); console.error('DATABASE WRITES: NONE'); process.exitCode=1;
  }
}
