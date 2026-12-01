import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectPhase11bSuccessor } from '../scripts/inspect-phase11b-successor.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('successor inventory pins the historical baseline and orders the corrective candidate after M9', () => {
  const result = inspectPhase11bSuccessor(root);
  assert.equal(result.approved, false);
  assert.equal(result.baseline.length, 3);
  assert.equal(result.stages.length, 10);
  assert.match(result.stages[4].path, /20261115000000/);
  assert.match(result.stages[5].path, /20261124000000/);
  assert.match(result.stages[6].path, /migration9-series-hardening\.candidate\.sql$/);
  assert.match(result.stages[7].path, /business-scope-v2-foundation/);
  assert.match(result.stages[8].path, /exclusive-roles/);
  assert.match(result.stages[9].path, /owner-profile-provenance/);
});

test('successor inventory rejects changed candidates', () => {
  assert.throws(() => inspectPhase11bSuccessor(root, path =>
    path.endsWith('migration9-series-hardening.candidate.sql') ? Buffer.from('changed') : readFileSync(path)),
  /PHASE11B_CHECKSUM_MISMATCH/);
});
