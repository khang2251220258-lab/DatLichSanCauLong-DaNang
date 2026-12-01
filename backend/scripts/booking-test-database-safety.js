import { createHash } from 'node:crypto';

export const SHARED_DEVELOPMENT_FINGERPRINT = '70d7a1b8f31f0e92';
export const STAGING_PROJECT_REF = 'pqdqhfohvoqgwhtznjdw';
export const ISOLATED_CONFIRMATION = 'ISOLATED_DISPOSABLE_DATABASE';
export const STAGING_CONFIRMATION = 'AUTHORIZED_EMPTY_ISOLATED_STAGING';
export const BOOKING_INTEGRATION_POOLER_HOST = 'aws-0-ap-northeast-1.pooler.supabase.com';
export const BOOKING_INTEGRATION_ROLE = 'staging_test_runner';
export const BOOKING_INTEGRATION_USER = `${BOOKING_INTEGRATION_ROLE}.${STAGING_PROJECT_REF}`;
export const BOOKING_INTEGRATION_TABLES = Object.freeze([
  'users', 'auth_sessions', 'owner_requests', 'owner_profiles', 'facilities',
  'courts', 'price_rules', 'bank_accounts', 'bookings', 'booking_slots',
  'court_slot_locks', 'court_blocks', 'payment_proofs', 'refunds',
]);
export const BOOKING_INTEGRATION_SEQUENCES = Object.freeze([
  'users_id_seq', 'auth_sessions_id_seq', 'owner_requests_id_seq',
  'facilities_id_seq', 'courts_id_seq', 'price_rules_id_seq',
  'bank_accounts_id_seq', 'bookings_id_seq', 'booking_slots_id_seq',
]);
export const EXPECTED_MIGRATIONS = Object.freeze([
  '20260922000000_init',
  '20261015000000_booking_v2_foundation',
  '20261017000000_recurring_booking_foundation',
]);

export const applicationTables = Object.freeze([
  'amenities', 'auth_sessions', 'bank_accounts', 'booking_series', 'booking_slots',
  'bookings', 'cancellation_policies', 'content_pages', 'court_blocks',
  'court_slot_locks', 'courts', 'facilities', 'facility_amenities',
  'facility_images', 'favorites', 'notifications', 'owner_profiles',
  'owner_requests', 'password_reset_tokens', 'payment_proofs', 'price_rules',
  'refunds', 'review_images', 'reviews', 'users',
]);

export function targetFingerprint(value) {
  const url = new URL(value || '');
  const identity = `${url.protocol}//${url.hostname}:${url.port || 'default'}${url.pathname}`;
  return createHash('sha256').update(identity).digest('hex').slice(0, 16);
}

export function assertIsolatedDatabaseTarget(env, names) {
  const url = new URL(env.DATABASE_URL || '');
  const actual = targetFingerprint(env.DATABASE_URL);
  const expected = env[names.fingerprint] || '';
  const staging = url.hostname.toLowerCase().includes(STAGING_PROJECT_REF);

  if (env.NODE_ENV !== 'development'
    || env[names.confirmation] !== ISOLATED_CONFIRMATION
    || !/^\p{ASCII_Hex_Digit}{16}$/u.test(expected)
    || actual !== expected
    || actual === SHARED_DEVELOPMENT_FINGERPRINT) {
    throw new Error('ISOLATED_DATABASE_GUARD_FAILED');
  }
  if (staging && env[names.stagingConfirmation] !== STAGING_CONFIRMATION) {
    throw new Error('STAGING_DATABASE_AUTHORIZATION_REQUIRED');
  }
  return Object.freeze({ fingerprint: actual, staging });
}

