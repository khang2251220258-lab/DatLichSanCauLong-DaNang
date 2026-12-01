import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { aclState, grantSql, revokeSql, verifyAclDelta, verifySequenceSnapshot } from '../scripts/phase15-sequence-access.js';

const baseline = JSON.parse(readFileSync(new URL('../../docs/plans/phase15-maintenance-restore-fingerprint.json', import.meta.url)));
const names = baseline.dataFingerprint.filter(row => row.kind === 'sequence').map(row => row.name);
const before = () => names.map((name, i) => ({
  name, oid: String(i), owner: 'postgres', owner_oid: '10', auditor_oid: '20', acl_is_null: true,
  can_grant: true, auditor_owner: false, auditor_select: false, auditor_grantable: false,
  auditor_usage: false, auditor_update: false,
  acl: [{ grantor: '10', grantee: '10', privilege: 'SELECT', grantable: false }],
}));
const added = { grantor: '10', grantee: '20', privilege: 'SELECT', grantable: false };
const after = rows => rows.map(row => ({
  ...row, acl_is_null: false, auditor_select: true, acl: [...row.acl, added],
}));

test('both SQL operations name exactly the 21 pinned public sequences', () => {
  assert.equal(names.length, 21);
  const targets = names.map(name => `public."${name}"`).join(', ');
  assert.equal(grantSql, `GRANT SELECT ON SEQUENCE ${targets} TO production_auditor GRANTED BY postgres`);
  assert.equal(revokeSql, `REVOKE SELECT ON SEQUENCE ${targets} FROM production_auditor GRANTED BY postgres RESTRICT`);
});

test('baseline rejects pre-existing auditor privileges, wrong grantor and inventory drift', () => {
  for (const patch of [
    { auditor_select: true }, { auditor_usage: true }, { auditor_update: true }, { auditor_owner: true },
    { auditor_grantable: true }, { can_grant: false }, { owner: 'other' },
  ]) {
    const rows = before();
    Object.assign(rows[0], patch);
    assert.throws(() => verifySequenceSnapshot(rows, false), /AUTHORITY_OR_ACL_MISMATCH/);
  }
  assert.throws(() => verifySequenceSnapshot(before().slice(1), false), /INVENTORY_MISMATCH/);
});

test('journal accepts only one SELECT edge per sequence and matches materialized default ACLs after revoke', () => {
  const original = before();
  assert.doesNotThrow(() => verifyAclDelta(original, after(original)));
  assert.deepEqual(aclState(original), aclState(original.map(row => ({ ...row, acl_is_null: false }))));
  const altered = after(original);
  altered[0].acl[1] = { ...added, grantor: 'different' };
  assert.throws(() => verifyAclDelta(original, altered), /GRANT_SOURCE_MISMATCH/);
  const unrelated = after(original);
  unrelated[0].acl.push({ grantor: '10', grantee: '0', privilege: 'SELECT', grantable: false });
  assert.throws(() => verifyAclDelta(original, unrelated), /UNEXPECTED_ACL_DELTA/);
});

test('PowerShell rejects a missing freeze acknowledgement before prompting or connecting', { skip: process.platform !== 'win32' }, () => {
  const script = fileURLToPath(new URL('../scripts/run-phase15-sequence-access.ps1', import.meta.url));
  const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', script,
    '-Approval', 'I_APPROVE_TEMPORARY_PHASE15_SEQUENCE_SELECT'], { timeout: 10000, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PHASE15_FREEZE_AND_VAULT_CONFIRMATION_REQUIRED/);
});
