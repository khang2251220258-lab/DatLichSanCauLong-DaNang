import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPECTED_MIGRATIONS,
  EXPECTED_STAGING_HOST,
  SESSION_POOLER_MODE,
  STAGING_PROJECT_REF,
  classifyConnectionFailure,
  createStagingAuditConfig,
  describeStagingAuditConfig,
  inspectStagingDatabase,
  runStagingAudit,
  verifyClientTls,
} from '../scripts/audit-staging-database.js';
import { applicationTables } from '../scripts/booking-test-database-safety.js';

function credentialUrl(host = EXPECTED_STAGING_HOST, database = 'postgres') {
  const url = new URL(`postgresql://${host}:5432/${database}`);
  url.username = 'audit';
  url.password = 'fixture';
  return url.toString();
}

const validUrl = credentialUrl();
const fakeCertificate = class { constructor(value) { if (value !== 'CERT') throw new Error('invalid'); } };

function config(url = validUrl, extra = {}) {
  return createStagingAuditConfig(
    { STAGING_AUDIT_DATABASE_URL: url, STAGING_AUDIT_CA_PATH: 'fixture-ca.crt', ...extra },
    { readFileSync: () => 'CERT', X509Certificate: fakeCertificate },
  );
}

function mockClient({ migrations = EXPECTED_MIGRATIONS, nonempty = [], tls = true, failure } = {}) {
  const statements = [];
  const counts = Object.fromEntries(applicationTables.map(table => [table, nonempty.includes(table) ? 1 : 0]));
  return {
    statements,
    async query(sql, values) {
      statements.push({ sql, values });
      if (failure?.when && sql.includes(failure.when)) throw Object.assign(new Error('raw unsafe provider detail'), { code: failure.code });
      if (sql.includes('staging-audit:identity')) return { rows: [{ database_name: 'postgres', database_user: 'audit', schema_name: 'public', read_only: 'on', server_version: '17' }] };
      if (sql.includes('staging-audit:tls')) return { rows: [{ ssl: tls, version: tls ? 'TLSv1.3' : null, cipher: 'fixture' }] };
      if (sql.includes('staging-audit:tables')) return { rows: ['_prisma_migrations', ...applicationTables].sort().map(table_name => ({ table_name })) };
      if (sql.includes('staging-audit:migrations')) return { rows: migrations.map(migration_name => ({ migration_name, finished_at: new Date(), rolled_back_at: null })) };
      if (sql.includes('staging-audit:counts')) return { rows: [counts] };
      if (sql.includes('staging-audit:privileges')) return { rows: [{ can_select_all: true, has_write_privilege: false }] };
      return { rows: [] };
    },
  };
}

test('staging audit rejects missing credentials and development targets', () => {
  assert.throws(() => createStagingAuditConfig({}, {}), /STAGING_AUDIT_CREDENTIAL_MISSING/);
  assert.throws(() => config(credentialUrl('localhost', 'sanCauLong')), /STAGING_AUDIT_TARGET_REJECTED/);
  assert.throws(() => config(credentialUrl('db.example.invalid')), /STAGING_AUDIT_TARGET_REJECTED/);
});

test('staging audit config enforces exact host, database and TLS verification', () => {
  const value = config();
  assert.equal(value.host, EXPECTED_STAGING_HOST);
  assert.equal(value.database, 'postgres');
  assert.equal(value.port, 5432);
  assert.equal(value.ssl.rejectUnauthorized, true);
  assert.equal(value.ssl.servername, EXPECTED_STAGING_HOST);
  assert.equal(value.ssl.ca, 'CERT');
  assert.equal(Object.hasOwn(value, 'connectionString'), false);
  assert.deepEqual(describeStagingAuditConfig(value), {
    connectionMode: 'DIRECT',
    host: EXPECTED_STAGING_HOST,
    port: 5432,
    database: 'postgres',
    user: 'audit',
    tlsCaConfigured: true,
    tlsRejectUnauthorized: true,
    tlsServername: EXPECTED_STAGING_HOST,
    usesConnectionString: false,
  });
  assert.equal(JSON.stringify(describeStagingAuditConfig(value)).includes('fixture'), false);
});

test('client TLS evidence requires encryption, authorization, protocol and exact SNI hostname', () => {
  const host = EXPECTED_STAGING_HOST;
  const client = { connection: { stream: {
    encrypted: true,
    authorized: true,
    servername: host,
    getProtocol: () => 'TLSv1.3',
    getCipher: () => ({ name: 'TLS_AES_256_GCM_SHA384' }),
  } } };
  assert.deepEqual(verifyClientTls(client, host), { protocol: 'TLSv1.3', cipher: 'TLS_AES_256_GCM_SHA384' });
  assert.throws(() => verifyClientTls({ connection: { stream: { ...client.connection.stream, authorized: false } } }, host), /STAGING_AUDIT_TLS_NOT_VERIFIED/);
  assert.throws(() => verifyClientTls(client, 'wrong.pooler.supabase.com'), /STAGING_AUDIT_TLS_NOT_VERIFIED/);
});

