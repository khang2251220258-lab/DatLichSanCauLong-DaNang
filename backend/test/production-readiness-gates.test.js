import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  classifyMigrationState, createProductionAuditConfig, criticalIndexes, inspectProductionDatabase,
  PINNED_MIGRATION_INVENTORY, productionApplicationTables, productionTargetFingerprint, readMigrationInventory,
  verifyClientTls,
} from '../scripts/audit-production-database.js';

const projectRef = 'abcdefghijklmnopqrst';
const host = `db.${projectRef}.supabase.co`;
const identity = { projectRef, host, port: 5432, database: 'postgres', user: 'production_auditor' };
const env = {
  PRODUCTION_AUDIT_DATABASE_URL: `postgresql://production_auditor:secret@${host}:5432/postgres`,
  PRODUCTION_AUDIT_PROJECT_REF: projectRef,
  PRODUCTION_AUDIT_EXPECTED_HOST: host,
  PRODUCTION_AUDIT_EXPECTED_DATABASE: 'postgres',
  PRODUCTION_AUDIT_EXPECTED_USER: 'production_auditor',
  PRODUCTION_AUDIT_TARGET_FINGERPRINT: productionTargetFingerprint(identity),
  PRODUCTION_AUDIT_CA_PATH: 'fixture-ca.pem',
};
const dependencies = { readFileSync: () => 'fixture-ca', X509Certificate: class {} };

function config() { return createProductionAuditConfig(env, dependencies); }

class MockClient {
  constructor({ mutate } = {}) { this.statements = []; this.mutate = mutate; }
  async query(sql) {
    const text = String(sql).trim(); this.statements.push(text);
    if (text.startsWith('BEGIN') || text.startsWith('SET LOCAL') || text === 'ROLLBACK') return { rows: [] };
    if (text.includes('current_database()')) return { rows: [{ database_name: 'postgres', database_user: 'production_auditor', schema_name: 'public', read_only: 'on', timezone: 'UTC', server_version: '17.6', server_port: 5432 }] };
    if (text.includes('pg_stat_ssl')) return { rows: [{ ssl: true, version: 'TLSv1.3', cipher: 'fixture' }] };
    if (text.includes('information_schema.tables')) return { rows: ['_prisma_migrations', ...productionApplicationTables].map(table_name => ({ table_name })) };
    if (text.includes('FROM public._prisma_migrations')) return { rows: readMigrationInventory().map(row => ({ migration_name: row.name, checksum: row.checksum, finished_at: new Date(), rolled_back_at: null })) };
    if (text.includes('FROM pg_class')) return { rows: criticalIndexes.map(name => ({ name, valid: true, unique_index: true })) };
    if (text.includes('FROM pg_roles r WHERE r.rolname = current_user')) return { rows: [{
      rolsuper: false, rolinherit: false, rolcreaterole: false, rolcreatedb: false,
      rolreplication: false, rolbypassrls: false, has_memberships: false,
      can_read_migrations: true, has_sensitive_schema_usage: false,
    }] };
    if (text.includes('has_table_privilege')) return { rows: [{ can_select_all: true, has_table_write: false, can_create_schema_objects: false }] };
    if (text.startsWith('SELECT (SELECT count')) return { rows: [Object.fromEntries(productionApplicationTables.map((name, index) => [name, String(index + 1)]))] };
    throw new Error(`unexpected query: ${text}`);
  }
}

test('production migration inventory is the exact eight committed migrations', () => {
  const inventory=readMigrationInventory(), names = inventory.map(row => row.name);
  assert.deepEqual(names, [
    '20260922000000_init', '20261015000000_booking_v2_foundation',
    '20261017000000_recurring_booking_foundation', '20261027000000_booking_v3_reconciliation',
    '20261028000000_booking_v3_vietqr_notification', '20261029000000_booking_v3_notification_events',
    '20261030000000_booking_v3_direct_contact', '20261115000000_demo_facility_preview_metadata',
  ]);
  assert.deepEqual(inventory,PINNED_MIGRATION_INVENTORY);
});

