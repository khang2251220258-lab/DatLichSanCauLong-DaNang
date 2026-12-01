import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINNED_MIGRATION_INVENTORY } from './audit-production-database.js';

const extras = [
  ['docs/plans/phase14-successor/20261124000000_recurring_booking_v3_direct/migration.sql', '7e9a101345ab2c3ca0c674a4015d53ade06cfa29a36e6451d12fc47b66717e1e'],
  ['docs/plans/migration9-series-hardening.candidate.sql', '8b8c24c55d8b6f4966b1e83d0a799cf1819071177569a4f747aedcf45c47c8e5'],
  ['docs/plans/business-scope-v2-foundation.candidate.sql', '23bf602a8a73abaa9a02b7d6bfd6e08b8a0f189ed31f138e3a2a686935362aa3'],
  ['docs/plans/exclusive-roles.candidate.sql', '32690812fdd1da42d584fee65296258696db3c17b6364e05ab2c94ef84008947'],
  ['docs/plans/owner-profile-provenance.candidate.sql', '022f9ebdbe0813fdbca35876295d03e9a92d3f624a79a0e45f204e21ce44b6ec'],
];

export function inspectPhase11bSuccessor(root, read = readFileSync) {
  const historical = PINNED_MIGRATION_INVENTORY.map(({ name, checksum }) =>
    [`backend/prisma/migrations/${name}/migration.sql`, checksum]);
  const verify = ([path, checksum]) => {
    const actual = createHash('sha256').update(read(resolve(root, path))).digest('hex');
    if (actual !== checksum) throw new Error(`PHASE11B_CHECKSUM_MISMATCH: ${path}`);
    return { path, sha256: checksum };
  };
  return {
    purpose: 'OFFLINE_SUCCESSOR_REHEARSAL_INVENTORY',
    approved: false,
    baseline: historical.slice(0, 3).map(verify),
    stages: [...historical.slice(3), ...extras].map(verify),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(JSON.stringify(inspectPhase11bSuccessor(fileURLToPath(new URL('../../', import.meta.url))), null, 2) + '\n');
}
