import test from 'node:test';
import assert from 'node:assert/strict';

import { BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT, BOOKING_V3_VARIANT_VIETQR,
  bookingDirectPendingLimit, bookingV3FlowVariant } from '../src/modules/bookings/config.js';
import { present } from '../src/modules/bookings/dto.js';
import { fail, input } from '../src/modules/bookings/rules.js';
import { createBookingHttpStatus, createBookingService } from '../src/modules/bookings/service.js';
import { courtInclude } from '../src/modules/bookings/transaction.js';
import { apiError } from '../src/modules/auth/routes.js';

const now = new Date('2030-01-01T00:00:00.000Z');
const requestId = '123e4567-e89b-42d3-a456-426614174000';
const body = { court_id: '10', start_at: '2030-01-01T02:00:00.000Z', end_at: '2030-01-01T03:00:00.000Z', create_request_id: requestId };
const parsed = input(body, { directContact: true });
const actor = { id: 'session-3', user: { id: '3' } };

test('Customer list projects TERMS_V2 on compatible schemas while retaining owner scoping',async()=>{
  const {db,tx}=fakeDatabase();
  tx.$executeRaw=async()=>{};
  const row=fixtureRow({booking_contract:'TERMS_V2',accepted_terms_text:'Published terms',
    accepted_terms_revision:requestId,terms_accepted_at:now,deposit_amount:null,remaining_amount:null,facility_zalo_snapshot:null});
  tx.booking.findMany=async({where,select})=>{
    assert.deepEqual(where,{customer_id:3n});
    return [Object.fromEntries(Object.keys(select).filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]))];
  };
  tx.booking.count=async()=>1;
  const query={page:1,page_size:20};
  const modern=await service(db,{bookingTermsV2SchemaVerified:true}).list(actor,query);
  assert.equal(modern.data[0].booking_contract,'TERMS_V2');
  assert.equal(modern.data[0].accepted_terms.revision,requestId);
  assert.equal(modern.data[0].deposit_amount,null);
  assert.equal(modern.data[0].facility_contact.zalo,null);
  const historical=await service(db).list(actor,query);
  assert.equal(Object.hasOwn(historical.data[0],'booking_contract'),false);
});

test('one-time writer performs no writes for incompatible authoritative roles or inactive sessions',async()=>{
  for(const [role,status,revoked_at,http] of [
    ['OWNER','ACTIVE',null,403],['ADMIN','ACTIVE',null,403],
    ['CUSTOMER','LOCKED',null,401],['CUSTOMER','ACTIVE',now,401],
  ]){
    const {db,tx,calls}=fakeDatabase();
    const session=await tx.authSession.findUnique();
    tx.authSession.findUnique=async()=>({...session,revoked_at,user:{...session.user,role,status}});
    await assert.rejects(service(db).create({...actor,user:{...actor.user,role:'CUSTOMER'}},parsed),{status:http});
    assert.equal(calls.create,0);
    for(const key of ['slots','locks','notifications','events']) assert.deepEqual(calls[key],[]);
  }
});

test('persisted TERMS_V2 blocks transfer claim, recheck and legacy refund-producing cancellation', async () => {
  const existing=fixtureRow({booking_contract:'TERMS_V2',status:'CONFIRMED'});
  const {db,tx,calls}=fakeDatabase({existing});
  db.booking=tx.booking;
  const court=await tx.court.findUnique();
  tx.booking.findFirst=async()=>({...existing,court});
  const forbidden=()=>assert.fail('unexpected financial write');
  tx.refund={create:forbidden};
  tx.paymentProof={create:forbidden};
  tx.courtSlotLock.deleteMany=forbidden;
  const bookings=service(db);
  await assert.rejects(bookings.claimTransfer(actor,existing.id),{code:'INVALID_BOOKING_FLOW'});
  await assert.rejects(bookings.requestPaymentRecheck(actor,existing.id),{code:'INVALID_BOOKING_FLOW'});
  await assert.rejects(bookings.cancel(actor,existing.id,'Cancel'),{code:'INVALID_BOOKING_FLOW'});
  assert.equal(calls.update,0);
  assert.equal(calls.events.length,0);
  assert.equal(calls.notifications.length,0);
});

