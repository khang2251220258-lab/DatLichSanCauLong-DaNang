export const BOOKING_V3_DEMO_CONFIRMATION = 'CREATE_AND_CONFIRM_ONE_DIRECT_BOOKING_VIA_UI';
export const BOOKING_V3_DEMO_APPROVAL = 'I_APPROVE_ONE_BOOKING_V3_DEMO_RUN';

export const BOOKING_V3_DEMO_TARGET = Object.freeze({
  database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d',
  userId: '3', ownerRequestId: '1', facilityId: '1', courtId: '1', priceRuleId: '1', policyId: '1',
  facilityRunId: 'facility_demo_continue_5565a732-277a-4a1a-83e1-ae5c3ea3da3a',
});

const id = value => String(value ?? '');
const directOperations = ['booking_create', 'owner_confirm'];

export function assertBookingDemoConfirmation(value) {
  if (value !== BOOKING_V3_DEMO_CONFIRMATION) throw new Error('BOOKING_V3_DEMO_WRITE_CONFIRMATION_MISSING');
  return true;
}

export function assertBookingDemoApproval(value) {
  if (value !== BOOKING_V3_DEMO_APPROVAL) throw new Error('BOOKING_V3_DEMO_LIVE_APPROVAL_MISSING');
  return true;
}

export function directCreateRecoveryState(createRequestId, selection, facilityId = BOOKING_V3_DEMO_TARGET.facilityId) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(createRequestId)
    || !selection?.start_at || !selection?.end_at) throw new Error('BOOKING_V3_DEMO_CREATE_INTENT_INVALID');
  return { create_request_id: createRequestId, outcome: 'pending', intent: { facility_id: String(facilityId),
    court_id: String(BOOKING_V3_DEMO_TARGET.courtId), start_at: selection.start_at, end_at: selection.end_at } };
}

export function summarizeCreateEnvelope(envelope) {
  const row = envelope?.data;
  return { envelope_keys: envelope && typeof envelope === 'object' ? Object.keys(envelope).sort() : [],
    data_keys: row && typeof row === 'object' ? Object.keys(row).sort() : [], id: id(row?.id),
    status: row?.status ?? null, booking_flow_variant: row?.booking_flow_variant ?? null,
    create_request_id: row?.create_request_id ?? null };
}

export function assertFacilitySource(checkpoint, result, expected = BOOKING_V3_DEMO_TARGET) {
  if (checkpoint?.run_id !== expected.facilityRunId || checkpoint?.phase !== 'COMPLETE'
    || checkpoint?.database_identity?.database !== expected.database
    || id(checkpoint?.database_identity?.oid) !== expected.oid
    || checkpoint?.database_identity?.fingerprint !== expected.fingerprint
    || id(checkpoint?.owner_user_id) !== expected.userId
    || id(checkpoint?.exact_ids?.facility_id) !== expected.facilityId
    || id(checkpoint?.exact_ids?.court_id) !== expected.courtId
    || Object.values(checkpoint?.operations || {}).some(operation => operation?.status !== 'VERIFIED')
    || result?.run_id !== expected.facilityRunId || result?.result !== 'PASS') {
    throw new Error('BOOKING_V3_DEMO_FACILITY_SOURCE_INVALID');
  }
  return true;
}

