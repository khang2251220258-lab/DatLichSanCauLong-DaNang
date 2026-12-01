import { readdir } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import {
  EXPECTED_V3_MIGRATIONS, assertMigrationSet, inspectRehearsalTarget,
  rehearsalPgConfig, rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import {
  MANUAL_FIXTURE_MARKER, assertManualFixtureManifest, fingerprintBaselineSnapshot,
  readBaselineFingerprintSnapshot, resolveManualFixtureManifest,
} from './booking-v3-manual-fixture.js';
import { readRehearsalManifest, manifestDirectory } from './booking-v3-rehearsal-manifest.js';
import { FIXTURE_MARKER } from './prepare-booking-v3-baseline-fixtures.js';

export const FACILITY_REPAIR_MANIFEST = 'manual_fixture_cce1de38-a43e-4a21-b384-05497dd1552a.json';
export const TARGET_FACILITIES = Object.freeze([
  Object.freeze({ id: '1', marker: FIXTURE_MARKER }),
  Object.freeze({ id: '8', marker: MANUAL_FIXTURE_MARKER }),
]);

const positiveId = value => /^[1-9]\d*$/.test(String(value));
const instant = value => value instanceof Date ? Number.isFinite(value.getTime())
  : typeof value === 'string' && Number.isFinite(Date.parse(value));
const nullableInstant = value => value === null || instant(value);
const time = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.slice(0, 5));
const nullableString = value => value === null || typeof value === 'string';
const statuses = new Set(['DRAFT', 'PENDING', 'ACTIVE', 'REJECTED', 'SUSPENDED']);

function lifecycleViolations(row) {
  const violations = [];
  const reviewed = row.reviewed_by !== null && row.reviewed_at !== null;
  if (row.status === 'DRAFT' && !(row.submitted_at === null && !reviewed && row.rejection_reason === null
    && row.suspended_at === null && row.suspension_reason === null)) violations.push('DRAFT_METADATA_INVALID');
  if (row.status === 'PENDING' && !(row.submitted_at !== null && !reviewed && row.rejection_reason === null
    && row.suspended_at === null && row.suspension_reason === null)) violations.push('PENDING_METADATA_INVALID');
  if (row.status === 'REJECTED' && !(row.submitted_at !== null && reviewed && typeof row.rejection_reason === 'string'
    && row.rejection_reason.trim() && row.suspended_at === null && row.suspension_reason === null)) violations.push('REJECTED_METADATA_INVALID');
  if (row.status === 'SUSPENDED' && !(row.submitted_at !== null && reviewed && row.rejection_reason === null
    && row.suspended_at !== null && typeof row.suspension_reason === 'string' && row.suspension_reason.trim())) violations.push('SUSPENDED_METADATA_INVALID');
  if (row.status === 'ACTIVE' && !(row.submitted_at !== null && reviewed && row.rejection_reason === null
    && row.suspended_at === null && row.suspension_reason === null)) violations.push('ACTIVE_METADATA_INVALID');
  if (row.status === 'ACTIVE' && row.submitted_at === null) violations.push('SUBMITTED_AT_REQUIRED');
  return violations;
}

export function facilityContractViolations(row) {
  const violations = [];
  if (!positiveId(row.id)) violations.push('ID_INVALID');
  if (!positiveId(row.owner_id)) violations.push('OWNER_ID_INVALID');
  for (const field of ['name', 'address', 'district', 'phone']) {
    if (typeof row[field] !== 'string' || !row[field].trim()) violations.push(`${field.toUpperCase()}_INVALID`);
  }
  for (const field of ['zalo_contact', 'description', 'latitude', 'longitude', 'rejection_reason', 'suspension_reason']) {
    if (!nullableString(row[field])) violations.push(`${field.toUpperCase()}_INVALID`);
  }
  if (!time(row.opening_time) || !time(row.closing_time)) violations.push('OPERATING_TIME_INVALID');
  if (!statuses.has(row.status)) violations.push('STATUS_INVALID');
  for (const field of ['submitted_at', 'reviewed_at', 'suspended_at']) {
    if (!nullableInstant(row[field])) violations.push(`${field.toUpperCase()}_INVALID`);
  }
  if (row.reviewed_by !== null && !positiveId(row.reviewed_by)) violations.push('REVIEWED_BY_INVALID');
  if (!instant(row.created_at) || !instant(row.updated_at)) violations.push('ROW_TIMESTAMP_INVALID');
  violations.push(...lifecycleViolations(row));
  if (row.reviewed_by !== null && (!row.reviewer_exists || row.reviewer_role !== 'ADMIN')) violations.push('REVIEWER_RELATION_INVALID');
  return [...new Set(violations)];
}