test('schema capability preserves TERMS_V2 recovery while creation remains disabled', async () => {
  const existing = fixtureRow({ booking_contract: 'TERMS_V2', accepted_terms_text: 'Published terms',
    accepted_terms_revision: requestId, terms_accepted_at: now, deposit_amount: null, remaining_amount: null });
  const { db, tx, calls } = fakeDatabase({ existing });
  const originalFind = tx.booking.findFirst;
  tx.booking.findFirst = async args => {
    assert.equal(args.select.accepted_terms_revision, true);
    return originalFind(args);
  };
  assert.throws(() => service(db, { bookingTermsV2Enabled: true }), /TERMS_V2_SCHEMA_NOT_VERIFIED/);
  assert.throws(() => service(db, { bookingTermsV2Enabled: true, bookingTermsV2SchemaVerified: true }), /TERMS_V2_REQUIRES_EXCLUSIVE_ROLES/);
  const bookings = service(db, { bookingTermsV2SchemaVerified: true });
  const recovered = await bookings.byCreateRequest(actor, requestId);
  assert.equal(recovered.data.accepted_terms.text, 'Published terms');
  assert.equal(recovered.data.deposit_amount, null);
  await assert.rejects(bookings.create(actor, parsed), { code: 'BOOKING_CREATION_DISABLED' });
  assert.equal(calls.create, 0);
});

test('TERMS_V2 one-time create uses the locked revision and replays without reading newer terms', async () => {
  const revision = '123e4567-e89b-42d3-a456-426614174001';
  const termsInput = input({ ...body, terms_accepted: true, terms_revision: revision }, { directContact: true, termsV2: true });
  const { db, tx, calls } = fakeDatabase({ zalo: null });
  tx.facility = { findUnique: async () => ({ booking_terms_text: 'Published terms', booking_terms_revision: revision }) };
  tx.bookingSeries = { count: async () => 0 };
  const bookings = service(db, { bookingTermsV2Enabled: true, bookingTermsV2SchemaVerified: true, exclusiveRoles: true });
  const result = await bookings.create(actor, termsInput);
  assert.equal(result.data.total_amount, '80000');
  assert.equal(result.data.deposit_amount, null);
  assert.equal(result.data.remaining_amount, null);
  assert.equal(result.data.accepted_terms.text, 'Published terms');
  assert.equal(result.data.facility_contact.zalo, null);
  const stored = await tx.booking.findUnique({});
  tx.booking.findFirst = async () => stored;
  tx.facility.findUnique = async () => assert.fail('Replay must not read the current terms');
  tx.bookingSeries.count = async () => assert.fail('Replay must not consume pending capacity');
  assert.equal(createBookingHttpStatus(await bookings.create(actor, termsInput)), 200);
  await assert.rejects(bookings.create(actor, { ...termsInput, terms_revision: requestId }), { code: 'IDEMPOTENCY_KEY_REUSED' });
  assert.equal(calls.create, 1);
  assert.deepEqual(calls.events, []);
  assert.equal(calls.notifications.length, 1);
});

function fixtureRow(data = {}) {
  return {
    id: 50n, court_id: 10n, customer_id: 3n, booking_flow_version: BOOKING_FLOW_V3,
    booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, create_request_id: requestId,
    status: 'PENDING_CONFIRMATION', start_at: parsed.start_at, end_at: parsed.end_at,
    expires_at: null, confirmation_expires_at: null, created_at: now,
    total_amount: '80000', deposit_amount: '24000', remaining_amount: '56000',
    facility_name_snapshot: 'Demo facility', facility_address_snapshot: 'Da Nang', court_name_snapshot: 'Court 1',
    facility_phone_snapshot: '0900000000', facility_zalo_snapshot: '0900000001',
    bank_name_snapshot: null, bank_bin_snapshot: null, account_number_snapshot: null, account_holder_snapshot: null,
    transfer_reference_snapshot: null, qr_image_path_snapshot: null,
    transfer_claimed_at: null, payment_issue_reported_at: null, payment_issue_reason: null,
    payment_recheck_requested_at: null, payment_issue_closed_at: null, payment_issue_close_reason: null,
    cancellation_cutoff_hours_snapshot: 2, confirmed_at: null, confirmed_by_user_id: null, completed_at: null,
    cancelled_at: null, cancelled_by: null, cancellation_reason: null, refund: null,
    slots: [{ start_at: parsed.start_at, end_at: parsed.end_at, hourly_rate_snapshot: '80000', slot_amount: '40000' },
      { start_at: new Date(+parsed.start_at + 1800000), end_at: parsed.end_at, hourly_rate_snapshot: '80000', slot_amount: '40000' }],
    ...data,
  };
}

