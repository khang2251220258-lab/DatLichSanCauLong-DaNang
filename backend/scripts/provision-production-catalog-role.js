import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  productionTargetFingerprint, readMigrationInventory, verifyClientTls,
} from './audit-production-database.js';

export const PRODUCTION_PROJECT_REF = 'bbjziuzimhvqqxzmsenq';
export const PRODUCTION_HOST = `db.${PRODUCTION_PROJECT_REF}.supabase.co`;
export const PRODUCTION_DATABASE = 'postgres';
export const PRODUCTION_CATALOG_ROLE = 'production_catalog_reader';
export const PROVISION_APPROVAL = 'CREATE_EXACT_PRODUCTION_CATALOG_READER';
export const REQUIRED_MIGRATIONS = Object.freeze([
  '20260922000000_init',
  '20261015000000_booking_v2_foundation',
  '20261017000000_recurring_booking_foundation',
  '20261027000000_booking_v3_reconciliation',
  '20261028000000_booking_v3_vietqr_notification',
  '20261029000000_booking_v3_notification_events',
  '20261030000000_booking_v3_direct_contact',
  '20261115000000_demo_facility_preview_metadata',
]);
export const CATALOG_RELATIONS = Object.freeze([
  'users', 'facilities', 'courts', 'facility_images', 'image_assets', 'facility_amenities',
  'amenities', 'price_rules', 'cancellation_policies', 'court_blocks',
  'bookings', 'booking_slots', 'court_slot_locks',
]);

const advisoryLockKey = 2026110901;
const sensitiveSchemas = Object.freeze(['auth', 'storage', 'realtime', 'vault']);
const safeCodes = new Set([
  'PRODUCTION_CATALOG_ROLE_CONFIG_MISSING', 'PRODUCTION_CATALOG_ROLE_APPROVAL_INVALID',
  'PRODUCTION_CATALOG_ROLE_TARGET_REJECTED', 'PRODUCTION_CATALOG_ROLE_FINGERPRINT_MISMATCH',
  'PRODUCTION_CATALOG_ROLE_CA_INVALID', 'PRODUCTION_CATALOG_ROLE_CONNECTION_FAILED',
  'PRODUCTION_CATALOG_ROLE_TLS_FAILED', 'PRODUCTION_CATALOG_ROLE_IDENTITY_MISMATCH',
  'PRODUCTION_CATALOG_ROLE_SCHEMA_INCOMPATIBLE', 'PRODUCTION_CATALOG_ROLE_MIGRATION_MISMATCH',
  'PRODUCTION_CATALOG_ROLE_RLS_UNSUPPORTED', 'PRODUCTION_CATALOG_ROLE_ALREADY_EXISTS',
  'PRODUCTION_CATALOG_ROLE_PASSWORD_INVALID', 'PRODUCTION_CATALOG_ROLE_PRIVILEGE_INVALID',
  'PRODUCTION_CATALOG_ROLE_COMMIT_UNKNOWN', 'PRODUCTION_CATALOG_ROLE_ROLLBACK_FAILED',
  'PRODUCTION_CATALOG_ROLE_PROVISION_FAILED',
]);

function fail(code) { throw Object.assign(new Error(code), { code }); }

function quoteLiteral(value) {
  if (typeof value !== 'string' || value.length < 24 || value.length > 256 || value.includes('\0')) {
    fail('PRODUCTION_CATALOG_ROLE_PASSWORD_INVALID');
  }
  return `'${value.replaceAll("'", "''")}'`;
}

function exactSet(actual, expected) {
  const left = [...new Set(actual)].sort();
  const right = [...expected].sort();
  return left.length === actual.length && left.length === right.length
    && left.every((value, index) => value === right[index]);
}

export function requiredMigrationInventory(inventory = readMigrationInventory()) {
  const byName = new Map(inventory.map(row => [row.name, row]));
  const result = REQUIRED_MIGRATIONS.map(name => byName.get(name));
  if (result.some(row => !row)) fail('PRODUCTION_CATALOG_ROLE_MIGRATION_MISMATCH');
  return Object.freeze(result);
}

