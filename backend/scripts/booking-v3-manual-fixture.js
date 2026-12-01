import argon2 from 'argon2';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { passwordOptions } from '../src/modules/auth/password.js';
import { validatePassword } from '../src/modules/auth/validation.js';
import {
  EXPECTED_V3_MIGRATIONS, assertMigrationSet, inspectRehearsalTarget,
  rehearsalPgConfig, rehearsalTarget,
} from './booking-v3-rehearsal-safety.js';
import {
  acquireCoordinatorLock, assertCoordinatorLock, releaseCoordinatorLock,
} from './run-booking-v3-integration.js';
import {
  manifestDirectory, readRehearsalManifest, rehearsalManifestPath,
  updateRehearsalManifest, writeRehearsalManifest,
} from './booking-v3-rehearsal-manifest.js';
import { verifyMigratedFixtures } from './verify-booking-v3-migrated-fixtures.js';

export const MANUAL_FIXTURE_MARKER = 'BOOKING_V3_MANUAL_DEMO';
export const MANUAL_FIXTURE_SETUP_CONFIRMATION = 'I_APPROVE_BOOKING_V3_MANUAL_FIXTURE_SETUP';
export const MANUAL_FIXTURE_CLEANUP_CONFIRMATION = 'I_APPROVE_BOOKING_V3_MANUAL_FIXTURE_CLEANUP';
export const MANUAL_FIXTURE_TYPE = 'BOOKING_V3_MANUAL_FIXTURE';

export const manualFacilityLifecycleValid = facility => facility?.status === 'ACTIVE'
  && facility.submitted_at !== null && facility.reviewed_by !== null && facility.reviewed_at !== null
  && facility.rejection_reason === null && facility.suspended_at === null && facility.suspension_reason === null;

const TABLE_KEYS = Object.freeze([
  'users', 'owner_requests', 'owner_profiles', 'facilities', 'courts',
  'price_rules', 'cancellation_policies', 'bank_accounts',
]);
const safeError = error => {
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,140}$/.test(error.code)
    ? error.code
    : null;
  return String(code || error?.message || error || 'UNKNOWN_FAILURE')
    .replace(/[^A-Z0-9_]/gi, '_').slice(0, 140);
};
const exactIds = values => [...new Set((values || []).map(String))].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1);

function assertFixturePassword(password, actor) {
  try {
    validatePassword(password);
  } catch (error) {
    if (error?.code === 'VALIDATION_ERROR') {
      throw new Error(`BOOKING_V3_MANUAL_FIXTURE_${actor}_PASSWORD_INVALID`);
    }
    throw error;
  }
}

export function assertFixtureSetupConfig(env) {
  rehearsalTarget(env, { requireApproval: true });
  if (env.BOOKING_V3_MANUAL_FIXTURE_CONFIRM !== MANUAL_FIXTURE_SETUP_CONFIRMATION) {
    throw new Error('BOOKING_V3_MANUAL_FIXTURE_SETUP_CONFIRMATION_REQUIRED');
  }
  const customer = env.BOOKING_V3_MANUAL_CUSTOMER_PASSWORD;
  const owner = env.BOOKING_V3_MANUAL_OWNER_PASSWORD;
  const admin = env.BOOKING_V3_MANUAL_ADMIN_PASSWORD;
  assertFixturePassword(customer, 'CUSTOMER');
  assertFixturePassword(owner, 'OWNER');
  assertFixturePassword(admin, 'ADMIN');
  if (new Set([customer, owner, admin]).size !== 3) {
    throw new Error('BOOKING_V3_MANUAL_FIXTURE_PASSWORDS_MUST_DIFFER');
  }
  return { customer, owner, admin };
}

export function assertFixtureCleanupConfig(env) {
  rehearsalTarget(env, { requireApproval: true });
  if (env.BOOKING_V3_MANUAL_FIXTURE_CLEANUP_CONFIRM !== MANUAL_FIXTURE_CLEANUP_CONFIRMATION) {
    throw new Error('BOOKING_V3_MANUAL_FIXTURE_CLEANUP_CONFIRMATION_REQUIRED');
  }
  return true;
}

