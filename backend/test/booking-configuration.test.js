import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRules, replaceRules } from '../src/modules/pricing/rules.js';
import { contactInput, policyInput, noQuery } from '../src/modules/facilities/booking-configuration/validation.js';
import { createBookingConfigurationService } from '../src/modules/facilities/booking-configuration/service.js';

const rule = { start_time: '06:00', end_time: '10:00', hourly_rate: 50000 };
const facility = { id: 1n, opening_time: new Date('1970-01-01T06:00:00Z'), closing_time: new Date('1970-01-01T22:00:00Z') };
test('Config price: empty, touching, sorting, numeric limits and time bounds', () => {
  assert.deepEqual(validateRules({ rules: [] }, facility), []);
  const touching = { ...rule, start_time: '10:00', end_time: '22:00', hourly_rate: 999999999999 };
  assert.deepEqual(validateRules({ rules: [touching, rule] }, facility), [rule, touching]);
  for (const hourly_rate of [0, -1, 1.2, NaN, Infinity, '50000', '50.000đ', 1000000000000, null]) assert.throws(() => validateRules({ rules: [{ ...rule, hourly_rate }] }, facility), { code: 'INVALID_PRICE_RULE' });
  for (const start_time of ['6:00', '06:15', '06:00:00', '06:00Z', '24:00', '2026-01-01T06:00', '05:30', '10:00', '22:30']) assert.throws(() => validateRules({ rules: [{ ...rule, start_time }] }, facility), { status: 422 });
  assert.throws(() => validateRules({ rules: [{ ...rule, end_time: '22:30' }] }, facility), { code: 'INVALID_PRICE_RULE' });
});
test('Config price: full allowlist, max count, overlap and exact duplicates', () => {
  for (const body of [null, [], {}, { rules: null }, { rules: {} }, { rules: [], extra: 1 }, { rules: Array(49).fill(rule) }, { rules: [null] }, { rules: [{}] }, { rules: [{ ...rule, id: '1' }] }]) assert.throws(() => validateRules(body, facility), { code: 'INVALID_PRICE_RULE' });
  for (const second of [rule, { ...rule, start_time: '08:00', end_time: '12:00' }, { ...rule, start_time: '06:30', end_time: '07:00' }]) assert.throws(() => validateRules({ rules: [rule, second] }, facility), { code: 'PRICE_RULE_OVERLAP' });
});
test('Config price: rejected full set cannot reach delete or insert', async () => {
  let wrote = false;
  const tx = { priceRule: { deleteMany() { wrote = true; }, createMany() { wrote = true; } } };
  await assert.rejects(replaceRules(tx, facility, { rules: [rule, rule] }, new Date()), { code: 'PRICE_RULE_OVERLAP' });
  assert.equal(wrote, false);
});
test('Config policy: strict integer 0..168 and exact body', () => {
  for (const cutoff_hours of [0, 24, 168]) assert.deepEqual(policyInput({ cutoff_hours }), { cutoff_hours });
  for (const cutoff_hours of [-1, 169, 1.5, '24', null, Infinity, NaN]) assert.throws(() => policyInput({ cutoff_hours }), { status: 422 });
  for (const body of [undefined, [], {}, { cutoff_hours: 24, id: '1' }]) assert.throws(() => policyInput(body), { status: 422 });
});
test('Config contact: phone and Zalo are separate strict contact numbers', () => {
  assert.deepEqual(contactInput({ phone: ' 0901234567 ', zalo_contact: '+84901234567' }),
    { phone: '0901234567', zalo_contact: '+84901234567' });
  assert.deepEqual(contactInput({ phone: '0901234567', zalo_contact: '0901234567' }),
    { phone: '0901234567', zalo_contact: '0901234567' });
  for (const value of ['', '1234567', '1234567890123456', 'https://zalo.me/0901', '<b>0901234567</b>', '090 123 4567'])
    assert.throws(() => contactInput({ phone: value, zalo_contact: '0901234567' }), { status: 422 });
  for (const body of [null, {}, { phone: '0901234567' }, { phone: '0901234567', zalo_contact: '0901234567', owner_id: '1' }])
    assert.throws(() => contactInput(body), { status: 422 });
});

