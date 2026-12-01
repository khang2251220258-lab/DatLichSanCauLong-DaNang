import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  EXPECTED_V3_MIGRATIONS, assertDirectConcurrencyApproval, assertGeneratedClientDirect,
  assertLiveRehearsalIdentity, assertMigrationSet, rehearsalPgConfig, rehearsalTarget,
} from '../scripts/booking-v3-rehearsal-safety.js';
import { createBookingService } from '../src/modules/bookings/service.js';
import { BOOKING_V3_VARIANT_DIRECT } from '../src/modules/bookings/config.js';
import { createOwnerPaymentService } from '../src/modules/payments/owner-service.js';
import { input } from '../src/modules/bookings/rules.js';
import {
  abandonFixtureInsert, beginFixtureInsert, recordFixtureInsert, updateRehearsalManifest,
} from '../scripts/booking-v3-rehearsal-manifest.js';

assertDirectConcurrencyApproval(process.env);
assertGeneratedClientDirect(Prisma.dmmf);
const target = rehearsalTarget(process.env, { requireApproval: true });
const prisma = new PrismaClient({ adapter: new PrismaPg(rehearsalPgConfig(process.env, { requireApproval: true })), log: [] });
const manifestPath = process.env.BOOKING_V3_REHEARSAL_MANIFEST_PATH;
const prefix = process.env.BOOKING_V3_REHEARSAL_FIXTURE_PREFIX;
if (!manifestPath || !prefix || !/^TEST_V3_DIRECT_v3_[0-9a-f-]+$/.test(prefix)) {
  throw new Error('BOOKING_V3_DIRECT_REHEARSAL_MANIFEST_REQUIRED');
}

const ids = { users: [], facilities: [], courts: [], bookings: [] };
const qrStorage = { privateUrl() { return null; } };
const at = value => new Date(`1970-01-01T${value}:00Z`);
const actor = (session, user) => ({ id: session.id, user: { id: String(user.id), capabilities: user.capabilities || ['CUSTOMER'] } });
const errorCode = error => error?.code || error?.message;

async function trackedCreate(table, label, create, idOf = row => row.id) {
  const operation = await beginFixtureInsert(manifestPath, table, label);
  try {
    const row = await create();
    await recordFixtureInsert(manifestPath, operation, table, idOf(row));
    return row;
  } catch (error) {
    await abandonFixtureInsert(manifestPath, operation);
    throw error;
  }
}

function rememberBooking(value) {
  const id = BigInt(value.data.id);
  if (!ids.bookings.some(existing => existing === id)) ids.bookings.push(id);
  return id;
}

async function trackedBooking(service, actorValue, bookingInput, label) {
  const operation = await beginFixtureInsert(manifestPath, 'Booking', label);
  try {
    const result = await service.create(actorValue, bookingInput);
    const id = rememberBooking(result);
    await recordFixtureInsert(manifestPath, operation, 'Booking', id);
    return result;
  } catch (error) {
    await abandonFixtureInsert(manifestPath, operation);
    throw error;
  }
}

async function trackedConcurrent(service, requests) {
  const operations = [];
  for (const request of requests) operations.push(await beginFixtureInsert(manifestPath, 'Booking', request.label));
  const settled = await Promise.allSettled(requests.map(request => service.create(request.actor, request.input)));
  for (let index = 0; index < settled.length; index++) {
    const result = settled[index];
    if (result.status === 'fulfilled') {
      const id = rememberBooking(result.value);
      await recordFixtureInsert(manifestPath, operations[index], 'Booking', id);
    } else await abandonFixtureInsert(manifestPath, operations[index]);
  }
  return settled;
}

