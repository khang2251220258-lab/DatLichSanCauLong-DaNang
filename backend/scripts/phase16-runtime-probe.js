import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import pg from 'pg';
import { Prisma } from '@prisma/client';
import { createHealthRoutes, readinessTimeoutMs } from '../src/routes/index.js';
import { verifyClientTls } from './audit-production-database.js';

export function runtimeProbeTarget(singapore) {
  const projectRef = singapore ? 'wpmwlmmyllivahwuhpmv' : 'bbjziuzimhvqqxzmsenq';
  const ca = singapore ? 'supabase-singapore-ca.crt' : 'supabase-ca.crt';
  return { projectRef, host: `db.${projectRef}.supabase.co`,
    caPath: fileURLToPath(new URL(`../certs/${ca}`, import.meta.url)) };
}
const modelByTable = new Map(Prisma.dmmf.datamodel.models.map(model => [model.dbName, model]));

// V2 application paths: authenticated accounts, owner/admin management, public
// reads, booking, recurring, notifications and historical financial reads.
const read = 'users auth_sessions password_reset_tokens owner_profiles owner_requests facilities facility_images image_assets courts amenities facility_amenities price_rules cancellation_policies bank_accounts bookings booking_reconciliation_events booking_series booking_slots court_slot_locks payment_proofs refunds court_blocks favorites reviews notifications content_pages';
const insert = 'users auth_sessions password_reset_tokens owner_profiles facilities facility_images courts amenities facility_amenities price_rules cancellation_policies bookings booking_series booking_slots court_slot_locks court_blocks notifications';
const update = 'users auth_sessions password_reset_tokens facilities facility_images courts amenities cancellation_policies bookings booking_series court_slot_locks notifications';
const remove = 'users facility_images facility_amenities price_rules court_slot_locks court_blocks';
export const runtimeTableRequirements = Object.freeze(
  Object.entries({ SELECT: read, INSERT: insert, UPDATE: update, DELETE: remove })
    .flatMap(([privilege, tables]) => tables.split(' ').map(table => ({ table, privilege }))),
);
export const runtimeIdTables = Object.freeze(insert.split(' ').filter(table =>
  modelByTable.get(table)?.fields.some(field => field.name === 'id')));

export function assertGeneratedRuntimeClient() {
  if (Prisma.prismaVersion.client !== '7.10.1' || modelByTable.size !== 27 || runtimeIdTables.length !== 14
    || !['bookings','booking_series'].every(table => modelByTable.get(table)?.fields.some(field => field.name === 'accepted_terms_revision'))
    || !modelByTable.get('owner_profiles')?.fields.some(field => field.name === 'provisioning_source')) {
    throw new Error('PHASE16_CLIENT_SCHEMA_MISMATCH');
  }
}