test('migration state distinguishes a valid seven-migration database from current eight and inconsistent history', () => {
  const inventory=readMigrationInventory();
  const rows=inventory.map(row=>({migration_name:row.name,checksum:row.checksum,finished_at:new Date(),rolled_back_at:null}));
  assert.equal(classifyMigrationState(rows.slice(0,7),inventory),'BOOKING_V3_7_OF_8');
  assert.equal(classifyMigrationState(rows,inventory),'CURRENT_8_OF_8');
  assert.equal(classifyMigrationState([...rows.slice(0,6),rows[7]],inventory),'INCONSISTENT');
});

test('production config pins explicit Supabase identity and credential-free fingerprint', () => {
  const value = config();
  assert.deepEqual(value.identity, identity);
  assert.equal(Object.hasOwn(value.identity, 'password'), false);
  assert.throws(() => createProductionAuditConfig({ ...env, PRODUCTION_AUDIT_EXPECTED_HOST: 'db.other.supabase.co' }, dependencies), /TARGET_REJECTED/);
  assert.throws(() => createProductionAuditConfig({ ...env, PRODUCTION_AUDIT_TARGET_FINGERPRINT: '0'.repeat(64) }, dependencies), /FINGERPRINT_MISMATCH/);
  assert.throws(() => createProductionAuditConfig({ ...env, PRODUCTION_AUDIT_CA_PATH: '' }, dependencies), /CONFIG_MISSING/);
});

test('TLS verification requires authorized encrypted socket and exact hostname', () => {
  const good = { connection: { stream: { encrypted: true, authorized: true, servername: host, getProtocol: () => 'TLSv1.3', getCipher: () => ({ name: 'fixture' }) } } };
  assert.equal(verifyClientTls(good, host).protocol, 'TLSv1.3');
  assert.throws(() => verifyClientTls({ connection: { stream: { ...good.connection.stream, servername: 'wrong.example' } } }, host), /TLS_FAILED/);
});

test('read-only production audit accepts nonempty counts without exposing PII and explicitly rolls back', async () => {
  const client = new MockClient();
  const result = await inspectProductionDatabase(client, { config: config(), inventory: readMigrationInventory() });
  assert.equal(result.status, 'PASS');
  assert.equal(result.table_count, 27);
  assert.equal(result.pii_exported, false);
  assert.equal(result.row_counts.users, String(productionApplicationTables.indexOf('users') + 1));
  assert.match(client.statements[0], /REPEATABLE READ READ ONLY/);
  assert.equal(client.statements.at(-1), 'ROLLBACK');
  assert.equal(client.statements.some(sql => /^\s*(COMMIT|INSERT|UPDATE|DELETE|TRUNCATE)\b/u.test(sql)), false);
});

test('missing, failed, unexpected or diverged migration blocks and rolls back', async () => {
  for (const kind of ['missing', 'failed', 'unexpected', 'diverged']) {
    const client = new MockClient();
    const original = client.query.bind(client);
    client.query = async sql => {
      const result = await original(sql);
      if (!String(sql).includes('FROM public._prisma_migrations')) return result;
      if (kind === 'missing') result.rows.pop();
      if (kind === 'failed') result.rows[0].finished_at = null;
      if (kind === 'unexpected') result.rows.push({ migration_name: 'unexpected', checksum: 'x', finished_at: new Date(), rolled_back_at: null });
      if (kind === 'diverged') result.rows[0].checksum = '0'.repeat(64);
      return result;
    };
    await assert.rejects(inspectProductionDatabase(client, { config: config(), inventory: readMigrationInventory() }), /MIGRATION_/);
    assert.equal(client.statements.at(-1), 'ROLLBACK');
  }
});