export function resolveManualFixtureManifest(value) {
  const name = String(value || '');
  if (!/^manual_fixture_[0-9a-f-]{36}\.json$/i.test(name)) {
    throw new Error('BOOKING_V3_MANUAL_FIXTURE_MANIFEST_INVALID');
  }
  return resolve(manifestDirectory, name);
}

export function assertManualFixtureManifest(manifest, target) {
  if (manifest?.type !== MANUAL_FIXTURE_TYPE || !manifest.run_id?.startsWith('manual_fixture_')) {
    throw new Error('BOOKING_V3_MANUAL_FIXTURE_MANIFEST_INVALID');
  }
  const identity = manifest.database_identity || {};
  if (identity.host !== target.host || Number(identity.port) !== target.port
    || identity.database !== target.database || identity.user !== target.user
    || String(identity.oid) !== target.expectedDatabaseOid || identity.fingerprint !== target.fingerprint) {
    throw new Error('BOOKING_V3_MANUAL_FIXTURE_MANIFEST_TARGET_MISMATCH');
  }
  for (const key of TABLE_KEYS) {
    if (!Array.isArray(manifest.records?.[key])) throw new Error('BOOKING_V3_MANUAL_FIXTURE_MANIFEST_RECORDS_INVALID');
    manifest.records[key] = exactIds(manifest.records[key]);
  }
  if (manifest.records.users.length !== 3
    || TABLE_KEYS.slice(1).filter(key => key !== 'bank_accounts').some(key => manifest.records[key].length !== 1)
    || manifest.records.bank_accounts.length !== 0) {
    throw new Error('BOOKING_V3_MANUAL_FIXTURE_MANIFEST_RECORDS_INVALID');
  }
  return manifest;
}

async function assertMigrations(client) {
  const result = await client.query('SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY started_at');
  assertMigrationSet(result.rows, EXPECTED_V3_MIGRATIONS);
}