export function bookingRuntimeProvisioningPlan() {
  assertGeneratedRuntimeClient();
  const tableGrants = runtimeTableRequirements.map(({ table, privilege }) =>
    `GRANT ${privilege} ON TABLE public.${table} TO booking_runtime;`);
  const sequenceGrants = runtimeIdTables.map(table =>
    `GRANT USAGE ON SEQUENCE public.${table}_id_seq TO booking_runtime;`);
  const tableGrantAuthority = runtimeTableRequirements.map(({ table, privilege }) =>
    `has_table_privilege(current_user, 'public.${table}', '${privilege} WITH GRANT OPTION')`);
  const validSequenceGrants = runtimeIdTables.map(table =>
    `pg_get_serial_sequence('public.${table}', 'id')::regclass = 'public.${table}_id_seq'::regclass
       AND has_sequence_privilege(current_user, 'public.${table}_id_seq', 'USAGE WITH GRANT OPTION')`);
  return [
    '\\set ON_ERROR_STOP on',
    'BEGIN;',
    "SET LOCAL search_path = pg_catalog;",
    "SET LOCAL lock_timeout = '2s';",
    "SET LOCAL statement_timeout = '15s';",
    `DO $guard$
    BEGIN
      IF current_database() <> 'postgres' OR current_user <> 'postgres'
        OR session_user <> current_user OR inet_server_port() IS DISTINCT FROM 5432
        OR NOT EXISTS (SELECT FROM pg_stat_ssl WHERE pid = pg_backend_pid() AND ssl)
        OR EXISTS (SELECT FROM pg_roles WHERE rolname = 'booking_runtime')
      THEN RAISE EXCEPTION 'PHASE16_PROVISION_TARGET_OR_ROLE_REJECTED'; END IF;
      IF (has_database_privilege(current_user, 'postgres', 'CONNECT WITH GRANT OPTION')
        AND has_schema_privilege(current_user, 'public', 'USAGE WITH GRANT OPTION')
        AND ${[...tableGrantAuthority, ...validSequenceGrants].join('\n        AND ')}) IS DISTINCT FROM true
      THEN RAISE EXCEPTION 'PHASE16_PROVISION_GRANT_AUTHORITY_OR_INVENTORY_REJECTED'; END IF;
    END
    $guard$;`,
    'CREATE ROLE booking_runtime NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;',
    'GRANT CONNECT ON DATABASE postgres TO booking_runtime;',
    'GRANT USAGE ON SCHEMA public TO booking_runtime;',
    ...tableGrants,
    ...sequenceGrants,
    "SET LOCAL password_encryption = 'scram-sha-256';",
    '\\password booking_runtime',
    'ALTER ROLE booking_runtime LOGIN;',
    'COMMIT;',
  ].join('\n');
}

