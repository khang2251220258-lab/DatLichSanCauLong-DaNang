import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  EXPECTED_V3_MIGRATIONS,
  assertGeneratedClientV3,
  assertLiveTestApproval,
  assertLiveRehearsalIdentity,
  assertMigrationSet,
  rehearsalPgConfig,
  rehearsalTarget,
} from '../scripts/booking-v3-rehearsal-safety.js';
import { createBookingService } from '../src/modules/bookings/service.js';
import { BOOKING_V3_VARIANT_VIETQR } from '../src/modules/bookings/config.js';
import { createOwnerPaymentService } from '../src/modules/payments/owner-service.js';
import { createNotificationService } from '../src/modules/notifications/service.js';
import { input } from '../src/modules/bookings/rules.js';
import { abandonFixtureInsert, beginFixtureInsert, recordFixtureInsert, updateRehearsalManifest } from '../scripts/booking-v3-rehearsal-manifest.js';

assertLiveTestApproval(process.env);
assertGeneratedClientV3(Prisma.dmmf);
const target = rehearsalTarget(process.env, { requireApproval: true });
const config = rehearsalPgConfig(process.env, { requireApproval: true });
const adapter = new PrismaPg(config);
const prisma = new PrismaClient({ adapter, log: [] });
const manifestPath = process.env.BOOKING_V3_REHEARSAL_MANIFEST_PATH;
const prefix = process.env.BOOKING_V3_REHEARSAL_FIXTURE_PREFIX;
if (!manifestPath || !prefix || !/^TEST_V3_v3_[0-9a-f-]+$/.test(prefix)) throw new Error('BOOKING_V3_REHEARSAL_MANIFEST_REQUIRED');
const ids = { users: [], facilities: [], courts: [], bookings: [] };
const qrStorage = { privateUrl() { return null; } };

const actor = (session, user) => ({ id: session.id, user: { id: String(user.id), capabilities: user.capabilities || ['CUSTOMER'] } });
const time = value => new Date(`1970-01-01T${value}:00Z`);
const trackedCreate = async (table, label, create, idOf = row => row.id) => {
  const operation = await beginFixtureInsert(manifestPath, table, label);
  const row = await create();
  await recordFixtureInsert(manifestPath, operation, table, idOf(row));
  return row;
};
const trackedBookingCreate = async (service, actorValue, bookingInput, label) => {
  const operation = await beginFixtureInsert(manifestPath, 'Booking', label);
  const result = await service.create(actorValue, bookingInput);
  const id = BigInt(result.data.id);
  ids.bookings.push(id);
  await recordFixtureInsert(manifestPath, operation, 'Booking', id);
  return result;
};