export async function readBaselineFingerprintSnapshot(client) {
  const result = await client.query(`
    WITH u AS (SELECT id,email,email_normalized,google_subject,full_name,phone,role,status,locked_at,locked_reason
      FROM users WHERE full_name LIKE 'BOOKING_V3_REHEARSAL_V12%' ORDER BY id),
    oreq AS (SELECT id,user_id,status,applicant_name_snapshot,applicant_email_snapshot,applicant_phone_snapshot,
      reviewed_by,reviewed_at,rejection_reason FROM owner_requests WHERE user_id IN (SELECT id FROM u) ORDER BY id),
    op AS (SELECT user_id,approved_request_id FROM owner_profiles WHERE user_id IN (SELECT id FROM u) ORDER BY user_id),
    f AS (SELECT id,owner_id,name,address,district,latitude,longitude,phone,description,opening_time,closing_time,status,
      submitted_at,reviewed_by,reviewed_at,rejection_reason,suspended_at,suspension_reason
      FROM facilities WHERE name='BOOKING_V3_REHEARSAL_V12' ORDER BY id),
    c AS (SELECT id,facility_id,name,description,status FROM courts WHERE facility_id IN (SELECT id FROM f) ORDER BY id),
    pr AS (SELECT id,facility_id,start_time,end_time,hourly_rate FROM price_rules WHERE facility_id IN (SELECT id FROM f) ORDER BY id),
    cp AS (SELECT id,facility_id,cutoff_hours FROM cancellation_policies WHERE facility_id IN (SELECT id FROM f) ORDER BY id),
    ba AS (SELECT id,facility_id,bank_name,bank_bin,account_number,account_holder,qr_image_path FROM bank_accounts WHERE facility_id IN (SELECT id FROM f) ORDER BY id),
    b AS (SELECT id,customer_id,court_id,status,booking_flow_version,start_at,end_at,expires_at,confirmation_expires_at,
      total_amount,deposit_amount,remaining_amount,cancellation_cutoff_hours_snapshot,bank_name_snapshot,bank_bin_snapshot,
      account_number_snapshot,account_holder_snapshot,qr_image_path_snapshot,transfer_reference_snapshot,
      facility_name_snapshot,facility_address_snapshot,facility_phone_snapshot,court_name_snapshot,confirmed_at,
      confirmed_by_user_id,cancelled_at,cancelled_by,cancellation_reason,transfer_claimed_at,payment_issue_reported_at,
      payment_issue_reason,payment_recheck_requested_at,payment_issue_closed_at,payment_issue_close_reason
      FROM bookings WHERE customer_id IN (SELECT id FROM u) ORDER BY id),
    bs AS (SELECT id,booking_id,start_at,end_at,hourly_rate_snapshot,slot_amount FROM booking_slots WHERE booking_id IN (SELECT id FROM b) ORDER BY id),
    l AS (SELECT court_id,start_at,booking_slot_id FROM court_slot_locks WHERE booking_slot_id IN (SELECT id FROM bs) ORDER BY court_id,start_at),
    pp AS (SELECT id,booking_id,image_path,mime_type,size_bytes,status,submitted_at,reviewed_by,reviewed_at,rejection_reason FROM payment_proofs WHERE booking_id IN (SELECT id FROM b) ORDER BY id),
    r AS (SELECT id,booking_id,amount,status,reason,requested_at,proof_image_path,proof_mime_type,proof_size_bytes,
      proof_submitted_at,refunded_at,confirmed_at FROM refunds WHERE booking_id IN (SELECT id FROM b) ORDER BY id)
    SELECT json_build_object(
      'users',COALESCE((SELECT json_agg(u) FROM u),'[]'::json),'owner_requests',COALESCE((SELECT json_agg(oreq) FROM oreq),'[]'::json),
      'owner_profiles',COALESCE((SELECT json_agg(op) FROM op),'[]'::json),'facilities',COALESCE((SELECT json_agg(f) FROM f),'[]'::json),
      'courts',COALESCE((SELECT json_agg(c) FROM c),'[]'::json),'price_rules',COALESCE((SELECT json_agg(pr) FROM pr),'[]'::json),
      'policies',COALESCE((SELECT json_agg(cp) FROM cp),'[]'::json),'bank_accounts',COALESCE((SELECT json_agg(ba) FROM ba),'[]'::json),
      'bookings',COALESCE((SELECT json_agg(b) FROM b),'[]'::json),'booking_slots',COALESCE((SELECT json_agg(bs) FROM bs),'[]'::json),
      'locks',COALESCE((SELECT json_agg(l) FROM l),'[]'::json),'proofs',COALESCE((SELECT json_agg(pp) FROM pp),'[]'::json),
      'refunds',COALESCE((SELECT json_agg(r) FROM r),'[]'::json)
    ) AS snapshot
  `);
  return result.rows[0]?.snapshot || {};
}

export function fingerprintBaselineSnapshot(snapshot) {
  return createHash('sha256').update(JSON.stringify(snapshot || {})).digest('hex');
}

export async function baselineFingerprint(client) {
  return fingerprintBaselineSnapshot(await readBaselineFingerprintSnapshot(client));
}

async function ensureNoManualFixture(client) {
  const result = await client.query(`SELECT
    (SELECT count(*)::int FROM users WHERE email_normalized LIKE 'booking-v3-manual-%@example.invalid') AS users,
    (SELECT count(*)::int FROM facilities WHERE name=$1) AS facilities`, [MANUAL_FIXTURE_MARKER]);
  if (Number(result.rows[0]?.users) || Number(result.rows[0]?.facilities)) {
    throw new Error('BOOKING_V3_MANUAL_FIXTURE_ALREADY_PRESENT');
  }
}

async function insertReturning(client, manifestPath, table, sql, params) {
  const result = await client.query(sql, params);
  const id = String(result.rows[0]?.id ?? result.rows[0]?.user_id ?? '');
  if (!/^\d+$/.test(id)) throw new Error(`BOOKING_V3_MANUAL_FIXTURE_INSERT_FAILED_${table.toUpperCase()}`);
  await updateRehearsalManifest(manifestPath, manifest => {
    manifest.records[table] = exactIds([...(manifest.records[table] || []), id]);
    return manifest;
  });
  return id;
}