export function createCatalogRoleConfig(env = process.env, dependencies = {}) {
  const required = [
    'PRODUCTION_CATALOG_ADMIN_DATABASE_URL', 'PRODUCTION_CATALOG_TARGET_FINGERPRINT',
    'PRODUCTION_CATALOG_CA_PATH', 'PRODUCTION_CATALOG_NEW_PASSWORD',
    'PRODUCTION_CATALOG_ROLE_APPROVAL',
  ];
  if (required.some(name => !env[name])) fail('PRODUCTION_CATALOG_ROLE_CONFIG_MISSING');
  if (env.PRODUCTION_CATALOG_ROLE_APPROVAL !== PROVISION_APPROVAL) {
    fail('PRODUCTION_CATALOG_ROLE_APPROVAL_INVALID');
  }

  let url;
  try { url = new URL(env.PRODUCTION_CATALOG_ADMIN_DATABASE_URL); }
  catch { fail('PRODUCTION_CATALOG_ROLE_TARGET_REJECTED'); }
  const host = url.hostname.toLowerCase();
  const port = Number(url.port || 5432);
  const database = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || host !== PRODUCTION_HOST || port !== 5432 || database !== PRODUCTION_DATABASE
    || user !== 'postgres' || !url.password) fail('PRODUCTION_CATALOG_ROLE_TARGET_REJECTED');

  const identity = Object.freeze({ projectRef: PRODUCTION_PROJECT_REF, host, port, database, user });
  if (!/^[a-f0-9]{64}$/u.test(env.PRODUCTION_CATALOG_TARGET_FINGERPRINT)
    || productionTargetFingerprint(identity) !== env.PRODUCTION_CATALOG_TARGET_FINGERPRINT) {
    fail('PRODUCTION_CATALOG_ROLE_FINGERPRINT_MISMATCH');
  }

  const loadFile = dependencies.readFileSync || readFileSync;
  const Certificate = dependencies.X509Certificate || X509Certificate;
  let ca;
  try {
    ca = loadFile(resolve(env.PRODUCTION_CATALOG_CA_PATH), 'utf8');
    new Certificate(ca);
  } catch { fail('PRODUCTION_CATALOG_ROLE_CA_INVALID'); }

  return Object.freeze({
    identity,
    newRolePassword: env.PRODUCTION_CATALOG_NEW_PASSWORD,
    client: Object.freeze({
      host, port, database, user, password: decodeURIComponent(url.password),
      ssl: Object.freeze({ ca, rejectUnauthorized: true, servername: host }),
      connectionTimeoutMillis: 12000, statement_timeout: 15000,
      query_timeout: 20000, application_name: 'booking-production-catalog-role-provisioning',
      options: '-c timezone=UTC',
    }),
  });
}

function assertMigrations(rows, inventory) {
  if (!exactSet(rows.map(row => row.migration_name), REQUIRED_MIGRATIONS)
    || rows.some(row => !row.finished_at || row.rolled_back_at)) {
    fail('PRODUCTION_CATALOG_ROLE_MIGRATION_MISMATCH');
  }
  const expected = new Map(inventory.map(row => [row.name, row.checksum]));
  if (rows.some(row => row.checksum !== expected.get(row.migration_name))) {
    fail('PRODUCTION_CATALOG_ROLE_MIGRATION_MISMATCH');
  }
}

