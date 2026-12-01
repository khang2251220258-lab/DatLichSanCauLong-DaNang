const names = new Set([
  'Phase 11B isolated application integration',
  'concurrent slot, idempotency and scoped recovery',
  'CourtBlock conflicts in both directions and atomic recurring rejection',
  'shared budget is two requests and fourteen occurrences',
  'recurring pending cancellation releases only its own locks',
  'PostgreSQL rollback after the real recurring writer has persisted every child',
  'M9 constraints reject NULL variant and actor, preserve V2 compatibility',
  'exclusive permissions, snapshot immutability and precise release',
  'Admin assigns Facility and concurrent approval emits one Owner notification',
  'Admin provisions an exclusive Owner and assigns a facility',
  'concurrent booking and CourtBlock leave exactly one winner',
  'Owner confirms recurring series and cancels only the selected occurrence',
  'real database enforces exclusive login portals and Owner rejection',
]);
const steps = new Set([
  'CREATE_SERIES', 'ASSERT_ACCEPTED_TERMS', 'ASSERT_TERMS_IMMUTABLE',
  'ASSERT_RECOVERY_OWNERSHIP', 'ASSERT_WRONG_OWNER_DENIED', 'CONFIRM_SERIES',
  'ASSERT_CONFIRMED_OCCURRENCES', 'ASSERT_CONFIRMED_LOCKS', 'CANCEL_SELECTED_OCCURRENCE',
  'ASSERT_PARTIAL_CANCEL_RESULT', 'ASSERT_PARTIAL_CANCEL_STATE', 'ASSERT_PARTIAL_CANCEL_LOCKS',
  'CANCEL_REMAINING_OCCURRENCE', 'ASSERT_FINAL_CANCEL_STATE', 'ASSERT_LIFECYCLE_NOTIFICATIONS',
  'ASSERT_NO_FINANCIAL_RECORDS',
  'ASSERT_EXCLUSIVE_PORTALS', 'CREATE_REJECTION_FIXTURE', 'REJECT_TERMS_BOOKING', 'ASSERT_REJECTION_EFFECTS',
]);
const namedCodes = new Set([
  'ERR_ASSERTION', 'INVALID_SERIES_STATE', 'INVALID_BOOKING_FLOW', 'BOOKING_EXPIRED',
  'SERIES_CONFIRMATION_DEADLINE_PASSED', 'NO_ELIGIBLE_OCCURRENCES', 'TERMS_V2_SCHEMA_NOT_VERIFIED',
  'RESOURCE_NOT_FOUND', 'SESSION_EXPIRED', 'FORBIDDEN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT',
  'SLOT_UNAVAILABLE', 'PENDING_BOOKING_LIMIT_REACHED', 'PRICE_NOT_CONFIGURED', 'INVALID_CREDENTIALS', 'BOOKING_TERMS_REVISION_STALE',
]);
const safeCode = code => typeof code === 'string' && (namedCodes.has(code)
  || /^(?:(?:0[08A]|2[2358]|4[02]|5[3578]|XX)[A-Z0-9]{3}|P\d{4})$/u.test(code));

export async function scenarioStep(step, run) {
  if (!steps.has(step)) throw new Error('PHASE11B_UNREGISTERED_TEST_STEP');
  try {
    return await run();
  } catch (cause) {
    throw new Error(step, { cause });
  }
}

function failureDetails(error) {
  let step = null;
  let code = null;
  let line = null;
  let typeError = false;
  // Node wraps test failures. The original stack and assertion values can contain private data.
  for (let depth = 0; error && depth < 8; depth++, error = error.cause) {
    if (steps.has(error.message)) step ??= error.message;
    if (safeCode(error.code)) code ??= error.code;
    if (error.name === 'TypeError') typeError = true;
    if (typeof error.stack === 'string') {
      const frame = /^\s+at [^\r\n]*[\\/]phase11b-app\.integration\.js:([1-9]\d{0,4}):\d+\)?\r?$/mu.exec(error.stack);
      if (frame) line = Number(frame[1]);
    }
  }
  return { step, code: code ?? (typeError ? 'TYPE_ERROR' : null), line };
}

export default async function* applicationEvidence(events) {
  const tests=[];
  for await (const {type,data} of events) {
    if (!['test:pass','test:fail'].includes(type)) continue;
    const name = names.has(data.name) ? data.name : 'UNREGISTERED_TEST';
    const status = type === 'test:fail' ? 'FAIL' : data.skip || data.todo ? 'NOT_RUN' : 'PASS';
    const details = status === 'FAIL' ? failureDetails(data.details?.error) : { step: null, code: null, line: null };
    tests.push({ name, status, ...details });
  }
  yield JSON.stringify({kind:'PHASE11B_APP_TESTS',status:tests.length&&tests.every(row=>row.status==='PASS')?'PASS':'FAIL',tests})+'\n';
}
