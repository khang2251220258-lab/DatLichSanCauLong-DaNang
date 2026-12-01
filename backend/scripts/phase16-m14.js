import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { verifyClientTls } from './audit-production-database.js';
import { assertFacilityBookingEligible } from '../src/modules/bookings/facility-eligibility.js';
import { prepareMigrationPackage } from './prepare-phase16-primary-import.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const isolatedData = 'E:/BOOKING_REHEARSAL/booking-phase14-f71ab79f71934082bd7d905475935911/data';
const hosted = process.argv[2] === '--hosted';
const host = hosted ? 'db.bbjziuzimhvqqxzmsenq.supabase.co' : '127.0.0.1';
const port = hosted ? 5432 : 55434;
const user = hosted ? 'postgres' : 'phase14_local_a9cad0652819';
const caPath = join(repo, 'prod-ca-2021 (2).crt');
const pin = value => createHash('sha256').update(value).digest('hex');
const inventoryPin = migrations => pin(JSON.stringify(migrations));
const prisma = join(repo, 'backend/node_modules/prisma');

async function snapshot(client) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const { rows: ledger } = await client.query(`
      SELECT m.migration_name AS name, m.checksum,
        finished_at IS NOT NULL AND rolled_back_at IS NULL AS complete,
        to_jsonb(m)::text AS snapshot
      FROM public._prisma_migrations m ORDER BY migration_name`);
    const { rows: invariants } = await client.query(`
      SELECT 'constraint' AS kind, conrelid::regclass::text AS relation, conname::text AS name,
        pg_get_constraintdef(oid) || ':' || convalidated::text AS definition
      FROM pg_catalog.pg_constraint
      WHERE conrelid IN ('public.court_slot_locks'::regclass, 'public.booking_slots'::regclass,
        'public.bookings'::regclass, 'public.booking_series'::regclass, 'public.facilities'::regclass)
        AND conname <> 'facilities_demo_metadata_check'
      UNION ALL
      SELECT 'index', indrelid::regclass::text, indexrelid::regclass::text, pg_get_indexdef(indexrelid) || ':' || indisvalid::text
      FROM pg_catalog.pg_index WHERE indrelid IN ('public.court_slot_locks'::regclass, 'public.booking_slots'::regclass,
        'public.bookings'::regclass, 'public.booking_series'::regclass, 'public.facilities'::regclass)
      UNION ALL
      SELECT 'trigger', tgrelid::regclass::text, tgname::text,
        pg_get_triggerdef(oid) || ':' || tgenabled::text || ':' || pg_get_functiondef(tgfoid)
      FROM pg_catalog.pg_trigger
      WHERE NOT tgisinternal AND tgrelid IN ('public.bookings'::regclass, 'public.booking_series'::regclass, 'public.facilities'::regclass)
      ORDER BY 1,2,3`);
    const { rows: [metadata] } = await client.query(`
      SELECT pg_get_constraintdef(oid) AS definition, convalidated FROM pg_catalog.pg_constraint
      WHERE conname='facilities_demo_metadata_check' AND conrelid='public.facilities'::regclass`);
    return { ledger, invariants, metadata };
  } finally {
    await client.query('ROLLBACK');
  }
}

function verifyLedger(rows, expected) {
  assert.ok(rows.length === expected.length && rows.every((row, i) =>
    row.name === expected[i].name && row.checksum === expected[i].expectedHostedChecksum && row.complete === true),
  'PHASE16_M14_LEDGER_MISMATCH');
}

