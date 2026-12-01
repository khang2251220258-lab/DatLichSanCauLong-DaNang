import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { controlledDemoContact, parseCsv, validateDemoFacilityCsv } from '../scripts/demo-facility-csv-import.js';

const input = fileURLToPath(new URL('../../data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv', import.meta.url));
const raw = await readFile(input, 'utf8');
const imageManifest = JSON.parse(await readFile(fileURLToPath(new URL('../../docs/data-import/demo-facility-images.manifest.json', import.meta.url)), 'utf8'));
const plan = JSON.parse(await readFile(fileURLToPath(new URL('../../docs/data-import/demo-facilities-50.plan.json', import.meta.url)), 'utf8'));

test('parses the supplied CSV with exact 50 rows and quoted fields', () => {
  const parsed = parseCsv(raw);
  assert.equal(parsed.records.length, 50);
  assert.equal(parsed.records[0].demo_id, 'DEMO-FAC-001');
  assert.match(parsed.records[0].address, /Đà Nẵng/u);
});

test('validates catalog safety but blocks every row from import until schema prerequisites are explicit', () => {
  const result = validateDemoFacilityCsv(raw);
  assert.equal(result.csv_valid, true);
  assert.equal(result.import_ready, false);
  assert.equal(result.row_count, 50);
  assert.equal(result.importable_count, 0);
  assert.deepEqual(result.duplicate_summary, { demo_ids:0, names:0, addresses:0 });
  assert.deepEqual(result.personal_contact_summary, { owner_aliases_synthetic:50, owner_user_ids_present:0, phones_present:0, zalo_present:0 });
  assert.deepEqual(result.totals, { facilities:50, courts:173, price_rules:50, cancellation_policies:50, remote_image_references:50, unique_image_sources:4 });
  assert.deepEqual(result.district_mapping, { verified_online_admin_mapping:43, unresolved:7, unresolved_demo_ids:['DEMO-FAC-006','DEMO-FAC-019','DEMO-FAC-020','DEMO-FAC-036','DEMO-FAC-044','DEMO-FAC-046','DEMO-FAC-048'] });
  for (const row of result.blockers) for (const code of ['OWNER_USER_ID_REQUIRED','FACILITY_PHONE_REQUIRED_BY_SCHEMA','DIRECT_CONTACT_REQUIRED','DEMO_IMPORT_APPROVAL_REQUIRED']) assert.ok(row.blockers.includes(code), `${row.demo_id}:${code}`);
  assert.equal(result.database_connected, false);
  assert.equal(result.database_writes, 'NONE');
});

test('maps schema-shaped values without treating remote illustration URLs as FacilityImage records', () => {
  const result = validateDemoFacilityCsv(raw), first = result.mapped_records[0];
  assert.equal(first.source_key, 'demo-fac-001');
  assert.equal(first.facility.district, 'Phường Hòa Xuân');
  assert.equal(first.facility.phone, null);
  assert.equal(first.courts.length, 2);
  assert.equal(first.price_rules[0].hourly_rate, 70000);
  assert.equal(first.cancellation_policy.cutoff_hours, 2);
  assert.equal(first.image_reference.import_to_facility_images, false);
});

test('fails closed on duplicate identifiers, real-looking contact data and unsafe image claims', () => {
  const parsed = parseCsv(raw), headers = parsed.headers;
  parsed.records[1].demo_id = parsed.records[0].demo_id;
  parsed.records[1].phone = '0900000000';
  parsed.records[1].image_is_this_facility = 'True';
  const csv = [headers, ...parsed.records.map(row => headers.map(header => `"${String(row[header]).replaceAll('"','""')}"`).join(','))].map(row => Array.isArray(row) ? row.join(',') : row).join('\n');
  const result = validateDemoFacilityCsv(csv);
  assert.equal(result.csv_valid, false);
  for (const code of ['DUPLICATE_DEMO_ID','PERSONAL_CONTACT_PRESENT','IMAGE_MISREPRESENTATION_RISK']) assert.ok(result.errors.some(error => error.code === code), code);
});

test('strict parser rejects malformed quote and row width', () => {
  assert.throws(() => parseCsv('a,b\n"unterminated,b'), /DEMO_CSV_QUOTE_UNCLOSED/);
  assert.throws(() => parseCsv('a,b\n1'), /DEMO_CSV_COLUMN_COUNT_INVALID/);
});