export async function createManualFixture(client, manifestPath, hashes) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');
  try {
    await client.query("SET LOCAL statement_timeout='20s'");
    await client.query("SET LOCAL lock_timeout='5s'");
    await assertCoordinatorLock(client);
    await assertMigrations(client);
    await ensureNoManualFixture(client);
    const now = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
    const customerId = await insertReturning(client, manifestPath, 'users', `INSERT INTO users
      (email,email_normalized,password_hash,full_name,role,status,created_at,updated_at)
      VALUES ($1,$1,$2,$3,'CUSTOMER','ACTIVE',$4,$4) RETURNING id`,
      ['booking-v3-manual-customer@example.invalid', hashes.customer, `${MANUAL_FIXTURE_MARKER}_CUSTOMER`, now]);
    const ownerId = await insertReturning(client, manifestPath, 'users', `INSERT INTO users
      (email,email_normalized,password_hash,full_name,role,status,created_at,updated_at)
      VALUES ($1,$1,$2,$3,'CUSTOMER','ACTIVE',$4,$4) RETURNING id`,
      ['booking-v3-manual-owner@example.invalid', hashes.owner, `${MANUAL_FIXTURE_MARKER}_OWNER`, now]);
    const adminId = await insertReturning(client, manifestPath, 'users', `INSERT INTO users
      (email,email_normalized,password_hash,full_name,role,status,created_at,updated_at)
      VALUES ($1,$1,$2,$3,'ADMIN','ACTIVE',$4,$4) RETURNING id`,
      ['booking-v3-manual-admin@example.invalid', hashes.admin, `${MANUAL_FIXTURE_MARKER}_ADMIN`, now]);
    const requestId = await insertReturning(client, manifestPath, 'owner_requests', `INSERT INTO owner_requests
      (user_id,status,applicant_name_snapshot,applicant_email_snapshot,reviewed_by,reviewed_at,created_at,updated_at)
      VALUES ($1,'APPROVED',$2,$3,$4,$5,$5,$5) RETURNING id`,
      [ownerId, `${MANUAL_FIXTURE_MARKER}_OWNER`, 'booking-v3-manual-owner@example.invalid', adminId, now]);
    await insertReturning(client, manifestPath, 'owner_profiles', `INSERT INTO owner_profiles
      (user_id,approved_request_id,created_at,updated_at) VALUES ($1,$2,$3,$3) RETURNING user_id`, [ownerId, requestId, now]);
    const facilityId = await insertReturning(client, manifestPath, 'facilities', `INSERT INTO facilities
      (owner_id,name,address,district,phone,zalo_contact,description,opening_time,closing_time,status,submitted_at,reviewed_by,reviewed_at,created_at,updated_at)
      VALUES ($1,$2,$3,'Phường Hải Châu','0000000000','0000000001',$4,'06:00','23:00','ACTIVE',$6,$5,$6,$6,$6) RETURNING id`,
      [ownerId, MANUAL_FIXTURE_MARKER, 'LOCAL REHEARSAL ONLY - KHÔNG CHUYỂN TIỀN THẬT',
        'Dữ liệu giả lập cục bộ phục vụ kiểm thử Chrome. KHÔNG CHUYỂN TIỀN THẬT.', adminId, now]);
    await insertReturning(client, manifestPath, 'courts', `INSERT INTO courts
      (facility_id,name,description,status,created_at,updated_at) VALUES ($1,$2,$3,'ACTIVE',$4,$4) RETURNING id`,
      [facilityId, `${MANUAL_FIXTURE_MARKER}_COURT`, 'Local rehearsal only', now]);
    await insertReturning(client, manifestPath, 'price_rules', `INSERT INTO price_rules
      (facility_id,start_time,end_time,hourly_rate,created_at,updated_at) VALUES ($1,'06:00','23:00',80000,$2,$2) RETURNING id`, [facilityId, now]);
    await insertReturning(client, manifestPath, 'cancellation_policies', `INSERT INTO cancellation_policies
      (facility_id,cutoff_hours,created_at,updated_at) VALUES ($1,0,$2,$2) RETURNING id`, [facilityId, now]);
    await client.query('COMMIT');
    return { customerId, ownerId, adminId, facilityId };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function rowsByExactIds(client, table, ids, columns = '*') {
  const result = await client.query(`SELECT ${columns} FROM ${table} WHERE id = ANY($1::bigint[]) ORDER BY id`, [ids]);
  return result.rows;
}

export async function verifyManualFixtureOnClient(client, manifest, target) {
  assertManualFixtureManifest(manifest, target);
  await assertCoordinatorLock(client);
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout='12s'");
    await assertMigrations(client);
    if (await baselineFingerprint(client) !== manifest.baseline_fingerprint) throw new Error('BOOKING_V3_MANUAL_FIXTURE_BASELINE_CHANGED');
    const users = await rowsByExactIds(client, 'users', manifest.records.users,
      "id::text,email_normalized,full_name,role,status,(password_hash IS NOT NULL) AS has_local_password");
    const ownerRequests = await rowsByExactIds(client, 'owner_requests', manifest.records.owner_requests, 'id::text,user_id::text,status,reviewed_by::text');
    const facilities = await rowsByExactIds(client, 'facilities', manifest.records.facilities,
      'id::text,owner_id::text,name,address,phone,zalo_contact,description,status,opening_time::text,closing_time::text,submitted_at,reviewed_by::text,reviewed_at,rejection_reason,suspended_at,suspension_reason');
    const courts = await rowsByExactIds(client, 'courts', manifest.records.courts, 'id::text,facility_id::text,status');
    const prices = await rowsByExactIds(client, 'price_rules', manifest.records.price_rules,
      'id::text,facility_id::text,start_time::text,end_time::text,hourly_rate::text');
    const policies = await rowsByExactIds(client, 'cancellation_policies', manifest.records.cancellation_policies,
      'id::text,facility_id::text,cutoff_hours');
    const profile = await client.query('SELECT user_id::text,approved_request_id::text FROM owner_profiles WHERE user_id=ANY($1::bigint[])', [manifest.records.owner_profiles]);
    const customer = users.find(row => row.full_name.endsWith('_CUSTOMER'));
    const owner = users.find(row => row.full_name.endsWith('_OWNER'));
    const admin = users.find(row => row.full_name.endsWith('_ADMIN'));
    if (users.length !== 3 || !customer || !owner || !admin
      || customer.role !== 'CUSTOMER' || owner.role !== 'CUSTOMER' || admin.role !== 'ADMIN'
      || users.some(row => row.status !== 'ACTIVE' || !row.has_local_password)
      || ownerRequests.length !== 1 || ownerRequests[0].status !== 'APPROVED' || profile.rows.length !== 1
      || ownerRequests[0].user_id !== profile.rows[0].user_id || ownerRequests[0].id !== profile.rows[0].approved_request_id
      || ownerRequests[0].reviewed_by !== admin.id
      || facilities.length !== 1 || !manualFacilityLifecycleValid(facilities[0]) || facilities[0].name !== MANUAL_FIXTURE_MARKER
      || facilities[0].owner_id !== profile.rows[0].user_id || facilities[0].reviewed_by !== admin.id
      || !/^\+?[0-9]{8,15}$/.test(facilities[0].phone) || !/^\+?[0-9]{8,15}$/.test(facilities[0].zalo_contact)
      || !`${facilities[0].address} ${facilities[0].description}`.includes('KHÔNG CHUYỂN TIỀN THẬT')
      || courts.length !== 1 || courts[0].status !== 'ACTIVE' || courts[0].facility_id !== facilities[0].id
      || prices.length !== 1 || prices[0].facility_id !== facilities[0].id || Number(prices[0].hourly_rate) !== 80000
      || !prices[0].start_time.startsWith('06:00') || !prices[0].end_time.startsWith('23:00')
      || policies.length !== 1 || policies[0].facility_id !== facilities[0].id || Number(policies[0].cutoff_hours) !== 0
      || manifest.records.bank_accounts.length !== 0) {
      throw new Error('BOOKING_V3_MANUAL_FIXTURE_READINESS_INVALID');
    }
    const slot = await client.query(`SELECT gs AS start_at, gs+interval '30 minutes' AS end_at
      FROM generate_series(date_trunc('day',clock_timestamp())+interval '1 day 06 hours',
        date_trunc('day',clock_timestamp())+interval '30 days 22 hours 30 minutes',interval '30 minutes') gs
      WHERE NOT EXISTS (SELECT 1 FROM court_slot_locks l WHERE l.court_id=$1 AND l.start_at=gs)
        AND NOT EXISTS (SELECT 1 FROM court_blocks cb WHERE cb.court_id=$1 AND cb.start_at < gs+interval '30 minutes' AND cb.end_at > gs)
      ORDER BY gs LIMIT 1`, [courts[0].id]);
    if (slot.rows.length !== 1) throw new Error('BOOKING_V3_MANUAL_FIXTURE_NO_FUTURE_SLOT');
    return { customerId: customer.id, ownerId: owner.id, adminId: admin.id,
      facilityId: facilities[0].id, courtId: courts[0].id, futureSlot: slot.rows[0] };
  } finally { await client.query('ROLLBACK'); }
}

