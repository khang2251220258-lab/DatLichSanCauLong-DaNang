import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { FACILITY6_APPROVAL, FACILITY6_CONFIRMATION, FACILITY6_SIMULATED_DEPOSIT_DECLARATION,
  assertFacility6Approval, assertFacility6Delta, assertFacility6Manifest, assertFacility6Readiness,
  manifestDelta, selectFacility6Slots } from '../scripts/live-booking-v3-facility6-support.js';

const identity = { database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d' };
const readiness = { status: 'PASS', verification_status: 'PASS', verified_at: '2030-01-01T00:00:00Z',
  database_identity: identity, migration_count: 7,
  booking: { id: '3', status: 'PENDING_CONFIRMATION', customer_id: '3', facility_id: '6', court_id: '16' },
  booking_graph: { bookings: 3, booking_slots: 6, court_slot_locks: 4, reconciliation_events: 5,
    notifications: 5, refunds: 0, pending_for_user: 1 },
  transaction: 'REPEATABLE READ READ ONLY / ROLLBACK', database_writes: 'NONE' };
const manifest = { database_identity: identity, updated_at: '2030-01-01T00:00:00Z',
  status: { preflight: 'PASS', lock: 'PASS', runtime: 'RUNNING' }, failures: [],
  baseline_records: { bookings: ['1','2'], booking_slots: ['1','2','3','4'], court_slot_locks: ['a','b'] },
  created_records: { bookings: ['3'], booking_slots: ['5','6'], court_slot_locks: ['c','d'],
    booking_reconciliation_events: ['1','2','3','4','5'], notifications: ['1','2','3','4','5'] } };

describe('Facility #6 live Booking V3 runner safety', () => {
  it('requires approval, write confirmation and explicit simulated-deposit declaration', () => {
    expect(assertFacility6Approval(FACILITY6_APPROVAL, FACILITY6_CONFIRMATION, FACILITY6_SIMULATED_DEPOSIT_DECLARATION)).toBe(true);
    expect(() => assertFacility6Approval('yes', FACILITY6_CONFIRMATION, FACILITY6_SIMULATED_DEPOSIT_DECLARATION)).toThrow('FACILITY6_LIVE_APPROVAL_MISSING');
    expect(() => assertFacility6Approval(FACILITY6_APPROVAL, FACILITY6_CONFIRMATION, 'real')).toThrow('FACILITY6_SIMULATED_DEPOSIT_DECLARATION_MISSING');
  });
  it('pins the exact fresh 3-booking baseline and rejects pending-limit drift', () => {
    expect(assertFacility6Readiness(readiness, { now: Date.parse(readiness.verified_at) + 1000 })).toBe(true);
    expect(() => assertFacility6Readiness({ ...readiness, booking_graph: { ...readiness.booking_graph, pending_for_user: 2 } },
      { now: Date.parse(readiness.verified_at) + 1000 })).toThrow('FACILITY6_READINESS_INVALID_OR_STALE');
    expect(() => assertFacility6Readiness(readiness, { now: Date.parse(readiness.verified_at) + 300001 })).toThrow();
  });
  it('requires the guarded launcher identity, lock and fresh heartbeat', () => {
    expect(assertFacility6Manifest(manifest, { now: Date.parse(manifest.updated_at) + 1000 })).toBe(true);
    expect(() => assertFacility6Manifest({ ...manifest, status: { ...manifest.status, lock: 'FAIL' } },
      { now: Date.parse(manifest.updated_at) + 1000 })).toThrow('FACILITY6_ACTIVE_MANIFEST_INVALID');
  });
  it('selects only two contiguous future 30,000 VND slots and preserves UTC instants', () => {
    const slots = [{ state: 'AVAILABLE', start_at: '2030-01-02T00:00:00.000Z', end_at: '2030-01-02T00:30:00.000Z', slot_amount: '30000' },
      { state: 'AVAILABLE', start_at: '2030-01-02T00:30:00.000Z', end_at: '2030-01-02T01:00:00.000Z', slot_amount: '30000' }];
    expect(selectFacility6Slots([{ date: '2030-01-02', envelope: { data: { slots } } }], Date.parse('2030-01-01')))
      .toMatchObject({ start_at: slots[0].start_at, end_at: slots[1].end_at, total_amount: '60000', deposit_amount: '18000', remaining_amount: '42000' });
    expect(() => selectFacility6Slots([{ date: '2030-01-02', envelope: { data: { slots: [slots[0], { ...slots[1], slot_amount: '40000' }] } } }], Date.parse('2030-01-01'))).toThrow();
  });
  it('accepts exactly one booking, two slots/locks and phase-specific event/notification deltas', () => {
    const pending = structuredClone(manifest);
    pending.created_records.bookings.push('4'); pending.created_records.booking_slots.push('7','8');
    pending.created_records.court_slot_locks.push('e','f'); pending.created_records.booking_reconciliation_events.push('6');
    pending.created_records.notifications.push('6');
    expect(assertFacility6Delta(manifest, pending, '4', 'PENDING_CONFIRMATION')).toBe(true);
    expect(manifestDelta(manifest, pending, 'booking_slots')).toEqual(['7','8']);
    const confirmed = structuredClone(pending); confirmed.created_records.booking_reconciliation_events.push('7'); confirmed.created_records.notifications.push('7');
    expect(assertFacility6Delta(manifest, confirmed, '4', 'CONFIRMED')).toBe(true);
    confirmed.created_records.bookings.push('5'); expect(() => assertFacility6Delta(manifest, confirmed, '4', 'CONFIRMED')).toThrow();
  });
  it('runner contains one create and one confirm observer and no cleanup/cancellation mutation', async () => {
    const source = await readFile(resolve('scripts/run-live-booking-v3-facility6.js'), 'utf8');
    expect(source.match(/pathname: '\/api\/v1\/bookings'/g)).toHaveLength(1);
    expect(source.match(/pathname: `\/api\/v1\/owner\/bookings\/\$\{bookingId\}\/confirm`/g)).toHaveLength(1);
    expect(source).not.toMatch(/\/cancel|DELETE|cleanup|seed|migrate/);
  });
  it('wrapper verifies backup before confirmations and removes PostgreSQL credentials before Chromium', async () => {
    const source = await readFile(resolve('scripts/run-live-booking-v3-facility6.ps1'), 'utf8');
    expect(source.indexOf('Get-FileHash')).toBeLessThan(source.indexOf('$env:BOOKING_V3_FACILITY6_LIVE_APPROVAL'));
    expect(source.indexOf("Remove-Item \"Env:$_\"")).toBeLessThan(source.indexOf('node scripts/run-live-booking-v3-facility6.js'));
    expect(source).toMatch(/ZeroFreeBSTR/);
    expect(source).toMatch(/finally/);
  });
});
