import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPECTED_V3_MIGRATIONS } from '../scripts/booking-v3-rehearsal-safety.js';
import { ADMIN_EMAIL, ADMIN_PASSWORD_RECOVERY_CONFIRMATION, assertAdminRecoveryEnvironment,
  assertAdminScope, assertAdminWriteIdentity, executeAdminPasswordRecovery } from '../scripts/recover-booking-v3-demo-admin-password.js';

const env = Object.freeze({ NODE_ENV: 'development',
  BOOKING_V3_DEMO_DATABASE_URL: 'postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/booking_v3_demo',
  BOOKING_V3_DEMO_EXPECTED_DATABASE_OID: '17552', BOOKING_V3_DEMO_TARGET_FINGERPRINT: '692edee3a38679452446790d',
  BOOKING_V3_DEMO_ADMIN_PASSWORD_RECOVERY_CONFIRMATION: ADMIN_PASSWORD_RECOVERY_CONFIRMATION,
  BOOKING_V3_DEMO_ADMIN_NEW_PASSWORD: 'NewAdminPass123' });
const identity = Object.freeze({ database_name: 'booking_v3_demo', database_user: 'booking_v3_demo_runner', schema_name: 'public',
  read_only: 'off', timezone: 'UTC', server_address: '127.0.0.1', server_port: 5432, database_oid: '17552' });
const admin = Object.freeze({ id: '1', email_normalized: ADMIN_EMAIL, role: 'ADMIN', status: 'ACTIVE' });
const migrations = EXPECTED_V3_MIGRATIONS.map((migration_name) => ({ migration_name, finished_at: new Date(), rolled_back_at: null }));

function mockClient(overrides = {}) {
  const calls = [];
  return { calls, async connect() { calls.push(['CONNECT']); }, async end() { calls.push(['END']); },
    async query(sql, params = []) {
      const text = String(sql).replace(/\s+/g, ' ').trim(); calls.push([text, params]);
      if (text.startsWith('BEGIN') || text.startsWith('SET LOCAL') || text === 'COMMIT' || text === 'ROLLBACK'
        || text.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: null };
      if (text.includes('current_database()')) return { rows: [overrides.identity || identity] };
      if (text.includes('FROM public._prisma_migrations')) return { rows: overrides.migrations || migrations };
      if (text.includes('FROM public.users WHERE id=') && text.includes('FOR UPDATE')) return { rows: overrides.users || [admin] };
      if (text.startsWith('UPDATE public.users')) return { rows: [{ id: '1' }], rowCount: 1 };
      if (text.startsWith('UPDATE public.password_reset_tokens')) return { rows: [], rowCount: 1 };
      if (text.startsWith('UPDATE public.auth_sessions')) return { rows: [], rowCount: 2 };
      if (text.includes('(password_hash=$2)')) return { rows: [overrides.post || { ...admin, password_matches: true }] };
      throw new Error(`UNEXPECTED_QUERY:${text}`);
    } };
}

test('environment requires exact demo target, approval and valid new password', () => {
  assert.equal(assertAdminRecoveryEnvironment(env).target.database, 'booking_v3_demo');
  assert.throws(() => assertAdminRecoveryEnvironment({ ...env, BOOKING_V3_DEMO_ADMIN_PASSWORD_RECOVERY_CONFIRMATION: '' }), /APPROVAL_REQUIRED/);
  assert.throws(() => assertAdminRecoveryEnvironment({ ...env, BOOKING_V3_DEMO_ADMIN_NEW_PASSWORD: 'short' }), /NEW_PASSWORD_INVALID/);
  assert.throws(() => assertAdminRecoveryEnvironment({ ...env, BOOKING_V3_DEMO_DATABASE_URL: 'postgresql:\/\/x:x@127.0.0.1:5432/sanCauLong' }), /TARGET_INVALID/);
});

test('identity and exact active Admin #1 scope fail closed', () => {
  const target = assertAdminRecoveryEnvironment(env).target;
  assert.equal(assertAdminWriteIdentity(target, identity), true);
  assert.equal(assertAdminScope(admin), true);
  for (const changed of [{ database_name: 'postgres' }, { database_user: 'postgres' }, { database_oid: '1' },
    { server_address: '10.0.0.1' }, { timezone: 'Asia/Ho_Chi_Minh' }]) {
    assert.throws(() => assertAdminWriteIdentity(target, { ...identity, ...changed }), /IDENTITY_MISMATCH/);
  }
  for (const changed of [{ id: '3' }, { email_normalized: 'other@example.invalid' }, { role: 'CUSTOMER' }, { status: 'LOCKED' }]) {
    assert.throws(() => assertAdminScope({ ...admin, ...changed }), /SCOPE_MISMATCH/);
  }
});

test('successful recovery changes only Admin #1 auth state and commits once', async () => {
  const client = mockClient();
  const result = await executeAdminPasswordRecovery({ env, makeClient: async () => client, hashPassword: async () => '$argon2id$redacted' });
  assert.equal(result.role, 'ADMIN'); assert.equal(result.sessions_revoked, 2); assert.equal(result.reset_tokens_invalidated, 1);
  const sql = client.calls.map(([text]) => text).filter(Boolean);
  assert.equal(sql.filter((text) => text === 'COMMIT').length, 1);
  assert.equal(sql.filter((text) => text.startsWith('UPDATE public.users')).length, 1);
  assert.equal(sql.some((text) => /UPDATE public\.(facilities|courts|bookings|booking_slots|court_slot_locks)/.test(text)), false);
  assert.equal(JSON.stringify(result).includes('NewAdminPass123'), false);
  assert.equal(JSON.stringify(result).includes('argon2'), false);
});

test('scope or migration failure rolls back before password update', async () => {
  for (const overrides of [{ users: [{ ...admin, role: 'CUSTOMER' }] }, { migrations: migrations.slice(0, 6) }]) {
    const client = mockClient(overrides);
    await assert.rejects(executeAdminPasswordRecovery({ env, makeClient: async () => client, hashPassword: async () => 'hash' }));
    const sql = client.calls.map(([text]) => text).filter(Boolean);
    assert.equal(sql.filter((text) => text === 'ROLLBACK').length, 1);
    assert.equal(sql.some((text) => text.startsWith('UPDATE public.users')), false);
  }
});

test('postcheck failure rolls back; uncertain commit is not retried', async () => {
  const failed = mockClient({ post: { ...admin, password_matches: false } });
  await assert.rejects(executeAdminPasswordRecovery({ env, makeClient: async () => failed, hashPassword: async () => 'hash' }), /POSTCHECK_FAILED/);
  assert.equal(failed.calls.filter(([text]) => text === 'ROLLBACK').length, 1);

  const uncertain = mockClient(); const original = uncertain.query;
  uncertain.query = async function (sql, params) { if (String(sql) === 'COMMIT') { this.calls.push(['COMMIT', []]); throw new Error('lost'); }
    return original.call(this, sql, params); };
  await assert.rejects(executeAdminPasswordRecovery({ env, makeClient: async () => uncertain, hashPassword: async () => 'hash' }), /RESULT_UNKNOWN/);
  assert.equal(uncertain.calls.filter(([text]) => text === 'COMMIT').length, 1);
  assert.equal(uncertain.calls.filter(([text]) => text === 'ROLLBACK').length, 0);
});
