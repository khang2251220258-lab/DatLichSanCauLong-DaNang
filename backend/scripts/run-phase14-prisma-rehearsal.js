import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectPhase11bSuccessor } from './inspect-phase11b-successor.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const root = 'E:/BOOKING_REHEARSAL/booking-phase14-f71ab79f71934082bd7d905475935911';
const data = join(root, 'data');
const bin = 'C:/Program Files/PostgreSQL/17/bin';
const role = 'phase14_local_a9cad0652819';
const port = '55434';
const prisma = resolve(repo, 'backend/node_modules/prisma/build/index.js');
const version = JSON.parse(readFileSync(resolve(repo, 'backend/node_modules/prisma/package.json'))).version;
const m2 = '0974f5b169a465c8aaeff71eaade9aa196feb2079fbb834265333bddb21e0425';
const allowedEnv = new Set(['systemroot', 'windir', 'path', 'temp', 'tmp', 'comspec', 'pathext', 'userprofile', 'localappdata', 'appdata', 'programfiles', 'programdata']);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowedEnv.has(key.toLowerCase())));
const digest = (text) => createHash('sha256').update(text).digest('hex');
const inventory = inspectPhase11bSuccessor(repo);
const integration = process.argv[2] === 'integration';
const dataset = process.argv[2] === 'dataset';
const m14 = process.argv[2] === 'm14';
if (m14 && (!process.argv[3] || existsSync(process.argv[3]))) throw new Error('PHASE16_M14_NEW_EVIDENCE_PATH_REQUIRED');
const names = inventory.baseline.concat(inventory.stages).map(({ path }, i) =>
  basename(path) === 'migration.sql' ? basename(dirname(path)) : `20261125${String(i).padStart(6, '0')}_${basename(path, '.candidate.sql').replaceAll('-', '_')}`,
);

function native(tool, args, options = {}) {
  return spawnSync(join(bin, `${tool}.exe`), args, { encoding: 'utf8', env, windowsHide: true, timeout: 30000, ...options });
}

function single(sql) {
  const result = native('postgres', ['--single', '-D', data, 'postgres'], { input: sql + '\n' });
  const output = result.stdout + result.stderr;
  if (result.status !== 0 || /\b(?:ERROR|FATAL|PANIC):/.test(output)) throw new Error('PHASE14_SINGLE_USER_FAILED');
  return output;
}

const ledgerSql = "SELECT migration_name,checksum,finished_at IS NOT NULL,rolled_back_at IS NULL,md5(to_jsonb(m)::text) FROM public._prisma_migrations m ORDER BY migration_name";
const marker = "SELECT 'PH14_TARGET_OK' WHERE current_database()='postgres' AND current_user='phase14_local_a9cad0652819' AND current_setting('server_version_num')='170011' AND replace(current_setting('data_directory'),chr(92),'/')='E:/BOOKING_REHEARSAL/booking-phase14-f71ab79f71934082bd7d905475935911/data'";
const facilityScope = dataset || m14
  ? "NOT EXISTS(SELECT FROM public.facilities WHERE status <> 'DRAFT' OR booking_eligibility <> 'PREVIEW_ONLY' OR external_key IS NULL OR external_key !~ '^DEMO-FAC-[0-9]{3}$')"
  : 'NOT EXISTS(SELECT FROM public.facilities)';
const clean = `SELECT 'PH14_CLEAN_OK' WHERE ${facilityScope} AND NOT EXISTS(SELECT FROM public.bookings) AND NOT EXISTS(SELECT FROM public.court_slot_locks) AND (SELECT count(*) FROM public.users WHERE id IN (297,1074) AND role='ADMIN' AND status='ACTIVE')=2`;
const localTable = (sql) => single(`BEGIN READ ONLY; ${sql}; ROLLBACK;`);
const baselineSql = `SELECT 'PH14_LEDGER:'||concat_ws('|',name,checksum,finished,active,row_hash) FROM (${ledgerSql}) l(name,checksum,finished,active,row_hash)`;

if (version !== '7.10.1' || lstatSync(root).isSymbolicLink() || lstatSync(data).isSymbolicLink()
  || readFileSync(join(data, 'PG_VERSION'), 'utf8').trim() !== '17' || existsSync(join(data, 'postmaster.pid'))) {
  throw new Error('PHASE14_PREREQUISITE_INVALID');
}
const listener = spawnSync('powershell.exe', ['-NoProfile', '-Command', `if (Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue) { exit 1 }; exit 0`], { env, timeout: 10000 });
if (listener.status !== 0) throw new Error('PHASE14_PORT_NOT_FREE');
if (!localTable(`${marker}; ${clean}`).includes('= "PH14_CLEAN_OK"') || !localTable(marker).includes('= "PH14_TARGET_OK"')) {
  throw new Error('PHASE14_TARGET_NOT_VERIFIED');
}
const before = [...localTable(baselineSql).matchAll(/= "PH14_LEDGER:([^"]+)"/g)].map((match) => match[1]);
const expectedRows = integration || dataset || m14 ? [...inventory.baseline, ...inventory.stages] : inventory.baseline;
if (before.length !== expectedRows.length || before.some((entry, i) => !entry.startsWith(`${names[i]}|${i === 1 ? m2 : expectedRows[i].sha256}|t|t|`))) {
  throw new Error('PHASE14_BASELINE_LEDGER_MISMATCH');
}