test('identity, read-only privilege, schema and critical index drift fail closed', async () => {
  for (const marker of ['identity', 'privilege', 'schema', 'index']) {
    const client = new MockClient(); const original = client.query.bind(client);
    client.query = async sql => {
      const result = await original(sql); const text = String(sql);
      if (marker === 'identity' && text.includes('current_database()')) result.rows[0].database_name = 'wrong';
      if (marker === 'privilege' && text.includes('has_table_privilege')) result.rows[0].has_table_write = true;
      if (marker === 'schema' && text.includes('information_schema.tables')) result.rows.pop();
      if (marker === 'index' && text.includes('FROM pg_class')) result.rows.pop();
      return result;
    };
    await assert.rejects(inspectProductionDatabase(client, { config: config(), inventory: readMigrationInventory() }));
    assert.equal(client.statements.at(-1), 'ROLLBACK');
  }
});

test('production audit rejects inherited/admin roles, memberships, missing migration SELECT and sensitive schemas', async () => {
  for (const field of ['rolinherit', 'rolsuper', 'has_memberships', 'has_sensitive_schema_usage']) {
    const client = new MockClient(); const original = client.query.bind(client);
    client.query = async sql => {
      const result = await original(sql);
      if (String(sql).includes('FROM pg_roles r WHERE r.rolname = current_user')) result.rows[0][field] = true;
      return result;
    };
    await assert.rejects(inspectProductionDatabase(client, { config: config(), inventory: readMigrationInventory() }), /PRIVILEGE_FAILED/);
    assert.equal(client.statements.at(-1), 'ROLLBACK');
  }

  const client = new MockClient(); const original = client.query.bind(client);
  client.query = async sql => {
    const result = await original(sql);
    if (String(sql).includes('FROM pg_roles r WHERE r.rolname = current_user')) result.rows[0].can_read_migrations = false;
    return result;
  };
  await assert.rejects(inspectProductionDatabase(client, { config: config(), inventory: readMigrationInventory() }), /PRIVILEGE_FAILED/);
  assert.equal(client.statements.at(-1), 'ROLLBACK');
});

test('production runtime accepts only Booking V3 Direct Owner Contact', () => {
  const expression = "import('./src/config/env.js').then(()=>console.log('PASS'))";
  const base = {
    ...process.env, NODE_ENV: 'production', FRONTEND_URL: 'https://app.example.test',
    PUBLIC_CATALOG_ONLY: '0',
    GOOGLE_OAUTH_CLIENT_ID: '', GOOGLE_OAUTH_CLIENT_SECRET: '',
    GOOGLE_OAUTH_REDIRECT_URI: '', GOOGLE_OAUTH_STATE_SECRET: '',
  };
  const run = extra => spawnSync(process.execPath, ['--input-type=module', '-e', expression], { cwd: new URL('..', import.meta.url), env: { ...base, ...extra }, encoding: 'utf8' });
  assert.equal(run({ BOOKING_FLOW_VERSION: '3', BOOKING_V3_FLOW_VARIANT: 'DIRECT_OWNER_CONTACT' }).status, 0);
  assert.notEqual(run({ BOOKING_FLOW_VERSION: '2', BOOKING_V3_FLOW_VARIANT: '' }).status, 0);
  assert.notEqual(run({ BOOKING_FLOW_VERSION: '3', BOOKING_V3_FLOW_VARIANT: 'VIETQR_RECONCILIATION' }).status, 0);
  assert.notEqual(run({ BOOKING_FLOW_VERSION: '', BOOKING_V3_FLOW_VARIANT: '' }).status, 0);
});

test('PowerShell wrapper uses secure prompt, cleanup, and read-only audit command only', () => {
  const source = readFileSync(new URL('../scripts/run-production-database-readonly-audit.ps1', import.meta.url), 'utf8');
  assert.match(source, /Read-Host[^\r\n]+-AsSecureString/u);
  assert.match(source, /ZeroFreeBSTR/u);
  assert.match(source, /securePassword\.Dispose\(\)/u);
  assert.match(source, /finally\s*\{/u);
  assert.match(source, /npm\.cmd run audit:production:read-only/u);
  assert.doesNotMatch(source, /migrate|seed|apply|reset|db push/iu);
});
