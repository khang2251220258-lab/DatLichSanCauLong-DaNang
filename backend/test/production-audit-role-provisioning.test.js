import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createProvisioningConfig, expectedAuditRelations, PRODUCTION_AUDIT_ROLE,
  PROVISION_APPROVAL, provisionAuditRole,
} from '../scripts/provision-production-audit-role.js';
import { productionTargetFingerprint } from '../scripts/audit-production-database.js';

const projectRef = 'bbjziuzimhvqqxzmsenq';
const host = `db.${projectRef}.supabase.co`;
const identity = { projectRef, host, port: 5432, database: 'postgres', user: 'postgres' };
const env = {
  PRODUCTION_ROLE_ADMIN_DATABASE_URL: `postgresql://postgres:admin-secret@${host}:5432/postgres`,
  PRODUCTION_ROLE_PROJECT_REF: projectRef,
  PRODUCTION_ROLE_EXPECTED_HOST: host,
  PRODUCTION_ROLE_EXPECTED_DATABASE: 'postgres',
  PRODUCTION_ROLE_EXPECTED_ADMIN_USER: 'postgres',
  PRODUCTION_ROLE_TARGET_FINGERPRINT: productionTargetFingerprint(identity),
  PRODUCTION_ROLE_CA_PATH: 'fixture-ca.pem',
  PRODUCTION_ROLE_NEW_PASSWORD: 'a-secure-fixture-password-123',
  PRODUCTION_ROLE_APPROVAL: PROVISION_APPROVAL,
};
const dependencies = { readFileSync: () => 'fixture-ca', X509Certificate: class {} };
const config = () => createProvisioningConfig(env, dependencies);

class MockClient {
  constructor({ roleExists = false, existingRelations = expectedAuditRelations, roleSecurity } = {}) {
    this.statements = [];
    this.roleExists = roleExists;
    this.existingRelations = existingRelations;
    this.roleSecurity = roleSecurity || {
      rolcanlogin: true, rolsuper: false, rolinherit: false, rolcreaterole: false,
      rolcreatedb: false, rolreplication: false, rolbypassrls: false,
      has_memberships: false, can_connect: true, can_use_public: true,
      can_create_public: false, has_sensitive_schema_usage: false,
      can_select_existing: true, has_table_write: false,
    };
  }

  async query(sql) {
    const text = String(sql).trim();
    this.statements.push(text);
    if (text.startsWith('BEGIN') || text.startsWith('SET LOCAL') || text.startsWith('SELECT pg_advisory_xact_lock')
      || text.startsWith('CREATE ROLE') || text.startsWith('GRANT ') || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] };
    if (text.startsWith('SELECT EXISTS (SELECT 1 FROM pg_roles')) return { rows: [{ exists: this.roleExists }] };
    if (text.includes('FROM information_schema.tables')) return { rows: this.existingRelations.map(table_name => ({ table_name })) };
    if (text.includes('FROM pg_roles r') && text.includes('VERIFY') === false) return { rows: [this.roleSecurity] };
    if (text.includes('current_database()')) return { rows: [{
      database_name: 'postgres', database_user: 'postgres', schema_name: 'public',
      timezone: 'UTC', server_port: 5432,
    }] };
    throw new Error(`Unexpected query: ${text}`);
  }
}

test('provisioning config pins the exact direct production target and independent approval', () => {
  assert.deepEqual(config().identity, identity);
  assert.throws(() => createProvisioningConfig({ ...env, PRODUCTION_ROLE_APPROVAL: 'wrong' }, dependencies), /APPROVAL_INVALID/);
  assert.throws(() => createProvisioningConfig({ ...env, PRODUCTION_ROLE_EXPECTED_HOST: 'pooler.example.test' }, dependencies), /TARGET_REJECTED/);
  assert.throws(() => createProvisioningConfig({ ...env, PRODUCTION_ROLE_EXPECTED_ADMIN_USER: 'postgres.other' }, dependencies), /TARGET_REJECTED/);
  assert.throws(() => createProvisioningConfig({ ...env, PRODUCTION_ROLE_TARGET_FINGERPRINT: '0'.repeat(64) }, dependencies), /FINGERPRINT_MISMATCH/);
});

test('provisions fixed NOINHERIT non-admin role and grants only CONNECT, USAGE, and SELECT', async () => {
  const client = new MockClient();
  const result = await provisionAuditRole(client, config());
  assert.equal(result.status, 'PROVISIONED_VERIFIED');
  assert.equal(result.role, PRODUCTION_AUDIT_ROLE);
  assert.equal(result.schema_complete_for_audit, true);
  assert.match(client.statements.find(sql => sql.startsWith('CREATE ROLE')), /LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS/u);
  assert.equal(client.statements.filter(sql => sql.startsWith('GRANT SELECT')).length, expectedAuditRelations.length);
  assert.equal(client.statements.some(sql => /GRANT (INSERT|UPDATE|DELETE|TRUNCATE|CREATE|REFERENCES|TRIGGER)/u.test(sql)), false);
  assert.equal(client.statements.at(-1), 'COMMIT');
});

