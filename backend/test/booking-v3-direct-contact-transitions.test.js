import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { directCancellationInput } from '../src/modules/bookings/rules.js';
import { directOwnerCancellationInput } from '../src/modules/payments/owner-validation.js';
import { directResolutionInput, decodeAdminResolution } from '../src/modules/bookings/admin-validation.js';
import { createBookingService } from '../src/modules/bookings/service.js';
import { createOwnerPaymentService } from '../src/modules/payments/owner-service.js';
import { createAdminBookingService } from '../src/modules/bookings/admin-service.js';
import { BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT } from '../src/modules/bookings/config.js';
import { assertRefundInvariant } from '../src/modules/refunds/service.js';

const now = new Date('2030-01-01T00:00:00.000Z');
const future = new Date('2030-01-01T02:00:00.000Z');
const customerActor = { id: 'customer-session', user: { id: '3' } };
const ownerActor = { id: 'owner-session', user: { id: '2' } };
const adminActor = { id: 'admin-session', user: { id: '9' } };

function booking(overrides = {}) {
  return {
    id: 50n, customer_id: 3n, court_id: 10n, status: 'PENDING_CONFIRMATION', booking_flow_version: 3,
    booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, start_at: future, end_at: new Date(+future + 3600000),
    total_amount: '80000', deposit_amount: '24000', remaining_amount: '56000', created_at: now,
    confirmation_expires_at: null, create_request_id: '123e4567-e89b-42d3-a456-426614174000',
    facility_phone_snapshot: '0901234567', facility_zalo_snapshot: '0907654321',
    facility_name_snapshot: 'Demo', court_name_snapshot: 'Court', confirmed_at: null, confirmed_by_user_id: null,
    completed_at: null, rejected_at: null, rejection_reason: null,
    cancelled_at: null, cancelled_by: null, cancellation_reason: null, paymentProof: null, refund: null,
    customer: { id: 3n, full_name: 'Customer', phone: null }, slots: [], reconciliationEvents: [],
    court: { id: 10n, facility_id: 20n, facility: { id: 20n, owner_id: 2n, status: 'ACTIVE',
      owner: { user: { status: 'ACTIVE' } } } },
    ...overrides,
  };
}

function customerDb(initial = booking()) {
  let row = initial;
  const calls = { deleted: 0, events: [], notifications: [] };
  const customerSession = { id: customerActor.id, user_id: 3n, revoked_at: null,
    expires_at: new Date('2031-01-01'), user: { status: 'ACTIVE', role: 'CUSTOMER' } };
  const tx = {
    $queryRaw: async strings => strings.join(' ').includes('clock_timestamp') ? [{ now }] : [],
    authSession: { findUnique: async () => customerSession }, court: { findUnique: async () => row.court },
    booking: { findFirst: async () => row, update: async ({ data }) => (row = { ...row, ...data }), findUnique: async () => row },
    paymentProof: { findUnique: async () => null }, refund: { findUnique: async () => null },
    courtSlotLock: { deleteMany: async ({ where }) => { assert.equal(where.bookingSlot.booking_id, row.id); calls.deleted += 1; return { count: 2 }; } },
    bookingReconciliationEvent: { create: async ({ data }) => { calls.events.push(data); return { id: 1n, ...data }; }, count: async () => 0 },
    notification: { create: async ({ data }) => { calls.notifications.push(data); return data; } },
  };
  const db = { booking: { findFirst: async () => row }, court: { findUnique: async () => row.court }, $transaction: async fn => fn(tx) };
  return { db, calls, current: () => row };
}

