import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { applicationTables } from './booking-test-database-safety.js';

export const STAGING_AUDIT_URL_VARIABLE = 'STAGING_AUDIT_DATABASE_URL';
export const STAGING_PROJECT_REF = 'pqdqhfohvoqgwhtznjdw';
export const EXPECTED_STAGING_HOST = 'db.pqdqhfohvoqgwhtznjdw.supabase.co';
export const EXPECTED_STAGING_DATABASE = 'postgres';
export const EXPECTED_STAGING_PORT = 5432;
export const DIRECT_MODE = 'DIRECT';
export const SESSION_POOLER_MODE = 'SESSION_POOLER';
export const EXPECTED_MIGRATIONS = Object.freeze([
  '20260922000000_init',
  '20261015000000_booking_v2_foundation',
  '20261017000000_recurring_booking_foundation',
]);

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
const defaultCaPath = resolve(backendRoot, 'certs', 'supabase-staging-ca.crt');
const allowedFailureCodes = new Set([
  'STAGING_AUDIT_CREDENTIAL_MISSING',
  'STAGING_AUDIT_CREDENTIAL_INVALID',
  'STAGING_AUDIT_TARGET_REJECTED',
  'STAGING_AUDIT_CA_INVALID_OR_MISSING',
  'STAGING_AUDIT_IDENTITY_MISMATCH',
  'STAGING_AUDIT_TLS_NOT_VERIFIED',
  'STAGING_AUDIT_READ_ONLY_NOT_ENFORCED',
  'STAGING_AUDIT_SCHEMA_MISMATCH',
  'STAGING_AUDIT_MIGRATION_MISMATCH',
  'STAGING_AUDIT_MIGRATION_HISTORY_INVALID',
  'STAGING_AUDIT_TABLE_NOT_EMPTY',
  'STAGING_AUDIT_CONNECTION_FAILED',
  'STAGING_AUDIT_INVALID_PASSWORD',
  'STAGING_AUDIT_AUTHORIZATION_FAILED',
  'STAGING_AUDIT_TLS_HANDSHAKE_FAILED',
  'STAGING_AUDIT_TABLE_SELECT_PRIVILEGE_MISSING',
  'STAGING_AUDIT_MIGRATION_TABLE_ACCESS_FAILED',
  'STAGING_AUDIT_QUERY_TIMEOUT',
  'STAGING_AUDIT_SQL_QUERY_FAILED',
]);

