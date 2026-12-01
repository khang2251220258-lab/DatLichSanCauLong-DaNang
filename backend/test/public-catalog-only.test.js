import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { resolvePublicCatalogOnly } from '../src/config/runtime-mode.js';
import { parseVerifiedFacilityIds } from '../src/config/verified-facilities.js';
import { verifiedFacilityScope } from '../src/modules/facilities/public/verified-scope.js';
import { assertApplicationDatabaseRole } from '../src/config/database.js';

describe('public catalog only runtime', () => {
  test('accepts only explicit boolean values', () => {
    assert.equal(resolvePublicCatalogOnly(undefined), false);
    assert.throws(() => resolvePublicCatalogOnly(undefined, { required: true }), /PUBLIC_CATALOG_ONLY_REQUIRED/);
    assert.throws(() => resolvePublicCatalogOnly('', { required: true }), /PUBLIC_CATALOG_ONLY_REQUIRED/);
    assert.equal(resolvePublicCatalogOnly('0'), false);
    assert.equal(resolvePublicCatalogOnly('1'), true);
    assert.throws(() => resolvePublicCatalogOnly('true'), /PUBLIC_CATALOG_ONLY_INVALID/);
  });

  test('verified Facility allowlist is canonical, unique and bounded', () => {
    assert.deepEqual(parseVerifiedFacilityIds(undefined), []);
    assert.deepEqual(parseVerifiedFacilityIds(''), []);
    assert.deepEqual(parseVerifiedFacilityIds('3,299'), [3n, 299n]);
    for (const value of ['0', '-1', '01', '1,1', '1, 2', ' 1', '1,', '9223372036854775808', 'abc']) {
      assert.throws(() => parseVerifiedFacilityIds(value), /PUBLIC_VERIFIED_FACILITY_IDS_INVALID/);
    }
  });

  test('verified scope is deny-by-default and never infers trust', () => {
    assert.match(verifiedFacilityScope([]).sql, /FALSE/);
    const allowed = verifiedFacilityScope([6n, 18n]);
    assert.match(allowed.sql, /f\.id IN/);
    assert.deepEqual(allowed.values, [6n, 18n]);
  });

  test('production application runtime rejects the dedicated audit role', () => {
    assert.throws(() => assertApplicationDatabaseRole('postgres', 'production'), /APPLICATION_DATABASE_ROLE_INVALID/);
    assert.equal(assertApplicationDatabaseRole('production_auditor', 'development'), 'production_auditor');
    assert.throws(() => assertApplicationDatabaseRole('production_auditor', 'production'), /APPLICATION_DATABASE_ROLE_INVALID/);
    assert.equal(assertApplicationDatabaseRole('production_catalog_reader', 'production', true), 'production_catalog_reader');
    assert.throws(() => assertApplicationDatabaseRole('app_writer', 'production', true), /APPLICATION_DATABASE_ROLE_INVALID/);
    assert.equal(assertApplicationDatabaseRole('app_writer', 'production', false), 'app_writer');
  });

  test('does not mount booking or auth mutation routes', async () => {
    const db = { $queryRaw: async () => [{ '?column?': 1 }] };
    const app = createApp(db, {
      nodeEnv: 'development', frontendUrl: 'http://localhost:5173', publicCatalogOnly: true,
      publicVerifiedFacilityIds: [],
    }, undefined, { ready: false }, undefined, { url: () => { throw new Error('not expected'); } });
    const server = app.listen(0, '127.0.0.1');
    after(() => new Promise(resolve => server.close(resolve)));
    await new Promise(resolve => server.once('listening', resolve));
    const { port } = server.address();
    for (const path of ['/api/v1/bookings', '/api/v1/auth/login', '/api/v1/admin/facilities/6/approve']) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      });
      assert.equal(response.status, 404);
      assert.equal((await response.json()).error.code, 'RESOURCE_NOT_FOUND');
    }
  });

  test('public-only app refuses to start without an explicit parsed allowlist', () => {
    assert.throws(() => createApp({}, {
      nodeEnv: 'development', frontendUrl: 'http://localhost:5173', publicCatalogOnly: true,
    }), /PUBLIC_VERIFIED_FACILITY_IDS_REQUIRED/);
  });
});
