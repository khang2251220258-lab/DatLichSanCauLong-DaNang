import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PINNED_MIGRATION_INVENTORY, productionApplicationTables } from './audit-production-database.js';
import { BASELINE_APPLICATION_TABLES } from './staging-3-to-7-safety.js';

export const STAGING_M8_PROJECT_REF = 'pqdqhfohvoqgwhtznjdw';
export const STAGING_M8_HOST = `db.${STAGING_M8_PROJECT_REF}.supabase.co`;
export const STAGING_M8_DATABASE = 'postgres';
export const STAGING_M8_AUDITOR = 'staging_auditor';
export const STAGING_M8_URL_VARIABLE = 'STAGING_M8_AUDIT_DATABASE_URL';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const migration8Columns = Object.freeze([
  'facilities.external_key', 'facilities.data_classification',
  'facilities.booking_eligibility', 'facilities.demo_disclosure',
  'facility_images.image_asset_id', 'facility_images.derivative_variant',
  'facility_images.derivative_metadata', 'facility_images.is_illustrative',
  'facility_images.disclosure',
]);
const migration8Constraints = Object.freeze([
  'facilities_booking_eligibility_check', 'facilities_demo_metadata_check',
  'image_assets_permission_status_check', 'facility_images_image_asset_id_fkey',
  'facility_images_derivative_variant_check', 'facility_images_illustrative_metadata_check',
]);
const migration8Indexes = Object.freeze([
  'facilities_external_key_key', 'image_assets_pkey', 'image_assets_external_key_key',
  'facility_images_image_asset_id_idx',
]);
const safeCodes = new Set([
  'STAGING_M8_CONFIG_MISSING', 'STAGING_M8_TARGET_REJECTED',
  'STAGING_M8_FINGERPRINT_MISMATCH', 'STAGING_M8_CA_INVALID',
  'STAGING_M8_TLS_VERIFICATION_FAILED', 'STAGING_M8_TLS_HANDSHAKE_FAILED',
  'STAGING_M8_INVALID_PASSWORD', 'STAGING_M8_ROLE_AUTHORIZATION_FAILED',
  'STAGING_M8_CONNECTION_TIMEOUT', 'STAGING_M8_CONNECTION_REFUSED',
  'STAGING_M8_NETWORK_UNREACHABLE', 'STAGING_M8_CONNECTION_FAILED_UNKNOWN',
  'STAGING_M8_IDENTITY_MISMATCH', 'STAGING_M8_READ_ONLY_FAILED',
  'STAGING_M8_MIGRATION_INCONSISTENT', 'STAGING_M8_SCHEMA_DRIFT',
  'STAGING_M8_PARTIAL_SCHEMA', 'STAGING_M8_PRIVILEGE_FAILED',
  'STAGING_M8_ROLLBACK_FAILED', 'STAGING_M8_QUERY_FAILED',
]);
const tlsVerificationFailureCodes = new Set([
  'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);
const networkUnreachableCodes = new Set([
  'EAI_AGAIN', 'EHOSTUNREACH', 'ENETDOWN', 'ENETUNREACH', 'ENOTFOUND',
]);

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function exactSet(actual, expected) {
  const left = [...new Set(actual)].sort();
  const right = [...expected].sort();
  return left.length === actual.length && left.length === right.length
    && left.every((value, index) => value === right[index]);
}

export function stagingM8Fingerprint(identity) {
  return createHash('sha256')
    .update(`${identity.projectRef}|${identity.host}|${identity.port}|${identity.database}|${identity.user}`)
    .digest('hex');
}

export function createStagingM8Config(env = process.env, dependencies = {}) {
  const required = [
    STAGING_M8_URL_VARIABLE, 'STAGING_M8_PROJECT_REF', 'STAGING_M8_EXPECTED_HOST',
    'STAGING_M8_EXPECTED_DATABASE', 'STAGING_M8_EXPECTED_USER',
    'STAGING_M8_TARGET_FINGERPRINT', 'STAGING_M8_CA_PATH',
  ];
  if (required.some(name => !String(env[name] || '').trim())) fail('STAGING_M8_CONFIG_MISSING');
  let url;
  try { url = new URL(env[STAGING_M8_URL_VARIABLE]); } catch { fail('STAGING_M8_TARGET_REJECTED'); }
  let database; let user; let password;
  try {
    database = decodeURIComponent(url.pathname.slice(1));
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch { fail('STAGING_M8_TARGET_REJECTED'); }
  const identity = Object.freeze({
    projectRef: env.STAGING_M8_PROJECT_REF,
    host: url.hostname.toLowerCase(),
    port: Number(url.port || 5432),
    database, user,
  });
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || identity.projectRef !== STAGING_M8_PROJECT_REF
    || identity.host !== STAGING_M8_HOST
    || identity.host !== env.STAGING_M8_EXPECTED_HOST.toLowerCase()
    || identity.port !== 5432
    || identity.database !== STAGING_M8_DATABASE
    || identity.database !== env.STAGING_M8_EXPECTED_DATABASE
    || identity.user !== STAGING_M8_AUDITOR
    || identity.user !== env.STAGING_M8_EXPECTED_USER
    || !url.password) fail('STAGING_M8_TARGET_REJECTED');
  if (stagingM8Fingerprint(identity) !== env.STAGING_M8_TARGET_FINGERPRINT) {
    fail('STAGING_M8_FINGERPRINT_MISMATCH');
  }
  let ca;
  try {
    ca = (dependencies.readFileSync || readFileSync)(resolve(env.STAGING_M8_CA_PATH), 'utf8');
    new (dependencies.X509Certificate || X509Certificate)(ca);
  } catch { fail('STAGING_M8_CA_INVALID'); }
  return Object.freeze({
    identity,
    client: Object.freeze({
      host: identity.host, port: identity.port, database: identity.database,
      user: identity.user, password,
      ssl: Object.freeze({ ca, rejectUnauthorized: true, servername: identity.host }),
      connectionTimeoutMillis: 12000, statement_timeout: 15000,
      query_timeout: 20000, application_name: 'booking-staging-migration8-read-only-audit',
    }),
  });
}

export function verifyStagingM8Tls(client, host) {
  const stream = client?.connection?.stream;
  if (stream?.encrypted !== true || stream?.authorized !== true
    || stream?.servername !== host
    || !String(stream?.getProtocol?.() || '').startsWith('TLSv')) fail('STAGING_M8_TLS_VERIFICATION_FAILED');
  return Object.freeze({ protocol: stream.getProtocol(), cipher: stream.getCipher?.()?.name || null });
}

function safeConnectionError(code) {
  return Object.assign(new Error(code), { code });
}

export function classifyStagingM8ConnectionFailure(error) {
  if (safeCodes.has(error?.code)) return error;
  if (error?.code === '28P01') return safeConnectionError('STAGING_M8_INVALID_PASSWORD');
  if (error?.code === '28000' || error?.code === '42501') {
    return safeConnectionError('STAGING_M8_ROLE_AUTHORIZATION_FAILED');
  }
  if (tlsVerificationFailureCodes.has(error?.code)
    || error?.name === 'Hostname/IP does not match certificate\'s altnames') {
    return safeConnectionError('STAGING_M8_TLS_VERIFICATION_FAILED');
  }
  if (/^ERR_(?:SSL|TLS)_/u.test(String(error?.code || ''))) {
    return safeConnectionError('STAGING_M8_TLS_HANDSHAKE_FAILED');
  }
  if (error?.code === 'ETIMEDOUT'
    || error?.code === 'ERR_SOCKET_CONNECTION_TIMEOUT'
    || error?.message === 'Connection terminated due to connection timeout') {
    return safeConnectionError('STAGING_M8_CONNECTION_TIMEOUT');
  }
  if (error?.code === 'ECONNREFUSED') return safeConnectionError('STAGING_M8_CONNECTION_REFUSED');
  if (networkUnreachableCodes.has(error?.code)) {
    return safeConnectionError('STAGING_M8_NETWORK_UNREACHABLE');
  }
  return safeConnectionError('STAGING_M8_CONNECTION_FAILED_UNKNOWN');
}

export function classifyStagingMigrations(rows, inventory = PINNED_MIGRATION_INVENTORY) {
  if (!Array.isArray(rows) || rows.some(row => !row.finished_at || row.rolled_back_at)) {
    return 'INCONSISTENT';
  }
  const expected = new Map(inventory.map(row => [row.name, row.checksum]));
  if (rows.some(row => row.checksum !== expected.get(row.migration_name))) return 'INCONSISTENT';
  const names = rows.map(row => row.migration_name);
  const prefix = count => names.length === count
    && names.every((name, index) => name === inventory[index]?.name);
  if (prefix(3)) return 'LEGACY_3_OF_8';
  if (prefix(7)) return 'BOOKING_V3_7_OF_8';
  if (prefix(8)) return 'CURRENT_8_OF_8';
  return 'INCONSISTENT';
}

function expectedTablesFor(state) {
  if (state === 'LEGACY_3_OF_8') return BASELINE_APPLICATION_TABLES;
  if (state === 'BOOKING_V3_7_OF_8') return productionApplicationTables.filter(name => name !== 'image_assets');
  if (state === 'CURRENT_8_OF_8') return productionApplicationTables;
  fail('STAGING_M8_MIGRATION_INCONSISTENT');
}

function assertMigration8Schema({ state, columns, constraints, indexes }) {
  const presentColumns = columns.map(row => `${row.table_name}.${row.column_name}`);
  const presentConstraints = constraints.map(row => row.name);
  const presentIndexes = indexes.map(row => row.name);
  if (state !== 'CURRENT_8_OF_8') {
    if (presentColumns.length || presentConstraints.length || presentIndexes.length) {
      fail('STAGING_M8_PARTIAL_SCHEMA');
    }
    return;
  }
  if (!exactSet(presentColumns, migration8Columns)
    || !exactSet(presentConstraints, migration8Constraints)
    || !exactSet(presentIndexes, migration8Indexes)) fail('STAGING_M8_SCHEMA_DRIFT');
  const column = name => columns.find(row => `${row.table_name}.${row.column_name}` === name);
  if (column('facilities.booking_eligibility')?.is_nullable !== 'NO'
    || !String(column('facilities.booking_eligibility')?.column_default || '').includes('BOOKABLE')
    || column('facility_images.is_illustrative')?.is_nullable !== 'NO'
    || !String(column('facility_images.is_illustrative')?.column_default || '').includes('false')) {
    fail('STAGING_M8_SCHEMA_DRIFT');
  }
  const fk = constraints.find(row => row.name === 'facility_images_image_asset_id_fkey');
  if (fk?.constraint_type !== 'f' || !String(fk.definition || '').includes('image_assets')) {
    fail('STAGING_M8_SCHEMA_DRIFT');
  }
  const externalIndexes = indexes.filter(row => row.name.endsWith('external_key_key'));
  if (externalIndexes.some(row => row.is_unique !== true || row.is_valid !== true)
    || indexes.some(row => row.is_valid !== true)) fail('STAGING_M8_SCHEMA_DRIFT');
}

export async function inspectStagingMigration8(client, { config }) {
  let open = false;
  let result;
  let failure;
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    open = true;
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    const identity = (await client.query(`SELECT current_database() database_name,
      current_user database_user, current_schema() schema_name,
      current_setting('transaction_read_only') read_only,
      current_setting('TimeZone') timezone, current_setting('server_version') server_version,
      inet_server_port() server_port`)).rows[0];
    if (identity?.database_name !== config.identity.database
      || identity?.database_user !== config.identity.user
      || identity?.schema_name !== 'public'
      || Number(identity?.server_port) !== config.identity.port) fail('STAGING_M8_IDENTITY_MISMATCH');
    if (identity.read_only !== 'on' || identity.timezone !== 'UTC') fail('STAGING_M8_READ_ONLY_FAILED');
    const tls = (await client.query('SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0];
    if (tls?.ssl !== true || !String(tls.version || '').startsWith('TLSv')) {
      fail('STAGING_M8_TLS_VERIFICATION_FAILED');
    }
    const migrations = (await client.query(`SELECT migration_name, checksum, finished_at, rolled_back_at
      FROM public._prisma_migrations ORDER BY started_at`)).rows;
    const state = classifyStagingMigrations(migrations);
    if (state === 'INCONSISTENT') fail('STAGING_M8_MIGRATION_INCONSISTENT');
    const expectedTables = expectedTablesFor(state);
    const tables = (await client.query(`SELECT table_name FROM information_schema.tables
      WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`)).rows.map(row => row.table_name);
    if (!exactSet(tables, ['_prisma_migrations', ...expectedTables])) fail('STAGING_M8_SCHEMA_DRIFT');
    const columns = (await client.query(`SELECT table_name,column_name,is_nullable,column_default,data_type,udt_name
      FROM information_schema.columns WHERE table_schema='public'
        AND ((table_name='facilities' AND column_name=ANY($1::text[]))
          OR (table_name='facility_images' AND column_name=ANY($2::text[])))`,
    [['external_key','data_classification','booking_eligibility','demo_disclosure'],
      ['image_asset_id','derivative_variant','derivative_metadata','is_illustrative','disclosure']])).rows;
    const constraints = (await client.query(`SELECT c.conname name,c.contype constraint_type,
      pg_get_constraintdef(c.oid) definition FROM pg_constraint c
      JOIN pg_namespace n ON n.oid=c.connamespace
      WHERE n.nspname='public' AND c.conname=ANY($1::text[])`, [migration8Constraints])).rows;
    const indexes = (await client.query(`SELECT c.relname name,i.indisunique is_unique,i.indisvalid is_valid
      FROM pg_class c JOIN pg_index i ON i.indexrelid=c.oid
      JOIN pg_class t ON t.oid=i.indrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND (c.relname=ANY($1::text[]) OR t.relname='image_assets')`,
    [migration8Indexes])).rows;
    assertMigration8Schema({ state, columns, constraints, indexes });
    const privileges = (await client.query(`SELECT
      bool_and(has_table_privilege(current_user,format('public.%I',table_name),'SELECT')) can_select_all,
      bool_or(has_table_privilege(current_user,format('public.%I',table_name),'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) has_write,
      has_schema_privilege(current_user,'public','CREATE') can_create
      FROM unnest($1::text[]) table_name`, [['_prisma_migrations', ...expectedTables]])).rows[0];
    const role = (await client.query(`SELECT rolsuper,rolinherit,rolcreaterole,rolcreatedb,
      rolreplication,rolbypassrls,EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) has_memberships
      FROM pg_roles r WHERE rolname=current_user`)).rows[0];
    if (privileges?.can_select_all !== true || privileges?.has_write !== false
      || privileges?.can_create !== false || !role || role.rolsuper !== false
      || role.rolinherit !== false || role.rolcreaterole !== false
      || role.rolcreatedb !== false || role.rolreplication !== false
      || role.rolbypassrls !== false || role.has_memberships !== false) fail('STAGING_M8_PRIVILEGE_FAILED');
    const counts = (await client.query(`SELECT ${expectedTables
      .map(table => `(SELECT count(*)::bigint FROM public."${table}")::text AS "${table}"`).join(',')}`)).rows[0];
    result = Object.freeze({
      status: 'PASS', migration_state: state,
      recommendation: state === 'BOOKING_V3_7_OF_8' ? 'ELIGIBLE_FOR_SEPARATE_MIGRATION8_REHEARSAL_APPROVAL'
        : state === 'CURRENT_8_OF_8' ? 'DO_NOT_REAPPLY_MIGRATION8'
          : 'DO_NOT_APPLY_MIGRATION8_DIRECTLY',
      database: identity.database_name, role: identity.database_user,
      server_version: identity.server_version, tls_version: tls.version,
      migration_count: migrations.length, table_count: expectedTables.length,
      row_counts: Object.freeze(Object.fromEntries(expectedTables.map(table => [table, String(counts[table])]))),
      database_writes: 'NONE', pii_exported: false,
    });
  } catch (error) {
    failure = safeCodes.has(error?.code) ? error
      : Object.assign(new Error('STAGING_M8_QUERY_FAILED'), { code: 'STAGING_M8_QUERY_FAILED' });
  } finally {
    if (open) {
      try { await client.query('ROLLBACK'); }
      catch { throw Object.assign(new Error('STAGING_M8_ROLLBACK_FAILED'), { code: 'STAGING_M8_ROLLBACK_FAILED' }); }
    }
  }
  if (failure) throw failure;
  return result;
}

export async function runStagingMigration8Audit({ env = process.env, Client = pg.Client, dependencies } = {}) {
  const config = createStagingM8Config(env, dependencies);
  const client = new Client(config.client);
  try {
    try { await client.connect(); }
    catch (error) { throw classifyStagingM8ConnectionFailure(error); }
    verifyStagingM8Tls(client, config.identity.host);
    return await inspectStagingMigration8(client, { config });
  } finally {
    try { await client.end(); } catch { /* socket cleanup only */ }
  }
}

async function main() {
  try {
    const result = await runStagingMigration8Audit();
    console.log('STAGING MIGRATION 8 READ-ONLY AUDIT: PASS');
    console.log(JSON.stringify(result, null, 2));
    console.log('TRANSACTION: EXPLICIT ROLLBACK');
  } catch (error) {
    console.error('STAGING MIGRATION 8 READ-ONLY AUDIT: BLOCKED');
    console.error(`SAFE ERROR: ${safeCodes.has(error?.code) ? error.code : 'STAGING_M8_UNKNOWN_FAILED'}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
