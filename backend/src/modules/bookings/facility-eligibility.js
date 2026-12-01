import { fail } from './rules.js';

export const BOOKABLE = 'BOOKABLE';
export const PREVIEW_ONLY = 'PREVIEW_ONLY';
export const SYNTHETIC_DEMO = 'SYNTHETIC_GRADUATION_DEMO';

export async function readFacilityBookingEligibility(tx, facilityId) {
  const rows = await tx.$queryRaw`SELECT
      COALESCE(to_jsonb(f)->>'booking_eligibility', 'BOOKABLE') AS booking_eligibility,
      to_jsonb(f)->>'data_classification' AS data_classification,
      to_jsonb(f)->>'external_key' AS external_key,
      to_jsonb(f)->>'demo_disclosure' AS demo_disclosure
    FROM facilities f
    WHERE f.id = ${facilityId}`;
  if (rows.length !== 1) throw fail('FACILITY_BOOKING_ELIGIBILITY_INVALID', 409);
  return rows[0];
}

export function assertFacilityBookingEligible(facility) {
  const eligibility = facility?.booking_eligibility;
  const classification = facility?.data_classification;
  if (eligibility === PREVIEW_ONLY) throw fail('FACILITY_PREVIEW_ONLY', 409);
  if (eligibility === BOOKABLE) {
    if (classification == null) return true;
    const { external_key, demo_disclosure } = facility;
    if (classification === SYNTHETIC_DEMO && typeof external_key === 'string'
      && external_key.length === 12 && /^DEMO-FAC-(00[1-9]|0[1-4][0-9]|050)$/.test(external_key)
      && typeof demo_disclosure === 'string' && demo_disclosure.trim()) return true;
  }
  throw fail('FACILITY_BOOKING_ELIGIBILITY_INVALID', 409);
}