function preparePackage() {
const workspace = mkdtempSync(join(root, 'prisma-rehearsal-'));
const migrationRoot = join(workspace, 'migrations');
mkdirSync(migrationRoot);
copyFileSync(resolve(repo, 'backend/prisma/migrations/migration_lock.toml'), join(migrationRoot, 'migration_lock.toml'));
inventory.baseline.concat(inventory.stages).forEach(({ path, sha256 }, i) => {
  const bytes = readFileSync(resolve(repo, path));
  if (digest(bytes) !== sha256) throw new Error('PHASE14_PACKAGE_CHECKSUM_MISMATCH');
  const dir = join(migrationRoot, names[i]);
  mkdirSync(dir);
  writeFileSync(join(dir, 'migration.sql'), bytes);
});
writeFileSync(join(workspace, 'inventory.json'), JSON.stringify({ approvedForHosted: false, prismaVersion: version, names, ...inventory }, null, 2));
const schema = readFileSync(resolve(repo, 'backend/prisma/schema.prisma'), 'utf8')
  .replace('provider        = "prisma-client-js"', 'provider        = "prisma-client-js"\n  output          = "./generated"');
if (!schema.includes('output          = "./generated"')) throw new Error('PHASE14_GENERATOR_NOT_ISOLATED');
writeFileSync(join(workspace, 'schema.prisma'), schema);
writeFileSync(join(workspace, 'prisma.config.mjs'), 'export default { schema: "./schema.prisma", migrations: { path: "./migrations" }, datasource: { url: process.env.PHASE14_PRISMA_URL } };\n');
const clientParent = join(workspace, 'node_modules', '@prisma');
mkdirSync(clientParent, { recursive: true });
cpSync(resolve(repo, 'backend/node_modules/@prisma/client'), join(clientParent, 'client'), { recursive: true });
return { workspace, schema };
}