async function inspectRole(client, role) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s'; SET LOCAL search_path=pg_catalog");
    const { rows:[identity] } = await client.query(`
      SELECT current_database()='postgres' AND session_user=current_user AND current_user=$1
        AND inet_server_port()=5432 AND current_setting('transaction_read_only')='on'
        AND (SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()) AS target,
        r.rolcanlogin AND NOT(r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
          AND NOT EXISTS(SELECT FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)
          AND NOT has_database_privilege(current_user,current_database(),'CREATE,CONNECT WITH GRANT OPTION')
          AND NOT has_schema_privilege(current_user,'public','USAGE WITH GRANT OPTION')
          AND NOT EXISTS(SELECT FROM pg_catalog.pg_namespace n WHERE has_schema_privilege(current_user,n.oid,'CREATE'))
          AND NOT EXISTS(SELECT FROM pg_catalog.pg_class c WHERE pg_has_role(current_user,c.relowner,'USAGE'))
          AS restricted, has_schema_privilege(current_user,'public','USAGE') AS schema_usage
      FROM pg_catalog.pg_roles r WHERE r.rolname=current_user
    `,[role]);
    if (identity?.target !== true || identity.restricted !== true || identity.schema_usage !== true) {
      throw new Error('PHASE16_RUNTIME_IDENTITY_OR_ROLE_REJECTED');
    }
    const { rows: missingTables } = await client.query(`
      SELECT 'public.'||required.table_name AS object,required.privilege
      FROM jsonb_to_recordset($1::jsonb) AS required(table_name text,privilege text)
      WHERE NOT coalesce(has_table_privilege(current_user,to_regclass(format('public.%I',required.table_name)),required.privilege),false)
      ORDER BY 1,2
    `,[JSON.stringify(runtimeTableRequirements.map(({ table, privilege }) => ({ table_name: table, privilege })))]);
    const { rows: missingSequences } = await client.query(`
      SELECT coalesce(seq,'public.'||name) AS object,'USAGE' AS privilege
      FROM unnest($1::text[]) t(name)
      CROSS JOIN LATERAL pg_get_serial_sequence(format('public.%I',t.name),'id') AS s(seq)
      WHERE NOT coalesce(has_sequence_privilege(current_user,to_regclass(seq),'USAGE'),false)
      ORDER BY 1
    `,[runtimeIdTables]);
    const { rows: unusualGrants } = await client.query(`
      WITH expected AS (
        SELECT * FROM jsonb_to_recordset($1::jsonb) AS r("table" text,privilege text)
      ), expected_sequences AS (
        SELECT to_regclass(pg_get_serial_sequence(format('public.%I',name),'id')) AS oid
        FROM unnest($2::text[]) t(name)
      )
      SELECT c.relname AS object FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND CASE WHEN c.relkind='S' THEN
        has_sequence_privilege(current_user,c.oid,'SELECT,UPDATE,USAGE WITH GRANT OPTION,SELECT WITH GRANT OPTION,UPDATE WITH GRANT OPTION')
        OR (has_sequence_privilege(current_user,c.oid,'USAGE')
            AND NOT EXISTS (SELECT FROM expected_sequences e WHERE e.oid=c.oid))
      WHEN c.relkind IN ('r','p','v','m','f') THEN
        has_table_privilege(current_user,c.oid,'TRUNCATE,TRIGGER,MAINTAIN,SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION,UPDATE WITH GRANT OPTION,DELETE WITH GRANT OPTION,REFERENCES WITH GRANT OPTION')
        OR EXISTS (SELECT FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','REFERENCES']) p(privilege)
          WHERE has_table_privilege(current_user,c.oid,p.privilege)
            AND NOT EXISTS(SELECT FROM expected e WHERE e."table"=c.relname AND e.privilege=p.privilege))
        OR EXISTS(SELECT FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
          AND EXISTS(SELECT FROM aclexplode(a.attacl) x
            WHERE CASE WHEN x.grantee=0 THEN true ELSE pg_has_role(current_user,x.grantee,'USAGE') END
            AND (x.is_grantable OR NOT EXISTS(SELECT FROM expected e
              WHERE e."table"=c.relname AND e.privilege=x.privilege_type))))
      ELSE false END ORDER BY c.relname
    `,[JSON.stringify(runtimeTableRequirements),runtimeIdTables]);
    const { rows: routines } = await client.query(`
      SELECT EXISTS(SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.prosecdef AND has_function_privilege(current_user,p.oid,'EXECUTE')) AS public_definer
    `);
    let owners = null;
    if (!missingTables.some(({ object, privilege }) => privilege === 'SELECT'
      && ['public.users', 'public.owner_profiles'].includes(object))) {
      ({ rows: owners } = await client.query(`
        SELECT candidate.id::text AS id,
          coalesce(u.role='OWNER' AND u.status='ACTIVE' AND o.user_id IS NOT NULL, false) AS eligible,
          u.password_hash IS NOT NULL AS local_login_configured
        FROM (VALUES (298::bigint), (299), (639)) AS candidate(id)
        LEFT JOIN public.users u USING (id)
        LEFT JOIN public.owner_profiles o ON o.user_id=candidate.id
        ORDER BY candidate.id
      `));
    }
    return { missingTables, missingSequences, unusualGrants, owners, publicDefiner: routines[0]?.public_definer };
  } finally {
    await client.query('ROLLBACK');
  }
}

function runtimeErrorCodes(error, fallback) {
  const prismaCode = [error?.code, error?.errorCode]
    .find(value => typeof value === 'string' && /^P[1-9][0-9]{3}$/.test(value));
  const code = prismaCode ?? (error?.name === 'PrismaClientValidationError'
    ? 'PHASE16_PRISMA_VALIDATION_FAILED' : fallback);
  const sqlstate = [
    error?.meta?.driverAdapterError?.cause?.originalCode,
    error?.meta?.code,
    error?.cause?.originalCode,
    prismaCode ? null : error?.code,
  ].find(value => typeof value === 'string' && /^[0-9A-Z]{5}$/.test(value)) ?? null;
  return { code, sqlstate };
}

