import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from 'pg';
import {
  assertDemoMigrationSet, demoPgConfig, demoTarget, inspectDemoTarget,
} from './booking-v3-demo-safety.js';

export const CONTINUATION_EXPECTED = Object.freeze({
  database: 'booking_v3_demo',
  oid: '17552',
  fingerprint: '692edee3a38679452446790d',
  ownerUserId: '3',
  ownerRequestId: '1',
  adminUserId: '1',
  facilityId: '1',
  facilityMarker: 'BOOKING_V3_DEMO_UI_FACILITY',
  facilityPhone: '0900000036',
  courtId: '1',
  courtName: 'Sân Demo UI 01',
  sourceRunId: 'facility_demo_2ccc4d0e-f66b-40be-bcf4-0a671bd88d92',
});

const scriptDirectory = resolve(fileURLToPath(new URL('.', import.meta.url)));
const defaultEvidenceDirectory = resolve(
  scriptDirectory,
  '../../frontend/test-results',
  CONTINUATION_EXPECTED.sourceRunId,
);

const asId = value => String(value ?? '');

export function assertContinuationArtifacts(checkpoint, reconciliation, expected = CONTINUATION_EXPECTED) {
  const operations = checkpoint?.operations;
  if (checkpoint?.run_id !== expected.sourceRunId
    || checkpoint?.database_identity?.database !== expected.database
    || String(checkpoint?.database_identity?.oid) !== expected.oid
    || checkpoint?.database_identity?.fingerprint !== expected.fingerprint
    || asId(checkpoint?.owner_user_id) !== expected.ownerUserId
    || asId(checkpoint?.owner_request_id) !== expected.ownerRequestId
    || asId(checkpoint?.exact_ids?.facility_id) !== expected.facilityId
    || asId(checkpoint?.exact_ids?.court_id) !== expected.courtId
    || operations?.facility_create?.status !== 'VERIFIED'
    || operations?.court_create?.status !== 'VERIFIED'
    || operations?.contact_save?.status !== 'RESULT_UNKNOWN'
    || ['pricing_save', 'policy_save', 'facility_submit', 'facility_approve']
      .some(name => operations?.[name]?.status !== 'NOT_STARTED')) {
    throw new Error('BOOKING_V3_DEMO_CONTINUATION_CHECKPOINT_MISMATCH');
  }
  if (reconciliation?.run_id !== expected.sourceRunId
    || reconciliation?.reconciliation_status !== 'NOT_APPLIED_VERIFIED'
    || reconciliation?.original_checkpoint_status !== 'RESULT_UNKNOWN'
    || reconciliation?.original_checkpoint_preserved !== true
    || reconciliation?.authoritative_evidence?.contact_put_sent !== false
    || asId(reconciliation?.authoritative_evidence?.facility_id) !== expected.facilityId
    || asId(reconciliation?.authoritative_evidence?.court_id) !== expected.courtId
    || reconciliation?.database_writes_performed_by_reconciliation !== false) {
    throw new Error('BOOKING_V3_DEMO_CONTINUATION_RECONCILIATION_MISMATCH');
  }
  return true;
}

export function assertContinuationRows(rows, expected = CONTINUATION_EXPECTED) {
  const request = rows.ownerRequest;
  if (!request || asId(request.id) !== expected.ownerRequestId
    || asId(request.user_id) !== expected.ownerUserId || request.status !== 'APPROVED'
    || asId(request.reviewed_by) !== expected.adminUserId || request.reviewed_at === null
    || request.rejection_reason !== null) {
    throw new Error('BOOKING_V3_DEMO_OWNER_REQUEST_MISMATCH');
  }

  const profile = rows.ownerProfile;
  if (!profile || asId(profile.user_id) !== expected.ownerUserId
    || asId(profile.approved_request_id) !== expected.ownerRequestId) {
    throw new Error('BOOKING_V3_DEMO_OWNER_PROFILE_MISMATCH');
  }

  const facility = rows.facility;
  if (!facility || asId(facility.id) !== expected.facilityId
    || asId(facility.owner_id) !== expected.ownerUserId
    || facility.name !== expected.facilityMarker || facility.status !== 'DRAFT') {
    throw new Error('BOOKING_V3_DEMO_FACILITY_MISMATCH');
  }
  if (facility.phone !== expected.facilityPhone || facility.zalo_contact !== null) {
    throw new Error('BOOKING_V3_DEMO_CONTACT_PRECONDITION_MISMATCH');
  }
  if (facility.submitted_at !== null || facility.reviewed_by !== null
    || facility.reviewed_at !== null || facility.rejection_reason !== null
    || facility.suspended_at !== null || facility.suspension_reason !== null) {
    throw new Error('BOOKING_V3_DEMO_FACILITY_LIFECYCLE_MISMATCH');
  }

  const court = rows.court;
  if (!court || asId(court.id) !== expected.courtId
    || asId(court.facility_id) !== expected.facilityId
    || court.name !== expected.courtName || court.status !== 'ACTIVE') {
    throw new Error('BOOKING_V3_DEMO_COURT_MISMATCH');
  }
  if (Number(rows.priceRuleCount) !== 0) throw new Error('BOOKING_V3_DEMO_PRICE_RULE_ALREADY_EXISTS');
  if (Number(rows.policyCount) !== 0) throw new Error('BOOKING_V3_DEMO_CANCELLATION_POLICY_ALREADY_EXISTS');
  return true;
}