const password = randomBytes(32).toString('hex');
single(`SET log_statement='none'; SET log_min_error_statement='panic'; ALTER ROLE "${role}" PASSWORD '${password}';`);
let started = false;
try {
  const result = native('pg_ctl', ['start', '-D', data, '-l', join(root, 'postgres.log'), '-w', '-t', '20', '-o', `-h 127.0.0.1 -p ${port}`], { stdio: 'ignore' });
  started = result.status === 0;
  if (!started) throw new Error('PHASE14_START_FAILED');
  const connection = ['-X', '-wv', 'ON_ERROR_STOP=1', '-At', '-h', '127.0.0.1', '-p', port, '-U', role, '-d', 'postgres'];
  function query(sql) {
    const result = native('psql', [...connection, '-c', sql], { env: { ...env, PGPASSWORD: password, PGCONNECT_TIMEOUT: '5' } });
    if (result.status !== 0) throw new Error('PHASE14_LOCAL_QUERY_FAILED');
    return result.stdout.trim();
  }
  if (query(`${marker} AND host(inet_server_addr())='127.0.0.1' AND inet_server_port()=${port}`) !== 'PH14_TARGET_OK') {
    throw new Error('PHASE14_NETWORK_IDENTITY_FAILED');
  }
  if (m14) {
    const run = spawnSync(process.execPath, [resolve(repo, 'backend/scripts/phase16-m14.js'), '--isolated', resolve(process.argv[3])], {
      cwd: resolve(repo, 'backend'), env: { ...env, PHASE16_MIGRATION_PASSWORD: password },
      timeout: 150000, encoding: 'utf8', windowsHide: true,
    });
    for (const line of (run.stdout ?? '').split(/\r?\n/)) {
      if (line.startsWith('{"status":"ISOLATED_PASS"')) console.log(line);
    }
    for (const line of (run.stderr ?? '').split(/\r?\n/)) {
      if (line.startsWith('{"status":"BLOCKED"')) console.error(line);
    }
    if (run.status !== 0) {
      console.error('PHASE16_ISOLATED_M14_BLOCKED');
      process.exitCode = 1;
    }
  } else if (dataset) {
    const run = spawnSync(process.execPath, [resolve(repo, 'backend/scripts/phase14-dataset-rehearsal.js')], {
      cwd: resolve(repo, 'backend'), env: { ...env, PHASE14_APP_PASSWORD: password, PHASE14_DATASET_APPROVAL: 'I_APPROVE_PHASE14_ISOLATED_DATASET' },
      timeout: 150000, encoding: 'utf8', windowsHide: true,
    });
    for (const line of (run.stdout ?? '').split(/\r?\n/)) {
      if (line.startsWith('{"stage":"phase14-dataset"')) console.log(line);
    }
    const ledgerAfter = query(ledgerSql).split(/\r?\n/);
    const ledgerPreserved = ledgerAfter.length === before.length && ledgerAfter.every((row, i) => row === before[i]);
    console.log(JSON.stringify({ stage: 'phase14-dataset-runner', exit: run.status, ledgerPreserved }));
    if (run.status !== 0 || !ledgerPreserved) process.exitCode = 1;
  } else if (integration) {
    const clientRuntime = join(root, 'prisma-rehearsal-BqISMU', 'node_modules', '@prisma', 'client-runtime-utils');
    if (!existsSync(clientRuntime)) {
      cpSync(resolve(repo, 'backend/node_modules/@prisma/client-runtime-utils'), clientRuntime, { recursive: true });
    }
    const checksumSql = `SELECT 'SELECT md5(concat_ws('||quote_literal('')||','||
      string_agg(format($f$(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text),'')) FROM %I.%I t)$f$,
      schemaname,tablename),',' ORDER BY tablename)||'));' FROM pg_tables WHERE schemaname='public'`;
    const checkpointSql = query(checksumSql);
    const stateBefore = query(checkpointSql);
    const run = spawnSync(process.execPath, ['--test', '--test-reporter', './test/phase11b-app-reporter.js', resolve(repo, 'backend/test/phase11b-app.integration.js')], {
      cwd: resolve(repo, 'backend'), env: { ...env, PHASE14_APP_PASSWORD: password, PHASE14_APP_APPROVAL: 'I_APPROVE_PHASE14_ISOLATED_APPLICATION_FIXTURES' },
      timeout: 180000, encoding: 'utf8', windowsHide: true,
    });
    const ledgerAfter = query(ledgerSql).split(/\r?\n/);
    const cleanAfter = stateBefore === query(checkpointSql) && ledgerAfter.length === before.length
      && ledgerAfter.every((row, i) => row === before[i]);
    const output = (run.stdout ?? '') + (run.stderr ?? '');
    const report = (run.stdout ?? '').trim();
    if (report.startsWith('{"kind":"PHASE11B_APP_TESTS"')) {
      const evidence = JSON.parse(report);
      console.log(JSON.stringify(evidence));
    }
    for (const line of output.split(/\r?\n/)) {
      if (/^[✖✔] |^ℹ (tests|pass|fail|skipped) \d+$/.test(line)) console.log(line);
    }
    const safeCodes = [...new Set(output.match(/\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|ECONNREFUSED|PHASE14_[A-Z_]+|P\d{4})\b/g) ?? [])];
    console.log(JSON.stringify({ stage: 'phase14-application-integration', exit: run.status, cleanAfter, safeCodes }));
    if (run.status !== 0 || !cleanAfter) process.exitCode = 1;
  } else {
  const { workspace, schema } = preparePackage();
  console.log(JSON.stringify({ stage: 'prisma-package', workspace, version, migrations: names.length }));
  const prismaEnv = {
    ...env, NO_COLOR: '1', CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1', PRISMA_GENERATE_SKIP_AUTOINSTALL: '1',
    PHASE14_PRISMA_URL: `postgresql://${role}:${password}@127.0.0.1:${port}/postgres?schema=public&sslmode=disable`,
  };
  function cli(args) {
    return spawnSync(process.execPath, [prisma, ...args, '--config', join(workspace, 'prisma.config.mjs')], {
      cwd: workspace, env: prismaEnv, windowsHide: true, timeout: 60000, encoding: 'utf8',
    });
  }
  const resultDeploy = cli(['migrate', 'deploy']);
  const deployOutput = resultDeploy.stdout + resultDeploy.stderr;
  const rows = query(ledgerSql).split(/\r?\n/);
  const historyPreserved = before.every((entry, i) => rows[i] === entry);
  const applied = inventory.stages.filter(({ sha256 }, i) => rows.some((row) => row.startsWith(`${names[i + 3]}|${sha256}|t|t|`))).length;
  console.log(JSON.stringify({
    stage: 'prisma-deploy', exit: resultDeploy.status, timedOut: resultDeploy.error?.code === 'ETIMEDOUT',
    modifiedMigrationWarning: /modified since|modified migration/i.test(deployOutput),
    safeCodes: [...new Set(deployOutput.match(/\bP\d{4}\b/g) ?? [])],
    ownerProvenanceGuard: deployOutput.includes('Existing OwnerProfile approval provenance requires review'),
    historicalRowsPreserved: historyPreserved, trackedSuccessors: applied, ledgerRows: rows.length,
  }));
  if (resultDeploy.status !== 0 || !historyPreserved || applied !== 10 || rows.length !== 13) process.exitCode = 1;
  else {
    const tables = Number(query("SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename<>'_prisma_migrations'"));
    const validate = cli(['validate']);
    const generate = cli(['generate']);
    console.log(JSON.stringify({ stage: 'prisma-schema', applicationTables: tables, models: [...schema.matchAll(/^model /gm)].length,
      validateExit: validate.status, generateExit: generate.status }));
    if (tables !== 27 || validate.status !== 0 || generate.status !== 0) process.exitCode = 1;
  }
  }
} finally {
  if (started && native('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w', '-t', '20'], { stdio: 'ignore' }).status !== 0) {
    throw new Error('PHASE14_STOP_FAILED');
  }
}
