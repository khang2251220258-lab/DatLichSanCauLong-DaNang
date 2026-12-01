import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, basename, join } from 'node:path';
import { inspectPhase11bSuccessor } from './inspect-phase11b-successor.js';

export const phase14M2Proposal = Object.freeze({
  projectRef: 'bbjziuzimhvqqxzmsenq',
  migration: '20261015000000_booking_v2_foundation',
  hostedSha256: '0974f5b169a465c8aaeff71eaade9aa196feb2079fbb834265333bddb21e0425',
  repositorySha256: 'e6bcd2b52e4fc65968df28d3370d4707665e03e052ec538cba61e051a42c9016',
  approvedForHosted: false,
});

export function phase14ReleaseInventory(root) {
  const { baseline, stages } = inspectPhase11bSuccessor(root);
  return [...baseline, ...stages].map(({ path, sha256 }, index) => ({
    name: basename(path) === 'migration.sql'
      ? basename(dirname(path))
      : `20261125${String(index).padStart(6, '0')}_${basename(path, '.candidate.sql').replaceAll('-', '_')}`,
    path, sha256,
  }));
}

const sha256 = value => createHash('sha256').update(value).digest('hex');

// The maintenance audit supplies independently pinned review bytes and an
// authenticated, canonical catalog snapshot. There is no hosted execution path here.
export function reviewPhase14ReleaseCandidate(root, { migrationDir, reviewBytes, reviewSha256, observation }) {
  if (!Buffer.isBuffer(reviewBytes) || !/^[0-9a-f]{64}$/.test(reviewSha256 ?? '')
      || sha256(reviewBytes) !== reviewSha256) throw new Error('PHASE14_RELEASE_REVIEW_PIN_MISMATCH');
  const review = JSON.parse(reviewBytes.toString('utf8'));
  if (review.purpose !== 'SANCAULONG_PHASE14_CATALOG_REVIEW' || review.projectRef !== phase14M2Proposal.projectRef
      || review.hostedM2 !== phase14M2Proposal.hostedSha256 || review.repositoryM2 !== phase14M2Proposal.repositorySha256
      || review.approvedForHosted !== false
      || observation?.host !== `db.${phase14M2Proposal.projectRef}.supabase.co`
      || observation?.database !== 'postgres' || observation?.tlsVerifyFull !== true || observation?.repeatableReadOnly !== true
      || !Buffer.isBuffer(observation?.canonicalCatalog) || observation.canonicalCatalog.length === 0) {
    throw new Error('PHASE14_RELEASE_REVIEW_SCOPE_MISMATCH');
  }
  verifyPhase14Package(root, migrationDir);
  return reviewPhase14Deployment(root, {
    ...observation,
    expectedCatalogSha256: review.catalogSha256?.[observation.state],
    observedCatalogSha256: sha256(observation.canonicalCatalog),
  });
}

export function verifyPhase14Package(root, migrationDir) {
  const inventory = phase14ReleaseInventory(root);
  const directory = readdirSync(migrationDir, { withFileTypes: true });
  const names = directory.filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const lock = directory.find(entry => entry.name === 'migration_lock.toml' && entry.isFile());
  if (directory.length !== 14 || !lock || names.length !== 13
      || !names.every((name, index) => name === inventory[index].name)
      || !readFileSync(join(migrationDir, lock.name)).equals(readFileSync(join(root, 'backend/prisma/migrations/migration_lock.toml')))) {
    throw new Error('PHASE14_RELEASE_PACKAGE_INVENTORY_MISMATCH');
  }
  for (const item of inventory) {
    const entry = readdirSync(join(migrationDir, item.name), { withFileTypes: true });
    if (entry.length !== 1 || entry[0].name !== 'migration.sql' || !entry[0].isFile()
        || sha256(readFileSync(join(migrationDir, item.name, 'migration.sql'))) !== item.sha256) {
      throw new Error('PHASE14_RELEASE_PACKAGE_CHECKSUM_MISMATCH');
    }
  }
  return inventory;
}

// Review-only comparator. Catalog digests must come from independent reviewed evidence
// and an authenticated snapshot. This module grants no production execution authority.
export function reviewPhase14Deployment(root, evidence) {
  const inventory = phase14ReleaseInventory(root);
  const { projectRef, ledger, expectedCatalogSha256, observedCatalogSha256, state } = evidence ?? {};
  const expectedLength = { before: 3, after: 13 }[state];
  if (projectRef !== phase14M2Proposal.projectRef || ![3, 13].includes(expectedLength)
      || !Array.isArray(ledger) || ledger.length !== expectedLength
      || typeof expectedCatalogSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(expectedCatalogSha256)
      || observedCatalogSha256 !== expectedCatalogSha256) {
    throw new Error('PHASE14_RELEASE_EVIDENCE_MISMATCH');
  }
  const byName = new Map(ledger.map((row) => [row?.name, row]));
  for (const artifact of inventory.slice(0, expectedLength)) {
    const row = byName.get(artifact.name);
    const expected = artifact.name === phase14M2Proposal.migration
      && artifact.sha256 === phase14M2Proposal.repositorySha256 ? phase14M2Proposal.hostedSha256 : artifact.sha256;
    if (row?.checksum !== expected || row?.finished !== true || row?.rolledBack !== false) {
      throw new Error('PHASE14_RELEASE_LEDGER_MISMATCH');
    }
  }
  return { inventory, approvedForHosted: false };
}