test('staging audit accepts only an explicitly configured session pooler for the staging project', () => {
  const poolerHost = 'aws-0-ap-northeast-1.pooler.supabase.com';
  const username = `staging_auditor.${STAGING_PROJECT_REF}`;
  const url = `postgresql://${username}:fixture@${poolerHost}:5432/postgres`;
  const value = config(url, {
    STAGING_AUDIT_CONNECTION_MODE: SESSION_POOLER_MODE,
    STAGING_AUDIT_POOLER_HOST: poolerHost,
  });
  assert.equal(value.connectionMode, SESSION_POOLER_MODE);
  assert.equal(value.host, poolerHost);
  assert.equal(value.user, username);
  assert.equal(value.database, 'postgres');
  assert.equal(value.port, 5432);
  assert.equal(value.ssl.rejectUnauthorized, true);
  assert.equal(value.ssl.servername, poolerHost);
});

test('staging audit rejects wrong pooler host, project username, database and port', () => {
  const poolerHost = 'aws-0-ap-northeast-1.pooler.supabase.com';
  const extra = { STAGING_AUDIT_CONNECTION_MODE: SESSION_POOLER_MODE, STAGING_AUDIT_POOLER_HOST: poolerHost };
  const expectedUser = `staging_auditor.${STAGING_PROJECT_REF}`;
  assert.throws(() => config(`postgresql://${expectedUser}:fixture@another.pooler.supabase.com:5432/postgres`, extra), /STAGING_AUDIT_TARGET_REJECTED/);
  assert.throws(() => config(`postgresql://staging_auditor.wrongproject:fixture@${poolerHost}:5432/postgres`, extra), /STAGING_AUDIT_TARGET_REJECTED/);
  assert.throws(() => config(`postgresql://${expectedUser}:fixture@${poolerHost}:5432/wrong`, extra), /STAGING_AUDIT_TARGET_REJECTED/);
  assert.throws(() => config(`postgresql://${expectedUser}:fixture@${poolerHost}:6543/postgres`, extra), /STAGING_AUDIT_TARGET_REJECTED/);
  assert.throws(() => config(`postgresql://${expectedUser}:fixture@${poolerHost}:5432/postgres`, {
    STAGING_AUDIT_CONNECTION_MODE: SESSION_POOLER_MODE,
  }), /STAGING_AUDIT_TARGET_REJECTED/);
});