async function synchronizeManifestRecords() {
  const rows = {
    User: ids.users,
    Facility: ids.facilities,
    Court: ids.courts,
    Booking: ids.bookings,
    AuthSession: ids.users.length ? (await prisma.authSession.findMany({ where: { user_id: { in: ids.users } }, select: { id: true } })).map(row => row.id) : [],
    OwnerRequest: ids.users.length ? (await prisma.ownerRequest.findMany({ where: { OR: [{ user_id: { in: ids.users } }, { reviewed_by: { in: ids.users } }] }, select: { id: true } })).map(row => row.id) : [],
    OwnerProfile: ids.users.length ? (await prisma.ownerProfile.findMany({ where: { user_id: { in: ids.users } }, select: { user_id: true } })).map(row => row.user_id) : [],
    PriceRule: ids.facilities.length ? (await prisma.priceRule.findMany({ where: { facility_id: { in: ids.facilities } }, select: { id: true } })).map(row => row.id) : [],
    CancellationPolicy: ids.facilities.length ? (await prisma.cancellationPolicy.findMany({ where: { facility_id: { in: ids.facilities } }, select: { id: true } })).map(row => row.id) : [],
    BookingSlot: ids.bookings.length ? (await prisma.bookingSlot.findMany({ where: { booking_id: { in: ids.bookings } }, select: { id: true } })).map(row => row.id) : [],
    CourtSlotLock: ids.bookings.length ? (await prisma.courtSlotLock.findMany({ where: { bookingSlot: { booking_id: { in: ids.bookings } } }, select: { court_id: true, start_at: true } })).map(row => `${row.court_id}:${row.start_at.toISOString()}`) : [],
    Notification: ids.users.length ? (await prisma.notification.findMany({ where: { recipient_id: { in: ids.users } }, select: { id: true } })).map(row => row.id) : [],
    BookingReconciliationEvent: ids.bookings.length ? (await prisma.bookingReconciliationEvent.findMany({ where: { booking_id: { in: ids.bookings } }, select: { id: true } })).map(row => row.id) : [],
  };
  await updateRehearsalManifest(manifestPath, manifest => {
    for (const [table, values] of Object.entries(rows)) manifest.records[table] = values.map(String);
    return manifest;
  });
}