async function isolatedFixtures(client, metadata) {
  await client.query('BEGIN');
  try {
    await client.query(`
      CREATE TEMP TABLE phase16_m14_check (external_key text, data_classification text,
        booking_eligibility text NOT NULL CHECK (booking_eligibility IN ('PREVIEW_ONLY','BOOKABLE')),
        demo_disclosure text, CONSTRAINT phase16_m14_metadata ${metadata.definition}) ON COMMIT DROP;
      INSERT INTO phase16_m14_check
      SELECT 'DEMO-FAC-' || lpad(i::text,3,'0'),'SYNTHETIC_GRADUATION_DEMO','BOOKABLE','demo'
      FROM generate_series(1,50) s(i);
      INSERT INTO phase16_m14_check VALUES ('DEMO-FAC-051','SYNTHETIC_GRADUATION_DEMO','PREVIEW_ONLY','demo');
      DO $test$
      DECLARE fixture record; rejected text;
      BEGIN
        FOR fixture IN SELECT * FROM (VALUES
          ('DEMO-FAC-000','SYNTHETIC_GRADUATION_DEMO','demo'),
          ('DEMO-FAC-051','SYNTHETIC_GRADUATION_DEMO','demo'),
          (NULL,'SYNTHETIC_GRADUATION_DEMO','demo'),
          ('DEMO-FAC-001','SYNTHETIC_GRADUATION_DEMO',NULL),
          ('DEMO-FAC-001','SYNTHETIC_GRADUATION_DEMO','   '),
          ('DEMO-FAC-001','UNKNOWN','demo')
        ) AS f(key, classification, disclosure) LOOP
          BEGIN
            INSERT INTO phase16_m14_check VALUES (fixture.key,fixture.classification,'BOOKABLE',fixture.disclosure);
            RAISE EXCEPTION 'PHASE16_M14_UNEXPECTED_ACCEPTANCE';
          EXCEPTION WHEN check_violation THEN
            GET STACKED DIAGNOSTICS rejected = CONSTRAINT_NAME;
            IF rejected <> 'phase16_m14_metadata' THEN RAISE; END IF;
          END;
        END LOOP;
      END $test$;`);
    const { rows } = await client.query('SELECT * FROM pg_temp.phase16_m14_check');
    assert.equal(rows.length, 51);
    for (const row of rows) {
      if (row.booking_eligibility === 'BOOKABLE') assertFacilityBookingEligible(row);
      else assert.throws(() => assertFacilityBookingEligible(row), { code:'FACILITY_PREVIEW_ONLY' });
    }
  } finally {
    await client.query('ROLLBACK');
  }
}

