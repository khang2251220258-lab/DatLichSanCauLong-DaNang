import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { assertGeneratedRuntimeClient, checkRuntimePrismaProjection } from '../scripts/phase16-runtime-probe.js';

function mockPoolConnection(pool, { connect, failAt, failure } = {}) {
  const statements = [];
  const connection = new EventEmitter();
  connection.release = () => {};
  connection.query = async ({ text }) => {
    statements.push(text);
    if (failAt?.test(text)) throw failure;
    const fields = text.startsWith('SELECT')
      ? [{ name: text.includes('owner_profiles') ? 'provisioning_source' : 'accepted_terms_revision',
        dataTypeID: text.includes('owner_profiles') ? 1043 : 2950 }]
      : [];
    return { rows: [], fields, rowCount: 0 };
  };
  pool.connect = async () => {
    if (connect) await connect();
    return connection;
  };
  return statements;
}

function prismaTestClient(failAt, failure, { connect, transactionOptions } = {}) {
  const pool = new pg.Pool();
  const statements = mockPoolConnection(pool, { connect, failAt, failure });
  return { db: new PrismaClient({ adapter: new PrismaPg(pool, { disposeExternalPool: true }),
    transactionOptions, log: [] }), statements };
}

test('the application Prisma client completes the probe after acquisition exceeds the old 2000 ms limit', async () => {
  const originalEnv = process.env;
  process.env = {
    ...originalEnv,
    DATABASE_URL: 'postgresql://booking_runtime:fixture@127.0.0.1:1/postgres',
    DATABASE_CA_PATH: 'certs/supabase-ca.crt',
    NODE_ENV: 'production',
    PUBLIC_CATALOG_ONLY: '0',
    BOOKING_V3_MANUAL_REHEARSAL: '0',
    BOOKING_V3_DEMO_MANUAL: '0',
    BOOKING_PHASE12_UAT: '0',
  };
  try {
    const { prisma, prismaPool, prismaTransactionOptions } = await import('../src/config/prisma.js');
    const statements = mockPoolConnection(prismaPool, { connect: () => delay(2100) });
    try {
      assert.deepEqual(prismaTransactionOptions, { maxWait: 8000, timeout: 5000 });
      const timings = {};
      assert.deepEqual(await checkRuntimePrismaProjection(prisma, timings), { prismaProjection: 'PASS' });
      assert.ok(timings.transactionStartedMs > 2000);
      assert.equal(statements[1], 'SET TRANSACTION READ ONLY');
      assert.equal(statements.filter(sql => sql.startsWith('SELECT')).length, 3);
      assert.equal(statements.at(-1), 'COMMIT');
    } finally {
      await prisma.$disconnect();
    }
  } finally {
    process.env = originalEnv;
  }
});

test('the generated PrismaPg client runs all three public projections in one read-only transaction', async () => {
  assertGeneratedRuntimeClient();
  const { db, statements } = prismaTestClient();
  try {
    assert.deepEqual(await checkRuntimePrismaProjection(db), { prismaProjection: 'PASS' });
    assert.match(statements[0], /^BEGIN$/);
    assert.equal(statements[1], 'SET TRANSACTION READ ONLY');
    assert.match(statements[2], /"public"\."bookings"\."accepted_terms_revision"/);
    assert.match(statements[3], /"public"\."booking_series"\."accepted_terms_revision"/);
    assert.match(statements[4], /"public"\."owner_profiles"\."provisioning_source"/);
    assert.equal(statements[5], 'COMMIT');
  } finally {
    await db.$disconnect();
  }
});

for (const [table, model, field] of [
  ['bookings', 'Booking', 'accepted_terms_revision'],
  ['booking_series', 'BookingSeries', 'accepted_terms_revision'],
  ['owner_profiles', 'OwnerProfile', 'provisioning_source'],
]) {
  test(`reports the exact failed ${model} projection through the real adapter without leaking error details`, async () => {
    const failure = Object.assign(new Error(`column public.${table}.${field} does not exist`), {
      code: '42703', severity: 'ERROR', detail: 'synthetic-private-marker',
    });
    const { db, statements } = prismaTestClient(new RegExp(`"public"\\."${table}"`), failure);
    try {
      assert.deepEqual(await checkRuntimePrismaProjection(db), {
        prismaProjection: 'FAIL',
        prismaProjectionFailure: { phase: 'SELECT', model, field, code: 'P2022', sqlstate: '42703' },
      });
      assert.equal(statements.at(-1), 'ROLLBACK');
    } finally {
      await db.$disconnect();
    }
  });
}

test('reports read-only setup failure separately from a model and fails closed', async () => {
  const failure = Object.assign(new Error('synthetic-private-marker'), { code: '25001', severity: 'ERROR' });
  const { db, statements } = prismaTestClient(/^SET TRANSACTION READ ONLY$/, failure);
  try {
    assert.deepEqual(await checkRuntimePrismaProjection(db), {
      prismaProjection: 'FAIL',
      prismaProjectionFailure: { phase: 'SET_READ_ONLY', code: 'P2010', sqlstate: '25001' },
    });
    assert.deepEqual(statements, ['BEGIN', 'SET TRANSACTION READ ONLY', 'ROLLBACK']);
  } finally {
    await db.$disconnect();
  }
});

test('slow pool acquisition produces P2028 before the callback with no PostgreSQL SQLSTATE', async () => {
  const { db, statements } = prismaTestClient(undefined, undefined, {
    connect: () => delay(60), transactionOptions: { maxWait: 15, timeout: 1000 },
  });
  try {
    const timings = {};
    assert.deepEqual(await checkRuntimePrismaProjection(db, timings), {
      prismaProjection: 'FAIL',
      prismaProjectionFailure: { phase: 'BEGIN', code: 'P2028', sqlstate: null,
        category: 'TRANSACTION_ACQUISITION_TIMEOUT' },
    });
    assert.equal(timings.transactionStartedMs, undefined);
    assert.ok(timings.transactionFinishedMs >= 10);
    await delay(65);
    assert.ok(!statements.some(sql => /SELECT|SET TRANSACTION READ ONLY/.test(sql)));
  } finally {
    await db.$disconnect();
  }
});
