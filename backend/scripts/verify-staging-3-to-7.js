import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  BASELINE_APPLICATION_TABLES, BASELINE_MIGRATIONS, FORBIDDEN_PARTIAL_COLUMNS,
  FORBIDDEN_PARTIAL_OBJECTS, BOOKING_V3_MIGRATIONS, PREREQUISITE_CONSTRAINTS,
  PREREQUISITE_INDEXES, assertMigrationRows, createStaging37Config, exactSet,
  fail, safeCode, verifyClientTls,
} from './staging-3-to-7-safety.js';
import { productionApplicationTables } from './audit-production-database.js';

const POST_CONSTRAINTS = Object.freeze([
  'm16_bookings_flow_version_check', 'm16_bookings_status_check',
  'm17_bank_accounts_vietqr_check', 'm18_bookings_flow_variant_check',
  'm18_bookings_deadline_by_variant_check', 'm18_bookings_snapshots_by_variant_check',
  'm18_bookings_reconciliation_by_variant_check', 'm18_bookings_direct_state_check',
  'm18_bookings_create_request_check', 'm18_bookings_cancelled_by_check',
  'm18_bookings_privileged_cancel_reason_check', 'm18_facilities_zalo_contact_check',
]);
const POST_INDEXES = Object.freeze(['bookings_customer_create_request_key', 'bookings_direct_pending_customer_idx']);
const POST_COLUMNS = Object.freeze([
  'bank_accounts.bank_bin', 'bookings.bank_bin_snapshot', 'bookings.booking_flow_variant',
  'bookings.create_request_id', 'bookings.facility_phone_snapshot',
  'bookings.facility_zalo_snapshot', 'bookings.payment_issue_reported_at',
  'bookings.transfer_claimed_at', 'bookings.transfer_reference_snapshot',
  'facilities.zalo_contact',
]);
const DIRECT_NOTIFICATION_EVENTS = Object.freeze([
  'BOOKING_DIRECT_PENDING_OWNER', 'BOOKING_DIRECT_PENDING_CUSTOMER',
  'BOOKING_DIRECT_CONFIRMED', 'BOOKING_DIRECT_CANCELLED',
]);

async function query(client, sql, values) { return client.query(sql, values); }