function fakeDatabase({ existing = null, pending = 0, occupied = 0, phone = '0900000000', zalo = '0900000001', slotError = null,
  bookingEligibility = 'BOOKABLE', classification = null, externalKey = null, disclosure = null } = {}) {
  const calls = { bank: 0, create: 0, update: 0, events: [], notifications: [], slots: [], locks: [], readOnly: 0,
    pendingWhere: null };
  let createdData = null;
  const facility = {
    id: 20n, owner_id: 2n, status: 'ACTIVE', name: 'Demo facility', address: 'Da Nang', phone, zalo_contact: zalo,
    booking_eligibility: bookingEligibility, data_classification: classification,
    opening_time: new Date('1970-01-01T06:00:00.000Z'), closing_time: new Date('1970-01-01T22:00:00.000Z'),
    owner: { user: { status: 'ACTIVE' } },
  };
  const court = { id: 10n, facility_id: 20n, status: 'ACTIVE', name: 'Court 1', facility };
  const session = { id: actor.id, user_id: 3n, revoked_at: null, expires_at: new Date('2031-01-01T00:00:00.000Z'),
    user: { status: 'ACTIVE', role: 'CUSTOMER' } };
  const selected = () => existing ?? fixtureRow(createdData ?? {});
  const tx = {
    $queryRaw: async strings => {
      const sql = strings.join(' ');
      if (sql.includes('clock_timestamp')) return [{ now }];
      if (sql.includes("to_jsonb(f)->>'booking_eligibility'")) return [{
        booking_eligibility: facility.booking_eligibility,
        data_classification: facility.data_classification,
        external_key: externalKey,
        demo_disclosure: disclosure,
      }];
      if (sql.includes('FROM bookings')) return [];
      return [];
    },
    $executeRaw: async () => { calls.readOnly += 1; return 0; },
    authSession: { findUnique: async () => session },
    court: { findUnique: async () => court },
    booking: {
      findFirst: async args => args.where.create_request_id ? existing : selected(),
      count: async args => {
        if (args.where.booking_flow_variant === BOOKING_V3_VARIANT_DIRECT) {
          calls.pendingWhere = args.where;
          return pending;
        }
        return occupied;
      },
      create: async ({ data }) => { calls.create += 1; createdData = data; return { id: 50n, ...data }; },
      update: async () => { calls.update += 1; throw new Error('DIRECT_BOOKING_MUST_NOT_UPDATE_TRANSFER_REFERENCE'); },
      findUnique: async () => selected(),
      updateMany: async () => ({ count: 0 }),
    },
    courtBlock: { count: async () => 0 },
    priceRule: { findMany: async () => [{ start_time: new Date('1970-01-01T06:00:00.000Z'),
      end_time: new Date('1970-01-01T22:00:00.000Z'), hourly_rate: '80000' }] },
    bankAccount: { findUnique: async () => { calls.bank += 1; throw new Error('DIRECT_BOOKING_MUST_NOT_READ_BANK'); } },
    cancellationPolicy: { findUnique: async () => ({ cutoff_hours: 2 }) },
    bookingSlot: {
      createMany: async ({ data }) => { calls.slots = data; return { count: data.length }; },
      findMany: async () => calls.slots.map((slot, index) => ({ id: BigInt(101 + index), start_at: slot.start_at })),
    },
    courtSlotLock: {
      createMany: async ({ data }) => { if (slotError) throw slotError; calls.locks = data; return { count: data.length }; },
      deleteMany: async () => ({ count: 0 }),
    },
    bookingReconciliationEvent: { create: async ({ data }) => { calls.events.push(data); return data; } },
    notification: { create: async ({ data }) => { calls.notifications.push(data); return data; } },
  };
  const db = {
    court: { findUnique: async () => court },
    $transaction: async callback => callback(tx),
  };
  return { db, tx, calls };
}

