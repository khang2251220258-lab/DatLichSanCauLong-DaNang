import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  productionApplicationTables, productionTargetFingerprint, verifyClientTls,
} from './audit-production-database.js';

export const PRODUCTION_AUDIT_ROLE = 'production_auditor';
export const PROVISION_APPROVAL = 'CREATE_EXACT_PRODUCTION_READ_ONLY_AUDITOR';
export const expectedAuditRelations = Object.freeze(['_prisma_migrations', ...productionApplicationTables]);
const sensitiveSchemas = Object.freeze(['auth', 'storage', 'realtime', 'vault']);
const advisoryLockKey = 2026110803;

const safeCodes = new Set([
  'PRODUCTION_ROLE_CONFIG_MISSING', 'PRODUCTION_ROLE_APPROVAL_INVALID',
  'PRODUCTION_ROLE_TARGET_REJECTED', 'PRODUCTION_ROLE_FINGERPRINT_MISMATCH',
  'PRODUCTION_ROLE_CA_INVALID', 'PRODUCTION_ROLE_CONNECTION_FAILED',
  'PRODUCTION_ROLE_TLS_FAILED', 'PRODUCTION_ROLE_IDENTITY_MISMATCH',
  'PRODUCTION_ROLE_ALREADY_EXISTS', 'PRODUCTION_ROLE_PASSWORD_INVALID',
  'PRODUCTION_ROLE_PRIVILEGE_VERIFICATION_FAILED', 'PRODUCTION_ROLE_COMMIT_UNKNOWN',
  'PRODUCTION_ROLE_ROLLBACK_FAILED', 'PRODUCTION_ROLE_PROVISION_FAILED',
]);

function fail(code) { throw Object.assign(new Error(code), { code }); }

function quoteLiteral(value) {
  if (typeof value !== 'string' || value.length < 24 || value.length > 256 || value.includes('\0')) {
    fail('PRODUCTION_ROLE_PASSWORD_INVALID');
  }
  return `'${value.replaceAll("'", "''")}'`;
}

export function createProvisioningConfig(env = process.env, dependencies = {}) {
  const required = [
    'PRODUCTION_ROLE_ADMIN_DATABASE_URL', 'PRODUCTION_ROLE_PROJECT_REF',
    'PRODUCTION_ROLE_EXPECTED_HOST', 'PRODUCTION_ROLE_EXPECTED_DATABASE',
    'PRODUCTION_ROLE_EXPECTED_ADMIN_USER', 'PRODUCTION_ROLE_TARGET_FINGERPRINT',
    'PRODUCTION_ROLE_CA_PATH', 'PRODUCTION_ROLE_NEW_PASSWORD', 'PRODUCTION_ROLE_APPROVAL',
  ];
  if (required.some(name => !env[name])) fail('PRODUCTION_ROLE_CONFIG_MISSING');
  if (env.PRODUCTION_ROLE_APPROVAL !== PROVISION_APPROVAL) fail('PRODUCTION_ROLE_APPROVAL_INVALID');

  let url;
  try { url = new URL(env.PRODUCTION_ROLE_ADMIN_DATABASE_URL); }
  catch { fail('PRODUCTION_ROLE_TARGET_REJECTED'); }
  const projectRef = env.PRODUCTION_ROLE_PROJECT_REF;
  const host = url.hostname.toLowerCase();
  const expectedHost = env.PRODUCTION_ROLE_EXPECTED_HOST.toLowerCase();
  const database = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  const port = Number(url.port || 5432);
  if (!/^[a-z0-9]{20}$/u.test(projectRef)
    || !['postgres:', 'postgresql:'].includes(url.protocol)
    || host !== `db.${projectRef}.supabase.co` || host !== expectedHost || port !== 5432
    || database !== env.PRODUCTION_ROLE_EXPECTED_DATABASE
    || user !== env.PRODUCTION_ROLE_EXPECTED_ADMIN_USER || user !== 'postgres'
    || !url.password) fail('PRODUCTION_ROLE_TARGET_REJECTED');

  const identity = Object.freeze({ projectRef, host, port, database, user });
  if (!/^[a-f0-9]{64}$/u.test(env.PRODUCTION_ROLE_TARGET_FINGERPRINT)
    || productionTargetFingerprint(identity) !== env.PRODUCTION_ROLE_TARGET_FINGERPRINT) {
    fail('PRODUCTION_ROLE_FINGERPRINT_MISMATCH');
  }

  const loadFile = dependencies.readFileSync || readFileSync;
  const Certificate = dependencies.X509Certificate || X509Certificate;
  let ca;
  try {
    ca = loadFile(resolve(env.PRODUCTION_ROLE_CA_PATH), 'utf8');
    new Certificate(ca);
  } catch { fail('PRODUCTION_ROLE_CA_INVALID'); }

  return Object.freeze({
    identity,
    newRolePassword: env.PRODUCTION_ROLE_NEW_PASSWORD,
    client: Object.freeze({
      host, port, database, user, password: decodeURIComponent(url.password),
      ssl: Object.freeze({ ca, rejectUnauthorized: true, servername: host }),
      connectionTimeoutMillis: 12000, statement_timeout: 15000,
      query_timeout: 20000, application_name: 'booking-production-audit-role-provisioning',
    }),
  });
}

