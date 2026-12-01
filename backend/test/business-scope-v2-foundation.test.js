import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r', '');
const sql = read('../../docs/plans/business-scope-v2-foundation.candidate.sql');
const schema = read('../prisma/schema.prisma');
const baseline = read('../prisma/migrations/20261030000000_booking_v3_direct_contact/migration.sql');
const checks = sql.split('ADD CONSTRAINT ').filter(value => /^(bookings|booking_series)_contract_check/.test(value));

test('both new contract checks require valid phone and allow absent Zalo', () => {
  assert.equal(checks.length, 2);
  for (const check of checks) {
    assert.match(check, /facility_phone_snapshot IS NOT NULL AND facility_phone_snapshot ~/);
    assert.match(check, /facility_zalo_snapshot IS NULL OR facility_zalo_snapshot ~/);
  }
});

test('new REJECTED and CANCELLED have distinct required metadata', () => {
  for (const check of checks) {
    assert.match(check, /status = 'REJECTED' AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL/);
    assert.match(check, /status = 'CANCELLED' AND cancelled_at IS NOT NULL/);
    assert.match(check, /status <> 'REJECTED' AND rejected_at IS NULL AND rejection_reason IS NULL/);
  }
});

test('legacy checks are preserved and only new contracts allow null financials', () => {
  for (const name of ['m18_bookings_snapshots_by_variant_check', 'm18_bookings_direct_state_check']) {
    const original = baseline.split(`ADD CONSTRAINT "${name}" CHECK (\n`)[1].split('\n);')[0];
    assert.ok(sql.includes(`booking_contract = 'TERMS_V2' OR (\n${original}\n  )`));
  }
  for (const check of checks) {
    assert.match(check, /'LEGACY' AND deposit_amount IS NOT NULL AND remaining_amount IS NOT NULL/);
    assert.match(check, /total_amount >= 0 AND deposit_amount IS NULL AND remaining_amount IS NULL/);
  }
});

test('legacy consent stays absent and new consent is complete and immutable', () => {
  for (const check of checks) {
    assert.match(check, /accepted_terms_text IS NULL AND accepted_terms_revision IS NULL AND terms_accepted_at IS NULL/);
    assert.match(check, /accepted_terms_text IS NOT NULL AND btrim\(accepted_terms_text\) <> ''/);
    assert.match(check, /accepted_terms_revision IS NOT NULL AND terms_accepted_at IS NOT NULL/);
  }
  assert.match(sql, /NEW\.terms_accepted_at := clock_timestamp\(\)/);
  assert.equal((sql.match(/EXECUTE FUNCTION guard_booking_terms_snapshot\(\)/g) ?? []).length, 2);
  assert.equal((schema.match(/booking_contract\s+String\s+@default\("LEGACY"\)/g) ?? []).length, 2);
});