test('accepts a future explicit district enrichment column while rejecting arbitrary columns', () => {
  const parsed = parseCsv(raw), withDistrict = [
    [...parsed.headers, 'district'].join(','),
    ...parsed.records.map(row => [...parsed.headers.map(header => `"${String(row[header]).replaceAll('"','""')}"`), '"Phường Hải Châu"'].join(',')),
  ].join('\n');
  const enriched = validateDemoFacilityCsv(withDistrict);
  assert.equal(enriched.csv_valid, true);
  assert.equal(enriched.mapped_records[0].facility.district, 'Phường Hải Châu');
  assert.equal(enriched.blockers[0].blockers.includes('DISTRICT_NOT_VERIFIED'), false);
  const unknown = withDistrict.replace('district\n', 'district,arbitrary\n').replaceAll('\n"', '\n"').split('\n');
  unknown[1] += ',"x"';
  assert.equal(validateDemoFacilityCsv(unknown.join('\n')).csv_valid, false);
});

test('pins the demo-only plan to the exact dataset and keeps apply disabled', () => {
  const result = validateDemoFacilityCsv(raw);
  assert.equal(plan.dataset_sha256, result.dataset_sha256);
  assert.equal(plan.approved_for_demo_import, false);
  assert.equal(plan.approved_for_production_import, false);
  assert.deepEqual(plan.target, { host:'127.0.0.1', database:'booking_v3_demo', database_oid:'17552', fingerprint:'692edee3a38679452446790d' });
  assert.deepEqual(plan.counts, { facilities:50, courts:173, price_rules:50, cancellation_policies:50, facility_images:0 });
  assert.equal(result.exact_write_plan.status, 'BLOCKED_NOT_AUTHORIZED');
});

test('image manifest covers the four exact Commons sources and never authorizes upload', () => {
  const result = validateDemoFacilityCsv(raw);
  const csvSources = new Set(result.mapped_records.map(row => row.image_reference.source_page));
  assert.equal(imageManifest.approved_for_upload, false);
  assert.equal(imageManifest.purpose, 'ILLUSTRATION_ONLY_NOT_EXACT_VENUE');
  assert.deepEqual(new Set(imageManifest.images.map(image => image.source_page)), csvSources);
  assert.ok(imageManifest.images.every(image => image.author && ['CC BY-SA 4.0','CC0 1.0'].includes(image.license) && image.attribution));
});

test('accepts only explicitly approved process-scoped demo contact and never invents a default', () => {
  assert.deepEqual(controlledDemoContact({}), { configured:false, phone:null, zalo_contact:null, safe_summary:'NOT_CONFIGURED' });
  assert.throws(() => controlledDemoContact({ BOOKING_V3_DEMO_CATALOG_PHONE:'0900000099' }), /DEMO_CATALOG_CONTACT_INVALID/);
  assert.throws(() => controlledDemoContact({ BOOKING_V3_DEMO_CATALOG_PHONE:'0900000099', BOOKING_V3_DEMO_CATALOG_ZALO:'0900000099' }), /DEMO_CATALOG_CONTACT_APPROVAL_REQUIRED/);
  assert.throws(() => controlledDemoContact({ BOOKING_V3_DEMO_CATALOG_PHONE:'not-a-phone', BOOKING_V3_DEMO_CATALOG_CONTACT_CONFIRMATION:'I_CONTROL_THIS_DEMO_CONTACT' }), /DEMO_CATALOG_CONTACT_INVALID/);
  const contact = controlledDemoContact({ BOOKING_V3_DEMO_CATALOG_PHONE:'0900000099', BOOKING_V3_DEMO_CATALOG_ZALO:'0900000099', BOOKING_V3_DEMO_CATALOG_CONTACT_CONFIRMATION:'I_CONTROL_THIS_DEMO_CONTACT' });
  const result = validateDemoFacilityCsv(raw, { ownerUserId:'3', contact });
  assert.equal(result.demo_approval.contact_status, 'USER_CONTROLLED_APPROVED');
  assert.equal(result.mapped_records[0].existing_owner_user_id, '3');
  assert.equal(result.mapped_records[0].facility.phone, '0900000099');
  assert.equal(result.importable_count, 0, 'unresolved district and explicit import approval still block apply');
});