export async function readContinuationArtifacts(deps = {}) {
  const directory = deps.evidenceDirectory || defaultEvidenceDirectory;
  const read = deps.readFile || readFile;
  const checkpoint = JSON.parse(await read(resolve(directory, 'checkpoint.json'), 'utf8'));
  const reconciliation = JSON.parse(await read(resolve(directory, 'reconciliation.json'), 'utf8'));
  assertContinuationArtifacts(checkpoint, reconciliation);
  return Object.freeze({ checkpoint, reconciliation });
}

export async function collectContinuationRows(client, expected = CONTINUATION_EXPECTED) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const migrations = (await client.query(
      'SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY started_at',
    )).rows;
    assertDemoMigrationSet(migrations);
    const ownerRequest = (await client.query(`SELECT id::text,user_id::text,status,reviewed_by::text,
      reviewed_at,rejection_reason FROM public.owner_requests WHERE id=$1`, [expected.ownerRequestId])).rows[0] || null;
    const ownerProfile = (await client.query(`SELECT user_id::text,approved_request_id::text
      FROM public.owner_profiles WHERE user_id=$1`, [expected.ownerUserId])).rows[0] || null;
    const facility = (await client.query(`SELECT id::text,owner_id::text,name,phone,zalo_contact,status,
      submitted_at,reviewed_by::text,reviewed_at,rejection_reason,suspended_at,suspension_reason
      FROM public.facilities WHERE id=$1`, [expected.facilityId])).rows[0] || null;
    const court = (await client.query(`SELECT id::text,facility_id::text,name,status
      FROM public.courts WHERE id=$1`, [expected.courtId])).rows[0] || null;
    const priceRuleCount = (await client.query(
      'SELECT count(*)::int AS count FROM public.price_rules WHERE facility_id=$1',
      [expected.facilityId],
    )).rows[0]?.count;
    const policyCount = (await client.query(
      'SELECT count(*)::int AS count FROM public.cancellation_policies WHERE facility_id=$1',
      [expected.facilityId],
    )).rows[0]?.count;
    const rows = { ownerRequest, ownerProfile, facility, court, priceRuleCount, policyCount };
    assertContinuationRows(rows, expected);
    return Object.freeze({ rows, migrationCount: migrations.length });
  } finally {
    await client.query('ROLLBACK');
  }
}

export async function verifyDemoFacilityContinuation(env = process.env, deps = {}) {
  const target = demoTarget(env);
  if (target.database !== CONTINUATION_EXPECTED.database
    || target.expectedDatabaseOid !== CONTINUATION_EXPECTED.oid
    || target.fingerprint !== CONTINUATION_EXPECTED.fingerprint) {
    throw new Error('BOOKING_V3_DEMO_CONTINUATION_PIN_MISMATCH');
  }
  await readContinuationArtifacts(deps);
  const ClientClass = deps.ClientClass || Client;
  const client = new ClientClass(demoPgConfig(env));
  try {
    await client.connect();
    const identity = await inspectDemoTarget(client, target);
    const result = await collectContinuationRows(client);
    return Object.freeze({ identity, ...result });
  } finally {
    await client.end().catch(() => {});
  }
}

const safeError = error => String(error?.message || 'BOOKING_V3_DEMO_CONTINUATION_VERIFY_FAILED')
  .replace(/[^A-Z0-9_]/gi, '_').slice(0, 140);

async function main() {
  try {
    const result = await verifyDemoFacilityContinuation();
    console.log('BOOKING V3 DEMO FACILITY CONTINUATION VERIFICATION: PASS');
    console.log(`DATABASE IDENTITY VERIFIED: ${result.identity.database} / OID ${result.identity.databaseOid}`);
    console.log('OWNER REQUEST #1: APPROVED');
    console.log('OWNER PROFILE USER #3: VERIFIED');
    console.log('FACILITY #1: DRAFT / OWNER #3 / MARKER VERIFIED');
    console.log('COURT #1: ACTIVE / FACILITY #1 / NAME VERIFIED');
    console.log('CONTACT PRECONDITION: VERIFIED');
    console.log('PRICE RULES: 0');
    console.log('CANCELLATION POLICIES: 0');
    console.log(`MIGRATIONS: ${result.migrationCount}/7`);
    console.log('UNRECONCILED MUTATIONS: NONE');
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('BOOKING V3 DEMO FACILITY CONTINUATION VERIFICATION: BLOCKED');
    console.error(`SAFE ERROR: ${safeError(error)}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
