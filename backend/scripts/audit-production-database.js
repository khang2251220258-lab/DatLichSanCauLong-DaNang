import { createHash, X509Certificate } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const migrationsRoot = resolve(backendRoot, 'prisma', 'migrations');
export const PRODUCTION_AUDIT_URL_VARIABLE = 'PRODUCTION_AUDIT_DATABASE_URL';
export const PINNED_MIGRATION_INVENTORY = Object.freeze([
  ['20260922000000_init','88e951537a8d1041d9aff1575cb4bf385ccd460d83fa59f8569d694df72b0d42'],
  ['20261015000000_booking_v2_foundation','e6bcd2b52e4fc65968df28d3370d4707665e03e052ec538cba61e051a42c9016'],
  ['20261017000000_recurring_booking_foundation','973b455861ed0643092565a1010bda94dce06390396fe9de2eab3c47fe14ccf3'],
  ['20261027000000_booking_v3_reconciliation','b06560b990665cecbfd27874cf51feefc105f13925113e19e21c040993e893e3'],
  ['20261028000000_booking_v3_vietqr_notification','fb41a4f4a122f16e4ce79023bc6c3c8bdc57de1947d715ad9f3db536b106f99e'],
  ['20261029000000_booking_v3_notification_events','ca8bfd582f80485515d0d1298f7003d966cedb9e4667fd7b9fb45d56a2790f67'],
  ['20261030000000_booking_v3_direct_contact','c1171d0fbbe9125d57bf69534826dfa5851720c736a978342afade4fd116823a'],
  ['20261115000000_demo_facility_preview_metadata','13cb04fad24724427f48dd223aefffc8cf67c3a2efe8a8dbe30da00eb212d679'],
].map(([name,checksum])=>Object.freeze({name,checksum})));

export const productionApplicationTables = Object.freeze([
  'amenities', 'auth_sessions', 'bank_accounts', 'booking_reconciliation_events',
  'booking_series', 'booking_slots', 'bookings', 'cancellation_policies',
  'content_pages', 'court_blocks', 'court_slot_locks', 'courts', 'facilities',
  'facility_amenities', 'facility_images', 'favorites', 'notifications',
  'image_assets', 'owner_profiles', 'owner_requests', 'password_reset_tokens', 'payment_proofs',
  'price_rules', 'refunds', 'review_images', 'reviews', 'users',
]);

export const criticalIndexes = Object.freeze([
  'auth_sessions_token_hash_key', 'bookings_customer_create_request_key',
  'court_slot_locks_pkey', 'courts_facility_id_name_key',
  'facilities_external_key_key', 'image_assets_external_key_key',
  'owner_requests_one_pending_per_user', 'payment_proofs_booking_id_key',
  'refunds_booking_id_key', 'users_email_normalized_key',
]);

