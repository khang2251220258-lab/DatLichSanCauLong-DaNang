import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { getPostgresConfig } from './database.js';

// Keep the adapter responsible for closing the pool with the Prisma client.
export const prismaPool = new pg.Pool(getPostgresConfig());
const adapter = new PrismaPg(prismaPool, { disposeExternalPool: true });

export const prismaTransactionOptions = Object.freeze({ maxWait: 8000, timeout: 5000 });
export const prisma = new PrismaClient({ adapter, transactionOptions: prismaTransactionOptions, log: [] });