export async function checkRuntimePrismaProjection(db, timings = {}) {
  const started = performance.now();
  let step = { phase: 'BEGIN' };
  try {
    await db.$transaction(async tx => {
      timings.transactionStartedMs = Math.round(performance.now() - started);
      step = { phase: 'SET_READ_ONLY' };
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      step = { phase: 'SELECT', model: 'Booking', field: 'accepted_terms_revision' };
      await tx.booking.findFirst({ select: { accepted_terms_revision: true } });
      step = { phase: 'SELECT', model: 'BookingSeries', field: 'accepted_terms_revision' };
      await tx.bookingSeries.findFirst({ select: { accepted_terms_revision: true } });
      step = { phase: 'SELECT', model: 'OwnerProfile', field: 'provisioning_source' };
      await tx.ownerProfile.findFirst({ select: { provisioning_source: true } });
      step = { phase: 'COMMIT' };
    });
    return { prismaProjection: 'PASS' };
  } catch (error) {
    const codes = runtimeErrorCodes(error, 'PHASE16_PRISMA_PROJECTION_FAILED');
    const failure = { ...step, ...codes };
    if (codes.code === 'P2028') {
      const reason = error.meta?.error ?? error.message;
      failure.category = reason === 'Unable to start a transaction in the given time.'
        || reason === 'Transaction API error: Unable to start a transaction in the given time.'
        ? 'TRANSACTION_ACQUISITION_TIMEOUT'
        : typeof reason === 'string' && /^(?:Transaction API error: )?A \w+ cannot be executed on an expired transaction\./.test(reason)
          ? 'TRANSACTION_EXECUTION_TIMEOUT' : 'TRANSACTION_API_ERROR';
    }
    return { prismaProjection: 'FAIL', prismaProjectionFailure: failure };
  } finally {
    timings.transactionFinishedMs = Math.round(performance.now() - started);
  }
}

