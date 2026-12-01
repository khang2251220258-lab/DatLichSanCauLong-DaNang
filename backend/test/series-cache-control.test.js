import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { apiError } from '../src/modules/auth/routes.js';
import { customerSeriesRoutes, ownerSeriesRoutes } from '../src/modules/bookings/series-routes.js';
import { publicFacilityRoutes } from '../src/modules/facilities/public/routes.js';

test('Customer and Owner series reads are not stored by caches', async t => {
  const auth = {
    session: async token => ['CUSTOMER', 'OWNER'].includes(token)
      ? { user: { id: '1', capabilities: [token] } }
      : null,
  };
  const list = { data: [] };
  const detail = { data: { id: '7' } };
  const app = express();
  app.use('/booking-series', customerSeriesRoutes({
    customerList: async () => list,
    customerDetail: async () => detail,
    byCreateRequest: async () => detail,
  }, auth, {}));
  app.use('/owner/booking-series', ownerSeriesRoutes({
    ownerList: async () => list,
    ownerDetail: async () => detail,
  }, auth, {}));
  app.use('/facilities', publicFacilityRoutes({
    list: async query => ({ items: [], page: query.page, page_size: query.page_size, total: 0 }),
  }));
  app.use(apiError);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const read = (path, role, method = 'GET') => fetch(base + path, {
    method, headers: role ? { Cookie: 'booking_session=' + role } : {},
  });

  for (const [path, role, body] of [
    ['/booking-series', 'CUSTOMER', list],
    ['/booking-series/7', 'CUSTOMER', detail],
    ['/booking-series/by-create-request/123e4567-e89b-42d3-a456-426614174000', 'CUSTOMER', detail],
    ['/owner/booking-series', 'OWNER', list],
    ['/owner/booking-series/7', 'OWNER', detail],
  ]) {
    const response = await read(path, role);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('cache-control'), 'no-store', path);
    assert.deepEqual(await response.json(), body);
  }
  for (const [role, method, status] of [[null, 'GET', 401], ['CUSTOMER', 'GET', 403], ['OWNER', 'HEAD', 200]]) {
    const response = await read('/owner/booking-series', role, method);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await response.arrayBuffer();
  }
  const publicResponse = await read('/facilities');
  assert.equal(publicResponse.status, 200);
  assert.equal(publicResponse.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await publicResponse.json()).data, []);
});
