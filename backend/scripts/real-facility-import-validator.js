import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { supportedDistricts } from '../src/modules/facilities/districts.js';

const MODES = new Set(['REFERENCE_ONLY', 'OWNER_AUTHORIZED', 'DEMO_CATALOG']);
const SIMULATION_LABEL = 'Dữ liệu mô phỏng phục vụ đồ án';
const LICENSES = new Set(['OWNED', 'WRITTEN_PERMISSION', 'CC_BY', 'CC_BY_SA', 'PUBLIC_DOMAIN']);
const TIME = /^(?:[01]\d|2[0-3]):(?:00|30)$/;
const PHONE = /^\+?[0-9 ().-]+$/;

const normalize = value => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('vi');
function allowOnly(errors, value, allowed, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  for (const key of Object.keys(value)) if (!allowed.includes(key)) errors.push({ code: 'UNKNOWN_FIELD', path: `${path}.${key}` });
}

function text(errors, value, path, { min = 1, max, optional = false } = {}) {
  if (optional && (value === null || value === undefined || value === '')) return null;
  if (typeof value !== 'string') { errors.push({ code: 'INVALID_TEXT', path }); return null; }
  const clean = value.trim().normalize('NFC');
  const length = [...clean].length;
  if (length < min || length > max) errors.push({ code: 'INVALID_TEXT_LENGTH', path });
  return clean;
}

function validateCore(record, index, errors) {
  const path = `facilities[${index}].facility`, facility = record?.facility;
  if (!facility || typeof facility !== 'object' || Array.isArray(facility)) { errors.push({ code: 'FACILITY_REQUIRED', path }); return; }
  allowOnly(errors, facility, ['name', 'address', 'district', 'latitude', 'longitude', 'phone', 'description', 'opening_time', 'closing_time'], path);
  text(errors, facility.name, `${path}.name`, { max: 200 });
  text(errors, facility.address, `${path}.address`, { max: 500 });
  const district = text(errors, facility.district, `${path}.district`, { max: 100 });
  if (district && !supportedDistricts.includes(district)) errors.push({ code: 'INVALID_DISTRICT', path: `${path}.district` });
  const phone = text(errors, facility.phone, `${path}.phone`, { max: 30 });
  if (phone && (!PHONE.test(phone) || !/[0-9]/.test(phone))) errors.push({ code: 'INVALID_PHONE', path: `${path}.phone` });
  text(errors, facility.description, `${path}.description`, { max: 2000, optional: true });
  for (const key of ['opening_time', 'closing_time']) if (typeof facility[key] !== 'string' || !TIME.test(facility[key])) errors.push({ code: 'INVALID_TIME', path: `${path}.${key}` });
  if (TIME.test(facility.opening_time ?? '') && TIME.test(facility.closing_time ?? '') && facility.closing_time <= facility.opening_time) errors.push({ code: 'INVALID_OPERATING_HOURS', path });
  for (const [key, min, max] of [['latitude', -90, 90], ['longitude', -180, 180]]) {
    const value = facility[key];
    if (value !== null && value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)) errors.push({ code: 'INVALID_COORDINATE', path: `${path}.${key}` });
  }
}

function validateSources(record, index, errors) {
  const path = `facilities[${index}].provenance`, provenance = record?.provenance;
  if (!provenance || typeof provenance !== 'object' || !Array.isArray(provenance.sources) || provenance.sources.length === 0) { errors.push({ code: 'VERIFICATION_SOURCE_REQUIRED', path }); return; }
  allowOnly(errors, provenance, ['sources', 'verified_fields'], path);
  provenance.sources.forEach((source, sourceIndex) => {
    const sourcePath = `${path}.sources[${sourceIndex}]`;
    allowOnly(errors, source, ['title', 'url', 'accessed_at'], sourcePath);
    text(errors, source?.title, `${sourcePath}.title`, { max: 300 });
    const url = text(errors, source?.url, `${sourcePath}.url`, { max: 2048 });
    try { if (url) new URL(url); } catch { errors.push({ code: 'INVALID_SOURCE_URL', path: `${sourcePath}.url` }); }
    if (typeof source?.accessed_at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(source.accessed_at)) errors.push({ code: 'INVALID_SOURCE_DATE', path: `${sourcePath}.accessed_at` });
  });
  const fields = provenance.verified_fields;
  const simulated = record?.simulation?.fields;
  if (!Array.isArray(fields)) errors.push({ code: 'VERIFIED_FIELDS_REQUIRED', path: `${path}.verified_fields` });
  for (const required of ['name', 'address', 'district', 'phone']) if (!fields?.includes(required)) errors.push({ code: 'FIELD_NOT_VERIFIED', path: `${path}.verified_fields`, field: required });
  for (const operational of ['opening_time', 'closing_time']) if (!fields?.includes(operational) && !simulated?.includes(operational)) errors.push({ code: 'FIELD_NEITHER_VERIFIED_NOR_SIMULATED', path, field: operational });
  const hasSimulation = Array.isArray(simulated) && simulated.length > 0;
  if (hasSimulation && record?.simulation?.label !== SIMULATION_LABEL) errors.push({ code: 'SIMULATION_LABEL_REQUIRED', path: `facilities[${index}].simulation.label` });
}