async function synchronizeManifestRecords() {
  const rows = {};
  rows.User = ids.users;
  rows.Facility = ids.facilities;
  rows.Court = ids.courts;
  rows.Booking = ids.bookings;
  rows.AuthSession = ids.users.length ? (await prisma.authSession.findMany({where:{user_id:{in:ids.users}},select:{id:true}})).map(x=>x.id) : [];
  rows.OwnerRequest = ids.users.length ? (await prisma.ownerRequest.findMany({where:{OR:[{user_id:{in:ids.users}},{reviewed_by:{in:ids.users}}]},select:{id:true}})).map(x=>x.id) : [];
  rows.OwnerProfile = ids.users.length ? (await prisma.ownerProfile.findMany({where:{user_id:{in:ids.users}},select:{user_id:true}})).map(x=>x.user_id) : [];
  rows.PriceRule = ids.facilities.length ? (await prisma.priceRule.findMany({where:{facility_id:{in:ids.facilities}},select:{id:true}})).map(x=>x.id) : [];
  rows.CancellationPolicy = ids.facilities.length ? (await prisma.cancellationPolicy.findMany({where:{facility_id:{in:ids.facilities}},select:{id:true}})).map(x=>x.id) : [];
  rows.BankAccount = ids.facilities.length ? (await prisma.bankAccount.findMany({where:{facility_id:{in:ids.facilities}},select:{id:true}})).map(x=>x.id) : [];
  rows.BookingSlot = ids.bookings.length ? (await prisma.bookingSlot.findMany({where:{booking_id:{in:ids.bookings}},select:{id:true}})).map(x=>x.id) : [];
  rows.CourtSlotLock = ids.bookings.length ? (await prisma.courtSlotLock.findMany({where:{bookingSlot:{booking_id:{in:ids.bookings}}},select:{court_id:true,start_at:true}})).map(x=>`${x.court_id}:${x.start_at.toISOString()}`) : [];
  rows.PaymentProof = ids.bookings.length ? (await prisma.paymentProof.findMany({where:{booking_id:{in:ids.bookings}},select:{id:true}})).map(x=>x.id) : [];
  rows.Refund = ids.bookings.length ? (await prisma.refund.findMany({where:{booking_id:{in:ids.bookings}},select:{id:true}})).map(x=>x.id) : [];
  rows.Notification = ids.users.length ? (await prisma.notification.findMany({where:{recipient_id:{in:ids.users}},select:{id:true}})).map(x=>x.id) : [];
  rows.BookingReconciliationEvent = ids.bookings.length ? (await prisma.bookingReconciliationEvent.findMany({where:{booking_id:{in:ids.bookings}},select:{id:true}})).map(x=>x.id) : [];
  await updateRehearsalManifest(manifestPath, manifest => { for (const [table, values] of Object.entries(rows)) manifest.records[table]=values.map(String); return manifest; });
}

