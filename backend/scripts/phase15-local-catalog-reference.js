import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { catalogSql, canonicalizePhase15Catalog, phase15CatalogEntryDigests, phase15DataFingerprint } from './phase15-hosted-preflight.js';

const ledgerOnly = process.argv[2] === '--ledger-only';
const maintenance = process.argv[2] === '--maintenance-restore';
const data = maintenance
  ? 'E:/BOOKING_REHEARSAL/booking-phase15-restore-758d5050c9cc490db60077be53e80f29/data'
  : 'E:/BOOKING_REHEARSAL/booking-phase14-f71ab79f71934082bd7d905475935911/data';
const role = maintenance ? 'phase14_local_1a6c3271e78d' : 'phase14_local_a9cad0652819';
const database = ledgerOnly || maintenance ? 'postgres' : 'phase14_m3_reference';
const postgres = 'C:/Program Files/PostgreSQL/17/bin/postgres.exe';
if (lstatSync(data).isSymbolicLink() || existsSync(`${data}/postmaster.pid`)
    || readFileSync(`${data}/PG_VERSION`, 'utf8').trim() !== '17') {
  throw new Error('PHASE15_LOCAL_REFERENCE_GUARD');
}
const identity = `current_database()='${database}' AND current_user='${role}'
    AND replace(current_setting('data_directory'),chr(92),'/')='${data}'`;
function readRows(sql) {
const statement = `
  BEGIN READ ONLY;
  SET LOCAL search_path=pg_catalog;
  SET LOCAL TimeZone='UTC'; SET LOCAL DateStyle='ISO, YMD'; SET LOCAL bytea_output='hex';
  SELECT 'PH15_REFERENCE_ID_OK' WHERE ${identity};
  SELECT 'PH15_ENTRY:'||encode(convert_to(to_jsonb(catalog)::text,'UTF8'),'hex') FROM (${sql}) catalog
  WHERE ${identity};
  ROLLBACK;
`.replace(/\r?\n/g, ' ');
const result = spawnSync(postgres, ['--single', '-D', data, database], {
  input: statement + '\n', encoding: 'utf8', timeout: 20000, windowsHide: true,
});
const output = (result.stdout ?? '') + (result.stderr ?? '');
if (result.status !== 0 || /\b(?:ERROR|FATAL|PANIC):/.test(output) || !/= "PH15_REFERENCE_ID_OK"/.test(output)) {
  throw new Error('PHASE15_LOCAL_REFERENCE_FAILED');
}
return [...output.matchAll(/= "PH15_ENTRY:([a-f0-9]+)"/g)]
  .map(([, hex]) => JSON.parse(Buffer.from(hex, 'hex').toString('utf8')));
}
const rows = readRows(ledgerOnly ? `SELECT row FROM (${catalogSql}) AS all_entries WHERE row::json->>1='_prisma_migrations'` : catalogSql);
if (rows.length === 0) throw new Error('PHASE15_LOCAL_CATALOG_EMPTY');
const entries = phase15CatalogEntryDigests(rows);
const counts = {};
for (const row of entries) counts[row.kind] = (counts[row.kind] ?? 0) + 1;
const dataFingerprint = maintenance ? await phase15DataFingerprint(readRows) : undefined;
const narrowChecks = new Set([
  'booking_series_status_check','m02_bookings_cancelled_by_check','m02_bookings_status_check','m02_courts_status_check',
  'm02_facilities_status_check','m02_notifications_event_type_check','m02_owner_requests_status_check',
  'm13_owner_requests_reviewed_metadata_check','m02_payment_proofs_status_check','m02_refunds_status_check',
  'm02_reviews_status_check','m02_users_role_check','m02_users_status_check',
]);
const projectedCheckDigests = maintenance ? rows.flatMap(({ row }) => {
  const fields = JSON.parse(row);
  if (fields[0] !== 'constraint' || !narrowChecks.has(fields[2]) || fields[3] !== 'c') return [];
  const pattern = /ARRAY\[(\('[A-Z_]+'::character varying\)::text(?:, \('[A-Z_]+'::character varying\)::text)*)\]/g;
  const matches = [...fields[4].matchAll(pattern)];
  if (matches.length !== 1) return [];
  const [whole, elements] = matches[0];
  const canonical = elements.split(', ').map(element => element.slice(1, -7)).join(', ');
  // Hash the original PostgreSQL JSON row with only this exact expression projected.
  const projected = row.replace(whole, `(ARRAY[${canonical}])::text[]`);
  return phase15CatalogEntryDigests([{ row: projected }]);
}) : undefined;
console.log(JSON.stringify({ stage: maintenance ? 'phase15-maintenance-restore' : 'phase15-local-m3-reference', database, catalogSha256: createHash('sha256')
  .update(canonicalizePhase15Catalog(rows)).digest('hex'), counts, catalogEntries: entries, projectedCheckDigests, dataFingerprint, approvedForHosted: false }));
