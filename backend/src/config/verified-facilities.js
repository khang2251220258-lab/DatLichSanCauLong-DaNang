const MAX_FACILITY_ID = 9223372036854775807n;
const MAX_ALLOWLIST_SIZE = 1000;

export function parseVerifiedFacilityIds(value) {
  if (value === undefined || value === null || value === '') return Object.freeze([]);
  if (typeof value !== 'string' || value !== value.trim()) throw new Error('PUBLIC_VERIFIED_FACILITY_IDS_INVALID');
  const tokens = value.split(',');
  if (tokens.length > MAX_ALLOWLIST_SIZE) throw new Error('PUBLIC_VERIFIED_FACILITY_IDS_INVALID');
  const seen = new Set(), ids = [];
  for (const token of tokens) {
    if (!/^[1-9]\d{0,18}$/.test(token) || seen.has(token)) throw new Error('PUBLIC_VERIFIED_FACILITY_IDS_INVALID');
    const id = BigInt(token);
    if (id > MAX_FACILITY_ID) throw new Error('PUBLIC_VERIFIED_FACILITY_IDS_INVALID');
    seen.add(token); ids.push(id);
  }
  return Object.freeze(ids);
}
