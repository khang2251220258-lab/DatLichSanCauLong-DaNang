import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import {
  EXPECTED_BASELINE_MIGRATIONS,
  REHEARSAL_CONFIRMATION,
  assertLiveRehearsalIdentity,
  assertMigrationSet,
  inspectRehearsalTarget,
  rehearsalPgConfig,
  rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import { applicationTables } from './booking-test-database-safety.js';

export const FIXTURE_MARKER = 'BOOKING_V3_REHEARSAL_V12';
export const EXPECTED_FIXTURE_COUNTS = Object.freeze({
  users: 3,
  owner_requests: 1,
  owner_profiles: 1,
  facilities: 1,
  courts: 1,
  price_rules: 1,
  cancellation_policies: 1,
  bank_accounts: 1,
  bookings: 3,
  booking_slots: 3,
  court_slot_locks: 2,
  payment_proofs: 2,
  refunds: 1,
});

export function parseFixtureCommand(argv) {
  if (argv.length !== 2 || argv[0] !== '--apply'
    || argv[1] !== `--confirm=${REHEARSAL_CONFIRMATION}`) {
    throw new Error('BOOKING_V3_BASELINE_FIXTURE_EXPLICIT_APPROVAL_REQUIRED');
  }
  return 'apply';
}

export function assertFixtureSnapshot(snapshot) {
  for (const [table, expected] of Object.entries(EXPECTED_FIXTURE_COUNTS)) {
    if (Number(snapshot.counts?.[table]) !== expected) {
      throw new Error(`BOOKING_V3_BASELINE_FIXTURE_COUNT_MISMATCH_${table.toUpperCase()}`);
    }
  }
  if (snapshot.v1Count !== 2 || snapshot.v2Count !== 1
    || snapshot.v1ProofCount !== 2 || snapshot.v2ProofCount !== 0
    || snapshot.refundAmount !== '24000'
    || snapshot.invalidRelationships !== 0) {
    throw new Error('BOOKING_V3_BASELINE_FIXTURE_INTEGRITY_FAILED');
  }
  return true;
}

async function assertEmptyBaseline(client) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '12s'");
    const migrations = await client.query('SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
    assertMigrationSet(migrations.rows, EXPECTED_BASELINE_MIGRATIONS);
    const counts = await client.query(`SELECT ${applicationTables.map(table => `(SELECT count(*)::int FROM public."${table}") AS "${table}"`).join(', ')}`);
    const nonEmpty = applicationTables.filter(table => Number(counts.rows[0]?.[table] || 0) !== 0);
    if (nonEmpty.length) throw new Error('BOOKING_V3_REHEARSAL_NOT_EMPTY');
  } finally {
    await client.query('ROLLBACK');
  }
}