function validateCourtsAndPrices(record, index, errors) {
  const courts = record.courts ?? [], prices = record.price_rules ?? [];
  if (!Array.isArray(courts)) errors.push({ code: 'INVALID_COURTS', path: `facilities[${index}].courts` });
  else {
    const seen = new Set();
    courts.forEach((court, courtIndex) => {
      const path = `facilities[${index}].courts[${courtIndex}]`, name = text(errors, court?.name, `${path}.name`, { max: 100 });
      allowOnly(errors, court, ['name', 'description'], path);
      text(errors, court?.description, `${path}.description`, { max: 2000, optional: true });
      const key = normalize(name);
      if (key && seen.has(key)) errors.push({ code: 'DUPLICATE_COURT_NAME', path: `${path}.name` });
      seen.add(key);
    });
  }
  if (!Array.isArray(prices) || prices.length > 48) errors.push({ code: 'INVALID_PRICE_RULES', path: `facilities[${index}].price_rules` });
  else {
    prices.forEach((rule, ruleIndex) => {
      const path = `facilities[${index}].price_rules[${ruleIndex}]`;
      allowOnly(errors, rule, ['start_time', 'end_time', 'hourly_rate'], path);
      if (!TIME.test(rule?.start_time ?? '') || !TIME.test(rule?.end_time ?? '') || rule.end_time <= rule.start_time) errors.push({ code: 'INVALID_PRICE_WINDOW', path });
      if (TIME.test(rule?.start_time ?? '') && TIME.test(rule?.end_time ?? '') && TIME.test(record?.facility?.opening_time ?? '') && TIME.test(record?.facility?.closing_time ?? '') && (rule.start_time < record.facility.opening_time || rule.end_time > record.facility.closing_time)) errors.push({ code: 'PRICE_OUTSIDE_OPERATING_HOURS', path });
      if (!Number.isSafeInteger(rule?.hourly_rate) || rule.hourly_rate <= 0 || rule.hourly_rate > 999_999_999_999) errors.push({ code: 'INVALID_HOURLY_RATE', path: `${path}.hourly_rate` });
    });
    const sorted = prices.map((rule, i) => ({ ...rule, i })).sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));
    for (let i = 1; i < sorted.length; i++) if (sorted[i].start_time < sorted[i - 1].end_time) errors.push({ code: 'OVERLAPPING_PRICE_RULES', path: `facilities[${index}].price_rules[${sorted[i].i}]` });
  }
}

function validateImages(record, index, errors) {
  const images = record.images ?? [];
  if (!Array.isArray(images) || images.length > 10) { errors.push({ code: 'INVALID_IMAGES', path: `facilities[${index}].images` }); return; }
  images.forEach((image, imageIndex) => {
    const path = `facilities[${index}].images[${imageIndex}]`;
    allowOnly(errors, image, ['local_file', 'license', 'rights_evidence', 'attribution'], path);
    text(errors, image?.local_file, `${path}.local_file`, { max: 1024 });
    if (!LICENSES.has(image?.license)) errors.push({ code: 'IMAGE_LICENSE_NOT_APPROVED', path: `${path}.license` });
    text(errors, image?.rights_evidence, `${path}.rights_evidence`, { max: 1024 });
    text(errors, image?.attribution, `${path}.attribution`, { max: 500, optional: image?.license === 'OWNED' || image?.license === 'WRITTEN_PERMISSION' });
  });
}