function ownerDb(initial = booking(), { failNotification = false, visible = true } = {}) {
  let row = initial;
  const calls = { deleted: 0, events: [], notifications: [] };
  const ownerSession = { id: ownerActor.id, user_id: 2n, revoked_at: null, expires_at: new Date('2031-01-01'),
    user: { status: 'ACTIVE', role: 'CUSTOMER', ownerProfile: { user_id: 2n } } };
  const tx = {
    $queryRaw: async strings => strings.join(' ').includes('clock_timestamp') ? [{ now }] : [],
    authSession: { findUnique: async () => ownerSession },
    booking: { findFirst: async () => row, update: async ({ data }) => (row = { ...row, ...data }) },
    courtSlotLock: { deleteMany: async ({ where }) => { assert.equal(where.bookingSlot.booking_id, row.id); calls.deleted += 1; return { count: 2 }; } },
    bookingReconciliationEvent: { create: async ({ data }) => { calls.events.push(data); return { id: 1n, ...data }; } },
    notification: { create: async ({ data }) => { if (failNotification) throw new Error('NOTIFICATION_FAILURE'); calls.notifications.push(data); return data; } },
    refund: { create: async () => { throw new Error('DIRECT_PENDING_MUST_NOT_CREATE_REFUND'); } },
  };
  const db = { booking: { findFirst: async () => visible ? row : null }, $transaction: async fn => {
    const before = row, eventCount = calls.events.length, notificationCount = calls.notifications.length, deleted = calls.deleted;
    try { return await fn(tx); } catch (error) {
      row = before; calls.events.length = eventCount; calls.notifications.length = notificationCount; calls.deleted = deleted; throw error;
    }
  } };
  return { db, calls, current: () => row };
}

function adminDb(initial = booking()) {
  let row = initial;
  let eventId = 0n;
  const calls = { deleted: 0, events: [], notifications: [] };
  const adminSession = { id: adminActor.id, user_id: 9n, revoked_at: null, expires_at: new Date('2031-01-01'),
    user: { status: 'ACTIVE', role: 'ADMIN' } };
  const tx = {
    $queryRaw: async strings => strings.join(' ').includes('clock_timestamp') ? [{ now }] : [],
    authSession: { findUnique: async () => adminSession },
    booking: { findUnique: async () => row, update: async ({ data }) => (row = { ...row, ...data }) },
    courtSlotLock: { deleteMany: async ({ where }) => { assert.equal(where.bookingSlot.booking_id, row.id); calls.deleted += 1; return { count: 2 }; } },
    bookingReconciliationEvent: { create: async ({ data }) => { const event = { id: ++eventId, ...data }; calls.events.push(event); return event; } },
    notification: { create: async ({ data }) => { calls.notifications.push(data); return data; } },
  };
  const db = { booking: { findUnique: async () => row }, $transaction: async fn => fn(tx) };
  return { db, calls, current: () => row };
}

test('Direct transition request validators are strict and require reasons', () => {
  assert.deepEqual(directCancellationInput({ reason: '  Change plan ', deposit_transfer_status: 'NOT_TRANSFERRED' }),
    { reason: 'Change plan', deposit_transfer_status: 'NOT_TRANSFERRED' });
  assert.deepEqual(directOwnerCancellationInput({ reason: '  Cannot serve ', deposit_received: false }),
    { reason: 'Cannot serve', deposit_received: false });
  assert.deepEqual(directResolutionInput({ action: 'RECORD_RESOLUTION', resolution_outcome: 'UNRESOLVED', reason: ' Follow up ' }),
    { action: 'RECORD_RESOLUTION', resolution_outcome: 'UNRESOLVED', reason: 'Follow up' });
  for (const value of [{ reason: '', deposit_transfer_status: 'NOT_TRANSFERRED' }, { reason: 'x', deposit_transfer_status: 'PAID' }])
    assert.throws(() => directCancellationInput(value));
  assert.throws(() => directOwnerCancellationInput({ reason: 'x', deposit_received: true }), error => error.code === 'DEPOSIT_RECEIVED_REQUIRES_CONFIRMED_CANCELLATION');
  assert.throws(() => directResolutionInput({ action: 'RECORD_RESOLUTION', resolution_outcome: 'REFUNDED', reason: 'x' }));
});

