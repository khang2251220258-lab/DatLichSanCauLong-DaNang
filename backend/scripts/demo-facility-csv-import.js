import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { supportedDistricts } from '../src/modules/facilities/districts.js';
import { mapDaNangDistrict } from './demo-facility-district-mapping.js';

export const DEMO_CSV_MODE = 'DRY_RUN_NO_DATABASE_WRITES';
export const EXPECTED_DEMO_ROWS = 50;
export const DEMO_IMPORT_TARGET = Object.freeze({ database:'booking_v3_demo', oid:'17552', fingerprint:'692edee3a38679452446790d' });
const EXPECTED_COLUMNS = Object.freeze([
  'demo_id','name','province','address','owner_alias','owner_user_id','phone','zalo','contact_display',
  'court_count_demo','open_time_demo','close_time_demo','hourly_price_vnd_demo','deposit_pct_demo',
  'cancellation_hours_demo','flow_variant','image_url_illustration','image_source_page','image_author',
  'image_license','image_license_url','image_is_this_facility','image_caption','real_facility_image_reference',
  'venue_image_rights','address_source','address_review_status','is_demo','approved_for_prod_import','safety_note',
  'venue_photo_search_url','exact_venue_image_url',
]);
const OPTIONAL_ENRICHMENT_COLUMNS = new Set(['district', 'approved_for_demo_import']);
const TIME = /^(?:[01]\d|2[0-3]):(?:00|30)$/;
const DEMO_ID = /^DEMO-FAC-\d{3}$/;
const SAFE_LICENSES = new Set(['CC BY-SA 4.0', 'CC0 1.0']);
const normalize = value => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('vi');
const DEMO_CONTACT = /^\+?[0-9]{8,15}$/;

export function controlledDemoContact(env = {}) {
  const phone = String(env.BOOKING_V3_DEMO_CATALOG_PHONE || '').trim();
  const zalo = String(env.BOOKING_V3_DEMO_CATALOG_ZALO || '').trim();
  if (!phone && !zalo) return Object.freeze({ configured:false, phone:null, zalo_contact:null, safe_summary:'NOT_CONFIGURED' });
  // DIRECT_OWNER_CONTACT create rejects either missing contact. The catalog
  // importer must therefore be stricter than the nullable persistence column:
  // both values are required before a row can be called booking-ready.
  if (!DEMO_CONTACT.test(phone) || !DEMO_CONTACT.test(zalo)) throw new Error('DEMO_CATALOG_CONTACT_INVALID');
  if (env.BOOKING_V3_DEMO_CATALOG_CONTACT_CONFIRMATION !== 'I_CONTROL_THIS_DEMO_CONTACT') {
    throw new Error('DEMO_CATALOG_CONTACT_APPROVAL_REQUIRED');
  }
  return Object.freeze({ configured:true, phone, zalo_contact:zalo || null, safe_summary:'USER_CONTROLLED_APPROVED' });
}

export function parseCsv(raw) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const text = String(raw ?? '').replace(/^\uFEFF/, '');
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') {
      if (field) throw new Error('DEMO_CSV_QUOTE_INVALID');
      quoted = true;
    } else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += char;
  }
  if (quoted) throw new Error('DEMO_CSV_QUOTE_UNCLOSED');
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  while (rows.length && rows.at(-1).every(value => value === '')) rows.pop();
  if (rows.length < 2) throw new Error('DEMO_CSV_EMPTY');
  const headers = rows[0].map(value => value.trim());
  if (new Set(headers).size !== headers.length) throw new Error('DEMO_CSV_DUPLICATE_HEADER');
  return { headers, records: rows.slice(1).map((values, index) => {
    if (values.length !== headers.length) throw new Error(`DEMO_CSV_COLUMN_COUNT_INVALID_ROW_${index + 2}`);
    return Object.fromEntries(headers.map((header, column) => [header, values[column]]));
  }) };
}

function urlError(errors, value, path, { host, prefix } = {}) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || (host && parsed.hostname !== host) || (prefix && !parsed.pathname.startsWith(prefix))) errors.push({ code:'UNTRUSTED_URL_SHAPE', path });
  } catch { errors.push({ code:'INVALID_URL', path }); }
}

