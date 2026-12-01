import test from 'node:test';
import assert from 'node:assert/strict';
import { present } from '../src/modules/bookings/dto.js';
import { createBookingConfigurationService } from '../src/modules/facilities/booking-configuration/service.js';

const now = new Date('2026-10-29T00:00:00.000Z');
const actor = { id: 'session', user: { id: '9', capabilities: ['CUSTOMER','OWNER'] } };
function database({ owned = true } = {}) {
  let update;
  const db = { $queryRaw: async () => [{ now }], $transaction: async fn => fn(db),
    authSession: { findUnique: async () => ({ id: 'session', user_id: 9n, revoked_at: null,
      expires_at: new Date('2026-10-30T00:00:00.000Z'), user: { status: 'ACTIVE', role: 'CUSTOMER', ownerProfile: { user_id: 9n } } }) },
    facility: { findFirst: async query => owned ? (query.select ? { phone: '0901234567', zalo_contact: '0907654321' } : { id: 4n, status: 'ACTIVE' }) : null,
      update: async query => { update = query; return query.data; } } };
  return { db, update: () => update };
}
test('Owner contact is ownership scoped and only updates contact fields', async () => {
  const state = database(), service = createBookingConfigurationService(state.db, {});
  assert.deepEqual(await service.getContact(actor, 4n), { phone: '0901234567', zalo_contact: '0907654321' });
  assert.deepEqual(await service.putContact(actor, 4n, { phone: '0901111111', zalo_contact: '0902222222' }),
    { phone: '0901111111', zalo_contact: '0902222222' });
  assert.deepEqual(state.update().data, { phone: '0901111111', zalo_contact: '0902222222' });
  await assert.rejects(createBookingConfigurationService(database({ owned: false }).db, {}).getContact(actor, 4n), { status: 404 });
});
test('Direct DTO exposes contact and audit without bank/VietQR fields', () => {
  const row = { id: 10n, court_id: 2n, status: 'PENDING_CONFIRMATION', booking_flow_version: 3, booking_flow_variant: 'DIRECT_OWNER_CONTACT',
    create_request_id: '123e4567-e89b-42d3-a456-426614174000', start_at: new Date('2026-11-01T01:00:00Z'), end_at: new Date('2026-11-01T02:00:00Z'),
    expires_at: null, confirmation_expires_at: null, created_at: now, total_amount: 80000n, deposit_amount: 24000n, remaining_amount: 56000n,
    facility_name_snapshot: 'Facility', facility_address_snapshot: 'Address', court_name_snapshot: 'Court', facility_phone_snapshot: '0901234567',
    facility_zalo_snapshot: '0907654321', bank_name_snapshot: null, bank_bin_snapshot: null, account_number_snapshot: null,
    account_holder_snapshot: null, transfer_reference_snapshot: null, transfer_claimed_at: null, payment_issue_reported_at: null,
    payment_issue_reason: null, payment_recheck_requested_at: null, payment_issue_closed_at: null, payment_issue_close_reason: null,
    qr_image_path_snapshot: null, reconciliationEvents: [{ id: 1n, action: 'CUSTOMER_DIRECT_BOOKING_CREATED', previous_status: 'PENDING_CONFIRMATION',
      next_status: 'PENDING_CONFIRMATION', reason: null, created_at: now, actor: { id: 8n, full_name: 'Customer' } }] };
  const dto = present(row, now);
  assert.deepEqual(dto.facility_contact, { phone: '0901234567', zalo: '0907654321' });
  assert.equal(dto.reconciliation_history[0].actor.id, '8');
  assert.equal(Object.hasOwn(dto, 'reconciliationEvents'), false);
  for (const key of ['bank_name_snapshot','bank_bin_snapshot','account_number_snapshot','account_holder_snapshot','transfer_reference','qr_image_url','facility_phone_snapshot'])
    assert.equal(Object.hasOwn(dto, key), false, key);
});

test('Direct Customer list DTO does not manufacture detail-only confirmation fields', () => {
  const row = { id: 47n, court_id: 8n, status: 'CONFIRMED', booking_flow_version: 3, booking_flow_variant: 'DIRECT_OWNER_CONTACT',
    create_request_id: '123e4567-e89b-42d3-a456-426614174000', start_at: new Date('2026-11-02T01:00:00.000Z'),
    end_at: new Date('2026-11-02T02:00:00.000Z'), expires_at: null, confirmation_expires_at: null, created_at: now,
    total_amount: 80000n, deposit_amount: 24000n, remaining_amount: 56000n, facility_name_snapshot: 'Facility',
    facility_address_snapshot: 'Address', court_name_snapshot: 'Court', facility_phone_snapshot: '0901234567',
    facility_zalo_snapshot: '0907654321', transfer_claimed_at: null, payment_issue_reported_at: null,
    payment_issue_reason: null, payment_recheck_requested_at: null, payment_issue_closed_at: null, payment_issue_close_reason: null };
  const summary = present(row, now);
  assert.equal(Object.hasOwn(summary, 'confirmed_by_user_id'), false);
  assert.deepEqual(summary.facility_contact, { phone: '0901234567', zalo: '0907654321' });
  const detail = present({ ...row, confirmed_by_user_id: 45n }, now);
  assert.equal(detail.confirmed_by_user_id, '45');
});
