import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { getPostgresConfig } from '../src/config/database.js';
import {
  runReadOnlyAdapterDiagnostic,
  safeCode,
} from '../scripts/check-booking-integration-prisma.js';
import {
  applicationTables,
  BOOKING_INTEGRATION_POOLER_HOST,
  BOOKING_INTEGRATION_ROLE,
  BOOKING_INTEGRATION_USER,
  assertEmptyApplicationDatabase,
  assertIsolatedDatabaseTarget,
  configureBookingIntegrationEnvironment,
  ISOLATED_CONFIRMATION,
  STAGING_CONFIRMATION,
  STAGING_PROJECT_REF,
  targetFingerprint,
} from '../scripts/booking-test-database-safety.js';

const names = {
  confirmation: 'CONFIRM',
  fingerprint: 'FINGERPRINT',
  stagingConfirmation: 'STAGING_CONFIRM',
};

function environment(url, extra = {}) {
  return {
    NODE_ENV: 'development',
    DATABASE_URL: url,
    CONFIRM: ISOLATED_CONFIRMATION,
    FINGERPRINT: targetFingerprint(url),
    ...extra,
  };
}

test('database safety guard rejects shared development and incomplete authorization', () => {
  const shared = 'postgresql://fixture:fixture@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres';
  assert.throws(() => assertIsolatedDatabaseTarget(environment(shared), names), /ISOLATED_DATABASE_GUARD_FAILED/);
  const isolated = 'postgresql://fixture:fixture@localhost:5432/booking_isolated';
  assert.throws(() => assertIsolatedDatabaseTarget({ ...environment(isolated), CONFIRM: '' }, names), /ISOLATED_DATABASE_GUARD_FAILED/);
  assert.equal(assertIsolatedDatabaseTarget(environment(isolated), names).staging, false);
});

test('Booking integration uses only its dedicated staging pooler credential', () => {
  const url = `postgresql://${BOOKING_INTEGRATION_USER}:fixture@${BOOKING_INTEGRATION_POOLER_HOST}:5432/postgres`;
  const env = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://development:forbidden@localhost:5432/sanCauLong',
    BOOKING_INTEGRATION_DATABASE_URL: url,
    BOOKING_INTEGRATION_CA_PATH: 'certs/supabase-staging-ca.crt',
    BOOKING_INTEGRATION_CONNECTION_MODE: 'SESSION_POOLER',
    BOOKING_INTEGRATION_CONFIRM: ISOLATED_CONFIRMATION,
    BOOKING_INTEGRATION_STAGING_CONFIRM: STAGING_CONFIRMATION,
    BOOKING_INTEGRATION_TARGET_FINGERPRINT: targetFingerprint(url),
  };
  const target = configureBookingIntegrationEnvironment(env);
  assert.equal(target.host, BOOKING_INTEGRATION_POOLER_HOST);
  assert.equal(env.DATABASE_URL, url);
  assert.equal(env.DATABASE_CA_PATH, env.BOOKING_INTEGRATION_CA_PATH);
  assert.throws(() => configureBookingIntegrationEnvironment({ ...env, BOOKING_INTEGRATION_DATABASE_URL: '' }), /CREDENTIAL_MISSING/);
  assert.throws(() => configureBookingIntegrationEnvironment({ ...env, BOOKING_INTEGRATION_DATABASE_URL: url.replace(BOOKING_INTEGRATION_USER, `staging_auditor.${STAGING_PROJECT_REF}`) }), /TARGET_INVALID/);
});

