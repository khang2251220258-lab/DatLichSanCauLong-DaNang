import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSlots, dateQuery } from '../src/modules/courts/availability/slots.js';
import { createAvailabilityService } from '../src/modules/courts/availability/service.js';

const time = v => new Date(`1970-01-01T${v}:00Z`);
const start = new Date('2030-01-01T17:00:00Z'); // Local 2030-01-02 midnight.
const at = minutes => new Date(+start + minutes * 60000);
const base = () => ({ facility: { opening_time: time('00:00'), closing_time: time('02:00') }, dayStart: start, now: at(-1),
  rules: [{ start_time: time('00:00'), end_time: time('02:00'), hourly_rate: '80001' }], blocks: [], bookings: [] });
const booking = (status, expires_at = at(5), start_at = at(0), end_at = at(30)) => ({ status, expires_at, start_at, end_at });
test('Availability date rejects invalid calendar, past validation delegated to DB clock', () => {
  for (const date of [undefined, '', '2030-02-29', '2030-02-31', '0000-01-01', '2030-1-01', ' 2030-01-01', ['2030-01-01'], {}])
    assert.throws(() => dateQuery({ date }), { code: 'INVALID_DATE' });
  for (const date of ['2028-02-29', '2000-02-29', '9999-12-31']) assert.equal(dateQuery({ date }), date);
  assert.throws(() => dateQuery({ date: '2030-01-01', timezone: 'UTC' }), { code: 'VALIDATION_ERROR' });
});
test('availability fails closed when the Prisma PostgreSQL session is not UTC', async () => {
  const row={now:new Date('2030-01-01T00:00:00Z'),today:'2030-01-01',day_start:new Date('2029-12-31T17:00:00Z'),
    day_end:new Date('2030-01-01T17:00:00Z'),session_timezone:'Asia/Ho_Chi_Minh',court_id:1n,facility_id:1n,
    opening_time:time('06:00'),closing_time:time('07:00'),rules:[],blocks:[],bookings:[],locked_bookings:[]};
  await assert.rejects(createAvailabilityService({$queryRaw:async()=>[row]}).read(1n,'2030-01-01'),/DATABASE_TIMEZONE_INVALID/);
});
test('Availability slots UTC boundaries, ascending, decimal half VND and gaps', () => {
  const input = base(), slots = buildSlots(input);
  assert.equal(slots.length, 4); assert.equal(slots[0].start_at, start.toISOString());
  assert.equal(slots[3].end_at, at(120).toISOString());
  assert.ok(slots.every(s => s.state === 'AVAILABLE' && s.slot_amount === '40000.5'));
  input.rules[0].end_time = time('00:30');
  assert.deepEqual(buildSlots(input).map(s => s.slot_amount), ['40000.5', null, null, null]);
  input.rules[0].hourly_rate = '999999999999'; assert.equal(buildSlots(input)[0].slot_amount, '499999999999.5');
});
test('Da Nang local boundaries map to one exact UTC instant without a second timezone conversion', () => {
  const localDayStart=new Date('2030-01-01T17:00:00.000Z');
  const input={facility:{opening_time:time('06:00'),closing_time:time('22:30')},dayStart:localDayStart,
    now:new Date('2030-01-01T16:59:00.000Z'),rules:[{start_time:time('06:00'),end_time:time('22:30'),hourly_rate:'80000'}],blocks:[],bookings:[]};
  const slots=buildSlots(input);
  const atLocal=hour=>slots.find(slot=>slot.start_at===new Date(`2030-01-02T${String(hour-7).padStart(2,'0')}:00:00.000Z`).toISOString());
  assert.equal(slots[0].start_at,'2030-01-01T23:00:00.000Z'); // 06:00 local
  assert.equal(atLocal(13).start_at,'2030-01-02T06:00:00.000Z');
  assert.equal(slots.at(-1).start_at,'2030-01-02T15:00:00.000Z'); // 22:00 local
  assert.equal(slots.at(-1).end_at,'2030-01-02T15:30:00.000Z');
});
test('Availability all occupancy states and exact expiry', () => {
  for (const [state, expected] of [['CONFIRMED','BOOKED'],['PENDING_CONFIRMATION','HELD'],['PENDING_PAYMENT','HELD'],['CANCELLED','AVAILABLE'],['REJECTED','AVAILABLE'],['EXPIRED','AVAILABLE'],['COMPLETED','AVAILABLE']]) {
    const input = base(); input.bookings = [booking(state)]; assert.equal(buildSlots(input)[0].state, expected);
  }
  for (const expiry of [at(-2), at(-1)]) {
    const input = base(); input.bookings = [booking('PENDING_PAYMENT', expiry)]; assert.equal(buildSlots(input)[0].state, 'AVAILABLE');
    input.bookings[0].status = 'PENDING_CONFIRMATION'; assert.equal(buildSlots(input)[0].state, 'HELD');
  }
});
test('Availability distinguishes V2 confirmation hold from legacy V1 confirmation', () => {
  const active = base();
  active.bookings = [{ ...booking('PENDING_CONFIRMATION'), booking_flow_version: 2, confirmation_expires_at: at(1) }];
  assert.equal(buildSlots(active)[0].state, 'HELD');
  const boundary = base();
  boundary.bookings = [{ ...booking('PENDING_CONFIRMATION'), booking_flow_version: 2, confirmation_expires_at: boundary.now }];
  assert.equal(buildSlots(boundary)[0].state, 'AVAILABLE');
  const legacy = base();
  legacy.bookings = [{ ...booking('PENDING_CONFIRMATION', at(-2)), booking_flow_version: 1, confirmation_expires_at: null }];
  assert.equal(buildSlots(legacy)[0].state, 'HELD');
});
test('Availability keeps Direct Contact pending confirmation held without a deadline', () => {
  const input = base();
  input.bookings = [{ ...booking('PENDING_CONFIRMATION', null), booking_flow_version: 3,
    booking_flow_variant: 'DIRECT_OWNER_CONTACT', confirmation_expires_at: null }];
  assert.equal(buildSlots(input)[0].state, 'HELD');
});
test('Availability strict priority and half-open block overlap', () => {
  const input = base(); input.bookings = [booking('CONFIRMED'), booking('PENDING_CONFIRMATION')];
  input.blocks = [{ start_at: at(15), end_at: at(30) }];
  assert.equal(buildSlots(input)[0].state, 'BLOCKED'); assert.equal(buildSlots(input)[1].state, 'AVAILABLE');
  input.now = at(0); assert.equal(buildSlots(input)[0].state, 'PAST');
  input.now = at(-1); input.blocks = []; assert.equal(buildSlots(input)[0].state, 'BOOKED');
  input.bookings.shift(); input.rules = []; assert.equal(buildSlots(input)[0].state, 'HELD');
  assert.equal(buildSlots(input)[1].state, 'UNPRICED');
  input.now = at(300); assert.ok(buildSlots(input).every(s => s.state === 'PAST'));
});
test('Availability overlapping price fails whole response even for PAST; invalid hours', () => {
  const input = base(); input.rules.push({ ...input.rules[0] }); input.now = at(300);
  assert.throws(() => buildSlots(input), { status: 409, code: 'PRICE_NOT_CONFIGURED' });
  input.rules = []; input.facility.closing_time = time('00:00');
  assert.throws(() => buildSlots(input), { status: 409, code: 'FACILITY_NOT_CONFIGURED' });
  input.facility.closing_time = time('00:31'); assert.throws(() => buildSlots(input), { code: 'FACILITY_NOT_CONFIGURED' });
});
