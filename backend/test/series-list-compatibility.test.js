import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { createBookingSeriesService } from '../src/modules/bookings/series-service.js';

for (const [method, scope] of [['customerList', 'bs.customer_id'], ['ownerList', 'f.owner_id']]) {
  test(`${method} scopes the list and retains the legacy expiry predicate without binding a new column`, async () => {
    const now = new Date('2026-11-25T00:00:00Z');
    const db = {
      authSession: { findUnique: async () => ({ user_id: 3n, expires_at: new Date(+now + 10000),
        user: { role: 'CUSTOMER', status: 'ACTIVE', ownerProfile: {} } }) },
      $queryRaw: async (strings, ...values) => {
        const query = Prisma.sql(strings, ...values);
        if (query.sql.includes('clock_timestamp')) return [{ now }];
        assert.ok(query.sql.includes(scope + '=?'));
        assert.ok(query.values.includes(3n));
        assert.doesNotMatch(query.sql, /bs\.booking_flow_version|SELECT bs\.\*/);
        assert.match(query.sql, /COALESCE\(\(to_jsonb\(bs\)->>'booking_flow_version'\)::smallint, 2\)=2/);
        assert.match(query.sql, /bs\.confirmation_expires_at <=/);
        return [{ total: 0, items: [] }];
      },
    };
    const result = await createBookingSeriesService(db, null)[method]({ id: 1n, user: { id: '3' } }, { status: 'EXPIRED', page: 2, page_size: 10 });
    assert.deepEqual(result.data, []);
    assert.equal(result.meta.page, 2);
  });
}
