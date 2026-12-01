import { fail } from './rules.js';

export async function readBookingTerms(tx, facilityId) {
  const row = await tx.facility.findUnique({
    where: { id: BigInt(facilityId) },
    select: { booking_terms_text: true, booking_terms_revision: true },
  });
  if (!row?.booking_terms_text?.trim() || !row.booking_terms_revision) return null;
  return { text: row.booking_terms_text, revision: row.booking_terms_revision };
}

// Call after idempotency lookup and while the Facility lock is held.
export async function acceptedTermsSnapshot(tx, facilityId, input) {
  if (input.terms_accepted !== true || !input.terms_revision) throw fail('BOOKING_TERMS_ACCEPTANCE_REQUIRED', 422);
  const terms = await readBookingTerms(tx, facilityId);
  if (!terms) throw fail('BOOKING_TERMS_NOT_CONFIGURED');
  if (terms.revision !== input.terms_revision) throw fail('BOOKING_TERMS_REVISION_STALE');
  return { booking_contract: 'TERMS_V2', accepted_terms_text: terms.text, accepted_terms_revision: terms.revision };
}
