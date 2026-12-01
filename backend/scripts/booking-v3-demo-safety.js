import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { EXPECTED_V3_MIGRATIONS, isLoopbackAddress } from './booking-v3-rehearsal-safety.js';

export const DEMO_HOST = '127.0.0.1';
export const DEMO_PORT = 5432;
export const DEMO_DATABASE = 'booking_v3_demo';
export const DEMO_USER = 'booking_v3_demo_runner';
export const DEMO_CONFIRMATION = 'I_APPROVE_BOOKING_V3_DEMO_WRITES';
export const DEMO_MIGRATION_CONFIRMATION = 'I_APPROVE_BOOKING_V3_DEMO_MIGRATION';
export const DEMO_ADMIN_CONFIRMATION = 'I_APPROVE_BOOKING_V3_DEMO_ADMIN_SETUP';
export const DEMO_MANUAL_CONFIRMATION = 'I_APPROVE_BOOKING_V3_DEMO_MANUAL_SESSION';
export const DEMO_ADVISORY_LOCK_KEY = 2026110201;
export const DEMO_UTC_SESSION_OPTIONS = '-c timezone=UTC';

const REHEARSAL_OID = '16949';
const FORBIDDEN_DATABASES = new Set(['postgres', 'template0', 'template1', 'sancaulong', 'booking_v3_rehearsal']);

function parseUrl(value) {
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.password || !url.pathname.slice(1)) throw new Error();
    return url;
  } catch {
    throw new Error('BOOKING_V3_DEMO_TARGET_INVALID');
  }
}

export function demoTargetFingerprint(value) {
  const url = parseUrl(value);
  const database = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  const identity = `${url.protocol}//${url.hostname.toLowerCase()}:${Number(url.port || 5432)}/${database}/${user}`;
  return createHash('sha256').update(identity).digest('hex').slice(0, 24);
}

export function demoBootstrapTarget(env) {
  const rawUrl = String(env.BOOKING_V3_DEMO_DATABASE_URL || '').trim();
  if (!rawUrl || env.NODE_ENV !== 'development') throw new Error('BOOKING_V3_DEMO_MISSING_REQUIRED_CONFIG');
  const url = parseUrl(rawUrl);
  const host = url.hostname.toLowerCase();
  const port = Number(url.port || 5432);
  const database = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  if (host !== DEMO_HOST || port !== DEMO_PORT || database !== DEMO_DATABASE || user !== DEMO_USER
    || FORBIDDEN_DATABASES.has(database.toLowerCase()) || !Number.isInteger(port)) {
    throw new Error('BOOKING_V3_DEMO_TARGET_INVALID');
  }
  return Object.freeze({ rawUrl, host, port, database, user, fingerprint: demoTargetFingerprint(rawUrl), local: true });
}

export function demoTarget(env, { requireApproval = false } = {}) {
  const target = demoBootstrapTarget(env);
  const expectedOid = String(env.BOOKING_V3_DEMO_EXPECTED_DATABASE_OID || '').trim();
  const expectedFingerprint = String(env.BOOKING_V3_DEMO_TARGET_FINGERPRINT || '').trim();
  if (!/^[1-9]\d*$/.test(expectedOid) || !/^[a-f0-9]{24}$/.test(expectedFingerprint)) {
    throw new Error('BOOKING_V3_DEMO_MISSING_PINNED_IDENTITY');
  }
  if (expectedOid === REHEARSAL_OID) throw new Error('BOOKING_V3_DEMO_REHEARSAL_IDENTITY_FORBIDDEN');
  if (expectedFingerprint !== target.fingerprint) throw new Error('BOOKING_V3_DEMO_FINGERPRINT_MISMATCH');
  if (requireApproval && env.BOOKING_V3_DEMO_CONFIRM !== DEMO_CONFIRMATION) {
    throw new Error('BOOKING_V3_DEMO_APPROVAL_REQUIRED');
  }
  return Object.freeze({ ...target, expectedDatabaseOid: expectedOid });
}