test('Customer pending cancellation releases exact locks and preserves transferred-unconfirmed evidence', async () => {
  for (const transfer of ['NOT_TRANSFERRED', 'TRANSFERRED_UNCONFIRMED']) {
    const mock = customerDb();
    const result = await createBookingService(mock.db, undefined, { flowVersion: BOOKING_FLOW_V3, flowVariant: BOOKING_V3_VARIANT_DIRECT })
      .cancel(customerActor, 50n, { reason: 'Customer cancelled', deposit_transfer_status: transfer });
    assert.equal(result.data.booking.status, 'CANCELLED');
    assert.equal(result.data.refund, null);
    assert.equal(mock.calls.deleted, 1);
    assert.equal(mock.calls.events[0].action, transfer === 'TRANSFERRED_UNCONFIRMED'
      ? 'CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED' : 'CUSTOMER_DIRECT_BOOKING_CANCELLED');
    assert.equal(mock.calls.notifications[0].recipient_id, 2n);
  }
});

test('Owner confirms Direct deposit before start and keeps physical locks', async () => {
  const mock = ownerDb();
  const result = await createOwnerPaymentService(mock.db).confirmBooking(ownerActor, 50n);
  assert.equal(result.data.booking.status, 'CONFIRMED');
  assert.equal(result.data.booking.confirmed_by_user_id, '2');
  assert.equal(mock.calls.deleted, 0);
  assert.equal(mock.calls.events[0].action, 'OWNER_DIRECT_DEPOSIT_CONFIRMED');
  assert.equal(mock.calls.notifications[0].event_type, 'BOOKING_DIRECT_CONFIRMED');
});

test('Owner Direct detail omits VietQR-only fields from its strict response contract', async () => {
  const result = await createOwnerPaymentService(ownerDb().db).bookingDetail(ownerActor, 50n);
  assert.equal(result.data.booking_flow_variant, BOOKING_V3_VARIANT_DIRECT);
  assert.deepEqual(result.data.facility_contact, { phone: '0901234567', zalo: '0907654321' });
  assert.equal(Object.hasOwn(result.data, 'transfer_reference'), false);
  assert.equal(Object.hasOwn(result.data, 'payment_proof'), false);
});

test('Owner confirm fails after start and cannot revive a cancelled booking', async () => {
  const passed = ownerDb(booking({ start_at: now }));
  await assert.rejects(createOwnerPaymentService(passed.db).confirmBooking(ownerActor, 50n), error => error.code === 'BOOKING_START_ALREADY_PASSED');
  const cancelled = ownerDb(booking({ status: 'CANCELLED', cancelled_at: now, cancelled_by: 'CUSTOMER', cancellation_reason: 'x' }));
  await assert.rejects(createOwnerPaymentService(cancelled.db).confirmBooking(ownerActor, 50n), error => error.code === 'INVALID_BOOKING_STATE');
});

test('Owner confirmation is anti-enumerating and transaction failure rolls back mocked state', async () => {
  const foreign = ownerDb(booking(), { visible: false });
  await assert.rejects(createOwnerPaymentService(foreign.db).confirmBooking(ownerActor, 50n), error => error.code === 'RESOURCE_NOT_FOUND');
  const failed = ownerDb(booking(), { failNotification: true });
  await assert.rejects(createOwnerPaymentService(failed.db).confirmBooking(ownerActor, 50n), /NOTIFICATION_FAILURE/);
  assert.equal(failed.current().status, 'PENDING_CONFIRMATION');
  assert.equal(failed.calls.events.length, 0);
});