export async function provisionCatalogRole(client, config, inventory = requiredMigrationInventory()) {
  let transactionOpen = false;
  let commitAttempted = false;
  let operation = 'BEGIN';
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    transactionOpen = true;
    operation = 'SET_TIMEOUTS';
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    operation = 'ADVISORY_LOCK';
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [advisoryLockKey]);

    operation = 'IDENTITY_READ';
    const identity = (await client.query(`
      SELECT current_database() AS database_name, current_user AS database_user,
             current_schema() AS schema_name, current_setting('TimeZone') AS timezone,
             inet_server_port() AS server_port
    `)).rows[0];
    if (identity?.database_name !== PRODUCTION_DATABASE || identity?.database_user !== 'postgres'
      || identity?.schema_name !== 'public' || identity?.timezone !== 'UTC'
      || Number(identity?.server_port) !== 5432) fail('PRODUCTION_CATALOG_ROLE_IDENTITY_MISMATCH');

    operation = 'SCHEMA_READ';
    const relations = (await client.query(`
      SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled,
             c.relforcerowsecurity AS rls_forced
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND c.relname = ANY($1::text[]) ORDER BY c.relname
    `, [CATALOG_RELATIONS])).rows;
    if (!exactSet(relations.map(row => row.table_name), CATALOG_RELATIONS)) {
      fail('PRODUCTION_CATALOG_ROLE_SCHEMA_INCOMPATIBLE');
    }
    if (relations.some(row => row.rls_enabled === true || row.rls_forced === true)) {
      fail('PRODUCTION_CATALOG_ROLE_RLS_UNSUPPORTED');
    }

    operation = 'MIGRATION_READ';
    const migrations = (await client.query(`
      SELECT migration_name, checksum, finished_at, rolled_back_at
      FROM public._prisma_migrations ORDER BY started_at
    `)).rows;
    assertMigrations(migrations, inventory);

    operation = 'ROLE_EXISTENCE_CHECK';
    const roleExists = (await client.query(
      'SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists',
      [PRODUCTION_CATALOG_ROLE],
    )).rows[0]?.exists;
    if (roleExists) fail('PRODUCTION_CATALOG_ROLE_ALREADY_EXISTS');

    operation = 'CREATE_ROLE';
    await client.query(`CREATE ROLE ${PRODUCTION_CATALOG_ROLE}
      WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
      PASSWORD ${quoteLiteral(config.newRolePassword)}`);
    operation = 'GRANT_DATABASE_CONNECT';
    await client.query(`GRANT CONNECT ON DATABASE ${PRODUCTION_DATABASE} TO ${PRODUCTION_CATALOG_ROLE}`);
    operation = 'GRANT_SCHEMA_USAGE';
    await client.query(`GRANT USAGE ON SCHEMA public TO ${PRODUCTION_CATALOG_ROLE}`);
    for (const relation of CATALOG_RELATIONS) {
      operation = 'GRANT_RELATION_SELECT';
      await client.query(`GRANT SELECT ON TABLE public."${relation}" TO ${PRODUCTION_CATALOG_ROLE}`);
    }

    operation = 'VERIFY_PRIVILEGES';
    const security = (await client.query(`
      SELECT r.rolcanlogin, r.rolsuper, r.rolinherit, r.rolcreaterole, r.rolcreatedb,
             r.rolreplication, r.rolbypassrls,
             EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid) AS has_memberships,
             has_database_privilege(r.rolname, current_database(), 'CONNECT') AS can_connect,
             has_schema_privilege(r.rolname, 'public', 'USAGE') AS can_use_public,
             has_schema_privilege(r.rolname, 'public', 'CREATE') AS can_create_public,
             EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname = ANY($2::text[])
               AND has_schema_privilege(r.rolname, n.oid, 'USAGE')) AS sensitive_usage,
             (SELECT bool_and(has_table_privilege(r.rolname, format('public.%I', t), 'SELECT'))
               FROM unnest($1::text[]) t) AS can_select_required,
             (SELECT bool_or(has_table_privilege(r.rolname, format('public.%I', t),
               'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) FROM unnest($1::text[]) t) AS can_write_required,
             EXISTS (SELECT 1 FROM information_schema.tables t WHERE t.table_schema = 'public'
               AND t.table_type = 'BASE TABLE' AND NOT (t.table_name = ANY($1::text[]))
               AND has_table_privilege(r.rolname, format('public.%I', t.table_name), 'SELECT')) AS can_select_unapproved
      FROM pg_roles r WHERE r.rolname = $3
    `, [CATALOG_RELATIONS, sensitiveSchemas, PRODUCTION_CATALOG_ROLE])).rows[0];
    if (!security || security.rolcanlogin !== true || security.rolsuper !== false
      || security.rolinherit !== false || security.rolcreaterole !== false
      || security.rolcreatedb !== false || security.rolreplication !== false
      || security.rolbypassrls !== false || security.has_memberships !== false
      || security.can_connect !== true || security.can_use_public !== true
      || security.can_create_public !== false || security.sensitive_usage !== false
      || security.can_select_required !== true || security.can_write_required !== false
      || security.can_select_unapproved !== false) fail('PRODUCTION_CATALOG_ROLE_PRIVILEGE_INVALID');

    operation = 'COMMIT';
    commitAttempted = true;
    await client.query('COMMIT');
    transactionOpen = false;
    return Object.freeze({
      status: 'PROVISIONED_VERIFIED', role: PRODUCTION_CATALOG_ROLE,
      granted_relations: CATALOG_RELATIONS, migrations: REQUIRED_MIGRATIONS,
      rls: 'DISABLED_ON_REQUIRED_RELATIONS', automatic_retry: false,
    });
  } catch (error) {
    let rollbackVerified = false;
    if (transactionOpen && !commitAttempted) {
      try { await client.query('ROLLBACK'); rollbackVerified = true; }
      catch {
        throw Object.assign(new Error('PRODUCTION_CATALOG_ROLE_ROLLBACK_FAILED'), {
          code: 'PRODUCTION_CATALOG_ROLE_ROLLBACK_FAILED', operation, rollbackVerified: false,
        });
      }
    }
    if (commitAttempted) {
      throw Object.assign(new Error('PRODUCTION_CATALOG_ROLE_COMMIT_UNKNOWN'), {
        code: 'PRODUCTION_CATALOG_ROLE_COMMIT_UNKNOWN', operation: 'COMMIT', rollbackVerified: false,
      });
    }
    const failure = safeCodes.has(error?.code) ? error
      : Object.assign(new Error('PRODUCTION_CATALOG_ROLE_PROVISION_FAILED'), {
        code: 'PRODUCTION_CATALOG_ROLE_PROVISION_FAILED',
      });
    failure.operation = operation;
    failure.rollbackVerified = rollbackVerified;
    throw failure;
  }
}

