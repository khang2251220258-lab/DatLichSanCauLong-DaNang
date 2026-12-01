import test from 'node:test';
import assert from 'node:assert/strict';
import { percentile, summarizeSample, summarizeValues } from '../scripts/benchmark-booking-v2-metrics.js';

test('benchmark percentiles use deterministic linear interpolation', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
  assert.equal(percentile([10, 20], 95), 19.5);
  assert.deepEqual(summarizeValues([1, 2, 3, 4, 5]), { min: 1, p50: 3, p90: 4.6, p95: 4.8, max: 5 });
});

test('benchmark sample correlates repeated operation names by unique ID', () => {
  const events = [
    { name: 'transaction_issued', phase: 'point', at: 10 },
    { name: 'transaction_entered', phase: 'point', at: 20 },
    { id: 1, name: 'tx.user.findUnique', phase: 'start', at: 25 },
    { id: 2, name: 'tx.user.findUnique', phase: 'start', at: 27 },
    { id: 2, name: 'tx.user.findUnique', phase: 'end', at: 32 },
    { id: 1, name: 'tx.user.findUnique', phase: 'end', at: 35 },
    { name: 'transaction_callback_complete', phase: 'point', at: 40 },
    { name: 'transaction_returned', phase: 'point', at: 45 },
  ];
  const result = summarizeSample('WARM', 100, 150, events);
  assert.deepEqual(result.operations.map(operation => [operation.id, operation.ms]), [[1, 10], [2, 5]]);
  assert.equal(result.total, 50);
  assert.equal(result.acquisition, 10);
  assert.equal(result.callback, 20);
  assert.equal(result.commit, 5);
  assert.equal(result.post, 5);
});

test('benchmark sample fails closed for incomplete or mismatched operation events', () => {
  const timeline = [
    { name: 'transaction_issued', phase: 'point', at: 1 },
    { name: 'transaction_entered', phase: 'point', at: 2 },
    { name: 'transaction_callback_complete', phase: 'point', at: 4 },
    { name: 'transaction_returned', phase: 'point', at: 5 },
  ];
  assert.throws(() => summarizeSample('WARM', 0, 6, [
    ...timeline, { id: 1, name: 'tx.booking.count', phase: 'start', at: 2.5 },
  ]), /BENCHMARK_OPERATION_CORRELATION_INVALID/);
  assert.throws(() => summarizeSample('WARM', 0, 6, timeline.slice(1)), /BENCHMARK_TIMELINE_INCOMPLETE/);
});
