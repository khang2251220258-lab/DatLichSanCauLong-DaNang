import test from 'node:test';
import assert from 'node:assert/strict';
import argon2 from 'argon2';
import { preparePasswords, resetPasswords } from '../scripts/phase16-reset-test-passwords.js';

const accounts = [
  ['297', 'demo.admin@booking.invalid', 'ADMIN'],
  ['298', 'demo.owner@booking.invalid', 'OWNER'],
  ['299', 'demo.customer@booking.invalid', 'OWNER'],
  ['637', 'khang@gmail.com', 'CUSTOMER'],
  ['638', 'bangqua@gmail.com', 'CUSTOMER'],
  ['639', 'kang@gmail.com', 'OWNER'],
].map(([id, email, role]) => ({
  id, email, email_normalized: email, role, status: 'ACTIVE',
  password_configured: true, password_matches: true,
}));
const ids = accounts.map(({ id }) => id);
const input = {
  approval: 'I_APPROVE_SANCAULONG_RESET_TEST_PASSWORDS_297_298_299_637_638_639',
  databasePassword: 'fixture',
  passwords: Object.fromEntries(ids.map(id => [id, `Mật khẩu thử ${id}`])),
};

test('approval, exact password input scope, and six valid Argon2id hashes', async () => {
  await assert.rejects(preparePasswords({ ...input, approval: '' }), /APPROVAL_REQUIRED/);
  await assert.rejects(preparePasswords({ ...input, passwords: { ...input.passwords, 1074: 'fixture' } }), /INPUT_INVALID/);
  await assert.rejects(preparePasswords({ ...input, passwords: { ...input.passwords, 637: 'short' } }), /PASSWORD_INVALID/);
  const hashes = await preparePasswords(input);
  assert.equal(hashes.length, ids.length);
  for (const [index, hash] of hashes.entries()) {
    assert.match(hash, /^\$argon2id\$/);
    assert.ok(await argon2.verify(hash, input.passwords[ids[index]]));
  }
});

const hashes = ids.map(id => `fixture-hash-${id}`);
function fakeClient({ accountRows = accounts, targetValid = true, assignmentDrift = false, loseCommit = false } = {}) {
  const commands = [];
  let assignmentReads = 0;
  return {
    commands,
    async query(sql, args) {
      commands.push(sql);
      if (/^(BEGIN|SET|ROLLBACK)/.test(sql)) return {};
      if (sql === 'COMMIT') {
        if (loseCommit) throw new Error('fixture connection loss');
        return { command: 'COMMIT' };
      }
      if (sql.includes('current_database')) return { rows: [{ valid: targetValid }] };
      if (sql.includes('FOR UPDATE')) {
        assert.deepEqual(args, [ids]);
        return { rows: accountRows };
      }
      if (sql.includes('FROM public.facilities')) {
        assignmentReads += 1;
        return { rows: [{ id: '100', owner_id: assignmentDrift && assignmentReads === 2 ? '299' : '298' }] };
      }
      if (sql.startsWith('UPDATE public.users')) {
        assert.deepEqual(args, [ids, hashes]);
        return { rowCount: 6 };
      }
      if (sql.startsWith('UPDATE')) {
        assert.deepEqual(args, [ids]);
        return { rowCount: 2 };
      }
      if (sql.includes('AS password_matches')) return { rows: accounts };
      if (sql.includes('AS cleared')) return { rows: [{ cleared: true }] };
      assert.fail('Unexpected query');
    },
  };
}

test('changes six passwords, revokes sessions and tokens, then verifies before committing', async () => {
  const client = fakeClient();
  const result = await resetPasswords(client, hashes);
  assert.deepEqual(result, {
    status: 'PASS', passwordConfigured: ids, sessionsRevoked: 2, resetTokensInvalidated: 2,
    facilityAssignmentsUnchanged: { 298: 1, 299: 0, 639: 0 },
  });
  assert.equal(client.commands.at(-1), 'COMMIT');
});

test('rolls back prior to writes for wrong target, mismatched identity or Google-only account', async () => {
  for (const [client, error] of [
    [fakeClient({ targetValid: false }), /DATABASE_IDENTITY_MISMATCH/],
    [fakeClient({ accountRows: [{ ...accounts[0], role: 'CUSTOMER' }, ...accounts.slice(1)] }), /ACCOUNT_IDENTITY_MISMATCH/],
    [fakeClient({ accountRows: [{ ...accounts[0], password_configured: false }, ...accounts.slice(1)] }), /LOCAL_LOGIN_NOT_CONFIGURED/],
  ]) {
    await assert.rejects(resetPasswords(client, hashes), error);
    assert.equal(client.commands.at(-1), 'ROLLBACK');
    assert.ok(!client.commands.some(sql => sql.startsWith('UPDATE')));
  }
});

test('assignment drift rolls back and an unknown commit is reported without a retry', async () => {
  const drift = fakeClient({ assignmentDrift: true });
  await assert.rejects(resetPasswords(drift, hashes), /FACILITY_MAPPING_CHANGED/);
  assert.equal(drift.commands.at(-1), 'ROLLBACK');
  const lost = fakeClient({ loseCommit: true });
  await assert.rejects(resetPasswords(lost, hashes), /COMMIT_NOT_CONFIRMED/);
  assert.equal(lost.commands.at(-1), 'COMMIT');
  assert.equal(lost.commands.filter(sql => sql === 'COMMIT').length, 1);
});