function assertTargetRows(rows) {
  for (const expected of TARGET_FACILITIES) {
    const row = rows.find(value => String(value.id) === expected.id);
    if (!row || row.name !== expected.marker) throw new Error('BOOKING_V3_FACILITY_REPAIR_TARGET_MISMATCH');
    if (row.status !== 'ACTIVE') throw new Error('BOOKING_V3_FACILITY_REPAIR_STATUS_MISMATCH');
    if (row.submitted_at !== null) throw new Error('BOOKING_V3_FACILITY_REPAIR_UNEXPECTED_SUBMITTED_AT');
    const violations = facilityContractViolations(row);
    if (!violations.includes('SUBMITTED_AT_REQUIRED') || violations.some(code => !['ACTIVE_METADATA_INVALID', 'SUBMITTED_AT_REQUIRED'].includes(code))) {
      throw new Error('BOOKING_V3_FACILITY_REPAIR_TARGET_HAS_ADDITIONAL_VIOLATIONS');
    }
  }
}

function projectedFingerprint(snapshot) {
  const projected = structuredClone(snapshot);
  const row = (projected.facilities || []).find(value => String(value.id) === '1' && value.name === FIXTURE_MARKER);
  if (!row || row.submitted_at !== null || !row.reviewed_at) throw new Error('BOOKING_V3_FACILITY_REPAIR_BASELINE_PROJECTION_INVALID');
  row.submitted_at = row.reviewed_at;
  return fingerprintBaselineSnapshot(projected);
}

async function readSessionManifestSummary() {
  let names = [];
  try { names = await readdir(manifestDirectory); } catch { return { count: 0, booking_ids: [] }; }
  const bookingIds = new Set();
  let count = 0;
  for (const name of names.filter(value => /^manual_(?!fixture_)[A-Za-z0-9_-]+\.json$/.test(value))) {
    try {
      const manifest = await readRehearsalManifest(resolve(manifestDirectory, name));
      count += 1;
      for (const id of manifest.manual_booking_ids || []) bookingIds.add(String(id));
      for (const row of manifest.cleanup_preview?.bookings || []) bookingIds.add(String(row?.id ?? row));
    } catch { throw new Error('BOOKING_V3_FACILITY_REPAIR_SESSION_MANIFEST_INVALID'); }
  }
  return { count, booking_ids: [...bookingIds].sort((a, b) => Number(a) - Number(b)) };
}

export function assertFacilityRepairAuditReport(report) {
  assertTargetRows(report.facilities);
  const other = report.facility_violations.filter(value => !['1', '8'].includes(String(value.id)));
  if (other.length) throw new Error('BOOKING_V3_FACILITY_REPAIR_OTHER_FACILITY_VIOLATIONS');
  if (report.current_baseline_fingerprint !== report.manifest_baseline_fingerprint) throw new Error('BOOKING_V3_FACILITY_REPAIR_BASELINE_FINGERPRINT_MISMATCH');
  if (report.projected_baseline_fingerprint === report.current_baseline_fingerprint) throw new Error('BOOKING_V3_FACILITY_REPAIR_FINGERPRINT_IMPACT_NOT_DETECTED');
  if (!report.manifest_facility_ids.includes('8')) throw new Error('BOOKING_V3_FACILITY_REPAIR_MANIFEST_SCOPE_MISMATCH');
  if (!['46', '47'].every(id => report.preservation.bookings.some(row => String(row.id) === id))) throw new Error('BOOKING_V3_FACILITY_REPAIR_BOOKING_PRESERVATION_MISMATCH');
  if (!report.preservation.court || String(report.preservation.court.id) !== '8' || String(report.preservation.court.facility_id) !== '8') throw new Error('BOOKING_V3_FACILITY_REPAIR_COURT_PRESERVATION_MISMATCH');
  if (!['44', '45', '46'].every(id => report.preservation.users.some(row => String(row.id) === id))) throw new Error('BOOKING_V3_FACILITY_REPAIR_USER_PRESERVATION_MISMATCH');
  if (!['46', '47'].every(id => report.session_manifests.booking_ids.includes(id))) throw new Error('BOOKING_V3_FACILITY_REPAIR_SESSION_MANIFEST_SCOPE_MISMATCH');
  return true;
}

