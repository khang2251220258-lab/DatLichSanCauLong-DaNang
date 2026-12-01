export const DEMO_CATALOG_DATASET_SHA256 = '2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08';
export const SELECTIVE_CUTOVER_VERSION = 2;
export const SELECTIVE_CUTOVER_MODE = 'GUARDED_READ_ONLY_AND_PUBLIC_API';

export function demoCutoverForEnvironment(cutover, env) {
  return env.DEV && env.VITE_PHASE12_LOCAL_UAT === '1' ? null : cutover;
}

export function verifiedCutoverMappings(cutover) {
  if (!cutover || cutover.version !== SELECTIVE_CUTOVER_VERSION || cutover.verified !== true
    || cutover.verification_mode !== SELECTIVE_CUTOVER_MODE
    || cutover.dataset_sha256 !== DEMO_CATALOG_DATASET_SHA256
    || typeof cutover.import_approval_id !== 'string' || !cutover.import_approval_id
    || !Number.isFinite(Date.parse(cutover.verified_at)) || !Array.isArray(cutover.records)) return new Map();
  const mappings = new Map(), facilityIds = new Set();
  for (const row of cutover.records) {
    if (!row || !/^DEMO-FAC-\d{3}$/.test(String(row.demo_id)) || !/^[1-9]\d*$/.test(String(row.facility_id))
      || row.database_status !== 'ACTIVE' || row.public_active_verified !== true
      || row.public_list_verified !== true || row.public_detail_verified !== true
      || mappings.has(row.demo_id) || facilityIds.has(String(row.facility_id))) return new Map();
    mappings.set(row.demo_id, String(row.facility_id));
    facilityIds.add(String(row.facility_id));
  }
  return mappings;
}

export function verifiedCutoverIds(cutover) {
  return new Set(verifiedCutoverMappings(cutover).keys());
}

export function cutoverMappingForDemoId(cutover, demoId) {
  return verifiedCutoverMappings(cutover).get(demoId) || null;
}

export function catalogBeforePublicCutover(catalog, cutover) {
  const hidden = verifiedCutoverIds(cutover);
  return catalog.filter(row => !hidden.has(row.id));
}