async function createFixtures(client) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');
  try {
    await client.query("SET LOCAL statement_timeout = '20s'");
    await client.query("SET LOCAL lock_timeout = '5s'");
    const migrations = await client.query('SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
    assertMigrationSet(migrations.rows, EXPECTED_BASELINE_MIGRATIONS);
    const existing = await client.query(`SELECT ${applicationTables.map(table => `(SELECT count(*)::int FROM public."${table}") AS "${table}"`).join(', ')}`);
    if (applicationTables.some(table => Number(existing.rows[0]?.[table] || 0) !== 0)) {
      throw new Error('BOOKING_V3_REHEARSAL_NOT_EMPTY');
    }
    const [{ now, base_start: baseStart }] = (await client.query(`
      SELECT clock_timestamp() AS now,
             date_trunc('hour', clock_timestamp()) + interval '7 days' AS base_start
    `)).rows;

    const insertUser = async (kind, role = 'CUSTOMER') => (await client.query(`
      INSERT INTO users (email,email_normalized,google_subject,full_name,role,status,created_at,updated_at)
      VALUES ($1,$1,$2,$3,$4,'ACTIVE',$5,$5) RETURNING id
    `, [`${FIXTURE_MARKER.toLowerCase()}-${kind}@example.invalid`, `${FIXTURE_MARKER}_${kind}`, `${FIXTURE_MARKER}_${kind}`, role, now])).rows[0].id;
    const adminId = await insertUser('admin', 'ADMIN');
    const ownerId = await insertUser('owner');
    const customerId = await insertUser('customer');
    const requestId = (await client.query(`
      INSERT INTO owner_requests
        (user_id,status,applicant_name_snapshot,applicant_email_snapshot,reviewed_by,reviewed_at,created_at,updated_at)
      VALUES ($1,'APPROVED',$2,$3,$4,$5,$5,$5) RETURNING id
    `, [ownerId, `${FIXTURE_MARKER}_owner`, `${FIXTURE_MARKER.toLowerCase()}-owner@example.invalid`, adminId, now])).rows[0].id;
    await client.query(`INSERT INTO owner_profiles (user_id,approved_request_id,created_at,updated_at) VALUES ($1,$2,$3,$3)`, [ownerId, requestId, now]);
    const facilityId = (await client.query(`
      INSERT INTO facilities
        (owner_id,name,address,district,phone,opening_time,closing_time,status,reviewed_by,reviewed_at,created_at,updated_at)
      VALUES ($1,$2,'Isolated rehearsal only','Phường Hải Châu','0900000000','06:00','23:00','ACTIVE',$3,$4,$4,$4)
      RETURNING id
    `, [ownerId, FIXTURE_MARKER, adminId, now])).rows[0].id;
    const courtId = (await client.query(`
      INSERT INTO courts (facility_id,name,status,created_at,updated_at)
      VALUES ($1,$2,'ACTIVE',$3,$3) RETURNING id
    `, [facilityId, `${FIXTURE_MARKER}_COURT`, now])).rows[0].id;
    await client.query(`INSERT INTO price_rules (facility_id,start_time,end_time,hourly_rate,created_at,updated_at) VALUES ($1,'06:00','23:00',80000,$2,$2)`, [facilityId, now]);
    await client.query(`INSERT INTO cancellation_policies (facility_id,cutoff_hours,created_at,updated_at) VALUES ($1,0,$2,$2)`, [facilityId, now]);
    await client.query(`INSERT INTO bank_accounts (facility_id,bank_name,account_number,account_holder,created_at,updated_at) VALUES ($1,'Fixture Bank','1234567890','FIXTURE OWNER',$2,$2)`, [facilityId, now]);

    const bookingRows = [
      { flow: 1, status: 'CONFIRMED', offset: 0, cancelled: false, confirmation: null },
      { flow: 1, status: 'CANCELLED', offset: 1, cancelled: true, confirmation: null },
      { flow: 2, status: 'CONFIRMED', offset: 2, cancelled: false, confirmation: new Date(+new Date(now) + 30 * 60 * 1000) },
    ];
    const bookingIds = [];
    const slotIds = [];
    for (const item of bookingRows) {
      const startAt = new Date(+new Date(baseStart) + item.offset * 60 * 60 * 1000);
      const endAt = new Date(+startAt + 30 * 60 * 1000);
      const bookingId = (await client.query(`
        INSERT INTO bookings
          (customer_id,court_id,status,booking_flow_version,start_at,end_at,expires_at,confirmation_expires_at,
           total_amount,deposit_amount,remaining_amount,cancellation_cutoff_hours_snapshot,
           bank_name_snapshot,account_number_snapshot,account_holder_snapshot,
           facility_name_snapshot,facility_address_snapshot,court_name_snapshot,
           confirmed_at,confirmed_by_user_id,cancelled_at,cancelled_by,cancellation_reason,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,80000,24000,56000,0,
          'Fixture Bank','1234567890','FIXTURE OWNER',$9,'Isolated rehearsal only',$10,
          $11,$12,$13,$14,$15,$16,$16)
        RETURNING id
      `, [customerId, courtId, item.status, item.flow, startAt, endAt,
        new Date(+new Date(now) + 5 * 60 * 1000), item.confirmation, FIXTURE_MARKER,
        `${FIXTURE_MARKER}_COURT`, now, ownerId, item.cancelled ? now : null,
        item.cancelled ? 'CUSTOMER' : null, item.cancelled ? 'Fixture cancellation' : null, now])).rows[0].id;
      bookingIds.push(bookingId);
      const slotId = (await client.query(`
        INSERT INTO booking_slots
          (booking_id,start_at,end_at,hourly_rate_snapshot,slot_amount,created_at,updated_at)
        VALUES ($1,$2,$3,80000,40000,$4,$4) RETURNING id
      `, [bookingId, startAt, endAt, now])).rows[0].id;
      slotIds.push(slotId);
      if (!item.cancelled) await client.query(`
        INSERT INTO court_slot_locks (court_id,start_at,booking_slot_id,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$4)
      `, [courtId, startAt, slotId, now]);
      if (item.flow === 1) await client.query(`
        INSERT INTO payment_proofs
          (booking_id,image_path,mime_type,size_bytes,status,submitted_at,reviewed_by,reviewed_at,created_at,updated_at)
        VALUES ($1,$2,'image/png',128,'APPROVED',$3,$4,$3,$3,$3)
      `, [bookingId, `${FIXTURE_MARKER}/${bookingId}/payment-proof`, now, ownerId]);
      if (item.cancelled) await client.query(`
        INSERT INTO refunds (booking_id,amount,status,reason,requested_at,created_at,updated_at)
        VALUES ($1,24000,'PENDING','Fixture cancellation',$2,$2,$2)
      `, [bookingId, now]);
    }
    await client.query('COMMIT');
    return { bookingIds, slotIds };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function readSnapshot(client) {
  const result = await client.query(`
    WITH fixture_users AS (SELECT id FROM users WHERE full_name LIKE $1),
    fixture_facility AS (SELECT id FROM facilities WHERE name = $2),
    fixture_courts AS (SELECT id FROM courts WHERE facility_id IN (SELECT id FROM fixture_facility)),
    fixture_bookings AS (SELECT * FROM bookings WHERE customer_id IN (SELECT id FROM fixture_users))
    SELECT
      (SELECT count(*)::int FROM fixture_users) users,
      (SELECT count(*)::int FROM owner_requests WHERE user_id IN (SELECT id FROM fixture_users)) owner_requests,
      (SELECT count(*)::int FROM owner_profiles WHERE user_id IN (SELECT id FROM fixture_users)) owner_profiles,
      (SELECT count(*)::int FROM fixture_facility) facilities,
      (SELECT count(*)::int FROM fixture_courts) courts,
      (SELECT count(*)::int FROM price_rules WHERE facility_id IN (SELECT id FROM fixture_facility)) price_rules,
      (SELECT count(*)::int FROM cancellation_policies WHERE facility_id IN (SELECT id FROM fixture_facility)) cancellation_policies,
      (SELECT count(*)::int FROM bank_accounts WHERE facility_id IN (SELECT id FROM fixture_facility)) bank_accounts,
      (SELECT count(*)::int FROM fixture_bookings) bookings,
      (SELECT count(*)::int FROM booking_slots WHERE booking_id IN (SELECT id FROM fixture_bookings)) booking_slots,
      (SELECT count(*)::int FROM court_slot_locks WHERE booking_slot_id IN (SELECT id FROM booking_slots WHERE booking_id IN (SELECT id FROM fixture_bookings))) court_slot_locks,
      (SELECT count(*)::int FROM payment_proofs WHERE booking_id IN (SELECT id FROM fixture_bookings)) payment_proofs,
      (SELECT count(*)::int FROM refunds WHERE booking_id IN (SELECT id FROM fixture_bookings)) refunds,
      (SELECT count(*)::int FROM fixture_bookings WHERE booking_flow_version=1) v1_count,
      (SELECT count(*)::int FROM fixture_bookings WHERE booking_flow_version=2) v2_count,
      (SELECT count(*)::int FROM payment_proofs p JOIN fixture_bookings b ON b.id=p.booking_id WHERE b.booking_flow_version=1) v1_proof_count,
      (SELECT count(*)::int FROM payment_proofs p JOIN fixture_bookings b ON b.id=p.booking_id WHERE b.booking_flow_version=2) v2_proof_count,
      COALESCE((SELECT amount::text FROM refunds WHERE booking_id IN (SELECT id FROM fixture_bookings) LIMIT 1),'') refund_amount,
      (SELECT count(*)::int FROM booking_slots s JOIN fixture_bookings b ON b.id=s.booking_id WHERE s.start_at < b.start_at OR s.end_at > b.end_at) invalid_relationships
  `, [`${FIXTURE_MARKER}%`, FIXTURE_MARKER]);
  const row = result.rows[0];
  return {
    counts: Object.fromEntries(Object.keys(EXPECTED_FIXTURE_COUNTS).map(key => [key, row[key]])),
    v1Count: Number(row.v1_count), v2Count: Number(row.v2_count),
    v1ProofCount: Number(row.v1_proof_count), v2ProofCount: Number(row.v2_proof_count),
    refundAmount: row.refund_amount, invalidRelationships: Number(row.invalid_relationships),
  };
}

export async function applyBaselineFixtures(env = process.env, ClientClass = Client) {
  const target = rehearsalTarget(env, { requireApproval: true });
  const client = new ClientClass(rehearsalPgConfig(env, { requireApproval: true }));
  try {
    await client.connect();
    await inspectRehearsalTarget(client, target);
    await assertEmptyBaseline(client);
    // Recheck identity immediately before the fixture transaction.
    await inspectRehearsalTarget(client, target);
    await createFixtures(client);
    const identity = await inspectRehearsalTarget(client, target);
    const snapshot = await readSnapshot(client);
    assertFixtureSnapshot(snapshot);
    return { identity, snapshot };
  } finally {
    await client.end().catch(() => {});
  }
}

async function main() {
  try {
    parseFixtureCommand(process.argv.slice(2));
    const result = await applyBaselineFixtures();
    console.log('BOOKING V3 BASELINE FIXTURE: PASS');
    console.log(`DATABASE: ${result.identity.database}`);
    console.log(`DATABASE OID: ${result.identity.databaseOid}`);
    for (const [table, count] of Object.entries(result.snapshot.counts)) console.log(`${table.toUpperCase()}: ${count}`);
    console.log(`V1 BOOKINGS: ${result.snapshot.v1Count}`);
    console.log(`V2 BOOKINGS: ${result.snapshot.v2Count}`);
    console.log('DATA INTEGRITY: PASS');
  } catch (error) {
    console.error('BOOKING V3 BASELINE FIXTURE: BLOCKED');
    console.error(`SAFE ERROR: ${String(error?.message || 'BOOKING_V3_BASELINE_FIXTURE_FAILED').replace(/[^A-Z0-9_]/g, '_').slice(0, 120)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