function service(db, overrides = {}) {
  return createBookingService(db, undefined, { flowVersion: BOOKING_FLOW_V3,
    flowVariant: BOOKING_V3_VARIANT_DIRECT, directPendingLimit: 2, ...overrides });
}

test('Direct-contact configuration is explicit and the pending limit is bounded', () => {
  assert.equal(bookingV3FlowVariant(BOOKING_V3_VARIANT_DIRECT, 3), BOOKING_V3_VARIANT_DIRECT);
  assert.equal(bookingV3FlowVariant(BOOKING_V3_VARIANT_VIETQR, 3), BOOKING_V3_VARIANT_VIETQR);
  assert.throws(() => bookingV3FlowVariant(undefined, 3), /BOOKING_V3_FLOW_VARIANT_REQUIRED/);
  assert.throws(() => bookingV3FlowVariant(BOOKING_V3_VARIANT_DIRECT, 2), /BOOKING_V3_FLOW_VARIANT_WITHOUT_V3/);
  assert.equal(bookingDirectPendingLimit(undefined), 2);
  assert.equal(bookingDirectPendingLimit('10'), 10);
  for (const value of ['0', '11', '1.5', 'x']) assert.throws(() => bookingDirectPendingLimit(value), /BOOKING_DIRECT_PENDING_LIMIT_INVALID/);
});

test('Booking court reads remain compatible with a seven-migration Facility table', () => {
  assert.deepEqual(Object.keys(courtInclude.facility.select).sort(), [
    'address', 'closing_time', 'id', 'name', 'opening_time', 'owner', 'owner_id', 'phone', 'status', 'zalo_contact',
  ]);
  for (const migration8Field of ['external_key', 'data_classification', 'booking_eligibility', 'demo_disclosure']) {
    assert.equal(Object.hasOwn(courtInclude.facility.select, migration8Field), false);
  }
});

test('Direct-contact create input requires one canonical UUID and legacy input stays unchanged', () => {
  assert.deepEqual(parsed, { court_id: 10n, start_at: new Date(body.start_at), end_at: new Date(body.end_at), create_request_id: requestId });
  assert.throws(() => input({ ...body, create_request_id: 'not-a-uuid' }, { directContact: true }), error => error.code === 'VALIDATION_ERROR');
  assert.throws(() => input({ court_id: body.court_id, start_at: body.start_at, end_at: body.end_at }, { directContact: true }), error => error.code === 'VALIDATION_ERROR');
  assert.doesNotThrow(() => input({ court_id: body.court_id, start_at: body.start_at, end_at: body.end_at }));
});

test('Direct-contact create atomically snapshots contacts, locks slots, writes audit and notification without bank access', async () => {
  const { db, calls } = fakeDatabase();
  const response = await service(db).create(actor, parsed);
  assert.equal(createBookingHttpStatus(response), 201);
  assert.equal(response.data.status, 'PENDING_CONFIRMATION');
  assert.equal(response.data.expires_at, null);
  assert.equal(response.data.confirmation_expires_at, null);
  assert.equal(response.data.create_request_id, requestId);
  assert.deepEqual(response.data.facility_contact, { phone: '0900000000', zalo: '0900000001' });
  assert.equal(Object.hasOwn(response.data, 'bank_name_snapshot'), false);
  assert.equal(Object.hasOwn(response.data, 'qr_image_url'), false);
  assert.equal(calls.bank, 0);
  assert.equal(calls.update, 0);
  assert.equal(calls.create, 1);
  assert.equal(calls.slots.length, 2);
  assert.equal(calls.locks.length, 2);
  assert.deepEqual(calls.events.map(value => value.action), ['CUSTOMER_DIRECT_BOOKING_CREATED']);
  assert.deepEqual(calls.notifications.map(value => value.event_type), ['BOOKING_DIRECT_CREATED']);
});