test('Owner pending cancellation requires deposit_received false and creates no Refund', async () => {
  const mock = ownerDb();
  const result = await createOwnerPaymentService(mock.db).cancelBooking(ownerActor, 50n, { reason: 'Owner cancelled', deposit_received: false });
  assert.equal(result.data.booking.status, 'CANCELLED');
  assert.equal(result.data.refund, null);
  assert.equal(mock.calls.deleted, 1);
  assert.equal(mock.calls.events[0].action, 'OWNER_DIRECT_BOOKING_CANCELLED');
});

test('Admin pending cancellation releases exact locks and notifies both parties', async () => {
  const mock = adminDb();
  const result = await createAdminBookingService(mock.db).resolve(adminActor, 50n, { action: 'CANCEL_PENDING', reason: 'Admin action' });
  assert.equal(result.data.booking.status, 'CANCELLED');
  assert.equal(mock.calls.deleted, 1);
  assert.equal(mock.calls.events[0].action, 'ADMIN_DIRECT_BOOKING_CANCELLED');
  assert.deepEqual(mock.calls.notifications.map(value => value.recipient_id), [3n, 2n]);
});

test('Admin resolution writes audit only and keeps booking state and locks', async () => {
  const mock = adminDb(booking({ status: 'CANCELLED', cancelled_at: now, cancelled_by: 'CUSTOMER', cancellation_reason: 'x' }));
  const command = { action: 'RECORD_RESOLUTION', resolution_outcome: 'OFF_PLATFORM_REFUND_REQUIRED', reason: 'Owner follow-up required' };
  const result = await createAdminBookingService(mock.db).resolve(adminActor, 50n, command);
  assert.equal(result.data.booking.status, 'CANCELLED');
  assert.equal(mock.calls.deleted, 0);
  assert.equal(mock.calls.events[0].action, 'ADMIN_DIRECT_RESOLUTION_RECORDED');
  assert.deepEqual(decodeAdminResolution(mock.calls.events[0].reason), {
    resolution_outcome: command.resolution_outcome, reason: command.reason,
  });
  assert.equal(mock.calls.notifications.length, 2);
});

test('Duplicate transitions fail closed after the first authoritative state change', async () => {
  const mock = ownerDb();
  const service = createOwnerPaymentService(mock.db);
  await service.confirmBooking(ownerActor, 50n);
  await assert.rejects(service.confirmBooking(ownerActor, 50n), error => error.code === 'INVALID_BOOKING_STATE');
  assert.equal(mock.calls.events.length, 1);
  assert.equal(mock.calls.notifications.length, 1);
});

test('Direct confirmation is valid evidence for the existing confirmed-cancellation Refund invariant', () => {
  const row = { status: 'PENDING', amount: { toString: () => '24000' }, proof_image_path: null, proof_mime_type: null,
    proof_size_bytes: null, proof_submitted_at: null, confirmed_at: null, refunded_at: null,
    booking: { status: 'CANCELLED', deposit_amount: { toString: () => '24000' }, booking_flow_version: 3,
      booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, booking_series_id: null, paymentProof: null,
      confirmed_at: now, confirmed_by_user_id: 2n, reconciliationEvents: [{ action: 'OWNER_DIRECT_DEPOSIT_CONFIRMED' }] } };
  assert.doesNotThrow(() => assertRefundInvariant(row));
});

test('Admin and owner mutation routes retain authentication, capability, Origin and CSRF guards', () => {
  const adminRoutes = readFileSync(new URL('../src/modules/bookings/admin-routes.js', import.meta.url), 'utf8');
  const ownerRoutes = readFileSync(new URL('../src/modules/payments/owner-routes.js', import.meta.url), 'utf8');
  for (const token of ['authenticate(auth)', "capabilities.includes('ADMIN')", 'requireOrigin(config.frontendUrl)', 'requireCsrf']) assert.match(adminRoutes, new RegExp(token.replace(/[()]/g, '\\$&')));
  for (const token of ['authenticate(auth)', "capabilities.includes('OWNER')", 'requireOrigin(config.frontendUrl)', 'requireCsrf']) assert.ok(ownerRoutes.includes(token));
});