export function assertBookingReadinessEvidence(evidence, expected = BOOKING_V3_DEMO_TARGET,
  { now = Date.now(), maxAgeMs = 300_000 } = {}) {
  const verifiedAt = Date.parse(evidence?.verified_at);
  const resources = evidence?.resources;
  const graph = evidence?.booking_graph;
  if (evidence?.verification_status !== 'PASS' || evidence?.database_identity?.database !== expected.database
    || id(evidence?.database_identity?.oid) !== expected.oid
    || evidence?.database_identity?.fingerprint !== expected.fingerprint
    || evidence?.source_run_id !== expected.facilityRunId || !Number.isFinite(verifiedAt)
    || now - verifiedAt < 0 || now - verifiedAt > maxAgeMs
    || id(resources?.user?.id) !== expected.userId || resources?.user?.role !== 'CUSTOMER'
    || resources?.user?.status !== 'ACTIVE' || resources?.user?.owner_capability !== true
    || resources?.user?.admin_capability !== false || id(resources?.owner_request?.id) !== expected.ownerRequestId
    || resources?.owner_request?.status !== 'APPROVED'
    || id(resources?.facility?.id) !== expected.facilityId || id(resources?.facility?.owner_id) !== expected.userId
    || resources?.facility?.name !== 'BOOKING_V3_DEMO_UI_FACILITY' || resources?.facility?.status !== 'ACTIVE'
    || id(resources?.court?.id) !== expected.courtId || id(resources?.court?.facility_id) !== expected.facilityId
    || resources?.court?.name !== 'Sân Demo UI 01' || resources?.court?.status !== 'ACTIVE'
    || id(resources?.price_rule?.id) !== expected.priceRuleId || resources?.price_rule?.start_time !== '06:00'
    || resources?.price_rule?.end_time !== '22:00' || id(resources?.price_rule?.hourly_rate) !== '80000'
    || id(resources?.cancellation_policy?.id) !== expected.policyId
    || resources?.cancellation_policy?.cutoff_hours !== 2 || resources?.contact?.demo_only !== true
    || resources?.contact?.direct_owner_contact_ready !== true || graph?.bookings !== 1
    || graph?.booking_slots !== 2 || graph?.court_slot_locks !== 0 || graph?.reconciliation_events !== 2
    || graph?.notifications !== 2 || graph?.refunds !== 0 || graph?.pending_for_user !== 0 || graph?.create_request_ids !== 1
    || id(evidence?.historical_baseline?.booking?.id) !== '1' || evidence?.historical_baseline?.booking?.status !== 'CANCELLED'
    || id(evidence?.historical_baseline?.booking?.customer_id) !== expected.userId
    || id(evidence?.historical_baseline?.booking?.court_id) !== expected.courtId
    || evidence?.historical_baseline?.booking_slot_ids?.map(id).join(',') !== '1,2'
    || evidence?.historical_baseline?.active_locks !== 0
    || evidence?.historical_baseline?.reconciliation_event_ids?.map(id).join(',') !== '1,2'
    || evidence?.historical_baseline?.notification_ids?.map(id).join(',') !== '1,2'
    || evidence?.historical_baseline?.refunds !== 0 || evidence?.runtime?.session_timezone !== 'UTC'
    || evidence?.unreconciled_mutations !== 0
    || evidence?.transaction !== 'REPEATABLE READ READ ONLY / ROLLBACK') {
    throw new Error('BOOKING_V3_DEMO_READINESS_EVIDENCE_INVALID');
  }
  return true;
}

const recordLocation = (manifest, collection, exactId) => {
  const created = manifest?.created_records?.[collection]?.map(id).includes(id(exactId)) === true;
  const baseline = manifest?.baseline_records?.[collection]?.map(id).includes(id(exactId)) === true;
  if (created && baseline) throw new Error('BOOKING_V3_DEMO_RECORD_CLASSIFICATION_CONFLICT');
  if (created) return 'CREATED';
  if (baseline) return 'BASELINE';
  return 'MISSING';
};

