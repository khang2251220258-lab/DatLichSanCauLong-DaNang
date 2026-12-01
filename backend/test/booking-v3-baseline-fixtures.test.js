import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPECTED_FIXTURE_COUNTS,
  assertFixtureSnapshot,
  parseFixtureCommand,
} from '../scripts/prepare-booking-v3-baseline-fixtures.js';
import { REHEARSAL_CONFIRMATION } from '../scripts/booking-v3-rehearsal-safety.js';

const validSnapshot = () => ({
  counts: { ...EXPECTED_FIXTURE_COUNTS },
  v1Count: 2,
  v2Count: 1,
  v1ProofCount: 2,
  v2ProofCount: 0,
  refundAmount: '24000',
  invalidRelationships: 0,
});

test('baseline fixture mutation requires exact CLI approval', () => {
  assert.equal(parseFixtureCommand(['--apply', `--confirm=${REHEARSAL_CONFIRMATION}`]), 'apply');
  for (const argv of [[], ['--apply'], ['--verify'], ['--apply', '--confirm=wrong']]) {
    assert.throws(() => parseFixtureCommand(argv), /EXPLICIT_APPROVAL_REQUIRED/);
  }
});

test('baseline fixture snapshot preserves exact V1/V2 graph', () => {
  assert.equal(assertFixtureSnapshot(validSnapshot()), true);
  assert.throws(() => assertFixtureSnapshot({ ...validSnapshot(), counts: { ...EXPECTED_FIXTURE_COUNTS, bookings: 2 } }), /COUNT_MISMATCH_BOOKINGS/);
  assert.throws(() => assertFixtureSnapshot({ ...validSnapshot(), v2ProofCount: 1 }), /INTEGRITY_FAILED/);
  assert.throws(() => assertFixtureSnapshot({ ...validSnapshot(), invalidRelationships: 1 }), /INTEGRITY_FAILED/);
});