export function demoPgConfig(env, options = {}) {
  const target = options.bootstrap ? demoBootstrapTarget(env) : demoTarget(env, options);
  const url = parseUrl(target.rawUrl);
  const config = {
    host: target.host, port: target.port, database: target.database, user: target.user,
    password: decodeURIComponent(url.password), connectionTimeoutMillis: 12000, max: 5,
    options: DEMO_UTC_SESSION_OPTIONS,
  };
  if (!target.local) {
    let ca;
    try {
      ca = readFileSync(env.BOOKING_V3_DEMO_CA_PATH, 'utf8');
      new X509Certificate(ca);
    } catch { throw new Error('BOOKING_V3_DEMO_CA_INVALID'); }
    config.ssl = { ca, rejectUnauthorized: true, servername: target.host };
  }
  return Object.freeze(config);
}

export function assertDemoIdentity(target, identity, { requirePinnedOid = true } = {}) {
  const address = String(identity?.server_address || '').trim().toLowerCase();
  if (identity?.database_name !== DEMO_DATABASE) throw new Error('BOOKING_V3_DEMO_DATABASE_NAME_MISMATCH');
  if (identity?.database_user !== DEMO_USER) throw new Error('BOOKING_V3_DEMO_DATABASE_USER_MISMATCH');
  if (Number(identity?.server_port) !== DEMO_PORT) throw new Error('BOOKING_V3_DEMO_SERVER_PORT_MISMATCH');
  if (identity?.schema_name !== 'public' || identity?.read_only !== 'on') throw new Error('BOOKING_V3_DEMO_READ_ONLY_IDENTITY_FAILED');
  if (!isLoopbackAddress(address)) throw new Error('BOOKING_V3_DEMO_LOOPBACK_ADDRESS_MISMATCH');
  if (requirePinnedOid && String(identity?.database_oid) !== target.expectedDatabaseOid) throw new Error('BOOKING_V3_DEMO_DATABASE_OID_MISMATCH');
  if (String(identity?.database_oid) === REHEARSAL_OID) throw new Error('BOOKING_V3_DEMO_REHEARSAL_IDENTITY_FORBIDDEN');
  return Object.freeze({ ...target, databaseOid: String(identity.database_oid), serverAddress: address });
}

export async function inspectDemoTarget(client, target, options = {}) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const result = await client.query(`SELECT current_database() AS database_name,
      current_user AS database_user, current_schema() AS schema_name,
      current_setting('transaction_read_only') AS read_only,
      inet_server_addr()::text AS server_address, inet_server_port() AS server_port,
      (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid`);
    return assertDemoIdentity(target, result.rows[0], options);
  } finally { await client.query('ROLLBACK'); }
}

export function assertDemoMigrationSet(rows) {
  const names = rows.map(row => row.migration_name);
  if (rows.some(row => !row.finished_at || row.rolled_back_at)
    || names.length !== EXPECTED_V3_MIGRATIONS.length
    || names.some((name, index) => name !== EXPECTED_V3_MIGRATIONS[index])) {
    throw new Error('BOOKING_V3_DEMO_MIGRATION_MISMATCH');
  }
  return true;
}

export async function acquireDemoLock(client) {
  const result = await client.query('SELECT pg_try_advisory_lock($1) AS acquired', [DEMO_ADVISORY_LOCK_KEY]);
  if (result.rows[0]?.acquired !== true) throw new Error('BOOKING_V3_DEMO_LOCK_UNAVAILABLE');
  return assertDemoLock(client);
}
export async function assertDemoLock(client) {
  const result = await client.query(`SELECT EXISTS (SELECT 1 FROM pg_locks
    WHERE locktype='advisory' AND pid=pg_backend_pid() AND classid=0 AND objid=$1 AND granted) AS held`, [DEMO_ADVISORY_LOCK_KEY]);
  if (result.rows[0]?.held !== true) throw new Error('BOOKING_V3_DEMO_LOCK_LOST');
  return true;
}
export async function releaseDemoLock(client) {
  const result = await client.query('SELECT pg_advisory_unlock($1) AS released', [DEMO_ADVISORY_LOCK_KEY]);
  if (result.rows[0]?.released !== true) throw new Error('BOOKING_V3_DEMO_LOCK_RELEASE_FAILED');
}