async function main() {
  const modes = ['--isolated', '--hosted'];
  assert.ok(modes.includes(process.argv[2]), 'PHASE16_M14_MODE_REQUIRED');
  const evidencePath = process.argv[3];
  assert.ok(evidencePath, 'PHASE16_M14_EVIDENCE_PATH_REQUIRED');
  assert.equal(JSON.parse(readFileSync(join(prisma, 'package.json'))).version, '7.10.1', 'PHASE16_M14_PRISMA_VERSION');
  const workspace = mkdtempSync(join(tmpdir(), 'booking-phase16-m14-'));
  const { migrations } = prepareMigrationPackage(join(workspace, 'migrations'));
  const digest = inventoryPin(migrations);
  if (hosted) {
    const bytes = readFileSync(evidencePath);
    const approved = process.argv[4];
    const evidence = JSON.parse(bytes);
    assert.ok(approved === pin(bytes) && process.argv[5] === 'APPLY_M14_ONLY_SANCAULONG_WRITERS_PAUSED'
      && evidence.status === 'ISOLATED_PASS' && evidence.inventorySha256 === digest && evidence.ledger === 14
      && evidence.historicalRowsPreserved === true && evidence.invariantsPreserved === true
      && evidence.fixtures?.bookable === 50 && evidence.fixtures?.rejected === 6
      && evidence.fixtures?.previewRejectedByBooking === true,
    'PHASE16_M14_APPROVAL_REQUIRED');
  }
  const password = process.env.PHASE16_MIGRATION_PASSWORD;
  delete process.env.PHASE16_MIGRATION_PASSWORD;
  assert.ok(password, 'PHASE16_M14_CREDENTIAL_REQUIRED');
  const ssl = hosted ? { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true, servername: host } : false;
  const client = new pg.Client({ host, port, user, password, database:'postgres', ssl,
    connectionTimeoutMillis:12000, statement_timeout:12000, query_timeout:15000 });
  try {
    await client.connect();
    if (hosted) verifyClientTls(client, host);
    const { rows:[session] } = await client.query(`SELECT session_user AS actor, current_user AS effective,
      current_database() AS db, inet_server_port() AS port, host(inet_server_addr()) AS address,
      CASE WHEN $1 THEN NULL ELSE current_setting('data_directory') END AS data_dir,
      pg_try_advisory_lock(160014,1) AS locked`, [hosted]);
    assert.ok(session?.db === 'postgres' && session.actor === user && session.effective === user
      && session.port === port && session.locked === true
      && (hosted || (session.address === '127.0.0.1' && session.data_dir?.replaceAll('\\','/') === isolatedData)),
    'PHASE16_M14_TARGET_MISMATCH');
    const { rows:[authority] } = await client.query(`
      SELECT pg_has_role(current_user,relowner,'USAGE') AS owns_facilities,
        has_table_privilege(current_user,'public._prisma_migrations','INSERT')
          AND has_table_privilege(current_user,'public._prisma_migrations','UPDATE') AS writes_ledger
      FROM pg_catalog.pg_class WHERE oid='public.facilities'::regclass`);
    assert.ok(authority?.owns_facilities && authority.writes_ledger, 'PHASE16_M14_AUTHORITY_MISMATCH');
    const before = await snapshot(client);
    verifyLedger(before.ledger, migrations.slice(0, 13));
    assert.ok(before.metadata?.convalidated && before.metadata.definition.includes('PREVIEW_ONLY')
      && !before.metadata.definition.includes('DEMO-FAC-'),
      'PHASE16_M14_BASELINE_CONSTRAINT_MISMATCH');
    assert.ok(before.invariants.some(item => item.kind === 'constraint' && item.name === 'court_slot_locks_pkey')
      && before.invariants.some(item => item.kind === 'index' && item.definition.includes('UNIQUE')
        && item.relation.endsWith('court_slot_locks') && item.definition.includes('(booking_slot_id)')),
    'PHASE16_M14_SLOT_LOCK_CHECK_REQUIRED');
    copyFileSync(join(repo,'backend/prisma/schema.prisma'), join(workspace,'schema.prisma'));
    const config = join(workspace,'prisma.config.mjs');
    writeFileSync(config, 'export default {schema:"./schema.prisma",migrations:{path:"./migrations"},datasource:{url:process.env.PHASE16_M14_URL}};');
    const url = new URL(`postgresql://${user}@${host}:${port}/postgres`);
    url.password = encodeURIComponent(password);
    url.search = new URLSearchParams({ schema:'public',connect_timeout:'12', ...(hosted
      ? {sslmode:'require',sslaccept:'strict',sslcert:caPath} : {sslmode:'disable'}) });
    const systemEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(?:systemroot|windir|path|temp|tmp|comspec|pathext|userprofile|localappdata|appdata|programfiles|programdata)$/i.test(key)));
    const result = spawnSync(process.execPath, [join(prisma,'build/index.js'), 'migrate', 'deploy', '--config',config], {
      cwd:workspace, env:{ ...systemEnv, PHASE16_M14_URL:url.href, CHECKPOINT_DISABLE:'1', PRISMA_HIDE_UPDATE_MESSAGE:'1' },
      timeout:120000, encoding:'utf8', windowsHide:true,
    });
    assert.ok(result.status === 0, 'PHASE16_M14_PRISMA_DEPLOY_FAILED_INSPECT_LEDGER_BEFORE_RETRY');
    const after = await snapshot(client);
    verifyLedger(after.ledger, migrations);
    assert.ok(JSON.stringify(before.ledger) === JSON.stringify(after.ledger.slice(0, 13))
      && JSON.stringify(before.invariants) === JSON.stringify(after.invariants), 'PHASE16_M14_INVARIANTS_CHANGED');
    assert.ok(after.metadata?.convalidated && after.metadata.definition.includes('DEMO-FAC-'),
      'PHASE16_M14_SUCCESSOR_CONSTRAINT_MISSING');
    if (!hosted) await isolatedFixtures(client, after.metadata);
    const evidence = { status:hosted?'HOSTED_PASS':'ISOLATED_PASS', inventorySha256:digest,
      ledger:14, historicalRowsPreserved:true, invariantsPreserved:true,
      fixtures:hosted?'ISOLATED_EVIDENCE_ACCEPTED':{ bookable:50, rejected:6, previewRejectedByBooking:true }};
    if (!hosted) writeFileSync(evidencePath, JSON.stringify(evidence) + '\n', { flag:'wx' });
    console.log(JSON.stringify(evidence));
  } finally {
    await client.end();
  }
}

main().catch(error => {
  const code = /^PHASE16_[A-Z0-9_]+$/.test(error.message) ? error.message : 'PHASE16_M14_BLOCKED';
  const sqlstate = /^[0-9A-Z]{5}$/.test(error.code ?? '') ? error.code : null;
  console.error(JSON.stringify({ status:'BLOCKED', code, sqlstate }));
  process.exitCode=1;
});
