import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const REHEARSAL_DATABASE = 'booking_v3_rehearsal';
export const REHEARSAL_USER = 'booking_v3_runner';
export const REHEARSAL_DATABASE_OID = '16949';
export const REHEARSAL_PORT = 5432;
export const REHEARSAL_CONFIRMATION = 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES';
export const REHEARSAL_LIVE_TEST_CONFIRMATION = 'I_APPROVE_BOOKING_V3_LIVE_TEST_WRITES';
export const REHEARSAL_DIRECT_CONCURRENCY_CONFIRMATION = 'I_APPROVE_BOOKING_V3_DIRECT_CONCURRENCY_WRITES';
export const REHEARSAL_UTC_SESSION_OPTIONS = '-c timezone=UTC';
export const EXPECTED_BASELINE_MIGRATIONS = Object.freeze([
  '20260922000000_init',
  '20261015000000_booking_v2_foundation',
  '20261017000000_recurring_booking_foundation',
]);
export const EXPECTED_V3_MIGRATIONS = Object.freeze([
  '20260922000000_init',
  '20261015000000_booking_v2_foundation',
  '20261017000000_recurring_booking_foundation',
  '20261027000000_booking_v3_reconciliation',
  '20261028000000_booking_v3_vietqr_notification',
  '20261029000000_booking_v3_notification_events',
  '20261030000000_booking_v3_direct_contact',
]);
export const DEMO_FACILITY_MIGRATION = '20261115000000_demo_facility_preview_metadata';
export const EXPECTED_CURRENT_MIGRATIONS = Object.freeze([...EXPECTED_V3_MIGRATIONS, DEMO_FACILITY_MIGRATION]);

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const FORBIDDEN_DATABASES = new Set(['postgres', 'template0', 'template1', 'sancaulong']);
const LOOPBACK_ADDRESSES = new Set([
  '127.0.0.1',
  '127.0.0.1/32',
  '::1',
  '::1/128',
  '::ffff:127.0.0.1',
  '::ffff:127.0.0.1/128',
]);

export function isLoopbackAddress(value) {
  const address = String(value || '').trim().toLowerCase();
  return LOOPBACK_ADDRESSES.has(address);
}

function parseUrl(value) {
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.password || !url.pathname.slice(1)) throw new Error();
    return url;
  } catch {
    throw new Error('BOOKING_V3_REHEARSAL_TARGET_INVALID');
  }
}

export function rehearsalTargetFingerprint(value) {
  const url = parseUrl(value);
  const database = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  const identity = `${url.protocol}//${url.hostname.toLowerCase()}:${Number(url.port || 5432)}/${database}/${user}`;
  return createHash('sha256').update(identity).digest('hex').slice(0, 24);
}

export function rehearsalTarget(env, { requireApproval = false } = {}) {
  const required = [
    'BOOKING_V3_REHEARSAL_DATABASE_URL',
    'BOOKING_V3_REHEARSAL_EXPECTED_HOST',
    'BOOKING_V3_REHEARSAL_EXPECTED_DATABASE',
    'BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID',
    'BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT',
  ];
  if (required.some(name => !String(env[name] || '').trim())) {
    throw new Error('BOOKING_V3_REHEARSAL_MISSING_REQUIRED_CONFIG');
  }
  const rawUrl = env.BOOKING_V3_REHEARSAL_DATABASE_URL;
  const url = parseUrl(rawUrl);
  const host = url.hostname.toLowerCase();
  const database = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  const port = Number(url.port || 5432);
  const expectedHost = (env.BOOKING_V3_REHEARSAL_EXPECTED_HOST || '').toLowerCase();
  const expectedDatabase = env.BOOKING_V3_REHEARSAL_EXPECTED_DATABASE || '';
  const expectedDatabaseOid = env.BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID || '';
  const fingerprint = rehearsalTargetFingerprint(rawUrl);
  const local = LOCAL_HOSTS.has(host);

  if (env.NODE_ENV !== 'development'
    || expectedHost !== host
    || expectedDatabase !== database
    || expectedDatabaseOid !== REHEARSAL_DATABASE_OID
    || database !== REHEARSAL_DATABASE
    || user !== REHEARSAL_USER
    || port !== REHEARSAL_PORT
    || !local
    || FORBIDDEN_DATABASES.has(database.toLowerCase())
    || !Number.isInteger(port) || port < 1 || port > 65535
    || !user) {
    throw new Error('BOOKING_V3_REHEARSAL_TARGET_INVALID');
  }
  if (env.BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT !== fingerprint) {
    throw new Error('BOOKING_V3_REHEARSAL_FINGERPRINT_MISMATCH');
  }
  if (requireApproval && env.BOOKING_V3_REHEARSAL_CONFIRM !== REHEARSAL_CONFIRMATION) {
    throw new Error('BOOKING_V3_REHEARSAL_APPROVAL_REQUIRED');
  }
  if (!local && !env.BOOKING_V3_REHEARSAL_CA_PATH) {
    throw new Error('BOOKING_V3_REHEARSAL_TLS_REQUIRED');
  }
  return Object.freeze({ rawUrl, host, port, database, expectedDatabaseOid, user, fingerprint, local });
}

export function rehearsalPgConfig(env, options = {}) {
  const target = rehearsalTarget(env, options);
  const url = parseUrl(target.rawUrl);
  const config = {
    host: target.host,
    port: target.port,
    database: target.database,
    user: target.user,
    password: decodeURIComponent(url.password),
    connectionTimeoutMillis: 12000,
    max: 5,
    options: REHEARSAL_UTC_SESSION_OPTIONS,
  };
  if (!target.local) {
    let ca;
    try {
      ca = readFileSync(env.BOOKING_V3_REHEARSAL_CA_PATH, 'utf8');
      new X509Certificate(ca);
    } catch {
      throw new Error('BOOKING_V3_REHEARSAL_CA_INVALID');
    }
    config.ssl = { ca, rejectUnauthorized: true, servername: target.host };
  }
  return Object.freeze(config);
}

