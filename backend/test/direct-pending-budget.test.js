import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDirectPendingBudget } from '../src/modules/bookings/direct-pending-budget.js';

function fixture(singles, occurrences) {
  return {
    booking: { count: async ({ where }) => {
      assert.equal(where.status, 'PENDING_CONFIRMATION');
      if (where.booking_series_id === null) return singles;
      assert.deepEqual(where.booking_series_id, { not: null });
      return occurrences.reduce((sum, count) => sum + count, 0);
    } },
    bookingSeries: { count: async ({ where }) => {
      assert.equal(where.customer_id, 7n);
      assert.equal(where.booking_flow_variant, 'DIRECT_OWNER_CONTACT');
      assert.equal(where.status, 'PENDING_CONFIRMATION');
      return occurrences.length;
    } },
  };
}

test('a series consumes one request and all of its occurrences', async () => {
  await assertDirectPendingBudget(fixture(1, []), 7n, 1);
  await assertDirectPendingBudget(fixture(0, []), 7n, 14);
  await assertDirectPendingBudget(fixture(0, [7]), 7n, 7);
  await assertDirectPendingBudget(fixture(0, [13]), 7n, 1);
  await assert.rejects(assertDirectPendingBudget(fixture(0, [14]), 7n, 1), {
    code: 'PENDING_OCCURRENCE_LIMIT_REACHED',
  });
  await assert.rejects(assertDirectPendingBudget(fixture(1, [4]), 7n, 1), {
    code: 'PENDING_BOOKING_LIMIT_REACHED',
  });
  await assert.rejects(assertDirectPendingBudget(fixture(2, []), 7n, 1), {
    code: 'PENDING_BOOKING_LIMIT_REACHED',
  });
});
