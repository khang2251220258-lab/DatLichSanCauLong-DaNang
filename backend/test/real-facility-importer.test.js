import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { main } from '../scripts/import-real-facilities.js';
import { APPLY_CONFIRMATION, applyRealFacilityBundle, assertApplyAuthorization, buildDryRunReport, getImportTargetConfig, parseImportArgs, validatePlannedManifest } from '../scripts/real-facility-importer.js';

const backend = fileURLToPath(new URL('../', import.meta.url));
const bundlePath = fileURLToPath(new URL('../../docs/data-import/real-facilities.danang.demo.json', import.meta.url));
const manifestPath = fileURLToPath(new URL('../../docs/data-import/real-facilities.danang.manifest.json', import.meta.url));
const rawBundle = await readFile(bundlePath, 'utf8');
const bundle = JSON.parse(rawBundle);
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));

test('CLI defaults to offline dry-run and does not require database configuration', async () => {
  const args = parseImportArgs(['--input', bundlePath, '--manifest', manifestPath]);
  assert.equal(args.dryRun, true); assert.equal(args.apply, undefined);
  const original = console.log; console.log = () => {};
  try {
    const report = await main(['--input', bundlePath, '--manifest', manifestPath], {});
    assert.equal(report.mode, 'DRY_RUN_NO_DATABASE_WRITES'); assert.equal(report.status, 'NOT_APPLIED'); assert.equal(report.database_connected, false);
  } finally { console.log = original; }
});

test('valid bundle and manifest produce exact six/twenty/eight dry-run totals', () => {
  const report = buildDryRunReport({ bundle, rawBundle, manifest, inventory: [] });
  assert.equal(report.valid, true); assert.deepEqual(report.totals, { facilities: 6, courts: 20, price_rules: 8, images: 0, bank_accounts: 0 });
});

test('missing bundle data and manifest drift fail closed', () => {
  const invalid = buildDryRunReport({ bundle: { version: 1, facilities: [] }, rawBundle: '{"version":1,"facilities":[]}', manifest, inventory: [] });
  assert.equal(invalid.valid, false); assert.ok(invalid.errors.some(error => error.code.startsWith('MANIFEST_')));
  const drift = structuredClone(manifest); drift.totals.courts = 99;
  assert.equal(validatePlannedManifest(bundle, drift).valid, false);
  const inventoryDrift = buildDryRunReport({ bundle, rawBundle, manifest, inventory: [{ id: '1', name: 'Other', address: 'Other' }], inventoryProvided: true });
  assert.equal(inventoryDrift.valid, false); assert.ok(inventoryDrift.errors.some(error => error.code === 'MANIFEST_INVENTORY_COUNT_MISMATCH'));
});

test('duplicate in bundle and inventory is rejected and rerun is idempotently blocked', () => {
  const duplicated = structuredClone(bundle); duplicated.facilities.push(structuredClone(bundle.facilities[0]));
  const duplicateReport = buildDryRunReport({ bundle: duplicated, rawBundle: JSON.stringify(duplicated), manifest, inventory: [] });
  assert.equal(duplicateReport.valid, false);
  const first = bundle.facilities[0].facility;
  const rerun = buildDryRunReport({ bundle, rawBundle, manifest, inventory: [{ id: '999', name: first.name, address: first.address }] });
  assert.equal(rerun.valid, false); assert.ok(rerun.errors.some(error => error.code === 'IMPORT_PLAN_NOT_CREATE_ONLY'));
});

test('apply requires both exact CLI and environment approvals', () => {
  assert.throws(() => assertApplyAuthorization({ apply: true, dryRun: false, confirm: 'wrong' }, {}), /IMPORT_APPLY_EXPLICIT_CONFIRMATION_REQUIRED/);
  assert.throws(() => assertApplyAuthorization({ apply: true, dryRun: false, confirm: APPLY_CONFIRMATION }, {}), /IMPORT_APPLY_ENVIRONMENT_APPROVAL_REQUIRED/);
});

