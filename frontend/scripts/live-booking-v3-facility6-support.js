export const FACILITY6_CONFIRMATION = 'CREATE_AND_CONFIRM_ONE_FACILITY_6_BOOKING_VIA_UI';
export const FACILITY6_APPROVAL = 'I_APPROVE_ONE_FACILITY_6_BOOKING_V3_RUN';
export const FACILITY6_SIMULATED_DEPOSIT_DECLARATION = 'I_DECLARE_FACILITY6_DEPOSIT_IS_SIMULATED_FOR_DEMO';
export const FACILITY6_TARGET = Object.freeze({
  database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d',
  userId: '3', facilityId: '6', courtId: '16', hourlyRate: '60000', slotAmount: '30000',
});

const id = value => String(value ?? '');
const values = (manifest, collection) => [
  ...(manifest?.baseline_records?.[collection] || []),
  ...(manifest?.created_records?.[collection] || []),
].map(id);

export function assertFacility6Approval(approval, confirmation, depositDeclaration) {
  if (approval !== FACILITY6_APPROVAL) throw new Error('FACILITY6_LIVE_APPROVAL_MISSING');
  if (confirmation !== FACILITY6_CONFIRMATION) throw new Error('FACILITY6_WRITE_CONFIRMATION_MISSING');
  if (depositDeclaration !== FACILITY6_SIMULATED_DEPOSIT_DECLARATION) throw new Error('FACILITY6_SIMULATED_DEPOSIT_DECLARATION_MISSING');
  return true;
}

export function assertFacility6Readiness(evidence, { now = Date.now(), maxAgeMs = 300_000 } = {}) {
  const verifiedAt = Date.parse(evidence?.verified_at);
  const graph = evidence?.booking_graph;
  if (evidence?.verification_status !== 'PASS' || evidence?.status !== 'PASS'
    || evidence?.database_identity?.database !== FACILITY6_TARGET.database
    || id(evidence?.database_identity?.oid) !== FACILITY6_TARGET.oid
    || evidence?.database_identity?.fingerprint !== FACILITY6_TARGET.fingerprint
    || evidence?.migration_count !== 7 || !Number.isFinite(verifiedAt) || now - verifiedAt < 0 || now - verifiedAt > maxAgeMs
    || evidence?.booking?.id !== '3' || evidence?.booking?.status !== 'PENDING_CONFIRMATION'
    || evidence?.booking?.customer_id !== FACILITY6_TARGET.userId || evidence?.booking?.facility_id !== FACILITY6_TARGET.facilityId
    || evidence?.booking?.court_id !== FACILITY6_TARGET.courtId
    || graph?.bookings !== 3 || graph?.booking_slots !== 6 || graph?.court_slot_locks !== 4
    || graph?.reconciliation_events !== 5 || graph?.notifications !== 5 || graph?.refunds !== 0
    || graph?.pending_for_user !== 1 || evidence?.transaction !== 'REPEATABLE READ READ ONLY / ROLLBACK'
    || evidence?.database_writes !== 'NONE') throw new Error('FACILITY6_READINESS_INVALID_OR_STALE');
  return true;
}

export function assertFacility6Manifest(manifest, { now = Date.now(), maxAgeMs = 30_000 } = {}) {
  const updatedAt = Date.parse(manifest?.updated_at);
  const identity = manifest?.database_identity;
  if (identity?.database !== FACILITY6_TARGET.database || id(identity?.oid) !== FACILITY6_TARGET.oid
    || identity?.fingerprint !== FACILITY6_TARGET.fingerprint || manifest?.status?.preflight !== 'PASS'
    || manifest?.status?.lock !== 'PASS' || manifest?.status?.runtime !== 'RUNNING'
    || (manifest?.failures || []).length !== 0 || !Number.isFinite(updatedAt)
    || now - updatedAt < 0 || now - updatedAt > maxAgeMs) throw new Error('FACILITY6_ACTIVE_MANIFEST_INVALID');
  return true;
}

export function selectFacility6Slots(envelopes, now = Date.now()) {
  for (const candidate of envelopes) {
    const slots = candidate?.envelope?.data?.slots || candidate?.data?.slots;
    if (!Array.isArray(slots)) continue;
    for (let index = 0; index < slots.length - 1; index += 1) {
      const first = slots[index], second = slots[index + 1];
      if (first?.state === 'AVAILABLE' && second?.state === 'AVAILABLE'
        && Date.parse(first.end_at) === Date.parse(second.start_at) && Date.parse(first.start_at) > now
        && id(first.slot_amount) === FACILITY6_TARGET.slotAmount && id(second.slot_amount) === FACILITY6_TARGET.slotAmount) {
        return { date: candidate.date, indices: [index, index + 1], slots: [first, second], start_at: first.start_at,
          end_at: second.end_at, total_amount: '60000', deposit_amount: '18000', remaining_amount: '42000' };
      }
    }
  }
  throw new Error('FACILITY6_FUTURE_SLOT_NOT_FOUND');
}

export function manifestDelta(before, after, collection) {
  const previous = new Set(values(before, collection));
  return values(after, collection).filter(value => !previous.has(value));
}

export function assertFacility6Delta(before, after, bookingId, phase) {
  const expected = { bookings: 1, booking_slots: 2, court_slot_locks: 2,
    booking_reconciliation_events: phase === 'CONFIRMED' ? 2 : 1,
    notifications: phase === 'CONFIRMED' ? 2 : 1 };
  for (const [collection, count] of Object.entries(expected)) {
    const delta = manifestDelta(before, after, collection);
    if (delta.length !== count) throw new Error(`FACILITY6_${collection.toUpperCase()}_DELTA_INVALID`);
    if (collection === 'bookings' && delta[0] !== id(bookingId)) throw new Error('FACILITY6_BOOKING_ID_DELTA_INVALID');
  }
  return true;
}