export async function provisionAuditRole(client, config) {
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
    if (identity?.database_name !== config.identity.database
      || identity?.database_user !== config.identity.user || identity?.schema_name !== 'public'
      || identity?.timezone !== 'UTC' || Number(identity?.server_port) !== config.identity.port) {
      fail('PRODUCTION_ROLE_IDENTITY_MISMATCH');
    }

    operation = 'ROLE_EXISTENCE_CHECK';
    const roleExists = (await client.query(
      'SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists',
      [PRODUCTION_AUDIT_ROLE],
    )).rows[0]?.exists;
    if (roleExists) fail('PRODUCTION_ROLE_ALREADY_EXISTS');

    operation = 'RELATION_INVENTORY';
    const existingRelations = (await client.query(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        AND table_name = ANY($1::text[]) ORDER BY table_name
    `, [expectedAuditRelations])).rows.map(row => row.table_name);
    const existingSet = new Set(existingRelations);
    const missingRelations = expectedAuditRelations.filter(name => !existingSet.has(name));

    const passwordLiteral = quoteLiteral(config.newRolePassword);
    operation = 'CREATE_ROLE';
    await client.query(`CREATE ROLE ${PRODUCTION_AUDIT_ROLE}
      WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
      PASSWORD ${passwordLiteral}`);
    operation = 'GRANT_DATABASE_CONNECT';
    await client.query(`GRANT CONNECT ON DATABASE "${config.identity.database.replaceAll('"', '""')}" TO ${PRODUCTION_AUDIT_ROLE}`);
    operation = 'GRANT_SCHEMA_USAGE';
    await client.query(`GRANT USAGE ON SCHEMA public TO ${PRODUCTION_AUDIT_ROLE}`);
    for (const relation of existingRelations) {
      operation = 'GRANT_RELATION_SELECT';
      await client.query(`GRANT SELECT ON TABLE public."${relation.replaceAll('"', '""')}" TO ${PRODUCTION_AUDIT_ROLE}`);
    }

    operation = 'VERIFY_ROLE_PRIVILEGES';
    const roleSecurity = (await client.query(`
      SELECT r.rolcanlogin, r.rolsuper, r.rolinherit, r.rolcreaterole, r.rolcreatedb,
             r.rolreplication, r.rolbypassrls,
             EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid) AS has_memberships,
             has_database_privilege(r.rolname, current_database(), 'CONNECT') AS can_connect,
             has_schema_privilege(r.rolname, 'public', 'USAGE') AS can_use_public,
             has_schema_privilege(r.rolname, 'public', 'CREATE') AS can_create_public,
             EXISTS (
               SELECT 1 FROM pg_namespace n
               WHERE n.nspname = ANY($2::text[])
                 AND has_schema_privilege(r.rolname, n.oid, 'USAGE')
             ) AS has_sensitive_schema_usage,
             (SELECT COALESCE(bool_and(has_table_privilege(r.rolname, format('public.%I', t), 'SELECT')), true)
                FROM unnest($1::text[]) AS t) AS can_select_existing,
             (SELECT COALESCE(bool_or(has_table_privilege(r.rolname, format('public.%I', t), 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')), false)
                FROM unnest($1::text[]) AS t) AS has_table_write
      FROM pg_roles r
      WHERE r.rolname = $3
    `, [existingRelations, sensitiveSchemas, PRODUCTION_AUDIT_ROLE])).rows[0];
    if (!roleSecurity || roleSecurity.rolcanlogin !== true || roleSecurity.rolsuper !== false
      || roleSecurity.rolinherit !== false || roleSecurity.rolcreaterole !== false
      || roleSecurity.rolcreatedb !== false || roleSecurity.rolreplication !== false
      || roleSecurity.rolbypassrls !== false || roleSecurity.has_memberships !== false
      || roleSecurity.can_connect !== true || roleSecurity.can_use_public !== true
      || roleSecurity.can_create_public !== false || roleSecurity.has_sensitive_schema_usage !== false
      || roleSecurity.can_select_existing !== true || roleSecurity.has_table_write !== false) {
      fail('PRODUCTION_ROLE_PRIVILEGE_VERIFICATION_FAILED');
    }

    operation = 'COMMIT';
    commitAttempted = true;
    await client.query('COMMIT');
    transactionOpen = false;
    return Object.freeze({
      status: 'PROVISIONED_VERIFIED', role: PRODUCTION_AUDIT_ROLE,
      granted_relations: Object.freeze(existingRelations),
      missing_relations: Object.freeze(missingRelations),
      schema_complete_for_audit: missingRelations.length === 0,
      automatic_retry: false,
    });
  } catch (error) {
    let rollbackVerified = false;
    if (transactionOpen && !commitAttempted) {
      try {
        await client.query('ROLLBACK');
        rollbackVerified = true;
      } catch {
        const rollbackFailure = Object.assign(new Error('PRODUCTION_ROLE_ROLLBACK_FAILED'), {
          code: 'PRODUCTION_ROLE_ROLLBACK_FAILED', operation, rollbackVerified: false,
        });
        throw rollbackFailure;
      }
    }
    if (commitAttempted) {
      throw Object.assign(new Error('PRODUCTION_ROLE_COMMIT_UNKNOWN'), {
        code: 'PRODUCTION_ROLE_COMMIT_UNKNOWN', operation: 'COMMIT', rollbackVerified: false,
      });
    }
    const failure = safeCodes.has(error?.code)
      ? error
      : Object.assign(new Error('PRODUCTION_ROLE_PROVISION_FAILED'), { code: 'PRODUCTION_ROLE_PROVISION_FAILED' });
    failure.operation = operation;
    failure.rollbackVerified = rollbackVerified;
    throw failure;
  }
}

export async function runProvisioning({ env = process.env, Client = pg.Client, dependencies } = {}) {
  const config = createProvisioningConfig(env, dependencies);
  const client = new Client(config.client);
  try {
    try { await client.connect(); }
    catch { fail('PRODUCTION_ROLE_CONNECTION_FAILED'); }
    try { verifyClientTls(client, config.identity.host); }
    catch { fail('PRODUCTION_ROLE_TLS_FAILED'); }
    return await provisionAuditRole(client, config);
  } finally {
    try { await client.end(); } catch { /* socket cleanup only */ }
  }
}

async function main() {
  try {
    const result = await runProvisioning();
    console.log('PRODUCTION AUDIT ROLE PROVISIONING: PASS');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('PRODUCTION AUDIT ROLE PROVISIONING: BLOCKED');
    console.error(`SAFE ERROR: ${safeCodes.has(error?.code) ? error.code : 'PRODUCTION_ROLE_UNKNOWN_FAILED'}`);
    console.error(`FAILED OPERATION: ${typeof error?.operation === 'string' ? error.operation : 'PRE_TRANSACTION_OR_UNKNOWN'}`);
    console.error(`TRANSACTION ROLLBACK: ${error?.rollbackVerified === true ? 'VERIFIED' : 'NOT_VERIFIED_OR_NOT_APPLICABLE'}`);
    console.error('NO AUTOMATIC RETRY');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