export async function runProvisioning({ env = process.env, Client = pg.Client, dependencies } = {}) {
  const config = createCatalogRoleConfig(env, dependencies);
  const client = new Client(config.client);
  try {
    try { await client.connect(); } catch { fail('PRODUCTION_CATALOG_ROLE_CONNECTION_FAILED'); }
    try { verifyClientTls(client, config.identity.host); }
    catch { fail('PRODUCTION_CATALOG_ROLE_TLS_FAILED'); }
    return await provisionCatalogRole(client, config);
  } finally {
    try { await client.end(); } catch { /* socket cleanup only */ }
  }
}

async function main() {
  try {
    const result = await runProvisioning();
    console.log('PRODUCTION CATALOG ROLE PROVISIONING: PASS');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('PRODUCTION CATALOG ROLE PROVISIONING: BLOCKED');
    console.error(`SAFE ERROR: ${safeCodes.has(error?.code) ? error.code : 'PRODUCTION_CATALOG_ROLE_UNKNOWN_FAILED'}`);
    console.error(`FAILED OPERATION: ${typeof error?.operation === 'string' ? error.operation : 'PRE_TRANSACTION_OR_UNKNOWN'}`);
    console.error(`TRANSACTION ROLLBACK: ${error?.rollbackVerified === true ? 'VERIFIED' : 'NOT_VERIFIED_OR_NOT_APPLICABLE'}`);
    console.error('NO AUTOMATIC RETRY');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