const tlsFailureCodes = new Set([
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

export function createStagingAuditConfig(env = process.env, dependencies = {}) {
  const rawUrl = env[STAGING_AUDIT_URL_VARIABLE];
  if (!rawUrl) fail('STAGING_AUDIT_CREDENTIAL_MISSING');

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    fail('STAGING_AUDIT_CREDENTIAL_INVALID');
  }

  const mode = env.STAGING_AUDIT_CONNECTION_MODE || DIRECT_MODE;
  if (![DIRECT_MODE, SESSION_POOLER_MODE].includes(mode)) fail('STAGING_AUDIT_TARGET_REJECTED');

  const database = decodeURIComponent(url.pathname.slice(1));
  const port = Number(url.port || EXPECTED_STAGING_PORT);
  const urlHost = url.hostname.toLowerCase();
  const configuredPoolerHost = String(env.STAGING_AUDIT_POOLER_HOST || '').trim().toLowerCase();
  const directTarget = mode === DIRECT_MODE && urlHost === EXPECTED_STAGING_HOST;
  const poolerTarget = mode === SESSION_POOLER_MODE
    && configuredPoolerHost.length > 0
    && urlHost === configuredPoolerHost
    && /^[a-z0-9-]+\.pooler\.supabase\.com$/u.test(configuredPoolerHost);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || (!directTarget && !poolerTarget)
    || port !== EXPECTED_STAGING_PORT
    || database !== EXPECTED_STAGING_DATABASE
    || !url.username
    || !url.password) {
    fail('STAGING_AUDIT_TARGET_REJECTED');
  }

  const caPath = resolve(env.STAGING_AUDIT_CA_PATH || defaultCaPath);
  const loadFile = dependencies.readFileSync || readFileSync;
  const Certificate = dependencies.X509Certificate || X509Certificate;
  let ca;
  try {
    ca = loadFile(caPath, 'utf8');
    new Certificate(ca);
  } catch {
    fail('STAGING_AUDIT_CA_INVALID_OR_MISSING');
  }

  let user;
  let password;
  try {
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch {
    fail('STAGING_AUDIT_CREDENTIAL_INVALID');
  }
  if (mode === SESSION_POOLER_MODE && user !== `staging_auditor.${STAGING_PROJECT_REF}`) {
    fail('STAGING_AUDIT_TARGET_REJECTED');
  }

  return Object.freeze({
    connectionMode: mode,
    host: urlHost,
    port: EXPECTED_STAGING_PORT,
    database: EXPECTED_STAGING_DATABASE,
    user,
    password,
    ssl: Object.freeze({ ca, rejectUnauthorized: true, servername: urlHost }),
    connectionTimeoutMillis: 12000,
    statement_timeout: 15000,
    query_timeout: 20000,
    application_name: 'booking-staging-read-only-audit',
  });
}

export function describeStagingAuditConfig(config) {
  return Object.freeze({
    connectionMode: config.connectionMode,
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    tlsCaConfigured: typeof config.ssl?.ca === 'string' && config.ssl.ca.length > 0,
    tlsRejectUnauthorized: config.ssl?.rejectUnauthorized === true,
    tlsServername: config.ssl?.servername,
    usesConnectionString: Object.hasOwn(config, 'connectionString'),
  });
}

function exactSet(actual, expected) {
  const normalized = [...new Set(actual)].sort();
  const target = [...expected].sort();
  return normalized.length === actual.length
    && normalized.length === target.length
    && normalized.every((value, index) => value === target[index]);
}

function classifiedFailure(error, stage) {
  if (allowedFailureCodes.has(error?.code)) return error;
  if (error?.code === '57014') return Object.assign(new Error('STAGING_AUDIT_QUERY_TIMEOUT'), { code: 'STAGING_AUDIT_QUERY_TIMEOUT' });
  if (error?.code === '42501') {
    if (stage === 'migrations') {
      return Object.assign(new Error('STAGING_AUDIT_MIGRATION_TABLE_ACCESS_FAILED'), { code: 'STAGING_AUDIT_MIGRATION_TABLE_ACCESS_FAILED' });
    }
    if (stage === 'counts' || stage === 'privileges') {
      return Object.assign(new Error('STAGING_AUDIT_TABLE_SELECT_PRIVILEGE_MISSING'), { code: 'STAGING_AUDIT_TABLE_SELECT_PRIVILEGE_MISSING' });
    }
  }
  if (stage === 'migrations' && error?.code === '42P01') {
    return Object.assign(new Error('STAGING_AUDIT_MIGRATION_TABLE_ACCESS_FAILED'), { code: 'STAGING_AUDIT_MIGRATION_TABLE_ACCESS_FAILED' });
  }
  if (stage === 'tables' || (stage === 'counts' && error?.code === '42P01')) {
    return Object.assign(new Error('STAGING_AUDIT_SCHEMA_MISMATCH'), { code: 'STAGING_AUDIT_SCHEMA_MISMATCH' });
  }
  return Object.assign(new Error('STAGING_AUDIT_SQL_QUERY_FAILED'), { code: 'STAGING_AUDIT_SQL_QUERY_FAILED' });
}

async function stageQuery(client, stage, sql, values) {
  try {
    return await client.query(sql, values);
  } catch (error) {
    throw classifiedFailure(error, stage);
  }
}

export function classifyConnectionFailure(error) {
  if (allowedFailureCodes.has(error?.code)) return error;
  if (error?.code === '28P01') {
    return Object.assign(new Error('STAGING_AUDIT_INVALID_PASSWORD'), { code: 'STAGING_AUDIT_INVALID_PASSWORD' });
  }
  if (error?.code === '28000') {
    return Object.assign(new Error('STAGING_AUDIT_AUTHORIZATION_FAILED'), { code: 'STAGING_AUDIT_AUTHORIZATION_FAILED' });
  }
  if (tlsFailureCodes.has(error?.code) || error?.name === 'Hostname/IP does not match certificate\'s altnames') {
    return Object.assign(new Error('STAGING_AUDIT_TLS_HANDSHAKE_FAILED'), { code: 'STAGING_AUDIT_TLS_HANDSHAKE_FAILED' });
  }
  return Object.assign(new Error('STAGING_AUDIT_CONNECTION_FAILED'), { code: 'STAGING_AUDIT_CONNECTION_FAILED' });
}

export function verifyClientTls(client, expectedHost) {
  const stream = client?.connection?.stream;
  const protocol = typeof stream?.getProtocol === 'function' ? stream.getProtocol() : null;
  const cipher = typeof stream?.getCipher === 'function' ? stream.getCipher()?.name : null;
  if (stream?.encrypted !== true
    || stream?.authorized !== true
    || stream?.servername !== expectedHost
    || !String(protocol || '').startsWith('TLSv')) {
    fail('STAGING_AUDIT_TLS_NOT_VERIFIED');
  }
  return Object.freeze({ protocol, cipher: cipher || null });
}

export async function inspectStagingDatabase(client, options = {}) {
  const connectionMode = options.connectionMode || DIRECT_MODE;
  const transportTls = options.transportTls || null;
  let transactionOpen = false;
  try {
    await stageQuery(client, 'transaction', 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionOpen = true;
    await stageQuery(client, 'transaction', "SET LOCAL statement_timeout = '15s'");
    await stageQuery(client, 'transaction', "SET LOCAL lock_timeout = '2s'");

    const identity = (await stageQuery(client, 'identity', `
      /* staging-audit:identity */
      SELECT current_database() AS database_name,
             current_user AS database_user,
             current_schema() AS schema_name,
             current_setting('transaction_read_only') AS read_only,
             current_setting('server_version') AS server_version
    `)).rows[0];
    if (identity?.database_name !== EXPECTED_STAGING_DATABASE || identity?.schema_name !== 'public') {
      fail('STAGING_AUDIT_IDENTITY_MISMATCH');
    }
    if (identity.read_only !== 'on') fail('STAGING_AUDIT_READ_ONLY_NOT_ENFORCED');

    const tls = (await stageQuery(client, 'tls', `
      /* staging-audit:tls */
      SELECT ssl, version, cipher
      FROM pg_stat_ssl
      WHERE pid = pg_backend_pid()
    `)).rows[0];
    const serverReportsTls = tls?.ssl === true && String(tls.version || '').startsWith('TLSv');
    if (!serverReportsTls && !(connectionMode === SESSION_POOLER_MODE && transportTls)) {
      fail('STAGING_AUDIT_TLS_NOT_VERIFIED');
    }

    const tables = (await stageQuery(client, 'tables', `
      /* staging-audit:tables */
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `)).rows.map(row => row.table_name);
    if (!exactSet(tables, ['_prisma_migrations', ...applicationTables])) {
      fail('STAGING_AUDIT_SCHEMA_MISMATCH');
    }

    const migrationRows = (await stageQuery(client, 'migrations', `
      /* staging-audit:migrations */
      SELECT migration_name, finished_at, rolled_back_at
      FROM public._prisma_migrations
      ORDER BY started_at
    `)).rows;
    if (migrationRows.some(row => !row.finished_at || row.rolled_back_at)) {
      fail('STAGING_AUDIT_MIGRATION_HISTORY_INVALID');
    }
    if (!exactSet(migrationRows.map(row => row.migration_name), EXPECTED_MIGRATIONS)) {
      fail('STAGING_AUDIT_MIGRATION_MISMATCH');
    }

    const counts = (await stageQuery(client, 'counts', `
      /* staging-audit:counts */
      SELECT ${applicationTables.map(table => `(SELECT count(*)::int FROM public."${table}") AS "${table}"`).join(',\n             ')}
    `)).rows[0];
    const nonempty = applicationTables.filter(table => Number(counts?.[table]) !== 0);
    if (nonempty.length > 0) {
      const error = new Error('STAGING_AUDIT_TABLE_NOT_EMPTY');
      error.code = 'STAGING_AUDIT_TABLE_NOT_EMPTY';
      error.nonemptyTables = Object.freeze([...nonempty]);
      throw error;
    }

    const privileges = (await stageQuery(client, 'privileges', `
      /* staging-audit:privileges */
      SELECT bool_and(has_table_privilege(current_user, format('public.%I', table_name), 'SELECT')) AS can_select_all,
             bool_or(has_table_privilege(current_user, format('public.%I', table_name), 'INSERT,UPDATE,DELETE,TRUNCATE')) AS has_write_privilege
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
        AND table_name = ANY($1::text[])
    `, [applicationTables])).rows[0];

    await stageQuery(client, 'transaction', 'COMMIT');
    transactionOpen = false;
    return Object.freeze({
      database: identity.database_name,
      user: identity.database_user,
      schema: identity.schema_name,
      serverVersion: identity.server_version,
      tlsVersion: serverReportsTls ? tls.version : transportTls.protocol,
      tlsCipher: serverReportsTls ? tls.cipher : transportTls.cipher,
      tlsEvidence: serverReportsTls ? 'PG_STAT_SSL' : 'CLIENT_TLS_SOCKET',
      tableCount: applicationTables.length,
      migrationCount: migrationRows.length,
      counts: Object.freeze(Object.fromEntries(applicationTables.map(table => [table, Number(counts[table])]))),
      canSelectAll: privileges?.can_select_all === true,
      hasWritePrivilege: privileges?.has_write_privilege === true,
    });
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK'); } catch { /* best-effort transaction cleanup */ }
    }
    throw classifiedFailure(error, 'unknown');
  }
}

export async function runStagingAudit({ env = process.env, Client = pg.Client, onConfig, configDependencies } = {}) {
  const config = createStagingAuditConfig(env, configDependencies);
  onConfig?.(describeStagingAuditConfig(config));
  const client = new Client(config);
  try {
    try {
      await client.connect();
    } catch (error) {
      error.auditStage = 'connect';
      throw error;
    }
    const transportTls = verifyClientTls(client, config.host);
    const result = await inspectStagingDatabase(client, { connectionMode: config.connectionMode, transportTls });
    return Object.freeze({ ...result, connectionMode: config.connectionMode, targetHost: config.host });
  } catch (error) {
    if (allowedFailureCodes.has(error?.code)) throw error;
    const classified = classifyConnectionFailure(error);
    classified.auditStage = error?.auditStage;
    throw classified;
  } finally {
    try { await client.end(); } catch { /* best-effort socket cleanup */ }
  }
}

function safeFailure(error) {
  return allowedFailureCodes.has(error?.code) ? error.code : 'STAGING_AUDIT_UNKNOWN_FAILED';
}

async function main() {
  let safeConfig;
  try {
    const result = await runStagingAudit({ onConfig(value) { safeConfig = value; } });
    console.log('KIỂM TRA STAGING: PASS');
    console.log(`CONNECTION MODE: ${result.connectionMode}`);
    console.log(`TARGET: ${result.targetHost}:${EXPECTED_STAGING_PORT}/${EXPECTED_STAGING_DATABASE}`);
    console.log(`DATABASE IDENTITY: PASS (${result.database})`);
    console.log(`TLS VERIFY-FULL: PASS (${result.tlsVersion})`);
    console.log(`TLS EVIDENCE: ${result.tlsEvidence}`);
    console.log(`APPLICATION TABLES: ${result.tableCount}/25 PASS`);
    console.log(`PRISMA MIGRATIONS: ${result.migrationCount}/3 PASS`);
    console.log('APPLICATION ROW COUNTS: ALL ZERO');
    console.log(`SELECT PRIVILEGES: ${result.canSelectAll ? 'PASS' : 'FAIL'}`);
    console.log(`ROLE WRITE PRIVILEGES: ${result.hasWritePrivilege ? 'PRESENT (AUDIT TRANSACTION VẪN READ ONLY)' : 'NONE'}`);
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('KIỂM TRA STAGING: BLOCKED');
    if (safeConfig) {
      console.error(`CONNECTION MODE: ${safeConfig.connectionMode}`);
      console.error(`TARGET: ${safeConfig.host}:${safeConfig.port}/${safeConfig.database}`);
      console.error(`DATABASE USER: ${safeConfig.user}`);
      console.error(`CONFIG OBJECT: ${safeConfig.usesConnectionString ? 'INVALID_CONNECTION_STRING_PRESENT' : 'PASS'}`);
      console.error(`TLS CONFIG: ${safeConfig.tlsCaConfigured && safeConfig.tlsRejectUnauthorized && safeConfig.tlsServername === safeConfig.host ? 'PASS' : 'FAIL'}`);
    }
    console.error(`FAILURE STAGE: ${error?.auditStage || 'configuration_or_query'}`);
    console.error(`SAFE ERROR: ${safeFailure(error)}`);
    if (error?.code === 'STAGING_AUDIT_TABLE_NOT_EMPTY') {
      console.error(`NONEMPTY TABLES: ${error.nonemptyTables.join(', ')}`);
    }
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
