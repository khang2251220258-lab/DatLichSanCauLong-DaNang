import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import argon2 from 'argon2';
import { Client } from 'pg';
import { verifyClientTls } from './audit-production-database.js';
import { passwordOptions } from '../src/modules/auth/password.js';
import { validatePassword } from '../src/modules/auth/validation.js';

const host = 'db.bbjziuzimhvqqxzmsenq.supabase.co';
const approval = 'I_APPROVE_SANCAULONG_RESET_TEST_PASSWORDS_297_298_299_637_638_639';
const targets = [
  ['297', 'demo.admin@booking.invalid', 'ADMIN'],
  ['298', 'demo.owner@booking.invalid', 'OWNER'],
  ['299', 'demo.customer@booking.invalid', 'OWNER'],
  ['637', 'khang@gmail.com', 'CUSTOMER'],
  ['638', 'bangqua@gmail.com', 'CUSTOMER'],
  ['639', 'kang@gmail.com', 'OWNER'],
];
const ids = targets.map(([id]) => id);
const ownerIds = targets.filter(([, , role]) => role === 'OWNER').map(([id]) => id);

function fail(code, userId) {
  throw Object.assign(new Error(code), { diagnostic: code, userId });
}

export async function preparePasswords(input) {
  if (input?.approval !== approval) fail('PHASE16_RESET_APPROVAL_REQUIRED');
  if (typeof input.databasePassword !== 'string' || !input.databasePassword ||
      Object.keys(input.passwords ?? {}).sort().join(',') !== ids.join(',')) {
    fail('PHASE16_RESET_INPUT_INVALID');
  }
  const passwords = ids.map(id => {
    try { return validatePassword(input.passwords[id]); }
    catch { fail('PHASE16_RESET_PASSWORD_INVALID', id); }
  });
  const hashes = [];
  for (const password of passwords) {
    const hash = await argon2.hash(password, passwordOptions);
    if (!(await argon2.verify(hash, password))) fail('PHASE16_RESET_HASH_VERIFICATION_FAILED');
    hashes.push(hash);
  }
  return hashes;
}

function checkAccounts(rows) {
  if (rows.length !== targets.length) fail('PHASE16_RESET_ACCOUNT_COUNT_MISMATCH');
  for (const [id, email, role] of targets) {
    const row = rows.find(account => account.id === id);
    if (!row || row.email !== email || row.email_normalized !== email || row.role !== role || row.status !== 'ACTIVE') {
      fail('PHASE16_RESET_ACCOUNT_IDENTITY_MISMATCH', id);
    }
    if (row.password_configured !== true) fail('PHASE16_RESET_LOCAL_LOGIN_NOT_CONFIGURED', id);
  }
}

const accountProjection = `u.id::text, u.email, u.email_normalized, u.role, u.status,
  u.password_hash IS NOT NULL AS password_configured`;
const facilityQuery = `SELECT id::text, owner_id::text FROM public.facilities
  ORDER BY owner_id, id`;

