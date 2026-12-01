import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { releaseSql, verifyDataFingerprint } from '../scripts/phase15-hosted-release.js';

const plan = file => readFileSync(new URL(`../../docs/plans/${file}`, import.meta.url), 'utf8');
const baseline = JSON.parse(plan('phase15-maintenance-restore-fingerprint.json')).dataFingerprint;

test('release SQL preserves the exact cleanup and conversion statements inside caller-controlled transactions', () => {
  const cleanup = plan('phase14-cleanup.commit.sql');
  const owner = plan('phase14-owner-conversion.isolated.sql');
  const sql = releaseSql(cleanup, owner);
  const deleteList = text => text.split(/\r?\n/).filter(line => line.startsWith('  DELETE FROM'));
  assert.deepEqual(deleteList(sql.cleanup), deleteList(cleanup));
  assert.match(sql.owner, /UPDATE public\.users SET role='OWNER', updated_at=at_time WHERE id IN \(298,299,639\)/);
  assert.match(sql.owner, /UPDATE public\.auth_sessions SET revoked_at=at_time/);
  assert.match(sql.owner, /session_user=current_user/);
  assert.doesNotMatch(sql.owner, /phase14_local|BOOKING_REHEARSAL/);
  for (const body of Object.values(sql)) assert.doesNotMatch(body, /(?:^|\n)(?:BEGIN;|COMMIT;|ROLLBACK;)/);
  assert.throws(() => releaseSql(cleanup.replace('COMMIT;', ''), owner), /SQL_BOUNDARY/);
  assert.throws(() => releaseSql(cleanup, owner.replace('phase14_local_a9cad0652819', 'other')), /OWNER_SOURCE_GUARD_MISMATCH/);
});

test('fingerprint rejects drift, lost preserved data and incomplete scope', () => {
  verifyDataFingerprint(baseline, baseline);
  const changed = structuredClone(baseline);
  changed.find(row => row.name === 'users').digest = 'x';
  assert.throws(() => verifyDataFingerprint(baseline, changed), /FINGERPRINT_MISMATCH/);
  assert.throws(() => verifyDataFingerprint(baseline, baseline.slice(1)), /INVENTORY_MISMATCH/);
  const emptied = structuredClone(baseline);
  const facility = emptied.find(row => row.name === 'facilities');
  facility.count = '0';
  facility.digest = createHash('sha256').update('').digest('hex');
  verifyDataFingerprint(baseline, emptied, ['facilities']);
  assert.throws(() => verifyDataFingerprint(baseline, emptied), /FINGERPRINT_MISMATCH/);
  assert.throws(() => verifyDataFingerprint(baseline, changed, ['facilities']), /FINGERPRINT_MISMATCH/);
});

test('launchers reject missing approval or freeze before prompting or connecting', { skip: process.platform !== 'win32' }, () => {
  const script = fileURLToPath(new URL('../scripts/run-phase15-hosted-release.ps1', import.meta.url));
  const result = spawnSync('powershell.exe', ['-NoProfile','-ExecutionPolicy','RemoteSigned','-File',script,
    '-Approval','I_APPROVE_SANCAULONG_PHASE15_CLEANUP_493_MIGRATIONS_10_OWNERS_3'], { encoding:'utf8',timeout:10000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PHASE15_RELEASE_APPROVAL_AND_FREEZE_REQUIRED/);
});
