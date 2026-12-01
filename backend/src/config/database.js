import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { X509Certificate } from 'node:crypto';
import dotenv from 'dotenv';
import { rehearsalPgConfig, rehearsalTarget } from '../../scripts/booking-v3-rehearsal-safety.js';
import { demoPgConfig, demoTarget } from '../../scripts/booking-v3-demo-safety.js';
import { localUatConfig } from './local-uat.js';

const backendRoot = fileURLToPath(new URL('../../', import.meta.url));
const manualRehearsal = process.env.BOOKING_V3_MANUAL_REHEARSAL === '1';
const manualDemo = process.env.BOOKING_V3_DEMO_MANUAL === '1';
export const POSTGRES_UTC_SESSION_OPTIONS = '-c timezone=UTC';
export function assertApplicationDatabaseRole(
  user,
  nodeEnv = process.env.NODE_ENV,
  publicCatalogOnly = process.env.PUBLIC_CATALOG_ONLY === '1',
) {
  if (nodeEnv === 'production' && ['postgres', 'production_auditor'].includes(user)) {
    throw new Error('APPLICATION_DATABASE_ROLE_INVALID');
  }
  if (nodeEnv === 'production' && publicCatalogOnly && user !== 'production_catalog_reader') {
    throw new Error('APPLICATION_DATABASE_ROLE_INVALID');
  }
  return user;
}
const localUat = process.env.BOOKING_PHASE12_UAT === '1';
if ([manualRehearsal, manualDemo, localUat].filter(Boolean).length > 1) throw new Error('BOOKING_V3_ISOLATED_MODE_CONFLICT');
if (!manualRehearsal && !manualDemo && !localUat) dotenv.config({ path: resolve(backendRoot, '.env'), quiet: true });

function connectionUrl(value) {
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error();
    if (!url.hostname || !url.username || !url.pathname.slice(1)) throw new Error();
    return url;
  } catch {
    throw new Error('DATABASE_CONNECTION_CONFIG_INVALID');
  }
}

function certificate() {
  const path = resolve(backendRoot, process.env.DATABASE_CA_PATH || 'certs/supabase-ca.crt');
  try {
    const ca = readFileSync(path, 'utf8');
    new X509Certificate(ca);
    return { path, ca };
  } catch {
    throw new Error('DATABASE_CA_INVALID_OR_MISSING');
  }
}

// Runtime PrismaPg dùng cấu hình pg riêng, không truyền connectionString:
// các tham số SSL trong URL không thể ghi đè CA này.
export function getPostgresConfig() {
  if (localUat) return localUatConfig(process.env);
  if (manualRehearsal) {
    const target = rehearsalTarget(process.env);
    if (process.env.DATABASE_URL !== target.rawUrl || process.env.DIRECT_URL) {
      throw new Error('BOOKING_V3_MANUAL_DATABASE_ENV_INVALID');
    }
    return rehearsalPgConfig(process.env);
  }
  if (manualDemo) {
    const target = demoTarget(process.env);
    if (process.env.DATABASE_URL !== target.rawUrl || process.env.DIRECT_URL) {
      throw new Error('BOOKING_V3_DEMO_DATABASE_ENV_INVALID');
    }
    return demoPgConfig(process.env);
  }
  const url = connectionUrl(process.env.DATABASE_URL);
  const { ca } = certificate();
  try {
    return {
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: Number(url.port || 5432),
      user: assertApplicationDatabaseRole(decodeURIComponent(url.username)),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.slice(1)),
      ssl: { ca, rejectUnauthorized: true },
      connectionTimeoutMillis: 12000,
      max: 5,
      options: POSTGRES_UTC_SESSION_OPTIONS,
    };
  } catch {
    throw new Error('DATABASE_CONNECTION_CONFIG_INVALID');
  }
}

// Prisma CLI dùng schema engine và tham số TLS riêng của Prisma,
// không dùng ssl object của pg. Không ghi URL đã chuẩn hóa ra file/log.
export function getPrismaCliUrl() {
  if (manualRehearsal || manualDemo || localUat) throw new Error('BOOKING_V3_MANUAL_PRISMA_CLI_DISABLED');
  const url = connectionUrl(process.env.DIRECT_URL || process.env.DATABASE_URL);
  const { path } = certificate();
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('ssl')) url.searchParams.delete(key);
  }
  url.searchParams.set('sslmode', 'require');
  url.searchParams.set('sslaccept', 'strict');
  url.searchParams.set('sslcert', path);
  url.searchParams.set('connect_timeout', '12');
  return url.toString();
}
