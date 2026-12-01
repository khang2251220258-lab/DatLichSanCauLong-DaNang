import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  REHEARSAL_CONFIRMATION, REHEARSAL_DIRECT_CONCURRENCY_CONFIRMATION,
  REHEARSAL_LIVE_TEST_CONFIRMATION, assertDirectConcurrencyApproval, assertGeneratedClientDirect,
} from '../scripts/booking-v3-rehearsal-safety.js';
import { DIRECT_INTEGRATION_SUITE } from '../scripts/run-booking-v3-direct-integration.js';

const source = await readFile(new URL('./booking-v3-direct.integration.js', import.meta.url), 'utf8');
const runner = await readFile(new URL('../scripts/run-booking-v3-direct-integration.ps1', import.meta.url), 'utf8');
const approvals = {
  BOOKING_V3_REHEARSAL_CONFIRM: REHEARSAL_CONFIRMATION,
  BOOKING_V3_REHEARSAL_LIVE_TEST_CONFIRM: REHEARSAL_LIVE_TEST_CONFIRMATION,
  BOOKING_V3_REHEARSAL_DIRECT_CONCURRENCY_CONFIRM: REHEARSAL_DIRECT_CONCURRENCY_CONFIRMATION,
};

test('Direct concurrency suite requires all three explicit confirmations', () => {
  assert.equal(assertDirectConcurrencyApproval(approvals), true);
  for (const key of Object.keys(approvals)) assert.throws(() => assertDirectConcurrencyApproval({ ...approvals, [key]: '' }), /APPROVAL_REQUIRED/);
});

test('dedicated coordinator uses only the allowlisted Direct integration suite', () => {
  assert.equal(DIRECT_INTEGRATION_SUITE.testFile, 'test/booking-v3-direct.integration.js');
  assert.equal(DIRECT_INTEGRATION_SUITE.fixturePrefix, 'TEST_V3_DIRECT');
  assert.equal(DIRECT_INTEGRATION_SUITE.assertApproval, assertDirectConcurrencyApproval);
  assert.equal(DIRECT_INTEGRATION_SUITE.assertGeneratedClient, assertGeneratedClientDirect);
});

test('Direct suite rejects a generated client that has only historical V3 fields', () => {
  const historical = { datamodel: { models: [
    { name: 'Booking', fields: ['transfer_claimed_at', 'payment_issue_reported_at', 'bank_bin_snapshot', 'transfer_reference_snapshot'].map(name => ({ name })) },
    { name: 'BankAccount', fields: [{ name: 'bank_bin' }] },
    { name: 'BookingReconciliationEvent', fields: [{ name: 'id' }] },
  ] } };
  assert.throws(() => assertGeneratedClientDirect(historical), /DIRECT_PRISMA_CLIENT_STALE/);
});

test('PowerShell wrapper clears project URLs and preserves coordinator exit code', () => {
  assert.match(runner, /\$env:DATABASE_URL = \$null/);
  assert.match(runner, /\$env:DIRECT_URL = \$null/);
  assert.match(runner, /BOOKING_V3_REHEARSAL_DIRECT_CONCURRENCY_CONFIRM/);
  assert.match(runner, /\$integrationExitCode = \$LASTEXITCODE/);
  assert.match(runner, /exit \$integrationExitCode/);
});

test('suite covers concurrency, idempotency, pending limit and authorization', () => {
  assert.match(source, /same slot allows exactly one winner/);
  assert.match(source, /locks\[0\]\.bookingSlot\.booking_id, winnerId/);
  assert.match(source, /same create_request_id is idempotent/);
  assert.match(source, /IDEMPOTENCY_KEY_REUSED/);
  assert.match(source, /pending limit is serialized/);
  assert.match(source, /owner confirm and customer cancel race/);
  assert.match(source, /ownership and role authorization fail closed/);
  assert.match(source, /byCreateRequest/);
});

test('suite cleanup is exact-ID scoped and retains a recovery manifest on failure', () => {
  assert.match(source, /booking_id: \{ in: ids\.bookings \}/);
  assert.match(source, /id: \{ in: ids\.bookings \}/);
  assert.match(source, /id: \{ in: ids\.users \}/);
  assert.doesNotMatch(source, /deleteMany\(\{\}\)/);
  assert.doesNotMatch(source, /truncate|migrate|db push|seed/i);
  assert.match(source, /manifest\.status\.CLEANUP_FAILURE = 'FAIL'/);
  assert.match(source, /new AggregateError/);
});

test('fixture setup is sequential before intentional Promise.allSettled races', () => {
  assert.match(source, /for \(const name of \[/);
  assert.match(source, /users\[name\] = await makeUser\(name\)/);
  assert.match(source, /for \(const user of Object\.values\(users\)\)/);
  assert.match(source, /Promise\.allSettled/);
  assert.doesNotMatch(source, /Promise\.all\(/);
});