test('A matching create_request_id replays the authoritative booking without duplicate side effects', async () => {
  const { db, calls } = fakeDatabase({ existing: fixtureRow() });
  const response = await service(db).create(actor, parsed);
  assert.equal(createBookingHttpStatus(response), 200);
  assert.equal(response.data.id, '50');
  assert.equal(calls.create, 0);
  assert.equal(calls.events.length, 0);
  assert.equal(calls.notifications.length, 0);
  assert.equal(calls.slots.length, 0);
});

test('A reused idempotency key with different canonical intent fails closed', async () => {
  const existing = fixtureRow({ end_at: new Date(+parsed.end_at + 1800000) });
  const { db, calls } = fakeDatabase({ existing });
  await assert.rejects(service(db).create(actor, parsed), error => error.code === 'IDEMPOTENCY_KEY_REUSED' && error.status === 409);
  assert.equal(calls.create, 0);
});

test('Pending limit counts only Direct pending bookings and honors configured limits 1, 2 and 3', async () => {
  for (const limit of [1, 2, 3]) {
    const below = fakeDatabase({ pending: limit - 1 });
    await service(below.db, { directPendingLimit: limit }).create(actor, parsed);
    assert.equal(below.calls.create, 1);
    const atLimit = fakeDatabase({ pending: limit });
    await assert.rejects(service(atLimit.db, { directPendingLimit: limit }).create(actor, parsed), error => error.code === 'PENDING_BOOKING_LIMIT_REACHED');
    assert.equal(atLimit.calls.create, 0);
  }
});

test('Default pending cap allows counts 0 and 1, but rejects 2 and 3 without booking or slot side effects', async () => {
  for (const pending of [0, 1, 2, 3]) {
    const value = fakeDatabase({ pending });
    if (pending < 2) {
      await service(value.db).create(actor, parsed);
      assert.equal(value.calls.create, 1);
      assert.equal(value.calls.locks.length, 2);
    } else {
      await assert.rejects(service(value.db).create(actor, parsed), error =>
        error.code === 'PENDING_BOOKING_LIMIT_REACHED' && error.status === 409);
      assert.equal(value.calls.create, 0);
      assert.equal(value.calls.slots.length, 0);
      assert.equal(value.calls.locks.length, 0);
      assert.equal(value.calls.events.length, 0);
      assert.equal(value.calls.notifications.length, 0);
    }
    assert.deepEqual(value.calls.pendingWhere, {
      customer_id: 3n,
      booking_flow_version: BOOKING_FLOW_V3,
      booking_flow_variant: BOOKING_V3_VARIANT_DIRECT,
      status: 'PENDING_CONFIRMATION',
    });
  }
});

test('Pending booking limit is serialized as an exact HTTP 409 API error contract', () => {
  const response = {
    statusCode: null,
    payload: null,
    status(value) { this.statusCode = value; return this; },
    json(value) { this.payload = value; return this; },
    set() { return this; },
  };
  apiError(fail('PENDING_BOOKING_LIMIT_REACHED'), null, response, null);
  assert.equal(response.statusCode, 409);
  assert.equal(response.payload.error.code, 'PENDING_BOOKING_LIMIT_REACHED');
  assert.equal(typeof response.payload.error.message, 'string');
  assert.deepEqual(response.payload.error.details, {});
});

test('Invalid owner contact fails before booking creation', async () => {
  const invalidContact = fakeDatabase({ phone: 'not-a-phone' });
  await assert.rejects(service(invalidContact.db).create(actor, parsed), error => error.code === 'DIRECT_CONTACT_NOT_CONFIGURED');
  assert.equal(invalidContact.calls.create, 0);
});