export function validateDemoFacilityCsv(raw, options = {}) {
  const errors = [], warnings = [], blockers = [];
  let parsed;
  try { parsed = parseCsv(raw); } catch (error) {
    return { mode:DEMO_CSV_MODE, csv_valid:false, import_ready:false, row_count:0, importable_count:0, errors:[{ code:error.message }], warnings, blockers, database_connected:false, database_writes:'NONE' };
  }
  const missingColumns = EXPECTED_COLUMNS.filter(column => !parsed.headers.includes(column));
  const unknownColumns = parsed.headers.filter(column => !EXPECTED_COLUMNS.includes(column) && !OPTIONAL_ENRICHMENT_COLUMNS.has(column));
  if (missingColumns.length || unknownColumns.length) errors.push({ code:'DEMO_CSV_HEADERS_INVALID', missing:missingColumns, unknown:unknownColumns });
  if (parsed.records.length !== EXPECTED_DEMO_ROWS) errors.push({ code:'DEMO_CSV_ROW_COUNT_INVALID', expected:EXPECTED_DEMO_ROWS, actual:parsed.records.length });
  const ids = new Map(), names = new Map(), addresses = new Map(), imageSources = new Map();
  const ownerUserId = String(options.ownerUserId || '').trim();
  const contact = options.contact || Object.freeze({ configured:false, phone:null, zalo_contact:null, safe_summary:'NOT_CONFIGURED' });
  if (ownerUserId && ownerUserId !== '3') errors.push({ code:'DEMO_OWNER_MAPPING_INVALID' });
  if (contact.configured && (!DEMO_CONTACT.test(contact.phone || '') || (contact.zalo_contact && !DEMO_CONTACT.test(contact.zalo_contact)))) {
    errors.push({ code:'DEMO_CATALOG_CONTACT_INVALID' });
  }
  let courtTotal = 0, oldAdministrativeAddressCount = 0, mappedDistrictCount = 0;
  const mapped = parsed.records.map((record, index) => {
    const path = `rows[${index + 2}]`, idKey = normalize(record.demo_id), nameKey = normalize(record.name), addressKey = normalize(record.address).replace(/[\s.,;:()\-–—/]+/g, ' ');
    for (const [map, key, code] of [[ids,idKey,'DUPLICATE_DEMO_ID'],[names,nameKey,'DUPLICATE_NAME'],[addresses,addressKey,'DUPLICATE_ADDRESS']]) {
      if (map.has(key)) errors.push({ code, path, conflicts_with:map.get(key) }); else map.set(key, record.demo_id);
    }
    if (!DEMO_ID.test(record.demo_id)) errors.push({ code:'DEMO_ID_INVALID', path:`${path}.demo_id` });
    if (!record.name.trim() || !record.address.trim()) errors.push({ code:'CORE_TEXT_MISSING', path });
    if (record.province !== 'Đà Nẵng' || !normalize(record.address).includes(normalize('Đà Nẵng'))) errors.push({ code:'ADDRESS_OUTSIDE_DA_NANG', path:`${path}.address` });
    if (/\bquận\b/iu.test(record.address)) oldAdministrativeAddressCount++;
    if (!/^Quản lý mô phỏng \d{2}$/u.test(record.owner_alias)) errors.push({ code:'OWNER_ALIAS_NOT_SYNTHETIC', path:`${path}.owner_alias` });
    if (record.owner_user_id || record.phone || record.zalo) errors.push({ code:'PERSONAL_CONTACT_PRESENT', path });
    if (!/không có số thật/iu.test(record.contact_display)) errors.push({ code:'CONTACT_DEMO_WARNING_MISSING', path:`${path}.contact_display` });
    const courtCount = Number(record.court_count_demo), price = Number(record.hourly_price_vnd_demo), cancellation = Number(record.cancellation_hours_demo);
    if (!Number.isInteger(courtCount) || courtCount < 1 || courtCount > 20) errors.push({ code:'COURT_COUNT_INVALID', path:`${path}.court_count_demo` }); else courtTotal += courtCount;
    if (!TIME.test(record.open_time_demo) || !TIME.test(record.close_time_demo) || record.close_time_demo <= record.open_time_demo) errors.push({ code:'OPERATING_HOURS_INVALID', path });
    if (!Number.isSafeInteger(price) || price <= 0) errors.push({ code:'PRICE_INVALID', path:`${path}.hourly_price_vnd_demo` });
    if (record.deposit_pct_demo !== '30' || !Number.isInteger(cancellation) || cancellation < 0 || cancellation > 168 || record.flow_variant !== 'DIRECT_OWNER_CONTACT') errors.push({ code:'BOOKING_CONFIG_INVALID', path });
    if (record.is_demo !== 'True' || record.approved_for_prod_import !== 'False' || !/DỮ LIỆU MÔ PHỎNG/u.test(record.safety_note)) errors.push({ code:'DEMO_SAFETY_FLAGS_INVALID', path });
    if (record.image_is_this_facility !== 'False' || record.exact_venue_image_url || !/không phải ảnh của cơ sở/iu.test(record.image_caption)) errors.push({ code:'IMAGE_MISREPRESENTATION_RISK', path });
    if (!SAFE_LICENSES.has(record.image_license)) errors.push({ code:'IMAGE_LICENSE_DECLARATION_INVALID', path:`${path}.image_license` });
    urlError(errors, record.image_url_illustration, `${path}.image_url_illustration`, { host:'upload.wikimedia.org' });
    urlError(errors, record.image_source_page, `${path}.image_source_page`, { host:'commons.wikimedia.org', prefix:'/wiki/File:' });
    urlError(errors, record.image_license_url, `${path}.image_license_url`, { host:'creativecommons.org' });
    urlError(errors, record.address_source, `${path}.address_source`);
    if (!/CHƯA XÁC MINH/u.test(record.venue_image_rights) || !/CHƯA định vị\/kiểm chứng trực tiếp/u.test(record.address_review_status)) errors.push({ code:'PROVENANCE_WARNING_MISSING', path });
    imageSources.set(record.image_source_page, (imageSources.get(record.image_source_page) ?? 0) + 1);
    const districtEvidence = parsed.headers.includes('district') && record.district.trim()
      ? { status:'EXPLICIT_ENRICHMENT', district:record.district.trim().normalize('NFC'), basis:'CSV_DISTRICT_COLUMN' }
      : mapDaNangDistrict(record.address);
    const district = districtEvidence.district;
    if (district && supportedDistricts.includes(district)) mappedDistrictCount++;
    const rowBlockers = [];
    if (!district || !supportedDistricts.includes(district)) rowBlockers.push('DISTRICT_NOT_VERIFIED');
    if (!ownerUserId) rowBlockers.push('OWNER_USER_ID_REQUIRED');
    if (!contact.configured) rowBlockers.push('FACILITY_PHONE_REQUIRED_BY_SCHEMA');
    if (!contact.configured) rowBlockers.push('DIRECT_CONTACT_REQUIRED');
    if (record.approved_for_demo_import !== 'True') rowBlockers.push('DEMO_IMPORT_APPROVAL_REQUIRED');
    if (rowBlockers.length) blockers.push({ demo_id:record.demo_id, blockers:rowBlockers });
    return {
      source_key:idKey, existing_owner_user_id:ownerUserId || null, district_evidence:districtEvidence,
      facility:{ name:record.name.trim().normalize('NFC'), address:record.address.trim().normalize('NFC'), district, latitude:null, longitude:null, phone:contact.phone, zalo_contact:contact.zalo_contact, description:record.safety_note.trim().normalize('NFC'), opening_time:record.open_time_demo, closing_time:record.close_time_demo },
      courts:Array.from({ length:Number.isInteger(courtCount) ? courtCount : 0 }, (_, courtIndex) => ({ name:`Sân demo ${courtIndex + 1}`, description:'Cấu hình mô phỏng; không đại diện vận hành thực tế.' })),
      price_rules:[{ start_time:record.open_time_demo, end_time:record.close_time_demo, hourly_rate:price }],
      cancellation_policy:{ cutoff_hours:cancellation },
      image_reference:{ url:record.image_url_illustration, source_page:record.image_source_page, author:record.image_author, declared_license:record.image_license, license_url:record.image_license_url, is_exact_venue:false, import_to_facility_images:false },
    };
  });
  if (oldAdministrativeAddressCount) warnings.push({ code:'LEGACY_ADMINISTRATIVE_TERMS_REQUIRE_REVIEW', count:oldAdministrativeAddressCount });
  warnings.push({ code:'IMAGE_LICENSES_REQUIRE_PINNED_MANIFEST_BEFORE_UPLOAD', unique_sources:imageSources.size });
  warnings.push({ code:'REMOTE_IMAGES_NOT_MAPPED_TO_FACILITY_IMAGE', reason:'FacilityImage requires an uploaded private runtime public_id and import authorization' });
  return {
    mode:DEMO_CSV_MODE, csv_valid:errors.length === 0, import_ready:errors.length === 0 && blockers.length === 0,
    row_count:parsed.records.length, importable_count:blockers.length ? parsed.records.length - blockers.length : parsed.records.length,
    dataset_sha256:createHash('sha256').update(raw).digest('hex'),
    demo_approval:{ approved_for_demo_import:false, production_import_forbidden:true, target:DEMO_IMPORT_TARGET, owner_candidate_user_id:'3', owner_mapping_status:ownerUserId === '3' ? 'CONFIGURED_REQUIRES_GUARDED_READ_ONLY_VERIFICATION_AND_USER_APPROVAL' : 'REQUIRES_GUARDED_READ_ONLY_VERIFICATION_AND_USER_APPROVAL', contact_status:contact.safe_summary, exact_counts_required:true },
    district_mapping:{ verified_online_admin_mapping:mappedDistrictCount, unresolved:parsed.records.length - mappedDistrictCount, unresolved_demo_ids:mapped.filter(row => !row.facility.district).map(row => row.source_key.toUpperCase()) },
    totals:{ facilities:parsed.records.length, courts:courtTotal, price_rules:parsed.records.length, cancellation_policies:parsed.records.length, remote_image_references:parsed.records.length, unique_image_sources:imageSources.size },
    duplicate_summary:{ demo_ids:parsed.records.length - ids.size, names:parsed.records.length - names.size, addresses:parsed.records.length - addresses.size },
    personal_contact_summary:{ owner_aliases_synthetic:parsed.records.filter(row => /^Quản lý mô phỏng \d{2}$/u.test(row.owner_alias)).length, owner_user_ids_present:parsed.records.filter(row => row.owner_user_id).length, phones_present:parsed.records.filter(row => row.phone).length, zalo_present:parsed.records.filter(row => row.zalo).length },
    exact_write_plan:{ status:'BLOCKED_NOT_AUTHORIZED', create_only:true, facilities:parsed.records.length, courts:courtTotal, price_rules:parsed.records.length, cancellation_policies:parsed.records.length, facility_images:0,
      deterministic_idempotency_keys:mapped.map(row => `${createHash('sha256').update(`${createHash('sha256').update(raw).digest('hex')}:${row.source_key}`).digest('hex').slice(0,24)}:${row.source_key}`),
      protected_existing_ids:{ users:['3'], facilities:['1'], courts:['1'], bookings:['1'], booking_slots:['1','2'] }, inventory_reconciliation_required:true, post_verification_required:true, rollback:'delete exact batch-created graph only when no booking/history dependency exists' },
    errors, warnings, blockers, mapped_records:mapped, database_connected:false, database_writes:'NONE',
    idempotency:'dataset SHA-256 + source_key + normalized name/address; exact target inventory and protected-ID preservation must pass before any separately approved apply',
  };
}

export function publicReport(result) {
  const { mapped_records, ...safe } = result;
  return safe;
}

async function main(argv = process.argv.slice(2)) {
  const inputIndex = argv.indexOf('--input');
  if (inputIndex < 0 || !argv[inputIndex + 1] || argv.some((arg, index) => index !== inputIndex && index !== inputIndex + 1)) throw new Error('USAGE_DEMO_CSV_DRY_RUN_INPUT_REQUIRED');
  const result = validateDemoFacilityCsv(await readFile(argv[inputIndex + 1], 'utf8'));
  console.log(JSON.stringify(publicReport(result), null, 2));
  if (!result.csv_valid || !result.import_ready) process.exitCode = 2;
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => { console.error(String(error?.message ?? 'DEMO_CSV_DRY_RUN_FAILED').replace(/[^A-Z0-9_]/gi, '_')); process.exitCode = 1; });
