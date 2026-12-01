import { Client } from 'pg';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readRehearsalManifest } from './booking-v3-rehearsal-manifest.js';
import {
  inspectRehearsalTarget,
  rehearsalPgConfig,
  rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import {
  acquireCoordinatorLock,
  assertCoordinatorLock,
  releaseCoordinatorLock,
} from './run-booking-v3-integration.js';
import { assertRecoveryManifest } from './inspect-booking-v3-recovery.js';
import { verifyMigratedFixtures } from './verify-booking-v3-migrated-fixtures.js';

export const RECOVERY_RUN_ID = 'v3_794c0dee-0c07-4b65-a80a-ddbfa509be15';
export const RECOVERY_CONFIRMATION = 'I_APPROVE_BOOKING_V3_EXACT_RECOVERY';

const EXPECTED_IDS = Object.freeze({
  User: ['4', '5', '6', '7', '8'],
  AuthSession: ['1', '2', '3', '4'],
  OwnerRequest: ['2', '3'],
  OwnerProfile: ['4', '5'],
  Facility: ['2'],
  Court: ['2'],
  PriceRule: ['2'],
  CancellationPolicy: ['2'],
  Booking: [],
  BankAccount: [],
});

const ids = (manifest, table) => (manifest.records?.[table] || []).map(String).sort();
const sameIds = (actual, expected) => actual.length === expected.length
  && actual.every((value, index) => value === expected[index]);

export function assertExactRecoveryAuthorization(env, args) {
  const manifestIndex = args.indexOf('--manifest');
  const confirmIndex = args.indexOf('--confirm');
  if (!args.includes('--apply')) throw new Error('BOOKING_V3_RECOVERY_APPLY_REQUIRED');
  if (manifestIndex < 0 || !args[manifestIndex + 1]) throw new Error('BOOKING_V3_RECOVERY_MANIFEST_REQUIRED');
  if (confirmIndex < 0 || args[confirmIndex + 1] !== RECOVERY_CONFIRMATION
    || env.BOOKING_V3_REHEARSAL_RECOVERY_CONFIRM !== RECOVERY_CONFIRMATION) {
    throw new Error('BOOKING_V3_RECOVERY_APPROVAL_REQUIRED');
  }
  return resolve(args[manifestIndex + 1]);
}

export function assertExactIncidentManifest(manifest, target) {
  assertRecoveryManifest(manifest, target);
  if (manifest.run_id !== RECOVERY_RUN_ID) throw new Error('BOOKING_V3_RECOVERY_RUN_ID_MISMATCH');
  for (const [table, expected] of Object.entries(EXPECTED_IDS)) {
    if (!sameIds(ids(manifest, table), [...expected].sort())) {
      throw new Error(`BOOKING_V3_RECOVERY_MANIFEST_${table.toUpperCase()}_MISMATCH`);
    }
  }
  const pending = manifest.pending_operations || [];
  if (pending.length !== 1 || pending[0]?.operation_id !== 'BankAccount:primary'
    || pending[0]?.table !== 'BankAccount' || pending[0]?.label !== 'primary') {
    throw new Error('BOOKING_V3_RECOVERY_PENDING_OPERATION_MISMATCH');
  }
  return true;
}

const rowIds = rows => rows.map(row => String(row.id)).sort();
const exactRows = (rows, expected, code) => {
  if (!sameIds(rowIds(rows), [...expected].sort())) throw new Error(code);
};

export function assertExactRecoverySnapshot(manifest, snapshot) {
  const prefix = manifest.fixture_prefix;
  exactRows(snapshot.users, EXPECTED_IDS.User, 'BOOKING_V3_RECOVERY_USERS_CHANGED');
  if (snapshot.users.some(row => !String(row.full_name).startsWith(prefix))) throw new Error('BOOKING_V3_RECOVERY_USER_OWNERSHIP_UNPROVEN');
  exactRows(snapshot.authSessions, EXPECTED_IDS.AuthSession, 'BOOKING_V3_RECOVERY_AUTH_SESSIONS_CHANGED');
  exactRows(snapshot.ownerRequests, EXPECTED_IDS.OwnerRequest, 'BOOKING_V3_RECOVERY_OWNER_REQUESTS_CHANGED');
  exactRows(snapshot.ownerProfiles, EXPECTED_IDS.OwnerProfile, 'BOOKING_V3_RECOVERY_OWNER_PROFILES_CHANGED');
  exactRows(snapshot.facilities, EXPECTED_IDS.Facility, 'BOOKING_V3_RECOVERY_FACILITIES_CHANGED');
  exactRows(snapshot.courts, EXPECTED_IDS.Court, 'BOOKING_V3_RECOVERY_COURTS_CHANGED');
  exactRows(snapshot.priceRules, EXPECTED_IDS.PriceRule, 'BOOKING_V3_RECOVERY_PRICE_RULES_CHANGED');
  exactRows(snapshot.cancellationPolicies, EXPECTED_IDS.CancellationPolicy, 'BOOKING_V3_RECOVERY_CANCELLATION_POLICIES_CHANGED');
  if (snapshot.authSessions.some(row => !EXPECTED_IDS.User.includes(String(row.user_id)))) throw new Error('BOOKING_V3_RECOVERY_AUTH_SESSION_OWNERSHIP_UNPROVEN');
  if (snapshot.ownerRequests.some(row => !EXPECTED_IDS.User.includes(String(row.user_id))
    || (row.reviewed_by !== null && !EXPECTED_IDS.User.includes(String(row.reviewed_by))))) throw new Error('BOOKING_V3_RECOVERY_OWNER_REQUEST_OWNERSHIP_UNPROVEN');
  if (snapshot.ownerProfiles.some(row => !EXPECTED_IDS.OwnerRequest.includes(String(row.approved_request_id)))) throw new Error('BOOKING_V3_RECOVERY_OWNER_PROFILE_OWNERSHIP_UNPROVEN');
  if (snapshot.facilities.some(row => row.name !== prefix || !EXPECTED_IDS.OwnerProfile.includes(String(row.owner_id)))) throw new Error('BOOKING_V3_RECOVERY_FACILITY_OWNERSHIP_UNPROVEN');
  if (snapshot.courts.some(row => !String(row.name).startsWith(`${prefix}_`) || !EXPECTED_IDS.Facility.includes(String(row.facility_id)))) throw new Error('BOOKING_V3_RECOVERY_COURT_OWNERSHIP_UNPROVEN');
  if (snapshot.priceRules.some(row => !EXPECTED_IDS.Facility.includes(String(row.facility_id)))) throw new Error('BOOKING_V3_RECOVERY_PRICE_RULE_OWNERSHIP_UNPROVEN');
  if (snapshot.cancellationPolicies.some(row => !EXPECTED_IDS.Facility.includes(String(row.facility_id)))) throw new Error('BOOKING_V3_RECOVERY_CANCELLATION_POLICY_OWNERSHIP_UNPROVEN');
  if (snapshot.bankAccounts.length !== 0) throw new Error('BOOKING_V3_RECOVERY_PENDING_BANK_ACCOUNT_EXISTS');
  if (snapshot.bookings.length !== 0) throw new Error('BOOKING_V3_RECOVERY_BOOKING_DEPENDENCY_EXISTS');
  if (snapshot.unexpectedDependencies.some(row => Number(row.count) !== 0)) throw new Error('BOOKING_V3_RECOVERY_UNKNOWN_DEPENDENCY_EXISTS');
  return true;
}

async function collectExactSnapshot(client, manifest) {
  const userIds = EXPECTED_IDS.User;
  const facilityIds = EXPECTED_IDS.Facility;
  const courtIds = EXPECTED_IDS.Court;
  const query = async (sql, values) => (await client.query(sql, values)).rows;
  const users = await query('SELECT id::text,full_name FROM users WHERE id=ANY($1::bigint[]) ORDER BY id FOR UPDATE', [userIds]);
  const authSessions = await query('SELECT id::text,user_id::text FROM auth_sessions WHERE user_id=ANY($1::bigint[]) ORDER BY id FOR UPDATE', [userIds]);
  const ownerRequests = await query('SELECT id::text,user_id::text,reviewed_by::text FROM owner_requests WHERE user_id=ANY($1::bigint[]) OR reviewed_by=ANY($1::bigint[]) ORDER BY id FOR UPDATE', [userIds]);
  const ownerProfiles = await query('SELECT user_id::text AS id,approved_request_id::text FROM owner_profiles WHERE user_id=ANY($1::bigint[]) ORDER BY user_id FOR UPDATE', [userIds]);
  const facilities = await query('SELECT id::text,name,owner_id::text FROM facilities WHERE id=ANY($1::bigint[]) OR owner_id=ANY($2::bigint[]) ORDER BY id FOR UPDATE', [facilityIds, userIds]);
  const courts = await query('SELECT id::text,name,facility_id::text FROM courts WHERE id=ANY($1::bigint[]) OR facility_id=ANY($2::bigint[]) ORDER BY id FOR UPDATE', [courtIds, facilityIds]);
  const priceRules = await query('SELECT id::text,facility_id::text FROM price_rules WHERE facility_id=ANY($1::bigint[]) ORDER BY id FOR UPDATE', [facilityIds]);
  const cancellationPolicies = await query('SELECT id::text,facility_id::text FROM cancellation_policies WHERE facility_id=ANY($1::bigint[]) ORDER BY id FOR UPDATE', [facilityIds]);
  const bankAccounts = await query('SELECT id::text,facility_id::text FROM bank_accounts WHERE facility_id=ANY($1::bigint[]) ORDER BY id FOR UPDATE', [facilityIds]);
  const bookings = await query('SELECT id::text,customer_id::text,court_id::text FROM bookings WHERE customer_id=ANY($1::bigint[]) OR confirmed_by_user_id=ANY($1::bigint[]) OR court_id=ANY($2::bigint[]) ORDER BY id FOR UPDATE', [userIds, courtIds]);
  const unexpectedDependencies = await query(`
    SELECT dependency,count(*)::int AS count FROM (
      SELECT 'password_reset_tokens' dependency FROM password_reset_tokens WHERE user_id=ANY($1::bigint[])
      UNION ALL SELECT 'facility_images' FROM facility_images WHERE facility_id=ANY($2::bigint[])
      UNION ALL SELECT 'facility_amenities' FROM facility_amenities WHERE facility_id=ANY($2::bigint[])
      UNION ALL SELECT 'favorites' FROM favorites WHERE user_id=ANY($1::bigint[]) OR facility_id=ANY($2::bigint[])
      UNION ALL SELECT 'court_blocks' FROM court_blocks WHERE court_id=ANY($3::bigint[]) OR created_by=ANY($1::bigint[])
      UNION ALL SELECT 'booking_series' FROM booking_series WHERE customer_id=ANY($1::bigint[]) OR confirmed_by_user_id=ANY($1::bigint[]) OR facility_id=ANY($2::bigint[]) OR court_id=ANY($3::bigint[])
      UNION ALL SELECT 'payment_proofs_reviewer' FROM payment_proofs WHERE reviewed_by=ANY($1::bigint[])
      UNION ALL SELECT 'reviews_moderator' FROM reviews WHERE moderated_by=ANY($1::bigint[])
      UNION ALL SELECT 'notifications' FROM notifications WHERE recipient_id=ANY($1::bigint[]) OR facility_id=ANY($2::bigint[]) OR owner_request_id=ANY($4::bigint[])
      UNION ALL SELECT 'reconciliation_actor' FROM booking_reconciliation_events WHERE actor_user_id=ANY($1::bigint[])
      UNION ALL SELECT 'content_pages' FROM content_pages WHERE updated_by=ANY($1::bigint[])
    ) dependencies GROUP BY dependency ORDER BY dependency
  `, [userIds, facilityIds, courtIds, EXPECTED_IDS.OwnerRequest]);
  return { users, authSessions, ownerRequests, ownerProfiles, facilities, courts, priceRules,
    cancellationPolicies, bankAccounts, bookings, unexpectedDependencies, manifest };
}

const DELETE_STEPS = Object.freeze([
  ['cancellation_policies', 'id', EXPECTED_IDS.CancellationPolicy],
  ['price_rules', 'id', EXPECTED_IDS.PriceRule],
  ['courts', 'id', EXPECTED_IDS.Court],
  ['facilities', 'id', EXPECTED_IDS.Facility],
  ['owner_profiles', 'user_id', EXPECTED_IDS.OwnerProfile],
  ['owner_requests', 'id', EXPECTED_IDS.OwnerRequest],
  ['auth_sessions', 'id', EXPECTED_IDS.AuthSession],
  ['users', 'id', EXPECTED_IDS.User],
]);

export async function deleteExactRecoveryRows(client) {
  const deleted = {};
  for (const [table, column, expected] of DELETE_STEPS) {
    const result = await client.query(`DELETE FROM ${table} WHERE ${column}=ANY($1::bigint[]) RETURNING ${column}::text AS id`, [expected]);
    if (!sameIds(rowIds(result.rows), [...expected].sort())) throw new Error(`BOOKING_V3_RECOVERY_DELETE_${table.toUpperCase()}_MISMATCH`);
    deleted[table] = result.rowCount;
  }
  return deleted;
}

export async function recoverExactIncident(env = process.env, args = process.argv.slice(2), deps = {}) {
  const manifestPath = assertExactRecoveryAuthorization(env, args);
  const target = rehearsalTarget(env, { requireApproval: true });
  const manifest = await readRehearsalManifest(manifestPath);
  assertExactIncidentManifest(manifest, target);
  const ClientClass = deps.ClientClass || Client;
  const client = new ClientClass(rehearsalPgConfig(env, { requireApproval: true }));
  let locked = false;
  try {
    await client.connect();
    await inspectRehearsalTarget(client, target);
    await acquireCoordinatorLock(client);
    locked = true;
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    try {
      await client.query("SET LOCAL statement_timeout = '15s'");
      await client.query("SET LOCAL lock_timeout = '3s'");
      await assertCoordinatorLock(client);
      const snapshot = await collectExactSnapshot(client, manifest);
      assertExactRecoverySnapshot(manifest, snapshot);
      const deleted = await deleteExactRecoveryRows(client);
      await assertCoordinatorLock(client);
      await client.query('COMMIT');
      await assertCoordinatorLock(client);
      await (deps.verifyFixtures || verifyMigratedFixtures)(env, ClientClass);
      return { run_id: manifest.run_id, deleted, pending_bank_account: 'CONFIRMED_ABSENT', post_verification: 'PASS' };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
  } finally {
    if (locked) await releaseCoordinatorLock(client).catch(() => {});
    await client.end().catch(() => {});
  }
}

async function main() {
  try {
    const report = await recoverExactIncident();
    console.log('BOOKING V3 EXACT-ID RECOVERY: PASS');
    console.log(`RUN ID: ${report.run_id}`);
    for (const [table, count] of Object.entries(report.deleted)) console.log(`${table.toUpperCase()}: ${count}`);
    console.log(`PENDING BANK ACCOUNT: ${report.pending_bank_account}`);
    console.log(`POST VERIFICATION: ${report.post_verification}`);
  } catch (error) {
    console.error('BOOKING V3 EXACT-ID RECOVERY: BLOCKED');
    console.error(`SAFE ERROR: ${String(error?.message || 'BOOKING_V3_RECOVERY_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 140)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
