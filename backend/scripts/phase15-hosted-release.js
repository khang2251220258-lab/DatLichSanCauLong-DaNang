import { createHash, X509Certificate } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, lstatSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { verifyClientTls } from './audit-production-database.js';
import { catalogSql, canonicalizePhase15Catalog, cleanupScope, phase15DataFingerprint } from './phase15-hosted-preflight.js';
import { phase14M2Proposal, reviewPhase14ReleaseCandidate, verifyPhase14Package } from './phase14-release-review.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const project = phase14M2Proposal.projectRef;
const host = `db.${project}.supabase.co`;
const vault = 'C:/path/to/local-backups/phase14-sancaulong';
const archive = join(vault, 'sancaulong-phase15-20261128-054033-05257ddcaf4b44f48cc6d05b430a164e.dump');
const migrationDir = 'E:/BOOKING_REHEARSAL/booking-phase14-f71ab79f71934082bd7d905475935911/prisma-rehearsal-BqISMU/migrations';
const caPath = join(repo, 'prod-ca-2021 (2).crt');
const approval = 'I_APPROVE_SANCAULONG_PHASE15_CLEANUP_493_MIGRATIONS_10_OWNERS_3';
const archivePin = 'b7ee5a9bcce5b787e70ff7358b70de97376d53d36d47b247628d5d535049f10e';
const reviewPin = '1805474c720acc6e7e7d65af878e6488913ff64e26c816b07839703ce472bfd8';
const pins = {
  'docs/plans/phase15-maintenance-restore-fingerprint.json': 'e5d11f79f063b84e98389879117699dd0ed9db84b3dce24577d1eeaa6a4d15f3',
  'docs/plans/phase13-cleanup.draft.json': '91489a66ff4a268c88ddf766a9199fded15b161e0b48ba40d051289b1f28dca1',
  'docs/plans/phase14-cleanup.commit.sql': '4108870699c4780334856a9d0dcfb5f583d81450c07f6e57ed88bf1de3fd3845',
  'docs/plans/phase14-owner-conversion.isolated.sql': 'b560b17a3b006bafc49bb955f05cd73d359870723f104dd11bef993824d54125',
  'backend/prisma/schema.prisma': '5772b706e78af8b5c25de864ba496f9ce0304f018c9c59bcc19d47687ec39669',
  'backend/scripts/phase15-hosted-preflight.js': 'a7f8e5b048985a162e499ca500767ddff15f433b053f6e56e3a1714ab2f8736f',
  'backend/scripts/phase14-release-review.js': 'cfbb5a9e63f326cd5a422a0867b935b4408630a79103ca7bbef7ee849ba33480',
  'backend/scripts/inspect-phase11b-successor.js': 'd4a43a60a70dc69f3ea7d7ebeecd11ecafce087b0f69bda09edac22e82058a2a',
  'backend/scripts/audit-production-database.js': '07f1e0cdf0bdc43d426d74f26c33f930363e1db2231448080c548b68646aac59',
  'prod-ca-2021 (2).crt': '700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7',
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const ledgerSql = `SELECT migration_name AS name,checksum,finished_at IS NOT NULL AS finished,
  rolled_back_at IS NOT NULL AS "rolledBack",encode(sha256(convert_to(to_jsonb(m)::text,'UTF8')),'hex') AS digest
  FROM public._prisma_migrations m ORDER BY migration_name`;
const identity = `current_database()='postgres' AND current_user='postgres' AND session_user=current_user
  AND inet_server_port()=5432 AND current_setting('server_version_num')='170006'
  AND coalesce((SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()),false)`;
let stage = 'arguments';

function pinned(path, pin) {
  const bytes = readFileSync(path);
  if (hash(bytes) !== pin) throw new Error('PHASE15_RELEASE_ARTIFACT_PIN_MISMATCH');
  return bytes;
}

export function releaseSql(cleanup, owner) {
  const body = sql => {
    if (!/^\s*(?:--[^\n]*\n)?BEGIN;[\s\S]*\bCOMMIT;\s*$/.test(sql)) throw new Error('PHASE15_RELEASE_SQL_BOUNDARY');
    return sql.replace(/^\s*(?:--[^\n]*\n)?BEGIN;/, '').replace(/\bCOMMIT;\s*$/, '');
  };
  const sourceGuard = /current_user <> 'phase14_local_a9cad0652819' OR current_database\(\) <> 'postgres'\s+OR replace\(current_setting\('data_directory'\), chr\(92\), '\/'\) <>\s+'E:\/BOOKING_REHEARSAL\/booking-phase14-f71ab79f71934082bd7d905475935911\/data'/;
  if (!sourceGuard.test(owner)) throw new Error('PHASE15_OWNER_SOURCE_GUARD_MISMATCH');
  return {
    cleanup: body(cleanup).replace('PIN_VERIFIED_BACKUP_HASH', archivePin)
      .replace('NOT_APPROVED', 'I_APPROVE_PHASE14_COMMIT_493')
      .replace('LEDGER_PATH_PENDING', 'LEDGER_PATH_APPROVED').replace('REHEARSAL_PENDING', 'REHEARSAL_VERIFIED'),
    owner: body(owner).replace(sourceGuard, `NOT (${identity})`),
  };
}

function identifiers(names) {
  return names.map(name => {
    if (!/^[a-z_][a-z_0-9]*$/.test(name)) throw new Error('PHASE15_RELEASE_IDENTIFIER_REJECTED');
    return `public."${name}"`;
  });
}

export function verifyDataFingerprint(expected, actual, emptied = []) {
  if (expected.length !== 47 || actual.length !== 47) throw new Error('PHASE15_RELEASE_DATA_INVENTORY_MISMATCH');
  const actualByKey = new Map(actual.map(row => [`${row.kind}:${row.name}`,row]));
  if (actualByKey.size !== 47) throw new Error('PHASE15_RELEASE_DATA_INVENTORY_MISMATCH');
  for (const row of expected) {
    const observed = actualByKey.get(`${row.kind}:${row.name}`);
    if (!observed || (row.kind === 'table' && emptied.includes(row.name)
      ? observed.count !== '0' || observed.digest !== hash('') : row.digest !== observed.digest)) {
      throw new Error('PHASE15_RELEASE_DATA_FINGERPRINT_MISMATCH');
    }
  }
}

async function transaction(client, work, readOnly = false) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ' + (readOnly ? ' READ ONLY' : ''));
  try {
    await client.query("SET LOCAL search_path=pg_catalog; SET LOCAL TimeZone='UTC'; SET LOCAL DateStyle='ISO, YMD'; SET LOCAL bytea_output='hex'; SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='30s'");
    const result = await work();
    await client.query(readOnly ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* journal still blocks retries after uncertain COMMIT */ }
    throw error;
  }
}