export function configureBookingIntegrationEnvironment(env) {
  const rawUrl = env.BOOKING_INTEGRATION_DATABASE_URL;
  if (!rawUrl || !env.BOOKING_INTEGRATION_CA_PATH) throw new Error('BOOKING_INTEGRATION_CREDENTIAL_MISSING');
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error('BOOKING_INTEGRATION_TARGET_INVALID'); }
  let user;
  try { user = decodeURIComponent(url.username); } catch { throw new Error('BOOKING_INTEGRATION_TARGET_INVALID'); }
  const fingerprint = targetFingerprint(rawUrl);
  if (env.NODE_ENV !== 'development'
    || env.BOOKING_INTEGRATION_CONFIRM !== ISOLATED_CONFIRMATION
    || env.BOOKING_INTEGRATION_STAGING_CONFIRM !== STAGING_CONFIRMATION
    || env.BOOKING_INTEGRATION_CONNECTION_MODE !== 'SESSION_POOLER'
    || url.hostname.toLowerCase() !== BOOKING_INTEGRATION_POOLER_HOST
    || Number(url.port || 5432) !== 5432
    || decodeURIComponent(url.pathname.slice(1)) !== 'postgres'
    || user !== BOOKING_INTEGRATION_USER
    || fingerprint === SHARED_DEVELOPMENT_FINGERPRINT
    || env.BOOKING_INTEGRATION_TARGET_FINGERPRINT !== fingerprint) {
    throw new Error('BOOKING_INTEGRATION_TARGET_INVALID');
  }
  env.DATABASE_URL = rawUrl;
  env.DATABASE_CA_PATH = env.BOOKING_INTEGRATION_CA_PATH;
  delete env.DIRECT_URL;
  return Object.freeze({ fingerprint, host: url.hostname.toLowerCase(), user });
}

export async function assertEmptyApplicationDatabase(db) {
  const result = await db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const [identity] = await tx.$queryRawUnsafe(`
      SELECT current_database() AS database_name,
             current_schema() AS schema_name,
             current_setting('transaction_read_only') AS read_only
    `);
    const tables = await tx.$queryRawUnsafe(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    const counts = await tx.$queryRawUnsafe(`
      SELECT ${applicationTables.map(table => `(SELECT count(*)::int FROM public."${table}") AS "${table}"`).join(',\n             ')}
    `);
    return { identity, tables, counts: counts[0] };
  }, { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 30000 });

  const present = new Set(result.tables.map(row => row.table_name));
  if (result.identity?.schema_name !== 'public' || result.identity?.read_only !== 'on') {
    throw new Error('READ_ONLY_PREFLIGHT_FAILED');
  }
  if (applicationTables.some(table => !present.has(table))) {
    throw new Error('APPLICATION_SCHEMA_INCOMPLETE');
  }
  if (!result.counts || applicationTables.some(table => Number(result.counts[table]) !== 0)) {
    throw new Error('APPLICATION_DATABASE_NOT_EMPTY');
  }
  return Object.freeze({ database: result.identity.database_name, tableCount: applicationTables.length });
}

export async function assertBookingIntegrationDatabaseReady(db) {
  const result = await assertEmptyApplicationDatabase(db);
  const readiness = await db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const migrations = await tx.$queryRawUnsafe(`
      SELECT migration_name, finished_at, rolled_back_at
      FROM public._prisma_migrations ORDER BY started_at
    `);
    const [permissions] = await tx.$queryRawUnsafe(`
      SELECT
        bool_and(has_table_privilege(current_user, format('public.%I', table_name), 'SELECT')) AS can_select,
        bool_and(has_table_privilege(current_user, format('public.%I', table_name), 'INSERT,UPDATE,DELETE')) AS can_write
      FROM unnest($1::text[]) AS table_name
    `, BOOKING_INTEGRATION_TABLES);
    const [sequencePermissions] = await tx.$queryRawUnsafe(`
      SELECT bool_and(has_sequence_privilege(current_user, format('public.%I', sequence_name), 'USAGE,SELECT,UPDATE')) AS can_use
      FROM unnest($1::text[]) AS sequence_name
    `, BOOKING_INTEGRATION_SEQUENCES);
    return { migrations, permissions, sequencePermissions };
  }, { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 30000 });
  const applied = readiness.migrations.map(row => row.migration_name);
  if (readiness.migrations.some(row => !row.finished_at || row.rolled_back_at)
    || applied.length !== EXPECTED_MIGRATIONS.length
    || [...applied].sort().some((name, index) => name !== [...EXPECTED_MIGRATIONS].sort()[index])) {
    throw new Error('BOOKING_INTEGRATION_MIGRATION_MISMATCH');
  }
  if (readiness.permissions?.can_select !== true || readiness.permissions?.can_write !== true
    || readiness.sequencePermissions?.can_use !== true) {
    throw new Error('BOOKING_INTEGRATION_PRIVILEGE_MISSING');
  }
  return result;
}