export function assertBookingDemoManifest(manifest, expected = BOOKING_V3_DEMO_TARGET,
  { requireClean = true, now = Date.now(), heartbeatMaxAgeMs = 30_000,
    sourceCheckpoint, sourceResult, readinessEvidence, readinessNow = now } = {}) {
  const identity = manifest?.database_identity;
  if (identity?.database !== expected.database || id(identity?.oid) !== expected.oid
    || identity?.fingerprint !== expected.fingerprint || manifest?.status?.preflight !== 'PASS'
    || manifest?.status?.lock !== 'PASS' || manifest?.status?.runtime !== 'RUNNING'
    || Number(manifest?.failures?.length || 0) !== 0 || !Number.isFinite(Date.parse(manifest?.updated_at))
    || now - Date.parse(manifest.updated_at) < 0 || now - Date.parse(manifest.updated_at) > heartbeatMaxAgeMs) {
    throw new Error('BOOKING_V3_DEMO_ACTIVE_MANIFEST_INVALID');
  }
  let baselineUsed = false;
  for (const [collection, exactId] of [['facilities', expected.facilityId], ['courts', expected.courtId],
    ['price_rules', expected.priceRuleId], ['cancellation_policies', expected.policyId]]) {
    const location = recordLocation(manifest, collection, exactId);
    if (location === 'MISSING') throw new Error('BOOKING_V3_DEMO_SOURCE_IDS_MISSING');
    if (location === 'BASELINE') baselineUsed = true;
  }
  if (baselineUsed) {
    assertFacilitySource(sourceCheckpoint, sourceResult, expected);
    assertBookingReadinessEvidence(readinessEvidence, expected, { now: readinessNow });
  }
  if (requireClean) {
    if (!readinessEvidence) throw new Error('BOOKING_V3_DEMO_READINESS_EVIDENCE_REQUIRED');
    assertBookingReadinessEvidence(readinessEvidence, expected, { now: readinessNow });
    const all = collection => [...(manifest?.baseline_records?.[collection] || []), ...(manifest?.created_records?.[collection] || [])].map(id);
    const exact = (collection, values) => all(collection).sort().join(',') === values.map(id).sort().join(',');
    if (!exact('bookings',['1']) || !exact('booking_slots',['1','2'])
      || !exact('booking_reconciliation_events',['1','2']) || !exact('notifications',['1','2'])) {
      throw new Error('BOOKING_V3_DEMO_BOOKING_BASELINE_INVALID');
    }
  }
  return true;
}

export function assertBookingActor(session, profile, expected = BOOKING_V3_DEMO_TARGET) {
  const user = session?.data?.user;
  const capabilities = user?.capabilities || [];
  if (id(user?.id) !== expected.userId || id(profile?.data?.id) !== expected.userId
    || !capabilities.includes('CUSTOMER') || !capabilities.includes('OWNER') || capabilities.includes('ADMIN')) {
    throw new Error('BOOKING_V3_DEMO_ACTOR_INVALID');
  }
  return true;
}

const epoch = value => Date.parse(value);
export function selectFutureContiguousSlots(envelopes, now = Date.now()) {
  for (const candidate of envelopes) {
    const envelope = candidate?.envelope || candidate;
    const slots = envelope?.data?.slots;
    if (!Array.isArray(slots)) continue;
    for (let index = 0; index < slots.length - 1; index += 1) {
      const first = slots[index]; const second = slots[index + 1];
      if (first?.state === 'AVAILABLE' && second?.state === 'AVAILABLE'
        && epoch(first.end_at) === epoch(second.start_at) && epoch(first.start_at) > now
        && Number(first.slot_amount) === 40000 && Number(second.slot_amount) === 40000) {
        return { date: candidate?.date || String(first.start_at).slice(0, 10), indices: [index, index + 1], slots: [first, second],
          start_at: first.start_at, end_at: second.end_at, total_amount: '80000', deposit_amount: '24000', remaining_amount: '56000' };
      }
    }
  }
  throw new Error('BOOKING_V3_DEMO_FUTURE_SLOT_NOT_FOUND');
}

export function assertMutationAllowed(checkpoint, operation) {
  const index = directOperations.indexOf(operation);
  if (index < 0) throw new Error('BOOKING_V3_DEMO_OPERATION_INVALID');
  if (directOperations.slice(0, index).some(name => checkpoint?.operations?.[name]?.status !== 'VERIFIED')) {
    throw new Error('BOOKING_V3_DEMO_PREREQUISITE_NOT_VERIFIED');
  }
  if ((checkpoint?.operations?.[operation]?.status || 'NOT_STARTED') !== 'NOT_STARTED') {
    throw new Error('BOOKING_V3_DEMO_MUTATION_RETRY_FORBIDDEN');
  }
  return true;
}

