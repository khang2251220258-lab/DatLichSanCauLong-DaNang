import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertRecoveryEnvironment,
  assertUser3Scope,
  assertWriteIdentity,
  executeUser3PasswordRecovery,
  USER3_EMAIL,
  USER3_PASSWORD_RECOVERY_CONFIRMATION,
} from '../scripts/recover-booking-v3-demo-user3-password.js';

const env = Object.freeze({
  NODE_ENV: 'development',
  BOOKING_V3_DEMO_DATABASE_URL: 'postgresql://booking_v3_demo_runner:secret@127.0.0.1:5432/booking_v3_demo',
  BOOKING_V3_DEMO_EXPECTED_DATABASE_OID: '17552',
  BOOKING_V3_DEMO_TARGET_FINGERPRINT: '692edee3a38679452446790d',
  BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_CONFIRMATION: USER3_PASSWORD_RECOVERY_CONFIRMATION,
  BOOKING_V3_DEMO_USER3_NEW_PASSWORD: 'NewDemoPass123',
});

const identity = Object.freeze({ database_name: 'booking_v3_demo', database_user: 'booking_v3_demo_runner',
  schema_name: 'public', read_only: 'off', timezone: 'UTC', server_address: '127.0.0.1',
  server_port: 5432, database_oid: '17552' });
const user = Object.freeze({ id: '3', email_normalized: USER3_EMAIL, role: 'CUSTOMER', status: 'ACTIVE' });
const profile = Object.freeze({ user_id: '3', approved_request_id: '1' });

function mockClient(overrides = {}) {
  const calls = [];
  const client = {
    calls,
    async connect() { calls.push(['CONNECT']); },
    async end() { calls.push(['END']); },
    async query(sql, params = []) {
      const text = String(sql).replace(/\s+/g, ' ').trim();
      calls.push([text, params]);
      if (text.startsWith('BEGIN') || text.startsWith('SET LOCAL') || text === 'COMMIT' || text === 'ROLLBACK'
        || text.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: null };
      if (text.includes('current_database()')) return { rows: [overrides.identity || identity] };
      if (text.includes('FROM public.users WHERE id=') && text.includes('FOR UPDATE')) return { rows: overrides.users || [user] };
      if (text.includes('(u.password_hash=$2)')) return { rows: [overrides.post || { ...user, password_matches: true, has_owner_profile: true }] };
      if (text.includes('FROM public.owner_profiles')) return { rows: overrides.profiles || [profile] };
      if (text.startsWith('UPDATE public.users')) return { rows: overrides.updatedUsers || [{ id: '3' }], rowCount: 1 };
      if (text.startsWith('UPDATE public.password_reset_tokens')) return { rows: [], rowCount: 2 };
      if (text.startsWith('UPDATE public.auth_sessions')) return { rows: [], rowCount: 3 };
      throw new Error(`UNEXPECTED_QUERY:${text}`);
    },
  };
  return client;
}

test('environment pins demo target, approval and password policy', () => {
  assert.equal(assertRecoveryEnvironment(env).target.database, 'booking_v3_demo');
  assert.throws(() => assertRecoveryEnvironment({ ...env, BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_CONFIRMATION: '' }),
    /RECOVERY_APPROVAL_REQUIRED/);
  assert.throws(() => assertRecoveryEnvironment({ ...env, BOOKING_V3_DEMO_USER3_NEW_PASSWORD: 'short' }),
    /NEW_PASSWORD_INVALID/);
  assert.throws(() => assertRecoveryEnvironment({ ...env, BOOKING_V3_DEMO_DATABASE_URL: 'postgresql:\/\/x:x@127.0.0.1:5432/sanCauLong' }),
    /TARGET_INVALID/);
});

