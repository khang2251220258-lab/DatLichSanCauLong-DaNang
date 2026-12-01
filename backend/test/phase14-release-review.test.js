import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, unlinkSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { phase14M2Proposal, phase14ReleaseInventory, reviewPhase14Deployment, reviewPhase14ReleaseCandidate } from '../scripts/phase14-release-review.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const inventory = phase14ReleaseInventory(root);
function evidence(state) {
  return {
    state, projectRef: phase14M2Proposal.projectRef,
    expectedCatalogSha256: 'a'.repeat(64), observedCatalogSha256: 'a'.repeat(64),
    ledger: inventory.slice(0, state === 'before' ? 3 : 13).map(({ name, sha256 }) => ({
      name, checksum: name === phase14M2Proposal.migration ? phase14M2Proposal.hostedSha256 : sha256,
      finished: true, rolledBack: false,
    })),
  };
}

test('the 13-file inventory accepts the exact M2 variation in both review states without approving hosted', () => {
  assert.equal(inventory.length, 13);
  for (const state of ['before', 'after']) {
    assert.equal(reviewPhase14Deployment(root, evidence(state)).approvedForHosted, false);
  }
});

test('every wrong checksum fails; exact-name and lifecycle checks reject unrelated ledger drift', () => {
  const original = evidence('after');
  for (let i = 0; i < 13; i++) {
    const copy = structuredClone(original);
    copy.ledger[i].checksum = 'b'.repeat(64);
    assert.throws(() => reviewPhase14Deployment(root, copy), /LEDGER_MISMATCH/);
  }
  for (const patch of [{ name: original.ledger[0].name }, { finished: false }, { rolledBack: true }]) {
    const copy = structuredClone(original);
    Object.assign(copy.ledger[1], patch);
    assert.throws(() => reviewPhase14Deployment(root, copy), /LEDGER_MISMATCH/);
  }
});

test('wrong project, catalog, incomplete ledger and unexpected state fail closed', () => {
  const original = evidence('after');
  for (const patch of [{ projectRef: 'other' }, { observedCatalogSha256: 'b'.repeat(64) },
    { expectedCatalogSha256: null }, { ledger: original.ledger.slice(0, 12) }, { state: 'other' }]) {
    assert.throws(() => reviewPhase14Deployment(root, { ...original, ...patch }), /EVIDENCE_MISMATCH/);
  }
});

test('candidate verifies exact folder bytes, reviewed schema, target TLS and ledger before accepting M2', t => {
  const dir = mkdtempSync(join(tmpdir(), 'phase14-candidate-'));
  const lock = join(dir, 'migration_lock.toml');
  copyFileSync(join(root, 'backend/prisma/migrations/migration_lock.toml'), lock);
  for (const item of inventory) {
    const folder = join(dir, item.name);
    mkdirSync(folder);
    copyFileSync(join(root, item.path), join(folder, 'migration.sql'));
  }
  t.after(() => {
    for (const item of inventory) {
      const folder = join(dir, item.name);
      unlinkSync(join(folder, 'migration.sql'));
      rmdirSync(folder);
    }
    unlinkSync(lock);
    rmdirSync(dir);
  });
  const digest = input => createHash('sha256').update(input).digest('hex');
  const catalog = Buffer.from('synthetic canonical catalog fixture');
  const reviewBytes = Buffer.from(JSON.stringify({
    purpose: 'SANCAULONG_PHASE14_CATALOG_REVIEW', projectRef: phase14M2Proposal.projectRef,
    hostedM2: phase14M2Proposal.hostedSha256, repositoryM2: phase14M2Proposal.repositorySha256,
    approvedForHosted: false, catalogSha256: { after: digest(catalog) },
  }));
  const input = { migrationDir: dir, reviewBytes, reviewSha256: digest(reviewBytes), observation: {
    ...evidence('after'), host: `db.${phase14M2Proposal.projectRef}.supabase.co`, database: 'postgres',
    tlsVerifyFull: true, repeatableReadOnly: true, canonicalCatalog: catalog,
  } };
  assert.equal(reviewPhase14ReleaseCandidate(root, input).approvedForHosted, false);
  assert.throws(() => reviewPhase14ReleaseCandidate(root, { ...input, reviewSha256: '0'.repeat(64) }), /REVIEW_PIN_MISMATCH/);
  for (const patch of [{ host: 'elsewhere' }, { tlsVerifyFull: false }, { repeatableReadOnly: false }]) {
    assert.throws(() => reviewPhase14ReleaseCandidate(root, { ...input, observation: { ...input.observation, ...patch } }), /REVIEW_SCOPE_MISMATCH/);
  }
  assert.throws(() => reviewPhase14ReleaseCandidate(root, { ...input, observation: { ...input.observation,
    canonicalCatalog: Buffer.from('different catalog') } }), /EVIDENCE_MISMATCH/);
  writeFileSync(join(dir, inventory[2].name, 'migration.sql'), 'SELECT 1;');
  assert.throws(() => reviewPhase14ReleaseCandidate(root, input), /PACKAGE_CHECKSUM_MISMATCH/);
});