test('staging audit accepts the exact empty schema and stays read only', async () => {
  const client = mockClient();
  const result = await inspectStagingDatabase(client);
  assert.equal(result.tableCount, 25);
  assert.equal(result.migrationCount, 3);
  assert.equal(result.hasWritePrivilege, false);
  assert.match(client.statements[0].sql, /READ ONLY/);
  assert.equal(client.statements.at(-1).sql, 'COMMIT');
  const executedVerbs = client.statements.map(item => item.sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim()
    .split(/\s+/u)[0]
    .toUpperCase());
  assert.equal(executedVerbs.some(verb => ['INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'TRUNCATE'].includes(verb)), false);
});

test('direct connection requires pg_stat_ssl while session pooler may use verified client TLS evidence', async () => {
  await assert.rejects(inspectStagingDatabase(mockClient({ tls: false })), /STAGING_AUDIT_TLS_NOT_VERIFIED/);
  const result = await inspectStagingDatabase(mockClient({ tls: false }), {
    connectionMode: SESSION_POOLER_MODE,
    transportTls: { protocol: 'TLSv1.3', cipher: 'TLS_AES_256_GCM_SHA384' },
  });
  assert.equal(result.tlsVersion, 'TLSv1.3');
  assert.equal(result.tlsEvidence, 'CLIENT_TLS_SOCKET');
});

test('staging audit detects migration mismatch and rolls back', async () => {
  const client = mockClient({ migrations: EXPECTED_MIGRATIONS.slice(0, 2) });
  await assert.rejects(inspectStagingDatabase(client), /STAGING_AUDIT_MIGRATION_MISMATCH/);
  assert.equal(client.statements.at(-1).sql, 'ROLLBACK');
});

test('staging audit detects nonempty application tables without exposing rows', async () => {
  const client = mockClient({ nonempty: ['bookings'] });
  await assert.rejects(inspectStagingDatabase(client), error => {
    assert.equal(error.code, 'STAGING_AUDIT_TABLE_NOT_EMPTY');
    assert.deepEqual(error.nonemptyTables, ['bookings']);
    return true;
  });
  assert.equal(client.statements.at(-1).sql, 'ROLLBACK');
});

test('staging audit maps unexpected database errors to a bounded safe code', async () => {
  const client = { async query() { throw new Error('raw credential-bearing provider error'); } };
  await assert.rejects(inspectStagingDatabase(client), error => error.code === 'STAGING_AUDIT_SQL_QUERY_FAILED' && !error.message.includes('credential'));
});

test('staging audit distinguishes password, authorization, TLS and network failures safely', () => {
  assert.equal(classifyConnectionFailure({ code: '28P01', message: 'password detail' }).code, 'STAGING_AUDIT_INVALID_PASSWORD');
  assert.equal(classifyConnectionFailure({ code: '28000', message: 'authorization detail' }).code, 'STAGING_AUDIT_AUTHORIZATION_FAILED');
  assert.equal(classifyConnectionFailure({ code: 'ERR_TLS_CERT_ALTNAME_INVALID', message: 'host detail' }).code, 'STAGING_AUDIT_TLS_HANDSHAKE_FAILED');
  assert.equal(classifyConnectionFailure({ code: 'ECONNREFUSED', message: 'network detail' }).code, 'STAGING_AUDIT_CONNECTION_FAILED');
});

test('live audit constructor receives the parsed config object and preserves connect-stage SQLSTATE', async () => {
  const poolerHost = 'aws-0-ap-northeast-1.pooler.supabase.com';
  const username = `staging_auditor.${STAGING_PROJECT_REF}`;
  const password = 'fixture@:%/ password';
  const url = `postgresql://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${poolerHost}:5432/postgres`;
  let received;
  let safeConfig;
  class FailingClient {
    constructor(value) { received = value; }
    async connect() { const error = new Error('raw password detail'); error.code = '28P01'; throw error; }
    async end() {}
  }
  await assert.rejects(runStagingAudit({
    env: {
      STAGING_AUDIT_DATABASE_URL: url,
      STAGING_AUDIT_CA_PATH: 'fixture-ca.crt',
      STAGING_AUDIT_CONNECTION_MODE: SESSION_POOLER_MODE,
      STAGING_AUDIT_POOLER_HOST: poolerHost,
    },
    Client: FailingClient,
    configDependencies: { readFileSync: () => 'CERT', X509Certificate: fakeCertificate },
    onConfig(value) { safeConfig = value; },
  }), error => error.code === 'STAGING_AUDIT_INVALID_PASSWORD'
      && error.auditStage === 'connect'
      && !error.message.includes('raw'));
  assert.equal(received.user, username);
  assert.equal(received.password, password);
  assert.equal(received.host, poolerHost);
  assert.equal(received.database, 'postgres');
  assert.equal(received.ssl.rejectUnauthorized, true);
  assert.equal(received.ssl.servername, poolerHost);
  assert.equal(Object.hasOwn(received, 'connectionString'), false);
  assert.equal(Object.hasOwn(safeConfig, 'password'), false);
});

test('staging audit decodes a URL-encoded password exactly once for pg Client config', () => {
  const password = 'fixture@:%/ password';
  const url = `postgresql://staging_auditor:${encodeURIComponent(password)}@${EXPECTED_STAGING_HOST}:5432/postgres`;
  const value = config(url);
  assert.equal(value.user, 'staging_auditor');
  assert.equal(value.password, password);
  assert.equal(value.ssl.rejectUnauthorized, true);
  assert.equal(value.ssl.servername, EXPECTED_STAGING_HOST);
  assert.throws(
    () => config(`postgresql://staging_auditor:invalid%@${EXPECTED_STAGING_HOST}:5432/postgres`),
    /STAGING_AUDIT_CREDENTIAL_INVALID/,
  );
});

test('staging audit distinguishes table and migration SELECT privilege failures', async () => {
  await assert.rejects(
    inspectStagingDatabase(mockClient({ failure: { when: 'staging-audit:counts', code: '42501' } })),
    error => error.code === 'STAGING_AUDIT_TABLE_SELECT_PRIVILEGE_MISSING' && !error.message.includes('unsafe'),
  );
  await assert.rejects(
    inspectStagingDatabase(mockClient({ failure: { when: 'staging-audit:migrations', code: '42501' } })),
    error => error.code === 'STAGING_AUDIT_MIGRATION_TABLE_ACCESS_FAILED' && !error.message.includes('unsafe'),
  );
});

test('staging audit distinguishes query timeout and missing schema', async () => {
  await assert.rejects(
    inspectStagingDatabase(mockClient({ failure: { when: 'staging-audit:counts', code: '57014' } })),
    error => error.code === 'STAGING_AUDIT_QUERY_TIMEOUT',
  );
  await assert.rejects(
    inspectStagingDatabase(mockClient({ failure: { when: 'staging-audit:counts', code: '42P01' } })),
    error => error.code === 'STAGING_AUDIT_SCHEMA_MISMATCH',
  );
});
