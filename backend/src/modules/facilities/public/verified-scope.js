import { Prisma } from '@prisma/client';

export function verifiedFacilityScope(ids) {
  if (ids === undefined || ids === null) return Prisma.sql`TRUE`;
  if (!Array.isArray(ids)) throw new Error('PUBLIC_VERIFIED_FACILITY_IDS_INVALID');
  if (ids.length === 0) return Prisma.sql`FALSE`;
  return Prisma.sql`f.id IN (${Prisma.join(ids)})`;
}
