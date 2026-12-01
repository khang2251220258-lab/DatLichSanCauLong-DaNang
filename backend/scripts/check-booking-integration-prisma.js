import {
  BOOKING_INTEGRATION_ROLE,
  configureBookingIntegrationEnvironment,
} from './booking-test-database-safety.js';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { getPostgresConfig } from '../src/config/database.js';
import { pathToFileURL } from 'node:url';

export function safeCode(error) {
  if (error?.code === 'P1000') return 'BOOKING_INTEGRATION_PRISMA_AUTHENTICATION_FAILED';
  if (error?.code === '28P01') return 'BOOKING_INTEGRATION_PG_POOL_AUTHENTICATION_FAILED';
  if (error?.code === '28000') return 'BOOKING_INTEGRATION_PG_POOL_AUTHORIZATION_FAILED';
  if (error?.message === 'BOOKING_INTEGRATION_PRISMA_IDENTITY_MISMATCH') return error.message;
  return 'BOOKING_INTEGRATION_PRISMA_CONNECTION_FAILED';
}

async function queryIdentity(client) {
  const result = await client.query(`
    BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
    SELECT current_database() AS database_name,
           current_user AS database_user,
           current_schema() AS schema_name,
           current_setting('transaction_read_only') AS read_only;
    ROLLBACK;
  `);
  return result[1]?.rows?.[0];
}

function assertIdentity(identity) {
  if (identity?.database_name !== 'postgres'
    || identity?.database_user !== BOOKING_INTEGRATION_ROLE
    || identity?.schema_name !== 'public'
    || identity?.read_only !== 'on') {
    throw new Error('BOOKING_INTEGRATION_PRISMA_IDENTITY_MISMATCH');
  }
}

export async function runReadOnlyAdapterDiagnostic(env = process.env, dependencies = {}) {
  configureBookingIntegrationEnvironment(env);
  const PoolClass = dependencies.PoolClass || Pool;
  const AdapterClass = dependencies.AdapterClass || PrismaPg;
  const ClientClass = dependencies.ClientClass || PrismaClient;
  const configFactory = dependencies.configFactory || getPostgresConfig;
  const config = configFactory();
  const pool = new PoolClass(config);
  let prisma;
  try {
    let poolIdentity;
    try {
      poolIdentity = await queryIdentity(pool);
    } catch (error) {
      error.diagnosticStage = 'pg_pool';
      throw error;
    }
    assertIdentity(poolIdentity);
    await pool.end();
    dependencies.onStage?.('pg_pool_pass');

    const adapter = new AdapterClass(config);
    prisma = new ClientClass({ adapter, log: [] });
    let prismaIdentity;
    try {
      prismaIdentity = await prisma.$transaction(async tx => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        const [row] = await tx.$queryRawUnsafe(`
          SELECT current_database() AS database_name,
                 current_user AS database_user,
                 current_schema() AS schema_name,
                 current_setting('transaction_read_only') AS read_only
        `);
        return row;
      }, { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 30000 });
    } catch (error) {
      error.diagnosticStage = 'prisma_adapter';
      throw error;
    }
    assertIdentity(prismaIdentity);
    return Object.freeze({ pool: 'PASS', prisma: 'PASS' });
  } catch (error) {
    if (!pool.ended) await pool.end().catch(() => {});
    throw error;
  } finally {
    if (prisma) await prisma.$disconnect();
  }
}

export async function main() {
  try {
    const result = await runReadOnlyAdapterDiagnostic(process.env, {
      onStage(stage) {
        if (stage === 'pg_pool_pass') console.log('PG POOL AUTH PREFLIGHT: PASS');
      },
    });
    console.log('BOOKING V2 PRISMA AUTH PREFLIGHT: PASS');
    console.log('DATABASE IDENTITY: PASS');
    console.log('TRANSACTION READ ONLY: PASS');
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error(`FAILURE STAGE: ${error?.diagnosticStage || 'configuration'}`);
    console.error('BOOKING V2 PRISMA AUTH PREFLIGHT: BLOCKED');
    console.error(`SAFE ERROR: ${safeCode(error)}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
