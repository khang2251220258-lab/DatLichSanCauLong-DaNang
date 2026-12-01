import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRealFacilityBundle } from '../scripts/real-facility-import-validator.js';

function record(overrides = {}) {
  return {
    source_key: 'verified-facility-001', mode: 'OWNER_AUTHORIZED', existing_owner_user_id: '123',
    facility: { name: 'Sân đã xác minh', address: '1 Đường A, Đà Nẵng', district: 'Phường Hải Châu', latitude: null, longitude: null, phone: '0236 000 0000', description: null, opening_time: '06:00', closing_time: '22:00' },
    provenance: { sources: [{ title: 'Nguồn chính thức', url: 'https://example.com/facility', accessed_at: '2026-10-26' }], verified_fields: ['name', 'address', 'district', 'phone', 'opening_time', 'closing_time'] },
    courts: [], price_rules: [], amenity_names: [], images: [], ...overrides,
  };
}

test('accepts verified owner-authorized data without invented optional configuration', () => {
  const result = validateRealFacilityBundle({ version: 1, facilities: [record()] });
  assert.equal(result.valid, true); assert.equal(result.plan[0].action, 'CREATE_NEW_DRAFT');
});

test('blocks duplicate import rows and detects current inventory conflict', () => {
  const item = record();
  const result = validateRealFacilityBundle({ version: 1, facilities: [item, { ...item, source_key: 'duplicate' }] }, [{ id: '299', name: item.facility.name, address: item.facility.address }]);
  assert.equal(result.valid, false); assert.ok(result.errors.some(error => error.code === 'DUPLICATE_IN_IMPORT')); assert.equal(result.plan[0].action, 'CONFLICT_REVIEW');
});

test('blocks missing source, invalid price and unlicensed image', () => {
  const result = validateRealFacilityBundle({ version: 1, facilities: [record({ provenance: { sources: [], verified_fields: [] }, price_rules: [{ start_time: '06:00', end_time: '07:00', hourly_rate: -1 }], images: [{ local_file: 'photo.jpg', license: 'UNKNOWN', rights_evidence: '' }] })] });
  assert.equal(result.valid, false);
  for (const code of ['VERIFICATION_SOURCE_REQUIRED', 'INVALID_HOURLY_RATE', 'IMAGE_LICENSE_NOT_APPROVED']) assert.ok(result.errors.some(error => error.code === code), code);
});

test('holds reference-only data outside current persistence model', () => {
  const result = validateRealFacilityBundle({ version: 1, facilities: [record({ mode: 'REFERENCE_ONLY', existing_owner_user_id: null })] });
  assert.equal(result.valid, true); assert.equal(result.plan[0].action, 'HOLD_REFERENCE_ONLY'); assert.ok(result.warnings.some(warning => warning.code === 'REFERENCE_ONLY_NOT_IMPORTABLE_WITH_CURRENT_SCHEMA'));
});

test('demo catalog requires an explicit simulation label', () => {
  const invalid = validateRealFacilityBundle({ version: 1, facilities: [record({ mode: 'DEMO_CATALOG', simulation: { fields: ['opening_time', 'closing_time'] }, provenance: { sources: [{ title: 'Nguồn', url: 'https://example.com', accessed_at: '2026-10-26' }], verified_fields: ['name', 'address', 'district', 'phone'] } })] });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some(error => error.code === 'SIMULATION_LABEL_REQUIRED'));
  const valid = validateRealFacilityBundle({ version: 1, facilities: [record({ mode: 'DEMO_CATALOG', simulation: { label: 'Dữ liệu mô phỏng phục vụ đồ án', fields: ['opening_time', 'closing_time'] }, provenance: { sources: [{ title: 'Nguồn', url: 'https://example.com', accessed_at: '2026-10-26' }], verified_fields: ['name', 'address', 'district', 'phone'] } })] });
  assert.equal(valid.valid, true);
});

test('rejects unknown import fields and invalid owner identifiers', () => {
  const result = validateRealFacilityBundle({ version: 1, facilities: [record({ unexpected: true, existing_owner_user_id: '0', facility: { ...record().facility, owner_id: '999' } })] });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.code === 'UNKNOWN_FIELD'));
  assert.ok(result.errors.some(error => error.code === 'INVALID_OWNER_ID'));
});