export function validateRealFacilityBundle(bundle, inventory = []) {
  const errors = [], warnings = [];
  if (!bundle || typeof bundle !== 'object' || bundle.version !== 1 || !Array.isArray(bundle.facilities)) return { valid: false, errors: [{ code: 'INVALID_BUNDLE', path: '$' }], warnings, plan: [] };
  allowOnly(errors, bundle, ['version', 'facilities'], '$');
  const incoming = new Map(), sourceKeys = new Set(), current = new Map(inventory.map(row => [`${normalize(row.name)}|${normalize(row.address)}`, row])), plan = [];
  bundle.facilities.forEach((record, index) => {
    const base = `facilities[${index}]`, sourceKey = text(errors, record?.source_key, `${base}.source_key`, { max: 120 });
    allowOnly(errors, record, ['source_key', 'mode', 'existing_owner_user_id', 'facility', 'provenance', 'simulation', 'courts', 'price_rules', 'amenity_names', 'images'], base);
    allowOnly(errors, record?.simulation, ['label', 'fields'], `${base}.simulation`);
    if (sourceKey && sourceKeys.has(sourceKey)) errors.push({ code: 'DUPLICATE_SOURCE_KEY', path: `${base}.source_key` });
    if (sourceKey) sourceKeys.add(sourceKey);
    if (!MODES.has(record?.mode)) errors.push({ code: 'INVALID_MODE', path: `${base}.mode` });
    validateCore(record, index, errors); validateSources(record, index, errors); validateCourtsAndPrices(record, index, errors); validateImages(record, index, errors);
    if (['OWNER_AUTHORIZED', 'DEMO_CATALOG'].includes(record?.mode) && !record?.existing_owner_user_id) errors.push({ code: 'EXISTING_OWNER_REQUIRED', path: `${base}.existing_owner_user_id` });
    if (record?.existing_owner_user_id !== null && record?.existing_owner_user_id !== undefined && (typeof record.existing_owner_user_id !== 'string' || !/^[1-9]\d*$/.test(record.existing_owner_user_id))) errors.push({ code: 'INVALID_OWNER_ID', path: `${base}.existing_owner_user_id` });
    if (!Array.isArray(record?.amenity_names) || record.amenity_names.some(name => typeof name !== 'string' || !name.trim())) errors.push({ code: 'INVALID_AMENITY_NAMES', path: `${base}.amenity_names` });
    if (record?.mode === 'DEMO_CATALOG' && record?.simulation?.label !== SIMULATION_LABEL) errors.push({ code: 'SIMULATION_LABEL_REQUIRED', path: `${base}.simulation.label` });
    if (record?.mode === 'REFERENCE_ONLY') warnings.push({ code: 'REFERENCE_ONLY_NOT_IMPORTABLE_WITH_CURRENT_SCHEMA', path: base });
    const key = `${normalize(record?.facility?.name)}|${normalize(record?.facility?.address)}`;
    if (incoming.has(key)) errors.push({ code: 'DUPLICATE_IN_IMPORT', path: base, conflicts_with: incoming.get(key) }); else incoming.set(key, sourceKey || base);
    const existing = current.get(key);
    plan.push({ source_key: sourceKey, action: existing ? 'CONFLICT_REVIEW' : record?.mode === 'REFERENCE_ONLY' ? 'HOLD_REFERENCE_ONLY' : 'CREATE_NEW_DRAFT', existing_facility_id: existing?.id ?? null, rollback: existing ? 'NONE' : 'DELETE_NEW_GRAPH_ONLY_IF_NO_HISTORY' });
  });
  return { valid: errors.length === 0, errors, warnings, plan };
}

async function main(argv = process.argv.slice(2)) {
  const inputIndex = argv.indexOf('--input'), inventoryIndex = argv.indexOf('--inventory');
  if (inputIndex < 0 || !argv[inputIndex + 1]) throw new Error('USAGE');
  const bundle = JSON.parse(await readFile(argv[inputIndex + 1], 'utf8'));
  const rawInventory = inventoryIndex >= 0 ? JSON.parse(await readFile(argv[inventoryIndex + 1], 'utf8')) : [];
  const result = validateRealFacilityBundle(bundle, Array.isArray(rawInventory) ? rawInventory : rawInventory.facilities ?? []);
  console.log(JSON.stringify({ mode: 'DRY_RUN_NO_DATABASE_WRITES', ...result }, null, 2));
  if (!result.valid) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(() => { console.error('REAL_FACILITY_DRY_RUN_FAILED'); process.exitCode = 1; });
