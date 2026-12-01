import assert from 'node:assert/strict';
import test from 'node:test';
import { priceSlots } from '../src/modules/bookings/rules.js';
import { present } from '../src/modules/bookings/dto.js';

test('total-only pricing preserves slot values and legacy rounding', () => {
  const input = { start_at: new Date('2026-11-25T11:00:00Z'), end_at: new Date('2026-11-25T11:30:00Z') };
  const rules = [{ start_time: new Date('1970-01-01T18:00:00Z'), end_time: new Date('1970-01-01T19:00:00Z'), hourly_rate: '60001' }];
  const legacy = priceSlots(input, rules);
  const terms = priceSlots(input, rules, { totalOnly: true });
  assert.equal(legacy.deposit_amount, '9000');
  assert.equal(legacy.remaining_amount, '21001');
  assert.deepEqual(terms, { slots: legacy.slots, total_amount: '30001', deposit_amount: null, remaining_amount: null });
});

test('TERMS_V2 response wraps accepted terms and serializes absent financials as null', () => {
  const now = new Date('2026-11-25T10:00:00Z');
  const row = { id: 1n, court_id: 2n, status: 'PENDING_CONFIRMATION', booking_flow_version: 3,
    booking_flow_variant: 'DIRECT_OWNER_CONTACT', booking_contract: 'TERMS_V2',
    total_amount: '30001', deposit_amount: null, remaining_amount: null, accepted_terms_text: 'Terms',
    accepted_terms_revision: 'revision', terms_accepted_at: now, facility_phone_snapshot: '0123456789', facility_zalo_snapshot: null };
  const dto = present(row, now);
  assert.deepEqual(dto.accepted_terms, { text: 'Terms', revision: 'revision', accepted_at: now });
  assert.equal(dto.deposit_amount, null);
  assert.equal(dto.remaining_amount, null);
  assert.equal(dto.facility_contact.zalo, null);
  assert.equal(Object.hasOwn(dto, 'accepted_terms_text'), false);
});