async function main() {
  const offline = process.argv[2] === '--offline';
  const password = process.env.PHASE15_RELEASE_PASSWORD;
  delete process.env.PHASE15_RELEASE_PASSWORD;
  if (!offline && (process.argv[2] !== approval || process.argv[3] !== 'CONTINUOUS_FREEZE_FROM_2026_11_28_054032Z' || !password)) {
    throw new Error('PHASE15_RELEASE_APPROVAL_AND_FREEZE_REQUIRED');
  }
  stage = 'verify-artifacts';
  const artifacts = Object.fromEntries(Object.entries(pins).map(([path, pin]) => [path, pinned(join(repo,path), pin)]));
  const reviewBytes = pinned(join(repo,'docs/plans/phase15-catalog-attestation.json'),reviewPin);
  const inventory = verifyPhase14Package(repo, migrationDir);
  const prismaRoot = join(repo,'backend/node_modules/prisma');
  if (JSON.parse(readFileSync(join(prismaRoot,'package.json'))).version !== '7.10.1') throw new Error('PHASE15_RELEASE_PRISMA_VERSION_MISMATCH');
  const schema = artifacts['backend/prisma/schema.prisma'];
  const tables = [...schema.toString().matchAll(/@@map\("([a-z_0-9]+)"\)/g)].map(match => match[1]).sort();
  if (tables.length !== 27 || new Set(tables).size !== 27) throw new Error('PHASE15_RELEASE_MODEL_INVENTORY_MISMATCH');
  const baseline = JSON.parse(artifacts['docs/plans/phase15-maintenance-restore-fingerprint.json']).dataFingerprint;
  const manifestBytes = artifacts['docs/plans/phase13-cleanup.draft.json'];
  const scope = cleanupScope(manifestBytes);
  const scopedTables = Object.keys(JSON.parse(manifestBytes).expectedCounts);
  const sql = releaseSql(artifacts['docs/plans/phase14-cleanup.commit.sql'].toString(),
    artifacts['docs/plans/phase14-owner-conversion.isolated.sql'].toString());
  if (offline) {
    console.log(JSON.stringify({ stage, status: 'OFFLINE_PASS', migrations: inventory.length, models: tables.length, scope: 493 }));
    return;
  }
  if (!lstatSync(vault).isDirectory() || lstatSync(vault).isSymbolicLink()
      || existsSync(join(vault,'phase15-sequence-select.pending.json'))) throw new Error('PHASE15_RELEASE_VAULT_OR_ACL_JOURNAL');
  pinned(archive, archivePin);
  const journalPath = join(vault, 'phase15-final-hosted-execution.jsonl');
  const journal = openSync(journalPath, 'wx');
  function record(status) {
    const entry = JSON.stringify({ project, stage, status, at: new Date().toISOString() });
    writeFileSync(journal, entry + '\n');
    fsyncSync(journal);
    console.log(entry);
  }
  const ca = artifacts['prod-ca-2021 (2).crt'].toString();
  const cert = new X509Certificate(ca);
  const client = new pg.Client({ host, port:5432,database:'postgres',user:'postgres',password,
    ssl:{ ca, rejectUnauthorized:true, servername:host }, connectionTimeoutMillis:10000, query_timeout:35000,
    options:'-c search_path=pg_catalog -c TimeZone=UTC', application_name:'phase15-approved-release' });
  client.on('error', () => {});
  const query = async (text, values) => (await client.query(text, values)).rows;
  try {
    if (Date.now() < Date.parse(cert.validFrom) || Date.now() > Date.parse(cert.validTo)) throw new Error('PHASE15_RELEASE_CA_EXPIRED');
    stage = 'connect-and-pin-target';
    await client.connect();
    verifyClientTls(client,host);
    const [session] = await query(`SELECT (${identity}) AS ok, pg_try_advisory_lock(150026,21) AS locked`);
    if (session?.ok !== true || session.locked !== true) throw new Error('PHASE15_RELEASE_TARGET_REJECTED');
    record('PASS');
    stage = 'prepare-prisma';
    const workspace = mkdtempSync(join(vault,'phase15-prisma-release-'));
    writeFileSync(join(workspace,'schema.prisma'),schema,{ flag:'wx' });
    writeFileSync(join(workspace,'prisma.config.mjs'),`export default {schema:"./schema.prisma",migrations:{path:${JSON.stringify(migrationDir)}},datasource:{url:process.env.PHASE15_PRISMA_RELEASE_URL}};\n`,{ flag:'wx' });
    const url = new URL(`postgresql://postgres@${host}:5432/postgres`);
    url.password = password;
    url.search = new URLSearchParams({ schema:'public', sslmode:'require', sslaccept:'strict', sslcert:caPath, connect_timeout:'12' });
    const processEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(?:systemroot|windir|path|temp|tmp|comspec|pathext|userprofile|localappdata|appdata|programfiles|programdata)$/i.test(key)));
    function prisma(args, input) {
      return spawnSync(process.execPath,[join(prismaRoot,'build/index.js'),...args,'--config',join(workspace,'prisma.config.mjs')], {
        cwd:workspace, env:{ ...processEnv, CHECKPOINT_DISABLE:'1', PRISMA_HIDE_UPDATE_MESSAGE:'1', PHASE15_PRISMA_RELEASE_URL:url.href },
        input, encoding:'utf8', timeout:180000, windowsHide:true,
      });
    }
    // The Prisma engine tests the same credential, CA and TLS policy before cleanup.
    const probe = prisma(['db','execute','--stdin'], `BEGIN READ ONLY; SELECT 1 / CASE WHEN (${identity}) THEN 1 ELSE 0 END; ROLLBACK;`);
    if (probe.status !== 0) throw new Error('PHASE15_RELEASE_PRISMA_CONNECTION_REJECTED');
    record('PASS');

    stage = 'attested-maintenance-snapshot';
    const attested = await transaction(client, async () => {
      const ledger = await query(ledgerSql);
      const canonicalCatalog = canonicalizePhase15Catalog(await query(catalogSql));
      reviewPhase14ReleaseCandidate(repo, { migrationDir, reviewBytes, reviewSha256:reviewPin, observation:{
        projectRef:project,host,database:'postgres',tlsVerifyFull:true,repeatableReadOnly:true,
        state:'before',ledger,canonicalCatalog,
      } });
      verifyDataFingerprint(baseline,await phase15DataFingerprint(query));
      return { ledger, canonicalCatalog };
    }, true);
    record('PASS');
    stage = 'cleanup';
    const historical = await transaction(client, async () => {
      const tableNames = baseline.filter(row => row.kind === 'table').map(row => row.name);
      // Lock before acquiring the repeatable-read snapshot used for DELETE.
      await client.query('LOCK TABLE ' + identifiers(tableNames).join(', ') + ' IN SHARE ROW EXCLUSIVE MODE');
      const ledger = await query(ledgerSql);
      if (!canonicalizePhase15Catalog(await query(catalogSql)).equals(attested.canonicalCatalog)
          || JSON.stringify(ledger) !== JSON.stringify(attested.ledger)) throw new Error('PHASE15_RELEASE_ATTESTATION_DRIFT');
      const full = await phase15DataFingerprint(query);
      verifyDataFingerprint(baseline,full);
      const [acl] = await query(`SELECT count(*)::int AS checked,
        count(*) FILTER (WHERE CASE WHEN c.relkind='S' THEN
          has_sequence_privilege('production_auditor',c.oid,'SELECT,USAGE,UPDATE')
          OR pg_has_role('production_auditor',pg_get_userbyid(c.relowner),'USAGE') ELSE false END)::int AS unexpected
        FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind='S'`);
      if (acl?.checked !== 21 || acl.unexpected !== 0) throw new Error('PHASE15_RELEASE_SEQUENCE_ACL_DRIFT');
      const differences = await query(scope.sql,scope.values);
      if (differences.length !== 18 || differences.some(row => row.extra !== 0 || row.missing !== 0)) throw new Error('PHASE15_RELEASE_SCOPE_DRIFT');
      const [graph] = await query(`WITH targets AS (
        SELECT c.oid FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname=ANY($1::text[])
      ) SELECT count(*)::int AS fks, count(*) FILTER(WHERE NOT convalidated)::int AS invalid,
        count(*) FILTER(WHERE confrelid IN (SELECT oid FROM targets) AND conrelid NOT IN (SELECT oid FROM targets))::int AS external
      FROM pg_catalog.pg_constraint WHERE contype='f' AND (conrelid IN (SELECT oid FROM targets) OR confrelid IN (SELECT oid FROM targets))`,[scopedTables]);
      if (graph?.fks !== 35 || graph.invalid !== 0 || graph.external !== 0) throw new Error('PHASE15_RELEASE_FK_DRIFT');
      record('VERIFIED_BEFORE_DELETE');
      await client.query(sql.cleanup);
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      verifyDataFingerprint(baseline,await phase15DataFingerprint(query),scopedTables);
      record('VERIFIED_BEFORE_COMMIT');
      return ledger;
    });
    record('COMMITTED');
    stage = 'prisma-migrate-deploy';
    verifyPhase14Package(repo, migrationDir);
    record('STARTED');
    const deploy = prisma(['migrate','deploy']);
    if (deploy.status !== 0) {
      const code = /\bP\d{4}\b/.exec((deploy.stdout ?? '')+(deploy.stderr ?? ''))?.[0];
      if (code) console.log(JSON.stringify({ stage, prismaCode:code }));
      throw new Error('PHASE15_RELEASE_PRISMA_DEPLOY_FAILED');
    }
    const ledger = await query(ledgerSql);
    if (ledger.length !== 13 || ledger.some((row, i) => row.name !== inventory[i].name || row.finished !== true || row.rolledBack !== false
      || (i < 3 ? JSON.stringify(row) !== JSON.stringify(historical[i]) : row.checksum !== inventory[i].sha256))) {
      throw new Error('PHASE15_RELEASE_LEDGER_POSTCHECK_FAILED');
    }
    const actualTables = (await query(`SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname='public'
      AND tablename<>'_prisma_migrations' ORDER BY tablename COLLATE "C"`)).map(row => row.tablename);
    const [checks] = await query(`SELECT NOT EXISTS(SELECT FROM public.court_slot_locks)
      AND EXISTS(SELECT FROM pg_catalog.pg_constraint WHERE conrelid='public.court_slot_locks'::regclass AND contype='p'
        AND pg_get_constraintdef(oid)='PRIMARY KEY (court_id, start_at)')
      AND EXISTS(SELECT FROM pg_catalog.pg_index WHERE indrelid='public.court_slot_locks'::regclass
        AND indisunique AND indisvalid AND indnkeyatts=1 AND indpred IS NULL
        AND pg_get_indexdef(indexrelid,1,true)='booking_slot_id') AS locks_valid,
      (SELECT count(*)::int FROM pg_catalog.pg_constraint WHERE convalidated AND conname IN
        ('booking_series_v3_variant_present_check','booking_series_cancel_actor_present_check','bookings_contract_check',
        'booking_series_contract_check','facilities_booking_terms_check','owner_profiles_provenance_check')) AS successor_checks,
      (SELECT count(*)::int FROM pg_catalog.pg_trigger WHERE NOT tgisinternal AND tgenabled<>'D' AND tgname IN
        ('bookings_guard_terms_snapshot','booking_series_guard_terms_snapshot','owner_profiles_verify_provisioner')) AS successor_triggers`);
    if (JSON.stringify(actualTables) !== JSON.stringify(tables) || checks?.locks_valid !== true
        || checks.successor_checks !== 6 || checks.successor_triggers !== 3) {
      throw new Error('PHASE15_RELEASE_SCHEMA_POSTCHECK_FAILED');
    }
    record('PASS');

    stage = 'owner-conversion';
    await transaction(client, async () => {
      await client.query(sql.owner);
      record('VERIFIED_BEFORE_COMMIT');
    });
    const [state] = await query(`SELECT count(*) FILTER(WHERE role='OWNER' AND id IN (298,299,639))::int AS owners,
      count(*) FILTER(WHERE role='ADMIN' AND status='ACTIVE' AND id IN (297,1074))::int AS admins,
      NOT EXISTS(SELECT FROM public.auth_sessions WHERE user_id IN (298,299,639) AND revoked_at IS NULL) AS sessions_revoked
      FROM public.users`);
    if (state?.owners !== 3 || state.admins !== 2 || state.sessions_revoked !== true) throw new Error('PHASE15_RELEASE_OWNER_POSTCHECK_FAILED');
    record('PASS');
    stage = 'runtime-verification-required';
    record('KEEP_WRITERS_PAUSED_AND_FEATURE_GATES_OFF');
  } catch (error) {
    record('STOPPED_DO_NOT_RETRY');
    throw error;
  } finally {
    try { await client.end(); } finally { closeSync(journal); }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    const code = /^PHASE1[45]_[A-Z_]+$/.test(error?.message ?? '') ? error.message : 'PHASE15_RELEASE_FAILED';
    const sqlstate = /^[A-Z0-9]{5}$/.test(error?.code ?? '') ? error.code : null;
    console.log(JSON.stringify({ stage, status:'BLOCKED', code, sqlstate }));
    process.exitCode = 1;
  });
}