export async function setupManualFixture(env = process.env, deps = {}) {
  const passwords = assertFixtureSetupConfig(env);
  const target = rehearsalTarget(env, { requireApproval: true });
  delete env.BOOKING_V3_MANUAL_CUSTOMER_PASSWORD;
  delete env.BOOKING_V3_MANUAL_OWNER_PASSWORD;
  delete env.BOOKING_V3_MANUAL_ADMIN_PASSWORD;
  const hashes = {
    customer: await (deps.hash || argon2.hash)(passwords.customer, passwordOptions),
    owner: await (deps.hash || argon2.hash)(passwords.owner, passwordOptions),
    admin: await (deps.hash || argon2.hash)(passwords.admin, passwordOptions),
  };
  const ClientClass = deps.ClientClass || Client;
  const client = new ClientClass(rehearsalPgConfig(env, { requireApproval: true }));
  const runId = `manual_fixture_${randomUUID()}`;
  const manifestPath = deps.manifestPath || rehearsalManifestPath(runId);
  let lock = false;
  try {
    await client.connect(); await inspectRehearsalTarget(client, target); await assertMigrations(client);
    await acquireCoordinatorLock(client); lock = true; await ensureNoManualFixture(client);
    await (deps.verifyBaseline || verifyMigratedFixtures)(env, ClientClass);
    const baseline = await baselineFingerprint(client);
    const manifest = { run_id:runId,type:MANUAL_FIXTURE_TYPE,
      database_identity:{host:target.host,port:target.port,database:target.database,user:target.user,oid:target.expectedDatabaseOid,fingerprint:target.fingerprint},
      baseline_fingerprint:baseline, records:Object.fromEntries(TABLE_KEYS.map(key=>[key,[]])),
      status:{setup:'RUNNING',verification:'NOT_RUN',cleanup:'NOT_RUN'}, failures:[], created_at:new Date().toISOString(),updated_at:new Date().toISOString() };
    await writeRehearsalManifest(manifestPath, manifest);
    await createManualFixture(client, manifestPath, hashes);
    const written = await readRehearsalManifest(manifestPath);
    const readiness = await verifyManualFixtureOnClient(client, written, target);
    await updateRehearsalManifest(manifestPath, value => { value.status.setup='PASS'; value.status.verification='PASS'; return value; });
    return { manifestPath, readiness };
  } catch (error) {
    if (manifestPath) await updateRehearsalManifest(manifestPath, value => { value.status.setup='FAIL'; value.failures.push({code:safeError(error)}); return value; }).catch(()=>{});
    throw error;
  } finally {
    hashes.customer = ''; hashes.owner = ''; hashes.admin = '';
    if (lock) await releaseCoordinatorLock(client).catch(()=>{});
    await client.end().catch(()=>{});
  }
}