async function main() {
  assertGeneratedRuntimeClient();
  if (process.argv[2] === '--print-provisioning-plan') {
    console.log(bookingRuntimeProvisioningPlan());
    return;
  }
  if (process.argv[2] === '--offline') {
    console.log(JSON.stringify({ status:'OFFLINE_PASS', prisma:'7.10.1', models:27,
      requiredTablePrivilegePairs:runtimeTableRequirements.length, serialIdTables:runtimeIdTables.length }));
    return;
  }
  const role = process.env.PHASE16_RUNTIME_ROLE;
  const { projectRef, host, caPath } = runtimeProbeTarget(process.argv[2] === '--singapore');
  const password = process.env.PHASE16_RUNTIME_PASSWORD;
  delete process.env.PHASE16_RUNTIME_PASSWORD;
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(role ?? '') || /^(?:pg_|supabase_)/.test(role)
      || ['postgres','production_auditor','production_catalog_reader','service_role','anon','authenticated','authenticator','dashboard_user'].includes(role)
      || !password) throw new Error('PHASE16_DEDICATED_RUNTIME_CREDENTIAL_REQUIRED');
  const url = new URL(`postgresql://${role}@${host}:5432/postgres`);
  url.password = encodeURIComponent(password);
  Object.assign(process.env, {
    NODE_ENV:'production', DATABASE_URL:url.href, DATABASE_CA_PATH:caPath, PUBLIC_CATALOG_ONLY:'0',
    BOOKING_V3_MANUAL_REHEARSAL:'0', BOOKING_V3_DEMO_MANUAL:'0', BOOKING_PHASE12_UAT:'0',
    EXCLUSIVE_ROLES_SCHEMA_VERIFIED:'0', BOOKING_TERMS_V2_SCHEMA_VERIFIED:'0',
    BOOKING_TERMS_V2_ENABLED:'0', RECURRING_V3_DIRECT_ENABLED:'0',
  });
  const { getPostgresConfig } = await import('../src/config/database.js');
  const runtime = getPostgresConfig();
  const cfg = { ...runtime,
    options:`${runtime.options} -c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=2000`,
  };
  const client = new pg.Client({ ...cfg, ssl:{ ...cfg.ssl, servername:host }, query_timeout:12000 });
  let db;
  let server;
  let directEnded = false;
  const timings = {};
  try {
    const directStarted = performance.now();
    await client.connect();
    verifyClientTls(client, host);
    timings.directConnectMs = Math.round(performance.now() - directStarted);
    const privileges = await inspectRole(client, role);
    await client.end();
    directEnded = true;
    // Limited router: exercises the real readiness handler and Prisma adapter
    // without opening the application's authentication or writer routes.
    const { prisma, prismaPool, prismaTransactionOptions } = await import('../src/config/prisma.js');
    db = prisma;
    const poolStarted = performance.now();
    const poolState = () => ({ total: prismaPool.totalCount, idle: prismaPool.idleCount, waiting: prismaPool.waitingCount });
    const poolEvents = [];
    for (const event of ['connect', 'acquire']) {
      prismaPool.on(event, () => poolEvents.push({ event, elapsedMs: Math.round(performance.now() - poolStarted) }));
    }
    timings.poolBeforeProjection = poolState();
    const { missingTables, missingSequences, unusualGrants, publicDefiner } = privileges;
    const projection = missingTables.some(item => item.privilege === 'SELECT')
      ? { prismaProjection: 'NOT_RUN_MISSING_SELECT' } : await checkRuntimePrismaProjection(db, timings);
    timings.poolAfterProjection = poolState();
    const app = express();
    let readinessFailure;
    app.use('/api/v1', createHealthRoutes(db, {
      onReadinessFailure(error, { deadlineExceeded }) {
        readinessFailure = deadlineExceeded
          ? { category: 'READINESS_DEADLINE_EXCEEDED' }
          : { category: 'READINESS_QUERY_FAILED', ...runtimeErrorCodes(error, 'PHASE16_READINESS_QUERY_FAILED') };
      },
    }));
    server = app.listen(0,'127.0.0.1');
    await once(server,'listening');
    const base = `http://127.0.0.1:${server.address().port}/api/v1`;
    const statuses = [];
    for (const path of ['health','ready']) {
      const started = performance.now();
      const response = await fetch(`${base}/${path}`, { signal:AbortSignal.timeout(5000) });
      await response.text();
      statuses.push(response.status);
      if (path === 'ready') timings.readinessMs = Math.round(performance.now() - started);
    }
    timings.poolAfterReadiness = poolState();
    timings.poolEvents = poolEvents;
    const passed = statuses.every(code => code===200) && projection.prismaProjection==='PASS'
      && !missingTables.length && !missingSequences.length && !unusualGrants.length && publicDefiner===false;
    console.log(JSON.stringify({ status:passed?'PASS':'BLOCKED', projectRef, tls:'VERIFY_FULL', health:statuses[0], ready:statuses[1],
      ...projection, ...(readinessFailure && { readinessFailure }), timings,
      limits: { connectionTimeoutMs: runtime.connectionTimeoutMillis, poolMax: runtime.max,
        transactionMaxWaitMs: prismaTransactionOptions.maxWait, transactionTimeoutMs: prismaTransactionOptions.timeout,
        readinessTimeoutMs },
      ...privileges, writerRoutesExposed:false, featureGatesActivated:false, approvedForWrite:false }));
    if (!passed) process.exitCode=2;
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try { if (db) await db.$disconnect(); } finally { if (!directEnded) await client.end(); }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    const code = /^(?:PHASE16_[A-Z_]+|PRODUCTION_AUDIT_TLS_FAILED|DATABASE_CA_INVALID_OR_MISSING)$/.test(error?.message ?? '')
      ? error.message : 'PHASE16_RUNTIME_PROBE_FAILED';
    const sqlstate = /^[0-9A-Z]{5}$/.test(error?.code ?? '') ? error.code : null;
    console.log(JSON.stringify({ status:'BLOCKED',code,sqlstate,approvedForWrite:false }));
    process.exitCode=1;
  });
}