test('target guard binds exact host, project ref, database and owner without fallback', () => {
  const env = {
    REAL_FACILITY_IMPORT_DATABASE_URL: 'postgresql://runner.pqdqhfohvoqgwhtznjdw:encoded%20password@pooler.example.test:5432/postgres',
    REAL_FACILITY_IMPORT_CA_PATH: 'ca.crt', REAL_FACILITY_IMPORT_EXPECTED_HOST: 'pooler.example.test',
    REAL_FACILITY_IMPORT_EXPECTED_PROJECT_REF: 'pqdqhfohvoqgwhtznjdw', REAL_FACILITY_IMPORT_EXPECTED_DATABASE: 'postgres', REAL_FACILITY_IMPORT_EXPECTED_OWNER_ID: '298',
  };
  const config = getImportTargetConfig(env);
  assert.equal(config.user, 'runner.pqdqhfohvoqgwhtznjdw'); assert.equal(config.password, 'encoded password');
  assert.throws(() => getImportTargetConfig({ ...env, REAL_FACILITY_IMPORT_EXPECTED_HOST: 'other.example.test' }), /IMPORT_TARGET_IDENTITY_MISMATCH/);
});

function mockDatabase({ owner = true, existing = [], failCourt = false } = {}) {
  const calls = [];
  const tx = {
    $queryRawUnsafe: async sql => {
      calls.push(['query', sql]);
      if (sql.includes('current_database')) return [{ database: 'postgres', schema: 'public', user: 'runner' }];
      if (sql.includes('_prisma_migrations')) return ['20260922000000_init', '20261015000000_booking_v2_foundation', '20261017000000_recurring_booking_foundation'].map(migration_name => ({ migration_name }));
      if (sql.includes('clock_timestamp')) return [{ now: new Date('2026-10-26T00:00:00Z') }];
      return [];
    },
    user: { findUnique: async () => owner ? { role: 'CUSTOMER', status: 'ACTIVE', ownerProfile: {} } : null },
    facility: {
      findMany: async () => existing,
      create: async ({ data }) => { calls.push(['facility.create', data.name]); return { id: BigInt(1000 + calls.filter(call => call[0] === 'facility.create').length) }; },
    },
    court: { create: async ({ data }) => { calls.push(['court.create', data.name]); if (failCourt) throw new Error('COURT_FAILURE'); return { id: BigInt(2000 + calls.filter(call => call[0] === 'court.create').length) }; } },
    priceRule: { create: async () => { calls.push(['priceRule.create']); return { id: BigInt(3000 + calls.filter(call => call[0] === 'priceRule.create').length) }; } },
  };
  return { calls, db: { $transaction: async (callback, options) => { calls.push(['transaction', options.isolationLevel]); return callback(tx); } } };
}

const config = { host: 'pooler.example.test', database: 'postgres', projectRef: 'pqdqhfohvoqgwhtznjdw', ownerId: '298' };

test('owner guard and concurrent inventory guard fail before any create', async () => {
  const ownerFailure = mockDatabase({ owner: false });
  await assert.rejects(applyRealFacilityBundle({ db: ownerFailure.db, config, bundle, rawBundle, manifest }), /IMPORT_OWNER_NOT_ELIGIBLE/);
  assert.equal(ownerFailure.calls.some(call => call[0].endsWith('.create')), false);
  const first = bundle.facilities[0].facility, duplicate = mockDatabase({ existing: [{ id: 9n, name: first.name, address: first.address }] });
  await assert.rejects(applyRealFacilityBundle({ db: duplicate.db, config, bundle, rawBundle, manifest }), /IMPORT_CONCURRENT_PRECHECK_FAILED/);
  assert.equal(duplicate.calls.some(call => call[0].endsWith('.create')), false);
});

test('mock transaction creates only new DRAFT graph and preserves existing data', async () => {
  const mocked = mockDatabase();
  const report = await applyRealFacilityBundle({ db: mocked.db, config, bundle, rawBundle, manifest });
  assert.deepEqual(report.totals, { facilities: 6, courts: 20, price_rules: 8 });
  assert.equal(mocked.calls.filter(call => call[0] === 'facility.create').length, 6);
  assert.equal(mocked.calls.some(call => /update|delete/i.test(call[0])), false);
  assert.equal(mocked.calls.find(call => call[0] === 'transaction')[1], 'Serializable');
});

test('mock transaction error propagates so Prisma can rollback atomically', async () => {
  const mocked = mockDatabase({ failCourt: true });
  await assert.rejects(applyRealFacilityBundle({ db: mocked.db, config, bundle, rawBundle, manifest }), /COURT_FAILURE/);
  assert.equal(mocked.calls.some(call => call[0] === 'priceRule.create'), false);
});