export function assertLiveTestApproval(env) {
  if (env.BOOKING_V3_REHEARSAL_CONFIRM !== REHEARSAL_CONFIRMATION
    || env.BOOKING_V3_REHEARSAL_LIVE_TEST_CONFIRM !== REHEARSAL_LIVE_TEST_CONFIRMATION) {
    throw new Error('BOOKING_V3_REHEARSAL_LIVE_TEST_APPROVAL_REQUIRED');
  }
  return true;
}

export function assertDirectConcurrencyApproval(env) {
  assertLiveTestApproval(env);
  if (env.BOOKING_V3_REHEARSAL_DIRECT_CONCURRENCY_CONFIRM !== REHEARSAL_DIRECT_CONCURRENCY_CONFIRMATION) {
    throw new Error('BOOKING_V3_DIRECT_CONCURRENCY_APPROVAL_REQUIRED');
  }
  return true;
}

export function assertGeneratedClientV3(dmmf) {
  const models = new Map((dmmf?.datamodel?.models || []).map(model => [model.name, new Set(model.fields.map(field => field.name))]));
  const booking = models.get('Booking');
  const bank = models.get('BankAccount');
  if (!models.has('BookingReconciliationEvent')
    || !booking || !['transfer_claimed_at','payment_issue_reported_at','bank_bin_snapshot','transfer_reference_snapshot'].every(field => booking.has(field))
    || !bank?.has('bank_bin')) throw new Error('BOOKING_V3_PRISMA_CLIENT_STALE');
  return true;
}

export function assertGeneratedClientDirect(dmmf) {
  assertGeneratedClientV3(dmmf);
  const models = new Map((dmmf?.datamodel?.models || []).map(model => [model.name, new Set(model.fields.map(field => field.name))]));
  const booking = models.get('Booking');
  const facility = models.get('Facility');
  if (!booking || !['booking_flow_variant', 'create_request_id', 'facility_zalo_snapshot'].every(field => booking.has(field))
    || !facility?.has('zalo_contact')) throw new Error('BOOKING_V3_DIRECT_PRISMA_CLIENT_STALE');
  return true;
}

export function assertGeneratedClientDemoFacility(dmmf) {
  assertGeneratedClientDirect(dmmf);
  const models = new Map((dmmf?.datamodel?.models || []).map(model => [model.name, new Set(model.fields.map(field => field.name))]));
  const facility = models.get('Facility');
  const image = models.get('FacilityImage');
  if (!models.has('ImageAsset') || !facility
    || !['external_key','data_classification','booking_eligibility','demo_disclosure'].every(field => facility.has(field))
    || !image || !['image_asset_id','derivative_variant','derivative_metadata','is_illustrative','disclosure'].every(field => image.has(field))) {
    throw new Error('DEMO_FACILITY_PRISMA_CLIENT_STALE');
  }
  return true;
}

export function assertLiveRehearsalIdentity(target, identity) {
  const address = String(identity?.server_address || '').trim().toLowerCase();
  if (identity?.database_name !== target.database) throw new Error('BOOKING_V3_REHEARSAL_DATABASE_NAME_MISMATCH');
  if (identity?.database_user !== target.user) throw new Error('BOOKING_V3_REHEARSAL_DATABASE_USER_MISMATCH');
  if (String(identity?.database_oid) !== target.expectedDatabaseOid) throw new Error('BOOKING_V3_REHEARSAL_DATABASE_OID_MISMATCH');
  if (Number(identity?.server_port) !== target.port) throw new Error('BOOKING_V3_REHEARSAL_SERVER_PORT_MISMATCH');
  if (identity?.schema_name !== 'public') throw new Error('BOOKING_V3_REHEARSAL_SCHEMA_MISMATCH');
  if (identity?.read_only !== 'on') throw new Error('BOOKING_V3_REHEARSAL_READ_ONLY_NOT_ENFORCED');
  if (target.local && !isLoopbackAddress(address)) {
    const error = new Error('BOOKING_V3_REHEARSAL_LOOPBACK_ADDRESS_MISMATCH');
    error.safeDiagnostic = Object.freeze({ field: 'inet_server_addr', address: address || 'UNAVAILABLE' });
    throw error;
  }
  return Object.freeze({ ...target, databaseOid: String(identity.database_oid), serverAddress: address });
}

export async function inspectRehearsalTarget(client, target) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const result = await client.query(`
      SELECT current_database() AS database_name,
             current_user AS database_user,
             current_schema() AS schema_name,
             current_setting('transaction_read_only') AS read_only,
             inet_server_addr()::text AS server_address,
             inet_server_port() AS server_port,
             (SELECT oid::text FROM pg_database WHERE datname = current_database()) AS database_oid
    `);
    return assertLiveRehearsalIdentity(target, result.rows[0]);
  } finally {
    await client.query('ROLLBACK');
  }
}

export function assertMigrationSet(rows, expected = EXPECTED_V3_MIGRATIONS) {
  const applied = rows.map(row => row.migration_name);
  if (rows.some(row => !row.finished_at || row.rolled_back_at)
    || applied.length !== expected.length
    || applied.some((name, index) => name !== expected[index])) {
    throw new Error('BOOKING_V3_REHEARSAL_MIGRATION_MISMATCH');
  }
  return true;
}