test('Booking V3 isolated PostgreSQL lifecycle, concurrency and compatibility', { timeout: 600000 }, async t => {
  let owner, otherOwner, customerA, customerB, admin, facility, court, sessions;
  let testFailure = null, cleanupFailure = null;
  try {
    const identity = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const [row] = await tx.$queryRawUnsafe(`SELECT current_database() database_name, current_user database_user, current_schema() schema_name,
        current_setting('transaction_read_only') read_only, inet_server_addr()::text server_address,
        inet_server_port() server_port, (SELECT oid::text FROM pg_database WHERE datname=current_database()) database_oid`);
      const migrations = await tx.$queryRawUnsafe(`SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at`);
      return { row, migrations };
    }, { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 30000 });
    assertLiveRehearsalIdentity(target, identity.row);
    assertMigrationSet(identity.migrations, EXPECTED_V3_MIGRATIONS);

    const now = (await prisma.$queryRaw`SELECT clock_timestamp() now`)[0].now;
    const makeUser = async (suffix, role = 'CUSTOMER') => {
      const email = `${prefix}-${suffix}@example.invalid`;
      const row = await trackedCreate('User', suffix, () => prisma.user.create({ data: { email, email_normalized: email.toLowerCase(), full_name: `${prefix}_${suffix}`, google_subject: `${prefix}_${suffix}`, role, status: 'ACTIVE', created_at: now } }));
      ids.users.push(row.id); return row;
    };
    owner = await makeUser('owner');
    otherOwner = await makeUser('other-owner');
    customerA = await makeUser('customer-a');
    customerB = await makeUser('customer-b');
    admin = await makeUser('admin', 'ADMIN');
    const makeSession = async user => {
      const token = randomBytes(32).toString('hex');
      return trackedCreate('AuthSession', `user-${user.id}`, () => prisma.authSession.create({ data: { user_id:user.id, token_hash:createHash('sha256').update(token).digest(), csrf_token:randomBytes(16).toString('hex'), created_at:now, expires_at:new Date(+now+86400000) } }));
    };
    sessions = [];
    for (const user of [owner, otherOwner, customerA, customerB]) sessions.push(await makeSession(user));
    for (const [index, user] of [owner, otherOwner].entries()) {
      const request = await trackedCreate('OwnerRequest', `user-${user.id}`, () => prisma.ownerRequest.create({ data: { user_id:user.id, status:'APPROVED', applicant_name_snapshot:user.full_name, applicant_email_snapshot:user.email, reviewed_by:admin.id, reviewed_at:now, created_at:now } }));
      await trackedCreate('OwnerProfile', `user-${user.id}`, () => prisma.ownerProfile.create({ data: { user_id:user.id, approved_request_id:request.id, created_at:now } }), row => row.user_id);
      user.capabilities = ['CUSTOMER','OWNER']; user.session = sessions[index];
    }
    facility = await trackedCreate('Facility','primary',() => prisma.facility.create({ data: { owner_id:owner.id, name:prefix, address:'Fixture only', district:'Phường Hải Châu', phone:'0900000000', opening_time:time('06:00'), closing_time:time('23:00'), status:'ACTIVE', created_at:now } }));
    ids.facilities.push(facility.id);
    court = await trackedCreate('Court','primary',() => prisma.court.create({ data: { facility_id:facility.id, name:`${prefix}_court`, status:'ACTIVE', created_at:now } })); ids.courts.push(court.id);
    await trackedCreate('PriceRule','primary',() => prisma.priceRule.create({ data: { facility_id:facility.id, start_time:time('06:00'), end_time:time('23:00'), hourly_rate:'80000', created_at:now } }));
    await trackedCreate('CancellationPolicy','primary',() => prisma.cancellationPolicy.create({ data: { facility_id:facility.id, cutoff_hours:0, created_at:now } }));
    await trackedCreate('BankAccount','primary',() => prisma.bankAccount.create({ data: { facility_id:facility.id, bank_name:'Vietcombank', bank_bin:'970436', account_number:'1234567890', account_holder:'FIXTURE OWNER', created_at:now } }));

    const localDate = new Date(+now + 3*86400000 + 7*3600000).toISOString().slice(0,10);
    const slot = hour => input({ court_id:String(court.id), start_at:new Date(`${localDate}T${String(hour).padStart(2,'0')}:00:00+07:00`).toISOString(), end_at:new Date(`${localDate}T${String(hour).padStart(2,'0')}:30:00+07:00`).toISOString() });
    const customerActorA = actor(sessions[2], customerA), customerActorB = actor(sessions[3], customerB);
    const ownerActor = actor(sessions[0], owner), otherOwnerActor = actor(sessions[1], otherOwner);
    const v3 = createBookingService(prisma, qrStorage, { flowVersion:3, flowVariant: BOOKING_V3_VARIANT_VIETQR });
    const ownerPayments = createOwnerPaymentService(prisma, {});

    await t.test('V1 and V2 remain usable after V3 migrations', async () => {
      const v1 = await trackedBookingCreate(createBookingService(prisma, qrStorage, { flowVersion:1 }),customerActorA,slot(7),'v1');
      const v2 = await trackedBookingCreate(createBookingService(prisma, qrStorage, { flowVersion:2 }),customerActorA,slot(8),'v2');
      assert.equal(v1.data.booking_flow_version,1); assert.equal(v2.data.booking_flow_version,2);
      assert.equal((await ownerPayments.confirmV2Booking(ownerActor, BigInt(v2.data.id))).data.booking.status,'CONFIRMED');
    });

    await t.test('V3 creates snapshot and an atomic physical slot lock', async () => {
      const made = await trackedBookingCreate(v3,customerActorA,slot(9),'snapshot'); const id=BigInt(made.data.id);
      assert.equal(made.data.status,'PENDING_PAYMENT'); assert.match(made.data.qr_image_url,/^data:image\/png;base64,/);
      assert.equal(made.data.booking_flow_version,3);
      assert.equal(made.data.total_amount,'40000');
      assert.equal(made.data.deposit_amount,'12000');
      assert.equal(made.data.remaining_amount,'28000');
      assert.equal(+new Date(made.data.expires_at)-+new Date(made.meta.server_time),15*60*1000);
      assert.equal(made.data.bank_bin_snapshot,'970436');
      assert.equal(made.data.transfer_reference,`CLDN ${made.data.id}`);
      assert.equal(await prisma.courtSlotLock.count({where:{bookingSlot:{booking_id:id}}}),1);
      const before=await prisma.booking.findUnique({where:{id}});
      await prisma.bankAccount.update({where:{facility_id:facility.id},data:{account_number:'9999999999',updated_at:now}});
      const after=await prisma.booking.findUnique({where:{id}});
      assert.equal(after.account_number_snapshot,before.account_number_snapshot);
    });

    await t.test('same-slot concurrency permits one booking only', async () => {
      const operations = [await beginFixtureInsert(manifestPath,'Booking','concurrency-a'),await beginFixtureInsert(manifestPath,'Booking','concurrency-b')];
      const settled=await Promise.allSettled([v3.create(customerActorA,slot(10)),v3.create(customerActorB,slot(10))]);
      assert.equal(settled.filter(x=>x.status==='fulfilled').length,1); assert.equal(settled.filter(x=>x.status==='rejected').length,1);
      for (let index=0;index<settled.length;index++) {
        if (settled[index].status==='fulfilled') {
          const id=BigInt(settled[index].value.data.id); ids.bookings.push(id);
          await recordFixtureInsert(manifestPath,operations[index],'Booking',id);
        } else await abandonFixtureInsert(manifestPath,operations[index]);
      }
      const success=settled.find(x=>x.status==='fulfilled').value;
      assert.equal(await prisma.courtSlotLock.count({where:{court_id:court.id,start_at:slot(10).start_at}}),1);
    });

    await t.test('unclaimed V3 expires and releases lock', async () => {
      const made=await trackedBookingCreate(v3,customerActorA,slot(11),'expiry'); const id=BigInt(made.data.id);
      await prisma.booking.update({where:{id},data:{expires_at:new Date(+now-1)}});
      const detail=await v3.detail(customerActorA,id);
      assert.equal(detail.data.status,'EXPIRED'); assert.equal(await prisma.courtSlotLock.count({where:{bookingSlot:{booking_id:id}}}),0);
    });

    await t.test('claim is idempotent, holds lock, confirms and isolates notification', async () => {
      const made=await trackedBookingCreate(v3,customerActorA,slot(12),'claim'); const id=BigInt(made.data.id);
      const claimed=await v3.claimTransfer(customerActorA,id); await v3.claimTransfer(customerActorA,id);
      assert.equal(claimed.data.status,'PENDING_CONFIRMATION');
      assert.ok(claimed.data.transfer_claimed_at);
      assert.equal(await prisma.bookingReconciliationEvent.count({where:{booking_id:id,action:'CUSTOMER_TRANSFER_CLAIMED'}}),1);
      await prisma.booking.update({where:{id},data:{expires_at:new Date(+now-3600000)}});
      assert.equal(await prisma.courtSlotLock.count({where:{bookingSlot:{booking_id:id}}}),1);
      await assert.rejects(ownerPayments.confirmV3Booking(otherOwnerActor,id));
      const confirmed=(await ownerPayments.confirmV3Booking(ownerActor,id)).data.booking;
      assert.equal(confirmed.status,'CONFIRMED');
      assert.ok(confirmed.confirmed_at);
      assert.equal(confirmed.confirmed_by_user_id,String(owner.id));
      assert.equal(await prisma.bookingReconciliationEvent.count({where:{booking_id:id,action:'OWNER_PAYMENT_CONFIRMED'}}),1);
      const notifications=createNotificationService(prisma);
      const ownerList=await notifications.list(ownerActor,{page:1,page_size:100});
      const outsiderList=await notifications.list(otherOwnerActor,{page:1,page_size:100});
      assert.ok(ownerList.data.some(item=>item.event_type==='BOOKING_V3_TRANSFER_CLAIMED'));
      assert.equal(outsiderList.data.some(item=>item.link===`/owner/bookings/${id}`),false);
    });

    await t.test('payment issue, recheck and reasoned close preserve then release lock', async () => {
      const made=await trackedBookingCreate(v3,customerActorA,slot(13),'issue'); const id=BigInt(made.data.id);
      await v3.claimTransfer(customerActorA,id);
      assert.equal((await ownerPayments.reportV3PaymentIssue(ownerActor,id,'Chưa tìm thấy giao dịch')).data.booking.status,'PAYMENT_ISSUE');
      assert.equal(await prisma.courtSlotLock.count({where:{bookingSlot:{booking_id:id}}}),1);
      await v3.requestPaymentRecheck(customerActorA,id);
      assert.equal((await ownerPayments.closeV3PaymentIssue(ownerActor,id,'Đã kiểm tra và không nhận được tiền')).data.booking.status,'REJECTED');
      assert.equal(await prisma.courtSlotLock.count({where:{bookingSlot:{booking_id:id}}}),0);
    });

    await t.test('confirmed V3 cancellation creates refund only with reconciliation evidence', async () => {
      const made=await trackedBookingCreate(v3,customerActorA,slot(14),'cancel'); const id=BigInt(made.data.id);
      await v3.claimTransfer(customerActorA,id); await ownerPayments.confirmV3Booking(ownerActor,id);
      const cancelled=await ownerPayments.cancelBooking(ownerActor,id,'Fixture cancellation');
      assert.equal(cancelled.data.booking.status,'CANCELLED'); assert.equal(cancelled.data.refund.status,'PENDING');
      assert.equal(await prisma.paymentProof.count({where:{booking_id:id}}),0);
      assert.equal(await prisma.courtSlotLock.count({where:{bookingSlot:{booking_id:id}}}),0);
    });
    await updateRehearsalManifest(manifestPath, manifest => { manifest.status.TEST_FAILURE='PASS'; return manifest; });
  } catch (error) {
    testFailure = error;
  } finally {
    try {
      await synchronizeManifestRecords();
      await prisma.$transaction(async tx => {
        await tx.notification.deleteMany({where:{OR:[{recipient_id:{in:ids.users}},{booking_id:{in:ids.bookings}}]}});
        if (ids.bookings.length) await tx.$executeRawUnsafe('DELETE FROM booking_reconciliation_events WHERE booking_id = ANY($1::bigint[])', ids.bookings.map(String));
        await tx.courtSlotLock.deleteMany({where:{court_id:{in:ids.courts}}});
        await tx.refund.deleteMany({where:{booking_id:{in:ids.bookings}}});
        await tx.paymentProof.deleteMany({where:{booking_id:{in:ids.bookings}}});
        await tx.bookingSlot.deleteMany({where:{booking_id:{in:ids.bookings}}});
        await tx.booking.deleteMany({where:{id:{in:ids.bookings}}});
        await tx.cancellationPolicy.deleteMany({where:{facility_id:{in:ids.facilities}}});
        await tx.bankAccount.deleteMany({where:{facility_id:{in:ids.facilities}}});
        await tx.priceRule.deleteMany({where:{facility_id:{in:ids.facilities}}});
        await tx.court.deleteMany({where:{id:{in:ids.courts}}});
        await tx.facility.deleteMany({where:{id:{in:ids.facilities}}});
        await tx.ownerProfile.deleteMany({where:{user_id:{in:ids.users}}});
        await tx.ownerRequest.deleteMany({where:{OR:[{user_id:{in:ids.users}},{reviewed_by:{in:ids.users}}]}});
        await tx.authSession.deleteMany({where:{user_id:{in:ids.users}}});
        await tx.user.deleteMany({where:{id:{in:ids.users}}});
      },{maxWait:20000,timeout:30000});
      assert.equal(await prisma.user.count({where:{full_name:{startsWith:prefix}}}),0);
      await updateRehearsalManifest(manifestPath, manifest => { manifest.status.CLEANUP_FAILURE='PASS'; return manifest; });
    } catch (error) {
      await updateRehearsalManifest(manifestPath, manifest => { manifest.status.CLEANUP_FAILURE='FAIL'; manifest.failures.push({category:'CLEANUP_FAILURE',code:String(error?.message||'CLEANUP_FAILED').replace(/[^A-Z0-9_]/gi,'_').slice(0,140)}); return manifest; });
      cleanupFailure = error;
    } finally { await prisma.$disconnect(); }
  }
  if (testFailure && cleanupFailure) throw new AggregateError([testFailure, cleanupFailure], 'BOOKING_V3_TEST_AND_CLEANUP_FAILED');
  if (testFailure) throw testFailure;
  if (cleanupFailure) throw cleanupFailure;
});