export async function resetPasswords(client, hashes) {
  let began = false;
  let commitAttempted = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE READ WRITE');
    began = true;
    await client.query("SET LOCAL statement_timeout = '8s'; SET LOCAL lock_timeout = '2s'");
    const identity = await client.query(`SELECT current_database() = 'postgres'
      AND current_user = 'booking_runtime' AND session_user = current_user
      AND inet_server_port() = 5432 AND current_setting('transaction_read_only') = 'off'
      AS valid`);
    if (identity.rows[0]?.valid !== true) fail('PHASE16_RESET_DATABASE_IDENTITY_MISMATCH');
    const accounts = await client.query(`SELECT ${accountProjection} FROM public.users u
      WHERE u.id = ANY($1::bigint[]) ORDER BY u.id FOR UPDATE`, [ids]);
    checkAccounts(accounts.rows);
    const before = await client.query(facilityQuery);
    const result = await client.query(`UPDATE public.users u
      SET password_hash = batch.hash, updated_at = clock_timestamp()
      FROM unnest($1::bigint[], $2::text[]) AS batch(id, hash)
      WHERE u.id = batch.id`, [ids, hashes]);
    if (result.rowCount !== ids.length) fail('PHASE16_RESET_UPDATE_COUNT_MISMATCH');
    const tokens = await client.query(`UPDATE public.password_reset_tokens
      SET invalidated_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE user_id = ANY($1::bigint[]) AND used_at IS NULL AND invalidated_at IS NULL`, [ids]);
    const sessions = await client.query(`UPDATE public.auth_sessions
      SET revoked_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE user_id = ANY($1::bigint[]) AND revoked_at IS NULL`, [ids]);
    const checked = await client.query(`SELECT ${accountProjection}, u.password_hash = batch.hash AS password_matches
      FROM public.users u JOIN unnest($1::bigint[], $2::text[]) AS batch(id, hash) ON u.id = batch.id`, [ids, hashes]);
    checkAccounts(checked.rows);
    if (checked.rows.some(row => row.password_matches !== true)) fail('PHASE16_RESET_POSTCHECK_PASSWORD_MISMATCH');
    const authState = await client.query(`SELECT NOT EXISTS (
      SELECT FROM public.auth_sessions WHERE user_id = ANY($1::bigint[]) AND revoked_at IS NULL
    ) AND NOT EXISTS (
      SELECT FROM public.password_reset_tokens WHERE user_id = ANY($1::bigint[])
      AND used_at IS NULL AND invalidated_at IS NULL
    ) AS cleared`, [ids]);
    if (authState.rows[0]?.cleared !== true) fail('PHASE16_RESET_POSTCHECK_AUTH_STATE_MISMATCH');
    const after = await client.query(facilityQuery);
    if (JSON.stringify(before.rows) !== JSON.stringify(after.rows)) fail('PHASE16_RESET_FACILITY_MAPPING_CHANGED');
    commitAttempted = true;
    const commit = await client.query('COMMIT');
    if (commit.command !== 'COMMIT') fail('PHASE16_RESET_COMMIT_NOT_CONFIRMED');
    return {
      status: 'PASS', passwordConfigured: ids,
      sessionsRevoked: sessions.rowCount, resetTokensInvalidated: tokens.rowCount,
      facilityAssignmentsUnchanged: Object.fromEntries(ownerIds.map(id =>
        [id, after.rows.filter(row => row.owner_id === id).length])),
    };
  } catch (error) {
    if (commitAttempted) fail('PHASE16_RESET_COMMIT_NOT_CONFIRMED');
    if (began) {
      try { await client.query('ROLLBACK'); }
      catch { fail('PHASE16_RESET_ROLLBACK_NOT_CONFIRMED'); }
    }
    throw error;
  }
}

async function main() {
  let client;
  try {
    let input;
    try { input = JSON.parse(readFileSync(0, 'utf8')); }
    catch { fail('PHASE16_RESET_INPUT_INVALID'); }
    const hashes = await preparePasswords(input);
    const password = input.databasePassword;
    input = null;
    client = new Client({
      host, port: 5432, database: 'postgres', user: 'booking_runtime', password,
      ssl: { ca: readFileSync(new URL('../../prod-ca-2021 (2).crt', import.meta.url)), servername: host, rejectUnauthorized: true },
      connectionTimeoutMillis: 10000, query_timeout: 12000,
    });
    client.on('error', () => { /* Query and commit paths report sanitized failures. */ });
    await client.connect();
    verifyClientTls(client, host);
    console.log(JSON.stringify(await resetPasswords(client, hashes)));
  } catch (error) {
    console.error(JSON.stringify({
      status: 'BLOCKED',
      code: error.diagnostic ?? 'PHASE16_RESET_CONNECTION_OR_QUERY_FAILED',
      ...(ids.includes(error.userId) ? { userId: error.userId } : {}),
      ...(/^[0-9A-Z]{5}$/.test(error.code ?? '') ? { sqlstate: error.code } : {}),
    }));
    process.exitCode = 1;
  } finally {
    await client?.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