export async function inspectStaging37(client, { config, mode = 'pre' }) {
  let open = false; let failure; let result;
  try {
    await query(client, 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'); open = true;
    await query(client, "SET LOCAL statement_timeout = '15s'");
    await query(client, "SET LOCAL lock_timeout = '2s'");
    const identity = (await query(client, `SELECT current_database() database_name, current_user database_user,
      current_schema() schema_name, current_setting('transaction_read_only') read_only,
      current_setting('TimeZone') timezone, inet_server_port() server_port`)).rows[0];
    if (identity?.database_name !== config.identity.database || identity?.database_user !== config.identity.user
      || identity?.schema_name !== 'public' || identity?.read_only !== 'on' || identity?.timezone !== 'UTC'
      || Number(identity?.server_port) !== config.identity.port) fail('STAGING_37_IDENTITY_MISMATCH');
    const tls = (await query(client, 'SELECT ssl, version FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0];
    if (tls?.ssl !== true || !String(tls.version || '').startsWith('TLSv')) fail('STAGING_37_TLS_FAILED');
    const tables = (await query(client, `SELECT table_name FROM information_schema.tables
      WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`)).rows.map(row => row.table_name);
    const expectedTables = mode === 'pre' ? BASELINE_APPLICATION_TABLES : productionApplicationTables;
    if (!exactSet(tables, ['_prisma_migrations', ...expectedTables])) fail('STAGING_37_SCHEMA_DRIFT');
    const migrations = (await query(client, `SELECT migration_name, checksum, finished_at, rolled_back_at
      FROM public._prisma_migrations ORDER BY started_at`)).rows;
    assertMigrationRows(migrations, mode === 'pre' ? BASELINE_MIGRATIONS : BOOKING_V3_MIGRATIONS);
    const catalogRows = (await query(client, `SELECT kind,name,definition FROM (
      SELECT 'column' kind, table_name||'.'||column_name name,
        data_type||'|'||udt_name||'|'||is_nullable||'|'||coalesce(character_maximum_length::text,'')
        ||'|'||coalesce(numeric_precision::text,'')||'|'||coalesce(numeric_scale::text,'')
        ||'|'||coalesce(datetime_precision::text,'')||'|'||coalesce(column_default,'') definition
      FROM information_schema.columns WHERE table_schema='public'
      UNION ALL SELECT 'constraint', conname, c.contype||'|'||pg_get_constraintdef(c.oid,true)
      FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public'
      UNION ALL SELECT 'index', indexname, indexdef FROM pg_indexes WHERE schemaname='public'
    ) catalog ORDER BY kind,name`)).rows;
    const catalogSha256=createHash('sha256').update(JSON.stringify(catalogRows)).digest('hex');
    if(mode==='pre'&&catalogSha256!==config.baseline.manifest.catalog_sha256) fail('STAGING_37_SCHEMA_DRIFT');
    const platform=(await query(client,`SELECT current_setting('server_version_num')::int version_num,
      coalesce(json_agg(json_build_object('name',extname,'version',extversion) ORDER BY extname)
        FILTER (WHERE extname IS NOT NULL),'[]'::json) extensions
      FROM pg_extension`)).rows[0];
    if(mode==='pre'&&(Math.trunc(Number(platform.version_num)/10000)!==config.baseline.manifest.postgresql_major
      ||JSON.stringify(platform.extensions)!==JSON.stringify(config.baseline.manifest.extensions))){
      fail('STAGING_37_SCHEMA_DRIFT');
    }
    const constraints = (await query(client, `SELECT conname name FROM pg_constraint c
      JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' ORDER BY conname`)).rows.map(row => row.name);
    const indexes = (await query(client, `SELECT indexname name FROM pg_indexes WHERE schemaname='public' ORDER BY indexname`)).rows.map(row => row.name);
    if (mode === 'pre') {
      if (!PREREQUISITE_CONSTRAINTS.every(name => constraints.includes(name))
        || !PREREQUISITE_INDEXES.every(name => indexes.includes(name))) fail('STAGING_37_PREREQUISITE_MISSING');
      const columns = (await query(client, `SELECT table_name||'.'||column_name name FROM information_schema.columns
        WHERE table_schema='public' ORDER BY table_name,column_name`)).rows.map(row => row.name);
      const routines = (await query(client, `SELECT routine_name name FROM information_schema.routines
        WHERE routine_schema='public' ORDER BY routine_name`)).rows.map(row => row.name);
      const triggers = (await query(client, `SELECT trigger_name name FROM information_schema.triggers
        WHERE trigger_schema='public' ORDER BY trigger_name`)).rows.map(row => row.name);
      if (FORBIDDEN_PARTIAL_COLUMNS.some(name => columns.includes(name))
        || FORBIDDEN_PARTIAL_OBJECTS.some(name => tables.includes(name) || constraints.includes(name)
          || indexes.includes(name) || routines.includes(name) || triggers.includes(name))) fail('STAGING_37_PARTIAL_V3_OBJECT');
    } else {
      if (!POST_CONSTRAINTS.every(name => constraints.includes(name))
        || !POST_INDEXES.every(name => indexes.includes(name))) fail('STAGING_37_POST_VERIFY_FAILED');
      const columns=(await query(client,`SELECT table_name||'.'||column_name name FROM information_schema.columns
        WHERE table_schema='public' ORDER BY table_name,column_name`)).rows.map(row=>row.name);
      if(!POST_COLUMNS.every(name=>columns.includes(name)))fail('STAGING_37_POST_VERIFY_FAILED');
      const guards = (await query(client, `SELECT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.proname='m18_enforce_booking_event_variant') has_function,
        EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='booking_reconciliation_events_variant_guard' AND NOT tgisinternal) has_trigger`)).rows[0];
      if (guards?.has_function !== true || guards?.has_trigger !== true) fail('STAGING_37_POST_VERIFY_FAILED');
      const notificationConstraint=(await query(client,`SELECT pg_get_constraintdef(c.oid,true) definition
        FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
        WHERE n.nspname='public' AND c.conname='m02_notifications_event_type_check'`)).rows;
      if(notificationConstraint.length!==1||!DIRECT_NOTIFICATION_EVENTS.every(value=>notificationConstraint[0].definition.includes(value))){
        fail('STAGING_37_POST_VERIFY_FAILED');
      }
    }
    const invariants = (await query(client, mode === 'pre' ? `SELECT
      count(*) FILTER (WHERE booking_flow_version NOT IN (1,2))::int invalid_versions,
      count(*) FILTER (WHERE (booking_flow_version=1 AND confirmation_expires_at IS NOT NULL)
        OR (booking_flow_version=2 AND confirmation_expires_at IS NULL))::int invalid_deadlines FROM bookings`
      : `SELECT count(*) FILTER (WHERE booking_flow_version NOT IN (1,2,3))::int invalid_versions,
        count(*) FILTER (WHERE booking_flow_version=3 AND booking_flow_variant IS NULL)::int invalid_variants,
        count(*) FILTER (WHERE booking_flow_version IN (1,2) AND booking_flow_variant IS NOT NULL)::int legacy_variant_drift
        FROM bookings`)).rows[0];
    if (Object.values(invariants || {}).some(value => Number(value) !== 0)) fail('STAGING_37_DATA_INVARIANT_FAILED');
    const counts = (await query(client, `SELECT ${expectedTables.map(table => `(SELECT count(*)::bigint FROM public."${table}")::text "${table}"`).join(',')}`)).rows[0];
    result = Object.freeze({ status:'PASS', mode, verified_at:new Date().toISOString(),
      migrations:migrations.map(row => row.migration_name), table_count:expectedTables.length,
      row_counts:Object.freeze(Object.fromEntries(expectedTables.map(table => [table, String(counts[table])]))),
      catalog_sha256:catalogSha256,
      database_writes:'NONE', pii_exported:false });
  } catch (error) { failure = error; }
  finally {
    if (open) {
      try { await client.query('ROLLBACK'); }
      catch { fail('STAGING_37_ROLLBACK_FAILED'); }
    }
  }
  if (failure) throw failure;
  return result;
}

export async function runStaging37Verification({ env=process.env, Client=pg.Client, mode='pre', dependencies }={}) {
  const config=createStaging37Config(env, dependencies); const client=new Client(config.client);
  try { await client.connect(); verifyClientTls(client, config.identity.host); return await inspectStaging37(client,{config,mode}); }
  finally { try { await client.end(); } catch { /* socket cleanup */ } }
}

async function main() {
  const mode=process.argv.includes('--post')?'post':'pre';
  try { console.log(JSON.stringify(await runStaging37Verification({mode}),null,2)); console.log('TRANSACTION: EXPLICIT ROLLBACK'); }
  catch(error) { console.error(`${mode==='pre'?'PRE':'POST'}-MIGRATION STAGING VERIFICATION: BLOCKED`); console.error(`SAFE ERROR: ${safeCode(error)}`); console.error('DATABASE WRITES: NONE'); process.exitCode=1; }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) await main();