test('PREVIEW_ONLY and malformed demo eligibility fail before booking, slot or lock writes', async () => {
  for (const options of [
    { bookingEligibility:'PREVIEW_ONLY',classification:'SYNTHETIC_GRADUATION_DEMO',code:'FACILITY_PREVIEW_ONLY' },
    { bookingEligibility:'BOOKABLE',classification:'SYNTHETIC_GRADUATION_DEMO',code:'FACILITY_BOOKING_ELIGIBILITY_INVALID' },
    { bookingEligibility:'BOOKABLE',classification:'SYNTHETIC_GRADUATION_DEMO',externalKey:'DEMO-FAC-051',disclosure:'Demo',code:'FACILITY_BOOKING_ELIGIBILITY_INVALID' },
    { bookingEligibility:'UNKNOWN',classification:null,code:'FACILITY_BOOKING_ELIGIBILITY_INVALID' },
  ]) {
    const value=fakeDatabase(options);
    await assert.rejects(service(value.db).create(actor,parsed),error=>error.code===options.code&&error.status===409);
    assert.equal(value.calls.create,0);assert.equal(value.calls.slots.length,0);assert.equal(value.calls.locks.length,0);
  }
});

test('Approved primary synthetic facility uses the normal booking and slot-lock path', async () => {
  const value = fakeDatabase({ classification:'SYNTHETIC_GRADUATION_DEMO', externalKey:'DEMO-FAC-050', disclosure:'Demo' });
  await service(value.db).create(actor, parsed);
  assert.equal(value.calls.create, 1);
  assert.equal(value.calls.locks.length, 2);
});

test('Overlapping intervals and physical same-slot uniqueness conflicts remain fail-closed', async () => {
  const overlapping = fakeDatabase({ occupied: 1 });
  await assert.rejects(service(overlapping.db).create(actor, parsed), error => error.code === 'SLOT_UNAVAILABLE');
  assert.equal(overlapping.calls.create, 0);

  const physicalConflict = fakeDatabase({ slotError: { code: 'P2002', meta: { modelName: 'CourtSlotLock', target: 'court_slot_locks_pkey' } } });
  await assert.rejects(service(physicalConflict.db).create(actor, parsed), error => error.code === 'SLOT_UNAVAILABLE');
});

test('Recovery lookup is read-only, owner-scoped and returns only Direct V3 by create_request_id', async () => {
  const { db, tx, calls } = fakeDatabase();
  let observedWhere;
  tx.booking.findFirst = async args => { observedWhere = args.where; return fixtureRow(); };
  const response = await service(db).byCreateRequest(actor, requestId);
  assert.equal(response.data.id, '50');
  assert.equal(calls.readOnly, 1);
  assert.deepEqual(observedWhere, { customer_id: 3n, booking_flow_version: 3,
    booking_flow_variant: BOOKING_V3_VARIANT_DIRECT, create_request_id: requestId });
});

test('Recovery lookup does not disclose another customer booking', async () => {
  const { db, tx } = fakeDatabase();
  tx.booking.findFirst = async args => args.where.customer_id === 3n ? null : fixtureRow();
  await assert.rejects(service(db).byCreateRequest(actor, requestId), error => error.status === 404 && error.code === 'RESOURCE_NOT_FOUND');
});

test('Direct DTO never exposes historical VietQR fields', () => {
  const data = present(fixtureRow(), now);
  for (const key of ['bank_name_snapshot', 'bank_bin_snapshot', 'account_number_snapshot', 'account_holder_snapshot',
    'transfer_reference_snapshot', 'transfer_reference', 'qr_image_url']) assert.equal(Object.hasOwn(data, key), false);
  assert.deepEqual(data.facility_contact, { phone: '0900000000', zalo: '0900000001' });
  assert.equal(Object.hasOwn(data, 'facility_phone_snapshot'), false);
  assert.equal(Object.hasOwn(data, 'facility_zalo_snapshot'), false);
});

test('an existing court block prevents one-time creation and all slot writes', async () => {
  const {db,tx,calls} = fakeDatabase();
  let reads = 0;
  tx.courtBlock.count = async ({where}) => {
    assert.ok(where.start_at.lt instanceof Date);
    assert.ok(where.end_at.gt instanceof Date);
    reads++;
    return 1;
  };
  await assert.rejects(service(db).create(actor,parsed),{code:'SLOT_UNAVAILABLE'});
  assert.equal(reads,1);
  assert.equal(calls.create,0);
  assert.deepEqual(calls.slots,[]);
  assert.deepEqual(calls.locks,[]);
});