test('PrismaPg receives the exact decoded Session Pooler username, password and verified TLS config', () => {
  const password = 'fixture@:%/ password';
  const url = `postgresql://${encodeURIComponent(BOOKING_INTEGRATION_USER)}:${encodeURIComponent(password)}@${BOOKING_INTEGRATION_POOLER_HOST}:5432/postgres`;
  const previous = { DATABASE_URL: process.env.DATABASE_URL, DATABASE_CA_PATH: process.env.DATABASE_CA_PATH };
  try {
    process.env.DATABASE_URL = url;
    // This test builds the TLS configuration without connecting to the pooler.
    process.env.DATABASE_CA_PATH = resolve('certs/supabase-ca.crt');
    const config = getPostgresConfig();
    assert.equal(config.host, BOOKING_INTEGRATION_POOLER_HOST);
    assert.equal(config.port, 5432);
    assert.equal(config.database, 'postgres');
    assert.equal(config.user, BOOKING_INTEGRATION_USER);
    assert.equal(config.password, password);
    assert.equal(config.options, '-c timezone=UTC');
    assert.equal(config.ssl.rejectUnauthorized, true);
    assert.ok(config.ssl.ca.includes('BEGIN CERTIFICATE'));
    assert.equal(Object.hasOwn(config, 'connectionString'), false);
  } finally {
    if (previous.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous.DATABASE_URL;
    if (previous.DATABASE_CA_PATH === undefined) delete process.env.DATABASE_CA_PATH;
    else process.env.DATABASE_CA_PATH = previous.DATABASE_CA_PATH;
  }
});

test('read-only adapter diagnostic passes the identical config to pg.Pool and PrismaPg', async () => {
  const url = `postgresql://${BOOKING_INTEGRATION_USER}:fixture@${BOOKING_INTEGRATION_POOLER_HOST}:5432/postgres`;
  const env = {
    NODE_ENV: 'development',
    BOOKING_INTEGRATION_DATABASE_URL: url,
    BOOKING_INTEGRATION_CA_PATH: 'certs/supabase-staging-ca.crt',
    BOOKING_INTEGRATION_CONNECTION_MODE: 'SESSION_POOLER',
    BOOKING_INTEGRATION_CONFIRM: ISOLATED_CONFIRMATION,
    BOOKING_INTEGRATION_STAGING_CONFIRM: STAGING_CONFIRMATION,
    BOOKING_INTEGRATION_TARGET_FINGERPRINT: targetFingerprint(url),
  };
  const config = Object.freeze({ host: BOOKING_INTEGRATION_POOLER_HOST, user: BOOKING_INTEGRATION_USER, password: 'fixture' });
  const received = [];
  const identity = { database_name: 'postgres', database_user: BOOKING_INTEGRATION_ROLE, schema_name: 'public', read_only: 'on' };
  class FakePool {
    constructor(value) { received.push(['pool', value]); this.ended = false; }
    async query(sql) {
      assert.match(sql, /READ ONLY/);
      return [{}, { rows: [identity] }, {}];
    }
    async end() { this.ended = true; }
  }
  class FakeAdapter { constructor(value) { received.push(['adapter', value]); } }
  class FakePrismaClient {
    async $transaction(callback, options) {
      assert.equal(options.isolationLevel, 'RepeatableRead');
      return callback({
        async $executeRawUnsafe(sql) { assert.match(sql, /READ ONLY/); },
        async $queryRawUnsafe() { return [identity]; },
      });
    }
    async $disconnect() {}
  }
  assert.deepEqual(await runReadOnlyAdapterDiagnostic(env, {
    PoolClass: FakePool,
    AdapterClass: FakeAdapter,
    ClientClass: FakePrismaClient,
    configFactory: () => config,
  }), { pool: 'PASS', prisma: 'PASS' });
  assert.deepEqual(received, [['pool', config], ['adapter', config]]);
});

test('read-only adapter diagnostic safely distinguishes pg.Pool and Prisma authentication failures', async () => {
  assert.equal(safeCode({ code: '28P01' }), 'BOOKING_INTEGRATION_PG_POOL_AUTHENTICATION_FAILED');
  assert.equal(safeCode({ code: '28000' }), 'BOOKING_INTEGRATION_PG_POOL_AUTHORIZATION_FAILED');
  assert.equal(safeCode({ code: 'P1000' }), 'BOOKING_INTEGRATION_PRISMA_AUTHENTICATION_FAILED');

  const url = `postgresql://${BOOKING_INTEGRATION_USER}:fixture@${BOOKING_INTEGRATION_POOLER_HOST}:5432/postgres`;
  const makeEnv = () => ({
    NODE_ENV: 'development',
    BOOKING_INTEGRATION_DATABASE_URL: url,
    BOOKING_INTEGRATION_CA_PATH: 'certs/supabase-staging-ca.crt',
    BOOKING_INTEGRATION_CONNECTION_MODE: 'SESSION_POOLER',
    BOOKING_INTEGRATION_CONFIRM: ISOLATED_CONFIRMATION,
    BOOKING_INTEGRATION_STAGING_CONFIRM: STAGING_CONFIRMATION,
    BOOKING_INTEGRATION_TARGET_FINGERPRINT: targetFingerprint(url),
  });
  class FailingPool {
    constructor() { this.ended = false; }
    async query() { const error = new Error('redacted'); error.code = '28P01'; throw error; }
    async end() { this.ended = true; }
  }
  await assert.rejects(
    runReadOnlyAdapterDiagnostic(makeEnv(), { PoolClass: FailingPool, configFactory: () => ({}) }),
    error => error.code === '28P01' && error.diagnosticStage === 'pg_pool',
  );

  const identity = { database_name: 'postgres', database_user: BOOKING_INTEGRATION_ROLE, schema_name: 'public', read_only: 'on' };
  class PassingPool {
    constructor() { this.ended = false; }
    async query() { return [{}, { rows: [identity] }, {}]; }
    async end() { this.ended = true; }
  }
  class FakeAdapter {}
  class FailingPrismaClient {
    async $transaction() { const error = new Error('redacted'); error.code = 'P1000'; throw error; }
    async $disconnect() {}
  }
  await assert.rejects(
    runReadOnlyAdapterDiagnostic(makeEnv(), {
      PoolClass: PassingPool,
      AdapterClass: FakeAdapter,
      ClientClass: FailingPrismaClient,
      configFactory: () => ({}),
    }),
    error => error.code === 'P1000' && error.diagnosticStage === 'prisma_adapter',
  );
});

test('staging additionally requires its own explicit authorization', () => {
  const staging = 'postgresql://postgres:fixture@db.pqdqhfohvoqgwhtznjdw.supabase.co:5432/postgres';
  assert.throws(() => assertIsolatedDatabaseTarget(environment(staging), names), /STAGING_DATABASE_AUTHORIZATION_REQUIRED/);
  assert.equal(assertIsolatedDatabaseTarget(environment(staging, { STAGING_CONFIRM: STAGING_CONFIRMATION }), names).staging, true);
});

test('empty preflight is read-only and rejects missing schema or persistent rows', async () => {
  const execute = [];
  const zeroRows = Object.fromEntries(applicationTables.map(table => [table, 0]));
  const makeDb = ({ rows = zeroRows, found = applicationTables } = {}) => ({
    async $transaction(callback, options) {
      assert.equal(options.isolationLevel, 'RepeatableRead');
      let query = 0;
      return callback({
        async $executeRawUnsafe(sql) { execute.push(sql); },
        async $queryRawUnsafe() {
          query += 1;
          if (query === 1) return [{ database_name: 'postgres', schema_name: 'public', read_only: 'on' }];
          if (query === 2) return found.map(table_name => ({ table_name }));
          return [rows];
        },
      });
    },
  });

  assert.deepEqual(await assertEmptyApplicationDatabase(makeDb()), { database: 'postgres', tableCount: 25 });
  assert.match(execute[0], /SET TRANSACTION READ ONLY/);
  await assert.rejects(assertEmptyApplicationDatabase(makeDb({ found: applicationTables.slice(1) })), /APPLICATION_SCHEMA_INCOMPLETE/);
  await assert.rejects(assertEmptyApplicationDatabase(makeDb({ rows: { ...zeroRows, users: 1 } })), /APPLICATION_DATABASE_NOT_EMPTY/);
});