export function assertDirectCreate(envelope, expected) {
  const row = envelope?.data;
  if (!row || !/^[1-9]\d*$/.test(id(row.id)) || row.status !== 'PENDING_CONFIRMATION'
    || row.booking_flow_version !== 3 || row.booking_flow_variant !== 'DIRECT_OWNER_CONTACT'
    || row.create_request_id !== expected.createRequestId || id(row.court?.id ?? row.court_id) !== id(expected.courtId)
    || row.start_at !== expected.selection.start_at || row.end_at !== expected.selection.end_at
    || id(row.total_amount) !== expected.selection.total_amount || id(row.deposit_amount) !== expected.selection.deposit_amount
    || id(row.remaining_amount) !== expected.selection.remaining_amount || row.expires_at !== null
    || row.confirmation_expires_at !== null || !row.facility_contact?.phone || !row.facility_contact?.zalo) {
    throw new Error('BOOKING_V3_DEMO_CREATE_RESPONSE_INVALID');
  }
  return id(row.id);
}

export function assertDirectDetail(envelope, expected, status = 'PENDING_CONFIRMATION') {
  const row = envelope?.data;
  if (id(row?.id) !== id(expected.bookingId) || row?.status !== status
    || row?.booking_flow_variant !== 'DIRECT_OWNER_CONTACT' || id(row?.court?.id ?? row?.court_id) !== id(expected.courtId)
    || row?.start_at !== expected.selection.start_at || row?.end_at !== expected.selection.end_at) {
    throw new Error('BOOKING_V3_DEMO_DETAIL_INVALID');
  }
  return true;
}

export function assertOwnerConfirm(envelope, bookingId) {
  const row = envelope?.data?.booking || envelope?.data;
  if (id(row?.id) !== id(bookingId) || row?.status !== 'CONFIRMED' || !row?.confirmed_at) {
    throw new Error('BOOKING_V3_DEMO_CONFIRM_RESPONSE_INVALID');
  }
  return true;
}

export function assertBookingGraph(manifest, expected, phase, baseline = { booking_slots:2, court_slot_locks:0, events:2, notifications:2 }) {
  const created = manifest?.created_records || {};
  const total = collection => (manifest?.baseline_records?.[collection]?.length || 0) + (created?.[collection]?.length || 0);
  if (!created.bookings?.map(id).includes(id(expected.bookingId)) || total('bookings') !== 2
    || total('booking_slots') !== baseline.booking_slots + 2 || created.court_slot_locks?.length !== 2
    || total('booking_reconciliation_events') !== baseline.events + (phase === 'CONFIRMED' ? 2 : 1)
    || total('notifications') !== baseline.notifications + (phase === 'CONFIRMED' ? 2 : 1)) throw new Error('BOOKING_V3_DEMO_GRAPH_INVALID');
  return true;
}

export function bookingManifestDelta(before, after, collection) {
  const previous = new Set([...(before?.baseline_records?.[collection] || []), ...(before?.created_records?.[collection] || [])].map(id));
  return [...(after?.baseline_records?.[collection] || []), ...(after?.created_records?.[collection] || [])].map(id).filter(value => !previous.has(value));
}

export const BOOKING_V3_FOLLOW_UP_MATRIX = Object.freeze({
  happy_path: 'READY', double_booking: 'REQUIRES_SECOND_CUSTOMER', customer_cancel_release: 'REQUIRES_SEPARATE_BOOKING',
  owner_cancel_release: 'REQUIRES_SEPARATE_BOOKING', pending_limit: 'REQUIRES_THREE_SEPARATE_SLOTS',
});