test('missing application relations are reported and never created or granted', async () => {
  const existing = expectedAuditRelations.slice(0, 3);
  const client = new MockClient({ existingRelations: existing });
  const result = await provisionAuditRole(client, config());
  assert.equal(result.schema_complete_for_audit, false);
  assert.deepEqual(result.granted_relations, existing);
  assert.equal(result.missing_relations.length, expectedAuditRelations.length - existing.length);
  assert.equal(client.statements.some(sql => /CREATE TABLE|ALTER TABLE/u.test(sql)), false);
  assert.equal(client.statements.filter(sql => sql.startsWith('GRANT SELECT')).length, existing.length);
});

test('existing role blocks without altering credentials or privileges and rolls back', async () => {
  const client = new MockClient({ roleExists: true });
  await assert.rejects(provisionAuditRole(client, config()), /ROLE_ALREADY_EXISTS/);
  assert.equal(client.statements.at(-1), 'ROLLBACK');
  assert.equal(client.statements.some(sql => /CREATE ROLE|ALTER ROLE|GRANT /u.test(sql)), false);
});

test('unexpected inherited, admin, write, CREATE, membership or sensitive schema privilege blocks and rolls back', async () => {
  for (const field of ['rolinherit', 'rolsuper', 'has_memberships', 'can_create_public', 'has_sensitive_schema_usage', 'has_table_write']) {
    const client = new MockClient();
    client.roleSecurity = { ...client.roleSecurity, [field]: true };
    await assert.rejects(provisionAuditRole(client, config()), /PRIVILEGE_VERIFICATION_FAILED/);
    assert.equal(client.statements.at(-1), 'ROLLBACK');
  }
});

test('short or malformed password blocks before CREATE ROLE', async () => {
  for (const password of ['short', `valid-but-null-${String.fromCharCode(0)}-password-value`]) {
    const client = new MockClient();
    await assert.rejects(provisionAuditRole(client, { ...config(), newRolePassword: password }), /PASSWORD_INVALID/);
    assert.equal(client.statements.at(-1), 'ROLLBACK');
    assert.equal(client.statements.some(sql => sql.startsWith('CREATE ROLE')), false);
  }
});

test('commit uncertainty is RESULT_UNKNOWN-style fail-closed with no retry', async () => {
  const client = new MockClient();
  const original = client.query.bind(client);
  client.query = async (sql, params) => {
    if (String(sql).trim() === 'COMMIT') throw new Error('socket lost');
    return original(sql, params);
  };
  await assert.rejects(provisionAuditRole(client, config()), error => {
    assert.match(error.message, /COMMIT_UNKNOWN/);
    assert.equal(error.operation, 'COMMIT');
    assert.equal(error.rollbackVerified, false);
    return true;
  });
  assert.equal(client.statements.filter(sql => sql.startsWith('CREATE ROLE')).length, 1);
  assert.equal(client.statements.includes('ROLLBACK'), false);
});

test('bounded diagnostics identify the failed operation and verified rollback without raw SQL', async () => {
  const client = new MockClient();
  const original = client.query.bind(client);
  client.query = async (sql, params) => {
    if (String(sql).trim().startsWith('CREATE ROLE')) throw Object.assign(new Error('raw database detail'), { code: '42501' });
    return original(sql, params);
  };
  await assert.rejects(provisionAuditRole(client, config()), error => {
    assert.equal(error.code, 'PRODUCTION_ROLE_PROVISION_FAILED');
    assert.equal(error.operation, 'CREATE_ROLE');
    assert.equal(error.rollbackVerified, true);
    assert.doesNotMatch(error.message, /raw database detail/u);
    return true;
  });
  assert.equal(client.statements.at(-1), 'ROLLBACK');
});

test('rollback failure is distinct and never reported as a successful cleanup', async () => {
  const client = new MockClient({ roleExists: true });
  const original = client.query.bind(client);
  client.query = async (sql, params) => {
    if (String(sql).trim() === 'ROLLBACK') throw new Error('rollback socket failure');
    return original(sql, params);
  };
  await assert.rejects(provisionAuditRole(client, config()), error => {
    assert.equal(error.code, 'PRODUCTION_ROLE_ROLLBACK_FAILED');
    assert.equal(error.operation, 'ROLE_EXISTENCE_CHECK');
    assert.equal(error.rollbackVerified, false);
    return true;
  });
});

test('privilege verification SQL avoids invalid aggregate GROUP BY over pg_roles view', () => {
  const source = readFileSync(new URL('../scripts/provision-production-audit-role.js', import.meta.url), 'utf8');
  assert.match(source, /FROM pg_roles r\s+WHERE r\.rolname = \$3/u);
  assert.doesNotMatch(source, /GROUP BY r\.oid/u);
  assert.match(source, /FROM unnest\(\$1::text\[\]\) AS t/u);
});

test('PowerShell wrapper requires exact approval and securely cleans both passwords', () => {
  const source = readFileSync(new URL('../scripts/run-production-audit-role-provisioning.ps1', import.meta.url), 'utf8');
  assert.match(source, /ValidateSet\('CREATE_EXACT_PRODUCTION_READ_ONLY_AUDITOR'\)/u);
  assert.equal((source.match(/Read-Host[^\r\n]+-AsSecureString/gu) || []).length, 3);
  assert.match(source, /finally\s*\{/u);
  assert.equal((source.match(/ZeroFreeBSTR/gu) || []).length >= 1, true);
  assert.equal((source.match(/\.Dispose\(\)/gu) || []).length, 3);
  assert.match(source, /npm\.cmd run provision:production:audit-role/u);
  assert.doesNotMatch(source, /migrate|seed|reset|import|db push/iu);
});
