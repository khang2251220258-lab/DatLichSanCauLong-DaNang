import argon2 from 'argon2';
import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import { passwordOptions } from '../src/modules/auth/password.js';
import { validatePassword } from '../src/modules/auth/validation.js';
import { demoPgConfig, demoTarget, DEMO_ADVISORY_LOCK_KEY } from './booking-v3-demo-safety.js';

export const USER3_ID = '3';
export const USER3_EMAIL = 'owner_onboarding_22137a50-06b5-4c6f-abc8-ac910c3afe6e@example.invalid';
export const USER3_PASSWORD_RECOVERY_CONFIRMATION = 'I_APPROVE_RESET_USER_3_PASSWORD_IN_BOOKING_V3_DEMO';

function fail(code) {
  throw new Error(code);
}

export function assertRecoveryEnvironment(env) {
  const target = demoTarget(env);
  if (env.BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_CONFIRMATION !== USER3_PASSWORD_RECOVERY_CONFIRMATION) {
    fail('BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_APPROVAL_REQUIRED');
  }
  const password = env.BOOKING_V3_DEMO_USER3_NEW_PASSWORD;
  try { validatePassword(password); } catch { fail('BOOKING_V3_DEMO_USER3_NEW_PASSWORD_INVALID'); }
  return { target, password };
}

export function assertWriteIdentity(target, row) {
  const address = String(row?.server_address || '').trim().toLowerCase();
  if (row?.database_name !== 'booking_v3_demo'
    || row?.database_user !== 'booking_v3_demo_runner'
    || row?.schema_name !== 'public'
    || row?.read_only !== 'off'
    || !['127.0.0.1', '::1'].includes(address)
    || Number(row?.server_port) !== 5432
    || String(row?.database_oid) !== target.expectedDatabaseOid
    || String(row?.timezone || '').toUpperCase() !== 'UTC') {
    fail('BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_IDENTITY_MISMATCH');
  }
  return true;
}

export function assertUser3Scope(user, ownerProfile) {
  if (!user || String(user.id) !== USER3_ID || user.email_normalized !== USER3_EMAIL
    || user.role !== 'CUSTOMER' || user.status !== 'ACTIVE' || !ownerProfile
    || String(ownerProfile.user_id) !== USER3_ID) {
    fail('BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_SCOPE_MISMATCH');
  }
  return true;
}

export async function executeUser3PasswordRecovery({ env = process.env, makeClient, hashPassword } = {}) {
  const { target, password } = assertRecoveryEnvironment(env);
  const passwordHash = await (hashPassword || ((value) => argon2.hash(value, passwordOptions)))(password);
  const client = makeClient ? await makeClient(demoPgConfig(env)) : new Client(demoPgConfig(env));
  let began = false;
  let commitAttempted = false;
  try {
    await client.connect();
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    began = true;
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL lock_timeout = '4s'");
    const identity = await client.query(`SELECT current_database() AS database_name,
      current_user AS database_user, current_schema() AS schema_name,
      current_setting('transaction_read_only') AS read_only,
      current_setting('TimeZone') AS timezone,
      host(inet_server_addr()) AS server_address, inet_server_port() AS server_port,
      (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid`);
    assertWriteIdentity(target, identity.rows[0]);
    await client.query('SELECT pg_advisory_xact_lock($1)', [DEMO_ADVISORY_LOCK_KEY]);
    const userResult = await client.query(`SELECT id::text, email_normalized, role, status
      FROM public.users WHERE id=$1::bigint FOR UPDATE`, [USER3_ID]);
    const profileResult = await client.query(`SELECT user_id::text, approved_request_id::text
      FROM public.owner_profiles WHERE user_id=$1::bigint`, [USER3_ID]);
    assertUser3Scope(userResult.rows[0], profileResult.rows[0]);

    const update = await client.query(`UPDATE public.users
      SET password_hash=$1, updated_at=clock_timestamp()
      WHERE id=$2::bigint AND email_normalized=$3 AND role='CUSTOMER' AND status='ACTIVE'
      RETURNING id::text`, [passwordHash, USER3_ID, USER3_EMAIL]);
    if (update.rows.length !== 1 || update.rows[0].id !== USER3_ID) fail('BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_UPDATE_FAILED');
    const tokens = await client.query(`UPDATE public.password_reset_tokens
      SET invalidated_at=clock_timestamp(), updated_at=clock_timestamp()
      WHERE user_id=$1::bigint AND used_at IS NULL AND invalidated_at IS NULL`, [USER3_ID]);
    const sessions = await client.query(`UPDATE public.auth_sessions
      SET revoked_at=clock_timestamp(), updated_at=clock_timestamp()
      WHERE user_id=$1::bigint AND revoked_at IS NULL`, [USER3_ID]);

    const post = await client.query(`SELECT u.id::text, u.email_normalized, u.role, u.status,
      (u.password_hash=$2) AS password_matches, EXISTS(
        SELECT 1 FROM public.owner_profiles op WHERE op.user_id=u.id
      ) AS has_owner_profile
      FROM public.users u WHERE u.id=$1::bigint`, [USER3_ID, passwordHash]);
    const row = post.rows[0];
    if (!row || row.id !== USER3_ID || row.email_normalized !== USER3_EMAIL || row.role !== 'CUSTOMER'
      || row.status !== 'ACTIVE' || row.password_matches !== true || row.has_owner_profile !== true) {
      fail('BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_POSTCHECK_FAILED');
    }
    commitAttempted = true;
    await client.query('COMMIT');
    began = false;
    return Object.freeze({
      status: 'PASS', user_id: USER3_ID, capabilities: ['CUSTOMER', 'OWNER'],
      sessions_revoked: sessions.rowCount, reset_tokens_invalidated: tokens.rowCount,
      database: target.database, database_oid: target.expectedDatabaseOid,
    });
  } catch (error) {
    if (began && !commitAttempted) await client.query('ROLLBACK');
    if (commitAttempted) throw new Error('BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_RESULT_UNKNOWN');
    throw error;
  } finally {
    await client.end();
  }
}

async function main() {
  try {
    const result = await executeUser3PasswordRecovery();
    console.log('BOOKING V3 DEMO USER #3 PASSWORD RECOVERY: PASS');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('BOOKING V3 DEMO USER #3 PASSWORD RECOVERY: BLOCKED');
    console.error(`SAFE ERROR: ${error?.message || 'UNKNOWN'}`);
    console.error('NO AUTOMATIC RETRY');
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