const safeCodes = new Set([
  'PRODUCTION_AUDIT_CONFIG_MISSING', 'PRODUCTION_AUDIT_TARGET_REJECTED',
  'PRODUCTION_AUDIT_FINGERPRINT_MISMATCH', 'PRODUCTION_AUDIT_CA_INVALID',
  'PRODUCTION_AUDIT_TLS_FAILED', 'PRODUCTION_AUDIT_IDENTITY_MISMATCH',
  'PRODUCTION_AUDIT_READ_ONLY_FAILED', 'PRODUCTION_AUDIT_PRIVILEGE_FAILED',
  'PRODUCTION_AUDIT_SCHEMA_MISMATCH', 'PRODUCTION_AUDIT_MIGRATION_MISMATCH',
  'PRODUCTION_AUDIT_MIGRATION_DIVERGED', 'PRODUCTION_AUDIT_INDEX_MISMATCH',
  'PRODUCTION_AUDIT_ROLLBACK_FAILED', 'PRODUCTION_AUDIT_QUERY_FAILED',
  'PRODUCTION_AUDIT_CONNECTION_FAILED',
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

export function productionTargetFingerprint({ projectRef, host, port, database, user }) {
  return createHash('sha256')
    .update(`${projectRef}|${host}|${port}|${database}|${user}`)
    .digest('hex');
}

export function readMigrationInventory({ root = migrationsRoot, readDir = readdirSync, readFile = readFileSync } = {}) {
  const names = readDir(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^\d{14}_[a-z0-9_]+$/u.test(entry.name))
    .map(entry => entry.name)
    .sort();
  const inventory = Object.freeze(names.map(name => Object.freeze({
    name,
    checksum: createHash('sha256').update(readFile(resolve(root, name, 'migration.sql'))).digest('hex'),
  })));
  if (resolve(root) === migrationsRoot && (inventory.length !== PINNED_MIGRATION_INVENTORY.length
    || inventory.some((row,index)=>row.name !== PINNED_MIGRATION_INVENTORY[index].name
      || row.checksum !== PINNED_MIGRATION_INVENTORY[index].checksum))) fail('PRODUCTION_AUDIT_MIGRATION_DIVERGED');
  return inventory;
}

export function createProductionAuditConfig(env = process.env, dependencies = {}) {
  const required = [
    PRODUCTION_AUDIT_URL_VARIABLE, 'PRODUCTION_AUDIT_PROJECT_REF',
    'PRODUCTION_AUDIT_EXPECTED_HOST', 'PRODUCTION_AUDIT_EXPECTED_DATABASE',
    'PRODUCTION_AUDIT_EXPECTED_USER', 'PRODUCTION_AUDIT_TARGET_FINGERPRINT',
    'PRODUCTION_AUDIT_CA_PATH',
  ];
  if (required.some(name => !env[name])) fail('PRODUCTION_AUDIT_CONFIG_MISSING');

  let url;
  try { url = new URL(env[PRODUCTION_AUDIT_URL_VARIABLE]); }
  catch { fail('PRODUCTION_AUDIT_TARGET_REJECTED'); }
  const projectRef = env.PRODUCTION_AUDIT_PROJECT_REF;
  const host = url.hostname.toLowerCase();
  const expectedHost = env.PRODUCTION_AUDIT_EXPECTED_HOST.toLowerCase();
  const database = decodeURIComponent(url.pathname.slice(1));
  let user;
  try { user = decodeURIComponent(url.username); }
  catch { fail('PRODUCTION_AUDIT_TARGET_REJECTED'); }
  const port = Number(url.port || 5432);
  const directHost = `db.${projectRef}.supabase.co`;
  if (!/^[a-z0-9]{20}$/u.test(projectRef)
    || !['postgres:', 'postgresql:'].includes(url.protocol)
    || host !== expectedHost || host !== directHost || port !== 5432
    || database !== env.PRODUCTION_AUDIT_EXPECTED_DATABASE
    || user !== env.PRODUCTION_AUDIT_EXPECTED_USER
    || !url.password) fail('PRODUCTION_AUDIT_TARGET_REJECTED');

  const identity = Object.freeze({ projectRef, host, port, database, user });
  if (!/^[a-f0-9]{64}$/u.test(env.PRODUCTION_AUDIT_TARGET_FINGERPRINT)
    || productionTargetFingerprint(identity) !== env.PRODUCTION_AUDIT_TARGET_FINGERPRINT) {
    fail('PRODUCTION_AUDIT_FINGERPRINT_MISMATCH');
  }

  const loadFile = dependencies.readFileSync || readFileSync;
  const Certificate = dependencies.X509Certificate || X509Certificate;
  let ca;
  try {
    ca = loadFile(resolve(env.PRODUCTION_AUDIT_CA_PATH), 'utf8');
    new Certificate(ca);
  } catch { fail('PRODUCTION_AUDIT_CA_INVALID'); }

  return Object.freeze({
    identity,
    client: Object.freeze({
      host, port, database, user, password: decodeURIComponent(url.password),
      ssl: Object.freeze({ ca, rejectUnauthorized: true, servername: host }),
      connectionTimeoutMillis: 12000, statement_timeout: 15000,
      query_timeout: 20000, application_name: 'booking-production-read-only-audit',
    }),
  });
}

export function verifyClientTls(client, expectedHost) {
  const stream = client?.connection?.stream;
  const protocol = typeof stream?.getProtocol === 'function' ? stream.getProtocol() : null;
  if (stream?.encrypted !== true || stream?.authorized !== true
    || stream?.servername !== expectedHost || !String(protocol || '').startsWith('TLSv')) {
    fail('PRODUCTION_AUDIT_TLS_FAILED');
  }
  return Object.freeze({ protocol, cipher: stream.getCipher?.()?.name || null });
}

export function classifyMigrationState(rows, inventory = readMigrationInventory()) {
  const expected = new Map(inventory.map(row => [row.name, row.checksum]));
  if (rows.some(row => !row.finished_at || row.rolled_back_at || row.checksum !== expected.get(row.migration_name))) {
    return 'INCONSISTENT';
  }
  const names = rows.map(row => row.migration_name);
  if (names.length === inventory.length - 1 && names.every((name,index) => name === inventory[index].name)) return 'BOOKING_V3_7_OF_8';
  if (names.length === inventory.length && names.every((name,index) => name === inventory[index].name)) return 'CURRENT_8_OF_8';
  return 'INCONSISTENT';
}

function assertMigrations(rows, inventory) {
  const state = classifyMigrationState(rows, inventory);
  if (state !== 'CURRENT_8_OF_8') fail('PRODUCTION_AUDIT_MIGRATION_MISMATCH');
  if (!exactSet(rows.map(row => row.migration_name), inventory.map(row => row.name))
    || rows.some(row => !row.finished_at || row.rolled_back_at)) {
    fail('PRODUCTION_AUDIT_MIGRATION_MISMATCH');
  }
  const expected = new Map(inventory.map(row => [row.name, row.checksum]));
  if (rows.some(row => row.checksum !== expected.get(row.migration_name))) {
    fail('PRODUCTION_AUDIT_MIGRATION_DIVERGED');
  }
}

export async function inspectProductionDatabase(client, { config, inventory = readMigrationInventory() }) {
  let transactionOpen = false;
  let result;
  let failure;
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionOpen = true;
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    const identity = (await client.query(`
      SELECT current_database() AS database_name, current_user AS database_user,
             current_schema() AS schema_name,
             current_setting('transaction_read_only') AS read_only,
             current_setting('TimeZone') AS timezone,
             current_setting('server_version') AS server_version,
             inet_server_port() AS server_port
    `)).rows[0];
    if (identity?.database_name !== config.identity.database
      || identity?.database_user !== config.identity.user
      || identity?.schema_name !== 'public'
      || Number(identity?.server_port) !== config.identity.port) fail('PRODUCTION_AUDIT_IDENTITY_MISMATCH');
    if (identity.read_only !== 'on' || identity.timezone !== 'UTC') fail('PRODUCTION_AUDIT_READ_ONLY_FAILED');

    const tls = (await client.query(`SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid()`)).rows[0];
    if (tls?.ssl !== true || !String(tls.version || '').startsWith('TLSv')) fail('PRODUCTION_AUDIT_TLS_FAILED');

    const tables = (await client.query(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name
    `)).rows.map(row => row.table_name);
    if (!exactSet(tables, ['_prisma_migrations', ...productionApplicationTables])) fail('PRODUCTION_AUDIT_SCHEMA_MISMATCH');

    const migrations = (await client.query(`
      SELECT migration_name, checksum, finished_at, rolled_back_at
      FROM public._prisma_migrations ORDER BY started_at
    `)).rows;
    assertMigrations(migrations, inventory);

    const indexRows = (await client.query(`
      SELECT c.relname AS name, i.indisvalid AS valid, i.indisunique AS unique_index
      FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])
    `, [criticalIndexes])).rows;
    if (!exactSet(indexRows.map(row => row.name), criticalIndexes)
      || indexRows.some(row => row.valid !== true || row.unique_index !== true)) fail('PRODUCTION_AUDIT_INDEX_MISMATCH');

    const privileges = (await client.query(`
      SELECT bool_and(has_table_privilege(current_user, format('public.%I', table_name), 'SELECT')) AS can_select_all,
             bool_or(has_table_privilege(current_user, format('public.%I', table_name), 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS has_table_write,
             has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_schema_objects
      FROM unnest($1::text[]) AS table_name
    `, [productionApplicationTables])).rows[0];
    if (privileges?.can_select_all !== true || privileges?.has_table_write !== false
      || privileges?.can_create_schema_objects !== false) fail('PRODUCTION_AUDIT_PRIVILEGE_FAILED');

    const roleSecurity = (await client.query(`
      SELECT r.rolsuper, r.rolinherit, r.rolcreaterole, r.rolcreatedb,
             r.rolreplication, r.rolbypassrls,
             EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid) AS has_memberships,
             has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') AS can_read_migrations,
             EXISTS (
               SELECT 1 FROM pg_namespace n
               WHERE n.nspname = ANY($1::text[])
                 AND has_schema_privilege(current_user, n.oid, 'USAGE')
             ) AS has_sensitive_schema_usage
      FROM pg_roles r WHERE r.rolname = current_user
    `, [['auth', 'storage', 'realtime', 'vault']])).rows[0];
    if (!roleSecurity || roleSecurity.rolsuper !== false || roleSecurity.rolinherit !== false
      || roleSecurity.rolcreaterole !== false || roleSecurity.rolcreatedb !== false
      || roleSecurity.rolreplication !== false || roleSecurity.rolbypassrls !== false
      || roleSecurity.has_memberships !== false || roleSecurity.can_read_migrations !== true
      || roleSecurity.has_sensitive_schema_usage !== false) fail('PRODUCTION_AUDIT_PRIVILEGE_FAILED');

    const counts = (await client.query(`SELECT ${productionApplicationTables
      .map(table => `(SELECT count(*)::bigint FROM public."${table}")::text AS "${table}"`).join(', ')}`)).rows[0];

    result = Object.freeze({
      status: 'PASS', database: identity.database_name, role: identity.database_user,
      schema: identity.schema_name, server_version: identity.server_version,
      tls: Object.freeze({ version: tls.version, cipher: tls.cipher || null }),
      migration_state: 'CURRENT_8_OF_8', migrations: Object.freeze(inventory.map(row => row.name)),
      table_count: productionApplicationTables.length,
      row_counts: Object.freeze(Object.fromEntries(productionApplicationTables.map(table => [table, String(counts[table])]))),
      pii_exported: false, database_writes: 'NONE',
    });
  } catch (error) {
    failure = safeCodes.has(error?.code) ? error : Object.assign(new Error('PRODUCTION_AUDIT_QUERY_FAILED'), { code: 'PRODUCTION_AUDIT_QUERY_FAILED' });
  } finally {
    if (transactionOpen) {
      try { await client.query('ROLLBACK'); }
      catch { throw Object.assign(new Error('PRODUCTION_AUDIT_ROLLBACK_FAILED'), { code: 'PRODUCTION_AUDIT_ROLLBACK_FAILED' }); }
    }
  }
  if (failure) throw failure;
  return result;
}

export async function runProductionAudit({ env = process.env, Client = pg.Client, dependencies } = {}) {
  const config = createProductionAuditConfig(env, dependencies);
  const client = new Client(config.client);
  try {
    try { await client.connect(); }
    catch { fail('PRODUCTION_AUDIT_CONNECTION_FAILED'); }
    verifyClientTls(client, config.identity.host);
    return await inspectProductionDatabase(client, { config });
  } finally {
    try { await client.end(); } catch { /* socket cleanup only */ }
  }
}

async function main() {
  try {
    const result = await runProductionAudit();
    console.log('PRODUCTION DATABASE READ-ONLY AUDIT: PASS');
    console.log(JSON.stringify(result, null, 2));
    console.log('TRANSACTION: EXPLICIT ROLLBACK');
  } catch (error) {
    console.error('PRODUCTION DATABASE READ-ONLY AUDIT: BLOCKED');
    console.error(`SAFE ERROR: ${safeCodes.has(error?.code) ? error.code : 'PRODUCTION_AUDIT_UNKNOWN_FAILED'}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