export async function verifyManualFixture(env = process.env, manifestName, deps = {}) {
  const target = rehearsalTarget(env);
  const path = deps.manifestPath || resolveManualFixtureManifest(manifestName);
  const manifest = assertManualFixtureManifest(await readRehearsalManifest(path), target);
  const client = new (deps.ClientClass || Client)(rehearsalPgConfig(env)); let lock=false;
  try { await client.connect(); await inspectRehearsalTarget(client,target); await acquireCoordinatorLock(client); lock=true;
    const result=await verifyManualFixtureOnClient(client,manifest,target);
    await updateRehearsalManifest(path,value=>{value.status.verification='PASS';return value;});
    return result;
  } catch(error) {
    await updateRehearsalManifest(path,value=>{value.status.verification='FAIL';value.failures.push({code:safeError(error)});return value;}).catch(()=>{});
    throw error;
  } finally { if(lock) await releaseCoordinatorLock(client).catch(()=>{}); await client.end().catch(()=>{}); }
}

export async function cleanupManualFixture(env = process.env, manifestName, deps = {}) {
  assertFixtureCleanupConfig(env);
  const target = rehearsalTarget(env,{requireApproval:true});
  const path = deps.manifestPath || resolveManualFixtureManifest(manifestName);
  const manifest = assertManualFixtureManifest(await readRehearsalManifest(path),target);
  const client = new (deps.ClientClass || Client)(rehearsalPgConfig(env,{requireApproval:true})); let lock=false;
  try {
    await client.connect(); await inspectRehearsalTarget(client,target); await acquireCoordinatorLock(client); lock=true;
    await verifyManualFixtureOnClient(client,manifest,target);
    const bookings = await client.query(`SELECT id::text FROM bookings WHERE customer_id=ANY($1::bigint[]) OR court_id=ANY($2::bigint[])
      OR confirmed_by_user_id=ANY($1::bigint[]) ORDER BY id`,[manifest.records.users,manifest.records.courts]);
    if (bookings.rows.length) throw new Error('BOOKING_V3_MANUAL_FIXTURE_BOOKINGS_REQUIRE_SEPARATE_RECOVERY');
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    try {
      await assertCoordinatorLock(client);
      const sessions=await client.query('SELECT id::text FROM auth_sessions WHERE user_id=ANY($1::bigint[]) ORDER BY id',[manifest.records.users]);
      const resets=await client.query('SELECT id::text FROM password_reset_tokens WHERE user_id=ANY($1::bigint[]) ORDER BY id',[manifest.records.users]);
      const notices=await client.query('SELECT id::text FROM notifications WHERE recipient_id=ANY($1::bigint[]) ORDER BY id',[manifest.records.users]);
      const deleteExact=async(table,column,id)=>{
        const allowed=new Set(['auth_sessions:id','password_reset_tokens:id','notifications:id','bank_accounts:id',
          'cancellation_policies:id','price_rules:id','courts:id','facilities:id','owner_profiles:user_id','owner_requests:id','users:id']);
        if(!allowed.has(`${table}:${column}`))throw new Error('BOOKING_V3_MANUAL_FIXTURE_CLEANUP_SCOPE_INVALID');
        const result=await client.query(`DELETE FROM ${table} WHERE ${column}=$1`,[id]);
        if(result.rowCount!==1)throw new Error(`BOOKING_V3_MANUAL_FIXTURE_CLEANUP_COUNT_MISMATCH_${table.toUpperCase()}`);
      };
      for(const row of sessions.rows) await deleteExact('auth_sessions','id',row.id);
      for(const row of resets.rows) await deleteExact('password_reset_tokens','id',row.id);
      for(const row of notices.rows) await deleteExact('notifications','id',row.id);
      for(const [table,key] of [['bank_accounts','bank_accounts'],['cancellation_policies','cancellation_policies'],['price_rules','price_rules'],['courts','courts'],['facilities','facilities'],['owner_profiles','owner_profiles'],['owner_requests','owner_requests']]) {
        const column=table==='owner_profiles'?'user_id':'id';
        for(const id of manifest.records[key]) await deleteExact(table,column,id);
      }
      for(const id of manifest.records.users) await deleteExact('users','id',id);
      if(await baselineFingerprint(client)!==manifest.baseline_fingerprint) throw new Error('BOOKING_V3_MANUAL_FIXTURE_BASELINE_CHANGED');
      await client.query('COMMIT');
    } catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    await (deps.verifyBaseline || verifyMigratedFixtures)(env,deps.ClientClass||Client);
    await updateRehearsalManifest(path,value=>{value.status.cleanup='PASS';value.cleanup_at=new Date().toISOString();return value;});
    return {manifestPath:path};
  } catch(error){await updateRehearsalManifest(path,value=>{value.status.cleanup='FAIL';value.failures.push({code:safeError(error)});return value;}).catch(()=>{});throw error;}
  finally{if(lock)await releaseCoordinatorLock(client).catch(()=>{});await client.end().catch(()=>{});}
}

export const manualFixtureSafeError = safeError;