test('Booking V3 Direct Contact PostgreSQL concurrency and isolation', { timeout: 600000 }, async t => {
  let testFailure = null;
  let cleanupFailure = null;
  try {
    const identity = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const [row] = await tx.$queryRawUnsafe(`SELECT current_database() database_name, current_user database_user,
        current_schema() schema_name, current_setting('transaction_read_only') read_only,
        inet_server_addr()::text server_address, inet_server_port() server_port,
        (SELECT oid::text FROM pg_database WHERE datname=current_database()) database_oid`);
      const migrations = await tx.$queryRawUnsafe('SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at');
      return { row, migrations };
    }, { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 30000 });
    assertLiveRehearsalIdentity(target, identity.row);
    assertMigrationSet(identity.migrations, EXPECTED_V3_MIGRATIONS);

    const now = (await prisma.$queryRaw`SELECT clock_timestamp() now`)[0].now;
    const makeUser = async (suffix, role = 'CUSTOMER') => {
      const email = `${prefix}-${suffix}@example.invalid`;
      const row = await trackedCreate('User', suffix, () => prisma.user.create({ data: {
        email, email_normalized: email.toLowerCase(), full_name: `${prefix}_${suffix}`,
        google_subject: `${prefix}_${suffix}`, role, status: 'ACTIVE', created_at: now,
      } }));
      ids.users.push(row.id);
      return row;
    };
    const users = {};
    for (const name of ['owner', 'other-owner', 'slot-a', 'slot-b', 'idempotent', 'limit', 'race', 'cancel', 'outsider']) {
      users[name] = await makeUser(name);
    }
    users.admin = await makeUser('admin', 'ADMIN');
    const sessions = new Map();
    for (const user of Object.values(users)) {
      const token = randomBytes(32).toString('hex');
      const session = await trackedCreate('AuthSession', `user-${user.id}`, () => prisma.authSession.create({ data: {
        user_id: user.id, token_hash: createHash('sha256').update(token).digest(), csrf_token: randomBytes(16).toString('hex'),
        created_at: now, expires_at: new Date(+now + 86400000),
      } }));
      sessions.set(user.id, session);
    }
    for (const user of [users.owner, users['other-owner']]) {
      const request = await trackedCreate('OwnerRequest', `user-${user.id}`, () => prisma.ownerRequest.create({ data: {
        user_id: user.id, status: 'APPROVED', applicant_name_snapshot: user.full_name,
        applicant_email_snapshot: user.email, reviewed_by: users.admin.id, reviewed_at: now, created_at: now,
      } }));
      await trackedCreate('OwnerProfile', `user-${user.id}`, () => prisma.ownerProfile.create({ data: {
        user_id: user.id, approved_request_id: request.id, created_at: now,
      } }), row => row.user_id);
      user.capabilities = ['CUSTOMER', 'OWNER'];
    }

    const facility = await trackedCreate('Facility', 'primary', () => prisma.facility.create({ data: {
      owner_id: users.owner.id, name: prefix, address: 'Direct fixture only', district: 'Phường Hải Châu',
      phone: '0900000000', zalo_contact: '0900000000', opening_time: at('06:00'), closing_time: at('23:00'),
      status: 'ACTIVE', created_at: now,
    } }));
    ids.facilities.push(facility.id);
    const court = await trackedCreate('Court', 'primary', () => prisma.court.create({ data: {
      facility_id: facility.id, name: `${prefix}_court`, status: 'ACTIVE', created_at: now,
    } }));
    ids.courts.push(court.id);
    await trackedCreate('PriceRule', 'primary', () => prisma.priceRule.create({ data: {
      facility_id: facility.id, start_time: at('06:00'), end_time: at('23:00'), hourly_rate: '80000', created_at: now,
    } }));
    await trackedCreate('CancellationPolicy', 'primary', () => prisma.cancellationPolicy.create({ data: {
      facility_id: facility.id, cutoff_hours: 0, created_at: now,
    } }));

    const actorFor = user => actor(sessions.get(user.id), user);
    const ownerActor = actorFor(users.owner);
    const otherOwnerActor = actorFor(users['other-owner']);
    const adminActor = actorFor(users.admin);
    const localDate = new Date(+now + 5 * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
    const slot = (hour, createRequestId = randomUUID(), minute = 0) => input({
      court_id: String(court.id), create_request_id: createRequestId,
      start_at: new Date(`${localDate}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+07:00`).toISOString(),
      end_at: new Date(`${localDate}T${String(hour).padStart(2, '0')}:${String(minute + 30).padStart(2, '0')}:00+07:00`).toISOString(),
    }, { directContact: true });
    const direct = createBookingService(prisma, qrStorage, { flowVersion: 3, flowVariant: BOOKING_V3_VARIANT_DIRECT, directPendingLimit: 2 });
    const ownerPayments = createOwnerPaymentService(prisma, {});

    await t.test('same slot allows exactly one winner and no orphan lock', async () => {
      const settled = await trackedConcurrent(direct, [
        { label: 'same-slot-a', actor: actorFor(users['slot-a']), input: slot(7) },
        { label: 'same-slot-b', actor: actorFor(users['slot-b']), input: slot(7) },
      ]);
      assert.equal(settled.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal(settled.filter(result => result.status === 'rejected').length, 1);
      assert.equal(errorCode(settled.find(result => result.status === 'rejected').reason), 'SLOT_UNAVAILABLE');
      const winnerId = BigInt(settled.find(result => result.status === 'fulfilled').value.data.id);
      assert.equal(await prisma.booking.count({ where: { court_id: court.id, start_at: slot(7).start_at, end_at: slot(7).end_at } }), 1);
      const locks = await prisma.courtSlotLock.findMany({ where: { court_id: court.id, start_at: slot(7).start_at },
        select: { bookingSlot: { select: { booking_id: true } } } });
      assert.equal(locks.length, 1);
      assert.equal(locks[0].bookingSlot.booking_id, winnerId);
    });

    await t.test('same create_request_id is idempotent and rejects a changed payload', async () => {
      const key = randomUUID();
      const settled = await trackedConcurrent(direct, [
        { label: 'same-key-a', actor: actorFor(users.idempotent), input: slot(8, key) },
        { label: 'same-key-b', actor: actorFor(users.idempotent), input: slot(8, key) },
      ]);
      assert.equal(settled.filter(result => result.status === 'fulfilled').length, 2);
      assert.equal(new Set(settled.map(result => result.value.data.id)).size, 1);
      const recovered = await direct.byCreateRequest(actorFor(users.idempotent), key);
      assert.equal(recovered.data.id, settled[0].value.data.id);
      await assert.rejects(direct.create(actorFor(users.idempotent), slot(9, key)), error => errorCode(error) === 'IDEMPOTENCY_KEY_REUSED');
    });

    await t.test('pending limit is serialized across different slots', async () => {
      await trackedBooking(direct, actorFor(users.limit), slot(10), 'limit-first');
      const settled = await trackedConcurrent(direct, [
        { label: 'limit-race-a', actor: actorFor(users.limit), input: slot(11) },
        { label: 'limit-race-b', actor: actorFor(users.limit), input: slot(12) },
      ]);
      assert.equal(settled.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal(errorCode(settled.find(result => result.status === 'rejected').reason), 'PENDING_BOOKING_LIMIT_REACHED');
      assert.equal(await prisma.booking.count({ where: {
        customer_id: users.limit.id, booking_flow_version: 3, booking_flow_variant: BOOKING_V3_VARIANT_DIRECT,
        status: 'PENDING_CONFIRMATION',
      } }), 2);
    });

    await t.test('direct booking needs no bank, never expires, and snapshots contact', async () => {
      const made = await trackedBooking(direct, actorFor(users.cancel), slot(13), 'direct-contract');
      const row = await prisma.booking.findUnique({ where: { id: BigInt(made.data.id) } });
      assert.equal(made.data.status, 'PENDING_CONFIRMATION');
      assert.equal(row.expires_at, null);
      assert.equal(row.confirmation_expires_at, null);
      assert.equal(row.bank_name_snapshot, null);
      assert.equal(row.bank_bin_snapshot, null);
      assert.equal(row.account_number_snapshot, null);
      assert.equal(row.transfer_reference_snapshot, null);
      assert.equal(row.facility_phone_snapshot, '0900000000');
      assert.equal(row.facility_zalo_snapshot, '0900000000');
    });

    await t.test('owner confirm and customer cancel race has one valid terminal result', async () => {
      const made = await trackedBooking(direct, actorFor(users.race), slot(14), 'confirm-cancel-race');
      const bookingId = BigInt(made.data.id);
      const settled = await Promise.allSettled([
        ownerPayments.confirmBooking(ownerActor, bookingId),
        direct.cancel(actorFor(users.race), bookingId, { reason: 'Khách đổi kế hoạch', deposit_transfer_status: 'NOT_TRANSFERRED' }),
      ]);
      assert.equal(settled.filter(result => result.status === 'fulfilled').length, 1);
      const final = await prisma.booking.findUnique({ where: { id: bookingId } });
      assert.ok(['CONFIRMED', 'CANCELLED'].includes(final.status));
      assert.equal(await prisma.courtSlotLock.count({ where: { bookingSlot: { booking_id: bookingId } } }), final.status === 'CONFIRMED' ? 1 : 0);
      assert.equal(await prisma.bookingReconciliationEvent.count({ where: {
        booking_id: bookingId, action: { in: ['OWNER_DIRECT_DEPOSIT_CONFIRMED', 'CUSTOMER_DIRECT_BOOKING_CANCELLED'] },
      } }), 1);
    });

    await t.test('customer and owner cancellation release only their booking locks', async () => {
      const customerMade = await trackedBooking(direct, actorFor(users.outsider), slot(15), 'customer-cancel');
      const ownerMade = await trackedBooking(direct, actorFor(users['slot-b']), slot(16), 'owner-cancel');
      const customerId = BigInt(customerMade.data.id);
      const ownerId = BigInt(ownerMade.data.id);
      await direct.cancel(actorFor(users.outsider), customerId, { reason: 'Không tiếp tục đặt', deposit_transfer_status: 'NOT_TRANSFERRED' });
      assert.equal(await prisma.courtSlotLock.count({ where: { bookingSlot: { booking_id: customerId } } }), 0);
      assert.equal(await prisma.courtSlotLock.count({ where: { bookingSlot: { booking_id: ownerId } } }), 1);
      await ownerPayments.cancelBooking(ownerActor, ownerId, { reason: 'Không thể phục vụ', deposit_received: false });
      assert.equal(await prisma.courtSlotLock.count({ where: { bookingSlot: { booking_id: ownerId } } }), 0);
      assert.equal(await prisma.notification.count({ where: { booking_id: { in: [customerId, ownerId] } } }), 4);
    });

    await t.test('ownership and role authorization fail closed', async () => {
      const made = await trackedBooking(direct, actorFor(users['slot-a']), slot(17), 'authorization');
      const bookingId = BigInt(made.data.id);
      await assert.rejects(direct.detail(actorFor(users.outsider), bookingId), error => errorCode(error) === 'RESOURCE_NOT_FOUND');
      await assert.rejects(ownerPayments.confirmBooking(otherOwnerActor, bookingId));
      await assert.rejects(ownerPayments.confirmBooking(adminActor, bookingId));
      assert.equal((await prisma.booking.findUnique({ where: { id: bookingId } })).status, 'PENDING_CONFIRMATION');
    });

    await updateRehearsalManifest(manifestPath, manifest => { manifest.status.TEST_FAILURE = 'PASS'; return manifest; });
  } catch (error) {
    testFailure = error;
  } finally {
    try {
      await synchronizeManifestRecords();
      await prisma.$transaction(async tx => {
        if (ids.bookings.length) {
          await tx.notification.deleteMany({ where: { booking_id: { in: ids.bookings } } });
          await tx.$executeRawUnsafe('DELETE FROM booking_reconciliation_events WHERE booking_id = ANY($1::bigint[])', ids.bookings.map(String));
          await tx.courtSlotLock.deleteMany({ where: { bookingSlot: { booking_id: { in: ids.bookings } } } });
          await tx.refund.deleteMany({ where: { booking_id: { in: ids.bookings } } });
          await tx.paymentProof.deleteMany({ where: { booking_id: { in: ids.bookings } } });
          await tx.bookingSlot.deleteMany({ where: { booking_id: { in: ids.bookings } } });
          await tx.booking.deleteMany({ where: { id: { in: ids.bookings } } });
        }
        await tx.cancellationPolicy.deleteMany({ where: { facility_id: { in: ids.facilities } } });
        await tx.priceRule.deleteMany({ where: { facility_id: { in: ids.facilities } } });
        await tx.court.deleteMany({ where: { id: { in: ids.courts } } });
        await tx.facility.deleteMany({ where: { id: { in: ids.facilities } } });
        await tx.ownerProfile.deleteMany({ where: { user_id: { in: ids.users } } });
        await tx.ownerRequest.deleteMany({ where: { OR: [{ user_id: { in: ids.users } }, { reviewed_by: { in: ids.users } }] } });
        await tx.authSession.deleteMany({ where: { user_id: { in: ids.users } } });
        await tx.user.deleteMany({ where: { id: { in: ids.users } } });
      }, { maxWait: 20000, timeout: 30000 });
      assert.equal(await prisma.user.count({ where: { full_name: { startsWith: prefix } } }), 0);
      await updateRehearsalManifest(manifestPath, manifest => { manifest.status.CLEANUP_FAILURE = 'PASS'; return manifest; });
    } catch (error) {
      cleanupFailure = error;
      await updateRehearsalManifest(manifestPath, manifest => {
        manifest.status.CLEANUP_FAILURE = 'FAIL';
        manifest.failures.push({ category: 'CLEANUP_FAILURE', code: String(error?.message || 'CLEANUP_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 140) });
        return manifest;
      });
    } finally {
      await prisma.$disconnect();
    }
  }
  if (testFailure && cleanupFailure) throw new AggregateError([testFailure, cleanupFailure], 'BOOKING_V3_DIRECT_TEST_AND_CLEANUP_FAILED');
  if (testFailure) throw testFailure;
  if (cleanupFailure) throw cleanupFailure;
});