export async function collectFacilityRepairAudit(client, target, manifest, deps = {}) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const migrations = (await client.query('SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY started_at')).rows;
    assertMigrationSet(migrations, EXPECTED_V3_MIGRATIONS);
    const facilities = (await client.query(`SELECT f.id::text,f.owner_id::text,f.name,f.address,f.district,
      f.latitude::text,f.longitude::text,f.phone,f.zalo_contact,f.description,f.opening_time::text,f.closing_time::text,
      f.status,f.submitted_at,f.reviewed_by::text,f.reviewed_at,f.rejection_reason,f.suspended_at,f.suspension_reason,
      f.created_at,f.updated_at,(u.id IS NOT NULL) reviewer_exists,u.role reviewer_role,u.status reviewer_status
      FROM facilities f LEFT JOIN users u ON u.id=f.reviewed_by ORDER BY f.id`)).rows;
    assertTargetRows(facilities);
    const baselineSnapshot = await (deps.readBaselineSnapshot || readBaselineFingerprintSnapshot)(client);
    const currentBaseline = fingerprintBaselineSnapshot(baselineSnapshot);
    const preservation = {
      bookings: (await client.query(`SELECT b.id::text,b.status,b.booking_flow_version,b.booking_flow_variant,b.customer_id::text,b.court_id::text,
        (SELECT count(*)::int FROM booking_slots s WHERE s.booking_id=b.id) slot_count,
        (SELECT count(*)::int FROM court_slot_locks l JOIN booking_slots s ON s.id=l.booking_slot_id WHERE s.booking_id=b.id) lock_count
        FROM bookings b WHERE b.id=ANY($1::bigint[]) ORDER BY b.id`, [['46', '47']])).rows,
      court: (await client.query('SELECT id::text,facility_id::text,status FROM courts WHERE id=$1', ['8'])).rows[0] || null,
      users: (await client.query(`SELECT u.id::text,u.role,u.status,(op.user_id IS NOT NULL) has_owner_profile
        FROM users u LEFT JOIN owner_profiles op ON op.user_id=u.id WHERE u.id=ANY($1::bigint[]) ORDER BY u.id`, [['44', '45', '46']])).rows,
      auth_session_counts: (await client.query(`SELECT user_id::text,count(*)::int session_count FROM auth_sessions
        WHERE user_id=ANY($1::bigint[]) GROUP BY user_id ORDER BY user_id`, [['44', '45', '46']])).rows,
    };
    const facilityViolations = facilities.map(row => ({ id: String(row.id), violations: facilityContractViolations(row) }))
      .filter(row => row.violations.length);
    const report = {
      identity: { database: target.database, user: target.user, oid: target.expectedDatabaseOid, host: target.host, port: target.port },
      migrations: migrations.length,
      facilities,
      facility_violations: facilityViolations,
      current_baseline_fingerprint: currentBaseline,
      projected_baseline_fingerprint: projectedFingerprint(baselineSnapshot),
      manifest_baseline_fingerprint: manifest.baseline_fingerprint,
      manifest_facility_ids: (manifest.records?.facilities || []).map(String),
      preservation,
      session_manifests: await (deps.readSessionSummary || readSessionManifestSummary)(),
    };
    assertFacilityRepairAuditReport(report);
    return report;
  } finally {
    await client.query('ROLLBACK');
  }
}

export function parseManifestArgument(argv = process.argv.slice(2)) {
  const token = argv.find(value => value.startsWith('--manifest='));
  const separate = argv.indexOf('--manifest');
  const value = token?.slice('--manifest='.length) || (separate >= 0 ? argv[separate + 1] : null) || FACILITY_REPAIR_MANIFEST;
  return resolveManualFixtureManifest(basename(value));
}

export async function auditBookingV3FacilityRepair(env = process.env, deps = {}) {
  const target = rehearsalTarget(env);
  const manifestPath = deps.manifestPath || parseManifestArgument(deps.argv);
  const manifest = assertManualFixtureManifest(await (deps.readManifest || readRehearsalManifest)(manifestPath), target);
  const ClientClass = deps.ClientClass || Client;
  const client = new ClientClass(rehearsalPgConfig(env));
  try {
    await client.connect();
    const identity = await inspectRehearsalTarget(client, target);
    const report = await collectFacilityRepairAudit(client, target, manifest, deps);
    return { identity, manifestPath, report };
  } finally { await client.end().catch(() => {}); }
}

function safeError(error) {
  return String(error?.message || 'BOOKING_V3_FACILITY_REPAIR_AUDIT_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 120);
}

async function main() {
  try {
    const { identity, report } = await auditBookingV3FacilityRepair();
    console.log('BOOKING V3 FACILITY REPAIR AUDIT: PASS');
    console.log(`DATABASE IDENTITY VERIFIED: ${identity.database} / OID ${identity.databaseOid}`);
    console.log('TARGET FACILITY ROWS VERIFIED: 2/2');
    console.log(`STRICT CONTRACT VIOLATIONS: ${report.facility_violations.filter(row => ['1', '8'].includes(row.id)).length}`);
    console.log(`OTHER FACILITY VIOLATIONS: ${report.facility_violations.filter(row => !['1', '8'].includes(row.id)).length}`);
    console.log('CURRENT BASELINE FINGERPRINT MATCH: YES');
    console.log(`MANIFEST SAFETY STATUS: PASS (${report.session_manifests.count} session manifest(s))`);
    console.log(`BOOKING PRESERVATION SNAPSHOT: ${report.preservation.bookings.map(row => `#${row.id}:${row.status}`).join(', ')}`);
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('BOOKING V3 FACILITY REPAIR AUDIT: BLOCKED');
    console.error(`SAFE ERROR: ${safeError(error)}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