const configActor = { user: { id: '10' } };
const priceRow = {
  id: 7n, facility_id: 44n,
  start_time: new Date('1970-01-01T06:00:00.000Z'), end_time: new Date('1970-01-01T10:00:00.000Z'),
  hourly_rate: { toString: () => '50000' }, created_at: new Date('2026-11-01T00:00:00.000Z'), updated_at: new Date('2026-11-01T00:00:00.000Z'),
};
function priceReadDatabase({ owned = true, rows = [priceRow] } = {}) {
  const calls = {};
  const tx = {
    facility: { findFirst: async input => { calls.facility=input; return owned ? { id:44n,owner_id:10n,status:'DRAFT',opening_time:facility.opening_time,closing_time:facility.closing_time } : null; } },
    priceRule: { findMany: async input => { calls.rules=input; return rows; } },
    $queryRaw: async () => [{ now:new Date('2026-11-21T00:00:00.000Z') }],
  };
  return { calls, db:{ $transaction:async work=>work(tx) } };
}
test('Owner GET price rules uses a seven-migration-safe ownership select and exact DTO', async () => {
  const {calls,db}=priceReadDatabase();
  const result=await createBookingConfigurationService(db).get(configActor,44n,'price-rules');
  assert.deepEqual(result,[{...priceRow,id:'7',facility_id:'44',start_time:'06:00',end_time:'10:00',hourly_rate:'50000'}]);
  assert.deepEqual(calls.facility.where,{id:44n,owner_id:10n});
  assert.deepEqual(calls.facility.select,{id:true,owner_id:true,status:true,opening_time:true,closing_time:true});
  for (const field of ['external_key','data_classification','booking_eligibility','demo_disclosure'])
    assert.equal(Object.hasOwn(calls.facility.select,field),false);
  assert.deepEqual(calls.rules.where,{facility_id:44n});
  assert.deepEqual(calls.rules.orderBy,[{start_time:'asc'},{end_time:'asc'},{id:'asc'}]);
});
test('Owner GET price rules returns an empty exact list', async () => {
  const {db}=priceReadDatabase({rows:[]});
  assert.deepEqual(await createBookingConfigurationService(db).get(configActor,44n,'price-rules'),[]);
});
test('Owner GET price rules anti-enumerates another Owner Facility before reading rules', async () => {
  const {calls,db}=priceReadDatabase({owned:false});
  await assert.rejects(createBookingConfigurationService(db).get(configActor,44n,'price-rules'),error=>error.status===404&&error.code==='RESOURCE_NOT_FOUND');
  assert.equal(calls.rules,undefined);
});

test('Owner GET cancellation policy uses the same baseline-seven ownership guard and exact DTO', async () => {
  const policyRow = {
    id: 9n,
    facility_id: 44n,
    cutoff_hours: 24,
    created_at: new Date('2026-11-01T00:00:00.000Z'),
    updated_at: new Date('2026-11-02T00:00:00.000Z'),
  };
  const calls = {};
  const tx = {
    facility: { findFirst: async input => { calls.facility = input; return { id: 44n, owner_id: 10n, status: 'DRAFT', opening_time: facility.opening_time, closing_time: facility.closing_time }; } },
    cancellationPolicy: { findUnique: async input => { calls.policy = input; return policyRow; } },
    $queryRaw: async () => [{ now: new Date('2026-11-21T00:00:00.000Z') }],
  };
  const result = await createBookingConfigurationService({ $transaction: async work => work(tx) }).get(configActor, 44n, 'cancellation-policy');
  assert.deepEqual(result, { ...policyRow, id: '9', facility_id: '44' });
  assert.deepEqual(calls.facility.select, { id: true, owner_id: true, status: true, opening_time: true, closing_time: true });
  assert.deepEqual(calls.policy, {
    where: { facility_id: 44n },
    select: { id: true, facility_id: true, created_at: true, updated_at: true, cutoff_hours: true },
  });
});

test('Owner GET cancellation policy returns null when it is not configured', async () => {
  const tx = {
    facility: { findFirst: async () => ({ id: 44n, owner_id: 10n, status: 'DRAFT', opening_time: facility.opening_time, closing_time: facility.closing_time }) },
    cancellationPolicy: { findUnique: async () => null },
    $queryRaw: async () => [{ now: new Date('2026-11-21T00:00:00.000Z') }],
  };
  assert.equal(await createBookingConfigurationService({ $transaction: async work => work(tx) }).get(configActor, 44n, 'cancellation-policy'), null);
});