test('write identity accepts only exact local demo identity', () => {
  const target = assertRecoveryEnvironment(env).target;
  assert.equal(assertWriteIdentity(target, identity), true);
  assert.equal(assertWriteIdentity(target, { ...identity, server_address: '::1' }), true);
  for (const changed of [
    { database_name: 'sanCauLong' }, { database_user: 'postgres' }, { database_oid: '1' },
    { server_address: '10.0.0.1' }, { read_only: 'on' }, { timezone: 'Asia/Ho_Chi_Minh' },
  ]) assert.throws(() => assertWriteIdentity(target, { ...identity, ...changed }), /IDENTITY_MISMATCH/);
});

test('scope requires exact active Customer #3 with OwnerProfile', () => {
  assert.equal(assertUser3Scope(user, profile), true);
  for (const changed of [{ id: '1' }, { email_normalized: 'other@example.invalid' }, { role: 'ADMIN' }, { status: 'LOCKED' }]) {
    assert.throws(() => assertUser3Scope({ ...user, ...changed }, profile), /SCOPE_MISMATCH/);
  }
  assert.throws(() => assertUser3Scope(user, null), /SCOPE_MISMATCH/);
});

test('successful recovery updates only User #3 auth state and commits once', async () => {
  const client = mockClient();
  const result = await executeUser3PasswordRecovery({ env, makeClient: async () => client, hashPassword: async () => '$argon2id$redacted' });
  assert.deepEqual(result.capabilities, ['CUSTOMER', 'OWNER']);
  assert.equal(result.sessions_revoked, 3);
  assert.equal(result.reset_tokens_invalidated, 2);
  const sql = client.calls.map(([text]) => text).filter(Boolean);
  assert.equal(sql.filter(text => text === 'COMMIT').length, 1);
  assert.equal(sql.filter(text => text.startsWith('UPDATE public.users')).length, 1);
  assert.equal(sql.filter(text => text.startsWith('UPDATE public.auth_sessions')).length, 1);
  assert.equal(sql.filter(text => text.startsWith('UPDATE public.password_reset_tokens')).length, 1);
  assert.equal(sql.some(text => /UPDATE public\.(facilities|bookings|owner_profiles)/.test(text)), false);
  assert.equal(JSON.stringify(result).includes('argon2'), false);
  assert.equal(JSON.stringify(result).includes('NewDemoPass123'), false);
});

test('failed guard rolls back and never reaches password update', async () => {
  const client = mockClient({ users: [{ ...user, role: 'ADMIN' }] });
  await assert.rejects(executeUser3PasswordRecovery({ env, makeClient: async () => client, hashPassword: async () => 'hash' }), /SCOPE_MISMATCH/);
  const sql = client.calls.map(([text]) => text).filter(Boolean);
  assert.equal(sql.filter(text => text === 'ROLLBACK').length, 1);
  assert.equal(sql.some(text => text.startsWith('UPDATE public.users')), false);
  assert.equal(sql.includes('COMMIT'), false);
});

test('failed postcheck rolls back without retrying mutation', async () => {
  const client = mockClient({ post: { ...user, password_matches: false, has_owner_profile: true } });
  await assert.rejects(executeUser3PasswordRecovery({ env, makeClient: async () => client, hashPassword: async () => 'hash' }), /POSTCHECK_FAILED/);
  const sql = client.calls.map(([text]) => text).filter(Boolean);
  assert.equal(sql.filter(text => text.startsWith('UPDATE public.users')).length, 1);
  assert.equal(sql.filter(text => text === 'ROLLBACK').length, 1);
});

test('commit uncertainty is reported fail-closed and is not retried', async () => {
  const client = mockClient();
  const original = client.query;
  client.query = async function (sql, params) {
    if (String(sql) === 'COMMIT') { this.calls.push(['COMMIT', []]); throw new Error('connection lost'); }
    return original.call(this, sql, params);
  };
  await assert.rejects(executeUser3PasswordRecovery({ env, makeClient: async () => client, hashPassword: async () => 'hash' }), /RESULT_UNKNOWN/);
  assert.equal(client.calls.filter(([text]) => text === 'COMMIT').length, 1);
  assert.equal(client.calls.filter(([text]) => text === 'ROLLBACK').length, 0);
  assert.equal(client.calls.filter(([text]) => String(text).startsWith('UPDATE public.users')).length, 1);
});
