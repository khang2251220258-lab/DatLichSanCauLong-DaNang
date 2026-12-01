
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { validateBackupEvidence } from './staging-backup-restore-safety.js';
import { assertIdentity, assertPortableArchiveSchema, databaseName, identitySql, role, sha256, verifyCluster, verifyManifest, verifyPayload } from './phase11b-local-safety.js';
import { inspectPhase11bSuccessor } from './inspect-phase11b-successor.js';
import { compareRestoreDiagnostics, digest, readRestoreDiagnostics } from './phase11b-restore-diagnostics.js';
import { CONSTRAINT_METADATA_PIN, readConstraintDiagnostics, readSelectedConstraintRows, resolveConstraintTargets } from './phase11b-constraint-diagnostics.js';
import { projectVerifiedM3Catalog } from './phase11b-m3-portable-equivalence.js';
import { executionFailure } from './phase11b-execution-diagnostics.js';
import { M3_CHECKPOINT, ORIGINAL_M3_LEDGER, REFERENCE_LOCALE,
  assertApprovedCheckpointBasis, assertCheckpointEnvironment, assertIndependentReference } from './phase11b-checkpoints.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pgBin = 'C:\\Program Files\\PostgreSQL\\17\\bin';
const baselineQuery = "SELECT migration_name,checksum,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY started_at,migration_name";
const tableQuery = "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name";
// Shared by the read-only preflight and the same-session gate before DROP RESTRICT.
const replaceablePublic = `EXISTS (
  SELECT 1 FROM pg_catalog.pg_namespace n
  JOIN pg_catalog.pg_database d ON d.datname=current_database()
  WHERE n.nspname='public' AND n.nspowner='pg_database_owner'::regrole
    AND d.datdba=current_user::regrole
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.relnamespace=n.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.pronamespace=n.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_type t WHERE t.typnamespace=n.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend dep
      WHERE (dep.refclassid='pg_catalog.pg_namespace'::regclass AND dep.refobjid=n.oid)
         OR (dep.classid='pg_catalog.pg_namespace'::regclass AND dep.objid=n.oid))
)`;
const targetEmptyQuery = `SELECT (${replaceablePublic}) AS empty`;

export const restoreGateSql = String.raw`
  SELECT 1 / CASE WHEN inet_server_addr() = '127.0.0.1'::inet
    AND inet_server_port() = 55432 AND current_database() = 'phase11b_rehearsal'
    AND current_user = 'phase11b_local' AND session_user = 'phase11b_local'
    AND current_setting('server_version_num') = '170011'
    AND current_setting('listen_addresses') = '127.0.0.1'
    AND lower(replace(current_setting('data_directory'), chr(92), '/')) = lower(replace(:'expected_data', chr(92), '/'))
    AND ${replaceablePublic}
    THEN 1 ELSE 0 END AS verified_target;
  DROP SCHEMA public RESTRICT;
`;
const catalogQuery = `
SELECT kind,name,definition FROM (
      SELECT 'column' kind,table_name||'.'||column_name name,
        data_type||'|'||udt_name||'|'||is_nullable||'|'||coalesce(character_maximum_length::text,'')
        ||'|'||coalesce(numeric_precision::text,'')||'|'||coalesce(numeric_scale::text,'')
        ||'|'||coalesce(datetime_precision::text,'')||'|'||coalesce(column_default,'') definition
      FROM information_schema.columns WHERE table_schema='public'
      UNION ALL SELECT 'constraint',conname,c.contype::text||'|'||pg_get_constraintdef(c.oid,true)
      FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public'
      UNION ALL SELECT 'index',indexname,indexdef FROM pg_indexes WHERE schemaname='public'
      UNION ALL SELECT 'routine',p.proname,pg_get_functiondef(p.oid)
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
      UNION ALL SELECT 'trigger',tgname,pg_get_triggerdef(t.oid,true)
      FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND NOT t.tgisinternal
      UNION ALL SELECT 'sequence',sequence_name,
        data_type||'|'||start_value||'|'||minimum_value||'|'||maximum_value||'|'||increment
      FROM information_schema.sequences WHERE sequence_schema='public'
    ) x ORDER BY kind,name
`;
const conflictQuery = `SELECT
  (count(*) FILTER (WHERE booking_flow_version=3 AND booking_flow_variant IS NULL))::text AS missing_v3_variant,
  (count(*) FILTER (WHERE status='CANCELLED' AND cancelled_by IS NULL))::text AS missing_cancel_actor
  FROM public.booking_series`;
const roleConflictQuery = "SELECT 1 FROM public.users u JOIN public.owner_profiles p ON p.user_id=u.id WHERE u.role='CUSTOMER' AND EXISTS(SELECT 1 FROM public.bookings b WHERE b.customer_id=u.id) LIMIT 1";

const required = (env, name) => {
  if (!env[name]) throw new Error('PHASE11B_CONFIGURATION_REQUIRED: ' + name);
  return env[name];
};
const identifier = value => '"' + value.replaceAll('"', '""') + '"';

export function comparePortable(source, restored, baseline) {
  for (const field of ['migrations','tables','catalog','row_counts']) {
    if (source?.[field] == null || restored?.[field] == null || digest(source[field]) !== digest(restored[field]))
      throw new Error('PHASE11B_RESTORE_MISMATCH: ' + field);
  }
  assertBaseline(restored.migrations, baseline);
}

function assertBaseline(rows, baseline) {
  if (rows.length !== baseline.length || rows.some((row,index) =>
    row.migration_name !== baseline[index].path.split('/').at(-2) || row.checksum !== baseline[index].sha256
    || !row.finished_at || row.rolled_back_at)) throw new Error('PHASE11B_BASELINE_LEDGER_MISMATCH');
}

async function snapshot(client,trace) {
  if (trace) trace.phase='snapshot_ledger';
  const migrations = (await client.query(baselineQuery)).rows;
  if (trace) trace.phase='snapshot_tables';
  const tables = (await client.query(tableQuery)).rows.map(row => row.table_name);
  if (trace) trace.phase='snapshot_catalog';
  const catalog = (await client.query(catalogQuery)).rows;
  if (trace) trace.phase='snapshot_row_counts';
  const row_counts = {};
  for (const table of tables.filter(table => table !== '_prisma_migrations')) {
    row_counts[table] = (await client.query('SELECT count(*)::text AS count FROM public.' + identifier(table))).rows[0].count;
  }
  return { migrations, tables, catalog, row_counts };
}

export async function runCleanCheckpoint({client,assertTarget,expected,trace,readSnapshot=snapshot,
  checkEnvironment=assertCheckpointEnvironment}) {
  let began=false;
  let failure;
  let report;
  try {
    trace.phase='connect';
    await client.connect();
    trace.phase='identity';
    await assertTarget(client);
    trace.phase='begin_read_only';
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    began=true;
    trace.phase='advisory_lock';
    await client.query("SELECT pg_advisory_xact_lock(hashtext('phase11b-local-rehearsal'))");
    trace.phase='snapshot_identity';
    await assertTarget(client);
    await checkEnvironment(client,trace);
    const current=await readSnapshot(client,trace);
    trace.phase='compare_checkpoint';
    const checkpoint=digest(current);
    if (checkpoint!==expected) throw new Error('PHASE11B_APP_CLEAN_CHECKPOINT_MISMATCH');
    report={stage:'check-app-clean',status:'PASS',checkpoint,rollback:'PASS'};
  } catch(error) {
    failure=error;
  } finally {
    if (began) {
      try { await client.query('ROLLBACK');trace.rollback='PASS'; }
      catch(error) {
        trace.rollback='FAIL';
        if (!failure) {trace.phase='rollback';failure=error;}
      }
    }
    try { await client.end(); }
    catch(error) { if (!failure) {trace.phase='close';failure=error;} }
  }
  if (failure) throw failure;
  return report;
}

function unwrap(sql) {
  const begin = /^\s*(?:(?:--[^\n]*\n)\s*)*BEGIN;\s*/i;
  if (begin.test(sql)) {
    if (!/COMMIT;\s*$/i.test(sql)) throw new Error('PHASE11B_SQL_TRANSACTION_MISMATCH');
    return sql.replace(begin, '').replace(/COMMIT;\s*$/i, '');
  }
  return sql;
}

async function checkM9Conflicts(client) {
  const {rows}=await client.query(conflictQuery);
  const counts=rows[0];
  if (rows.length!==1||counts?.missing_v3_variant!=='0'||counts.missing_cancel_actor!=='0')
    throw new Error('PHASE11B_M9_CONFLICT');
  return counts;
}

export async function checkSeriesWithRollback(client,index,checkpoint,readSnapshot=snapshot) {
  const seed=readFileSync(resolve(root,'docs/plans/phase11b-series-check-fixtures.sql'));
  const checks=readFileSync(resolve(root,'docs/plans/migration9-series-hardening.rehearsal.sql'));
  if (sha256(seed)!=='781f32f03f1f8d4e2002bbd0fda2b4d7544c611c2206156b3e6f1589599a6c5c'
    || sha256(checks)!=='181eff9db191cc4ea23c7be7d692028ff46c4f3441654fa6a5fb10c2a01278e4')
    throw new Error('PHASE11B_FIXTURE_CHECKSUM_MISMATCH');
  await client.query('SAVEPOINT phase11b_series_fixture');
  try {
    await client.query("SELECT set_config('phase11b.fixture_checkpoint',$1,true)",[String(index)]);
    try { await client.query(seed.toString('utf8')); }
    catch(cause) { throw new Error('PHASE11B_REFERENCE_FIXTURE_SETUP_FAILED',{cause}); }
    try { await client.query(checks.toString('utf8').replace(/^\s*(?:--[^\n]*\n\s*)*BEGIN;\s*/i,'').replace(/ROLLBACK;\s*$/i,'')); }
    catch(cause) { throw new Error('PHASE11B_REFERENCE_FIXTURE_CHECK_FAILED',{cause}); }
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT phase11b_series_fixture');
    await client.query('RELEASE SAVEPOINT phase11b_series_fixture');
  }
  if (digest(await readSnapshot(client))!==checkpoint) throw new Error('PHASE11B_FIXTURE_ROLLBACK_MISMATCH');
}

export function referenceFailure(error) {
  const label=error?.message?.split(':',1)[0];
  const category=typeof label==='string'&&/^PHASE11B_[A-Z_]+$/u.test(label)?label:'PHASE11B_EXECUTION_BLOCKED';
  const code=error?.cause?.code??error?.code;
  const sqlstate=typeof code==='string'&&/^(?:0[08A]|2[235]|4[02]|5[3578]|XX)[A-Z0-9]{3}$/u.test(code)?code:null;
  return {stage:'reference',status:'FAIL',category,sqlstate};
}

export function describeRestoreToolFailure(tool, stage, result) {
  const code=result.stderr?.match(/^(?:psql:[^\r\n]*?:\d+:\s*)?(?:ERROR|FATAL|PANIC):[ \t]+([0-9A-Z]{5})(?=\s|$)/mu)?.[1] ?? 'UNAVAILABLE';
  const exit=Number.isInteger(result.status)?result.status:'UNAVAILABLE';
  return 'PHASE11B_NATIVE_TOOL_FAILED: '+tool+' stage='+stage+' exit='+exit+' sqlstate='+code;
}

function invoke(tool, stage, args, env) {
  const result = spawnSync(join(pgBin, tool + '.exe'), args,
    { env, windowsHide:true, encoding:'utf8', stdio:['ignore','ignore','pipe'], maxBuffer:128*1024 });
  if (result.error || result.status !== 0) throw new Error(describeRestoreToolFailure(tool,stage,result));
}

export function restorePsqlArguments(data, gate, sql) {
  return ['-X','--no-password','--single-transaction','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate',
    '-v','expected_data='+data,'-h','127.0.0.1','-p','55432','-U',role,'-d',databaseName,'-f',gate,'-f',sql];
}

export async function runPhase11b(stage, env = process.env, trace={phase:'configuration',rollback:'NOT_STARTED'}) {
  if (!['create','restore','check-restore-target','diagnose-restore','diagnose-constraints','verify','reference','migrate','check-series','check-app-clean'].includes(stage))
    throw new Error('PHASE11B_STAGE_INVALID');
  const index = ['reference','migrate'].includes(stage) ? required(env,'PHASE11B_STAGE_INDEX') : null;
  if (index !== null && !/^(?:[0-9])$/.test(index)) throw new Error('PHASE11B_STAGE_INDEX_INVALID');
  const approval = 'I_APPROVE_PHASE11B_' + stage.toUpperCase().replaceAll('-', '_') + (index === null ? '' : '_' + index);
  if (env.PHASE11B_APPROVAL !== approval) throw new Error('PHASE11B_STAGE_APPROVAL_REQUIRED');
  const runId = required(env,'PHASE11B_RUN_ID');
  let referenceBefore;
  if (stage==='reference') {
    assertIndependentReference(runId);
    referenceBefore=required(env,'PHASE11B_REFERENCE_BEFORE');
    if (!/^[a-f0-9]{64}$/u.test(referenceBefore) || (index==='0'&&referenceBefore!==M3_CHECKPOINT))
      throw new Error('PHASE11B_REFERENCE_BEFORE_INVALID');
    if (['6','9'].includes(index) && env.PHASE11B_REFERENCE_FIXTURE_APPROVAL!=='I_APPROVE_PHASE11B_REFERENCE_FIXTURE_'+index)
      throw new Error('PHASE11B_STAGE_APPROVAL_REQUIRED');
  }
  const cluster = required(env,'PHASE11B_CLUSTER_ROOT');
  trace.phase='cluster_guard';
  const data = verifyCluster(cluster, runId);
  trace.phase='configuration';
  if (env.PHASE11B_ENCRYPTED_STORAGE_VERIFIED !== 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE')
    throw new Error('PHASE11B_ENCRYPTED_STORAGE_REQUIRED');
  const password = required(env,'PHASE11B_LOCAL_PASSWORD');
  const database = stage === 'create' ? 'postgres' : databaseName;
  trace.phase='inventory';
  const inventory = inspectPhase11bSuccessor(root);
  trace.phase='manifest';
  const manifest = ['migrate','check-series','check-app-clean'].includes(stage)
    ? verifyManifest(readFileSync(required(env,'PHASE11B_MANIFEST')),required(env,'PHASE11B_MANIFEST_SHA256'),inventory,runId)
    : null;
  trace.phase='backup_payload';
  const payload = stage === 'create' ? null : verifyPayload(required(env,'PHASE11B_BUNDLE_DIRECTORY'),
    required(env,'PHASE11B_EVIDENCE_SHA256'), required(env,'PHASE11B_METADATA_SHA256'));
  const verifyPinnedM3 = (['verify','restore'].includes(stage)||index==='0') && payload?.metadataSha256===CONSTRAINT_METADATA_PIN;
  if (payload) validateBackupEvidence(payload.evidence);
  if (stage==='reference' && payload.metadataSha256!==CONSTRAINT_METADATA_PIN)
    throw new Error('PHASE11B_CONSTRAINT_SOURCE_SCOPE_MISMATCH');
  trace.phase='manifest_basis';
  if (manifest) assertApprovedCheckpointBasis(manifest,runId,payload.metadataSha256,inventory,
    readFileSync(required(env,'PHASE11B_REFERENCE_EVIDENCE')));
  if (stage==='restore' || stage==='check-restore-target') assertPortableArchiveSchema(payload.toc);
  if ((verifyPinnedM3||['diagnose-restore','diagnose-constraints'].includes(stage)) && ['schema','security','extensions','counts'].some(key=>
    payload.metadata.hashes?.[key]!==payload.evidence.snapshot_hashes[key]))
    throw new Error('PHASE11B_RESTORE_METADATA_EVIDENCE_MISMATCH');
  let selectedConstraints;
  if (stage==='diagnose-constraints') {
    if (payload.metadataSha256!==CONSTRAINT_METADATA_PIN)
      throw new Error('PHASE11B_CONSTRAINT_SOURCE_SCOPE_MISMATCH');
    selectedConstraints=resolveConstraintTargets(payload.metadata);
  }
  if (verifyPinnedM3) selectedConstraints=resolveConstraintTargets(payload.metadata);
  const client = new pg.Client({ host:'127.0.0.1', port:55432, database, user:role,
    password, ssl:false, connectionTimeoutMillis:5000, options:'-c lock_timeout=2000 -c statement_timeout=120000' });
  if (stage==='check-app-clean') return runCleanCheckpoint({client,expected:manifest.stages.at(-1).after,trace,
    assertTarget:async connection=>assertIdentity((await connection.query(identitySql)).rows[0],verifyCluster(cluster,runId),database)});
  await client.connect();
  try {
    assertIdentity((await client.query(identitySql)).rows[0], data, database);
    if (stage==='diagnose-constraints') {
      const report=await readConstraintDiagnostics(client,selectedConstraints,
        async connection=>assertIdentity((await connection.query(identitySql)).rows[0],verifyCluster(cluster,runId),database));
      return {stage,...report};
    }
    if (stage==='diagnose-restore') {
      const current=await readRestoreDiagnostics(client,{tables:tableQuery,ledger:baselineQuery,catalog:catalogQuery},
        async connection=>assertIdentity((await connection.query(identitySql)).rows[0],verifyCluster(cluster,runId),database));
      const source=payload.metadata.components;
      const differences=compareRestoreDiagnostics(source,current);
      let strict='PASS';
      try { comparePortable(source,current,inventory.baseline); }
      catch(error) {
        if (!/^PHASE11B_(?:RESTORE_MISMATCH: (?:migrations|tables|catalog|row_counts)|BASELINE_LEDGER_MISMATCH)$/u.test(error.message)) throw error;
        strict=error.message;
      }
      return {stage,status:current.issues.length?'INCOMPLETE':strict==='PASS'?'PASS':'MISMATCH',
        strict_verification:strict,issues:current.issues,differences,
        context:{source_server_version:/^\d+\.\d+$/u.test(payload.metadata.identity?.server_version??'')
          ?payload.metadata.identity.server_version:null,source_locale_captured:false,target:current.context}};
    }
    if (stage === 'create') {
      assertIdentity((await client.query(identitySql)).rows[0], verifyCluster(cluster,runId), database);
      if ((await client.query("SELECT 1 FROM pg_database WHERE datname='phase11b_rehearsal'")).rowCount)
        throw new Error('PHASE11B_DATABASE_EXISTS');
      await client.query('CREATE DATABASE phase11b_rehearsal TEMPLATE template0');
      return {stage, status:'PASS'};
    }

    if (stage === 'check-restore-target') {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      try {
        assertIdentity((await client.query(identitySql)).rows[0], verifyCluster(cluster,runId), database);
        await assertRestoreTargetEmpty(client);
        return {stage,status:'PASS',public_relations_empty:true,public_schema_replaceable:true};
      } finally { await client.query('ROLLBACK'); }
    }
    if (stage === 'restore') {
      await assertRestoreTargetEmpty(client);
      const childEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !/^(?:PG|PHASE11B|DATABASE_URL|DIRECT_URL)/i.test(key)));
      const archive = join(cluster,'verified-restore.dump');
      const sql = join(cluster,'verified-restore.sql');
      const gate = join(cluster,'verified-restore-guard.sql');
      const created = [];
      try {
        for (const [path, bytes] of [[archive,payload.archive],[sql,''],[gate,'']]) {
          writeFileSync(path,bytes,{flag:'wx'}); created.push(path);
        }
        invoke('pg_restore','extract-archive-sql',['--no-owner','--no-privileges','--file',sql,archive],childEnv);
        writeFileSync(gate,restoreGateSql);
        verifyCluster(cluster,runId);
        invoke('psql','apply-restore-transaction',restorePsqlArguments(data,gate,sql),
        {...childEnv,PGPASSWORD:password,PGSSLMODE:'disable',PGCONNECT_TIMEOUT:'5'});
      } finally {
        for (const path of created) unlinkSync(path);
      }
    }

    await client.query(['reference','migrate','check-series'].includes(stage) ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('phase11b-local-rehearsal'))");
      assertIdentity((await client.query(identitySql)).rows[0], verifyCluster(cluster, runId), database);
      if (['reference','migrate','check-series'].includes(stage)) await assertCheckpointEnvironment(client);
      const current = await snapshot(client);
      if (stage === 'check-series') {
        assertBaseline(current.migrations,inventory.baseline);
        const fixtureStage = required(env,'PHASE11B_FIXTURE_CHECKPOINT');
        if (!['6','9'].includes(fixtureStage)) throw new Error('PHASE11B_FIXTURE_CHECKPOINT_INVALID');
        const cleanCheckpoint=manifest.stages[Number(fixtureStage)].after;
        if (digest(current)!==cleanCheckpoint) throw new Error('PHASE11B_FIXTURE_SNAPSHOT_MISMATCH');
        await checkSeriesWithRollback(client,Number(fixtureStage),cleanCheckpoint);
        await client.query('ROLLBACK');
        return {stage,status:'PASS',rolled_back:true};
      }
      if (stage === 'migrate' || stage === 'reference') {
        const reference=stage==='reference';
        const stepIndex=Number(index);
        const step=reference ? inventory.stages[stepIndex] : manifest.stages[stepIndex];
        const before=digest(current);
        if (stepIndex===0) {
          const catalog=projectVerifiedM3Catalog(payload,current.catalog,await readSelectedConstraintRows(client,selectedConstraints));
          comparePortable(payload.metadata.components,{...current,catalog},inventory.baseline);
        }
        assertBaseline(current.migrations,inventory.baseline);
        if (before!==(reference?referenceBefore:step.before)) throw new Error('PHASE11B_BEFORE_CHECKPOINT_MISMATCH');
        let m9Conflicts=stepIndex===6 ? await checkM9Conflicts(client) : undefined;
        if (Number(index) >= 8 && (await client.query(roleConflictQuery)).rowCount) throw new Error('PHASE11B_HISTORICAL_ROLE_CONFLICT');
        const bytes = readFileSync(resolve(root,step.path));
        if (sha256(bytes) !== step.sha256) throw new Error('PHASE11B_STAGE_CHECKSUM_MISMATCH');
        await client.query(unwrap(bytes.toString('utf8')));
        await assertCheckpointEnvironment(client);
        const after = await snapshot(client);
        assertBaseline(after.migrations,inventory.baseline);
        const checkpoint=digest(after);
        if (!reference&&checkpoint!==step.after) throw new Error('PHASE11B_AFTER_CHECKPOINT_MISMATCH');
        if (reference&&stepIndex===5) m9Conflicts=await checkM9Conflicts(client);
        const fixtureCheck=reference&&[6,9].includes(stepIndex);
        if (fixtureCheck) await checkSeriesWithRollback(client,stepIndex,checkpoint);
        const differences=reference?compareRestoreDiagnostics(current,after):undefined;
        try { await client.query('COMMIT'); }
        catch (cause) {
          if (reference) throw new Error('PHASE11B_REFERENCE_COMMIT_RESULT_UNKNOWN',{cause});
          throw cause;
        }
        if (reference) return {stage,status:'PASS',index:stepIndex,referenceRunId:runId,path:step.path,sha256:step.sha256,
          before,after:checkpoint,metadataSha256:payload.metadataSha256,locale:REFERENCE_LOCALE,
          ledger_sha256:digest(ORIGINAL_M3_LEDGER),m9_conflicts:m9Conflicts,
          fixture_check:fixtureCheck?'PASS_ROLLED_BACK':undefined,differences};
        return {stage, index, checkpoint:step.after, status:'PASS'};
      }
      const forVerification=verifyPinnedM3?{
        ...current,
        catalog:projectVerifiedM3Catalog(payload,current.catalog,await readSelectedConstraintRows(client,selectedConstraints)),
      }:current;
      comparePortable(payload.metadata.components,forVerification,inventory.baseline);
      await client.query('ROLLBACK');
      return {stage, checkpoint:digest(current), status:'PASS', security:'LOCAL_OWNER_AND_ACL_DIFFER_BY_DESIGN'};
    } catch (error) {
      try { await client.query('ROLLBACK'); }
      catch (cause) {
        if (stage==='reference') {
          if (error.message==='PHASE11B_REFERENCE_COMMIT_RESULT_UNKNOWN') throw error;
          throw new Error('PHASE11B_REFERENCE_ROLLBACK_FAILED',{cause});
        }
        throw cause;
      }
      throw error;
    }
  } finally {
    await client.end();
  }
}

export async function assertRestoreTargetEmpty(client) {
  const {rows}=await client.query(targetEmptyQuery);
  if (!Array.isArray(rows) || rows.length!==1 || typeof rows[0]?.empty!=='boolean')
    throw new Error('PHASE11B_RESTORE_TARGET_STATE_INVALID');
  if (!rows[0].empty) throw new Error('PHASE11B_RESTORE_TARGET_NOT_EMPTY');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const trace={phase:'configuration',rollback:'NOT_STARTED'};
  try {
    const report=await runPhase11b(process.argv[2],process.env,trace);
    console.log(JSON.stringify(report));
    if (report.status!=='PASS') process.exitCode=1;
  }
  catch (error) {
    if(process.argv[2]==='reference') console.log(JSON.stringify(referenceFailure(error)));
    else if(process.argv[2]==='check-app-clean') console.log(JSON.stringify(executionFailure('check-app-clean',trace,error)));
    else console.error(error.message?.startsWith('PHASE11B_') ? error.message : 'PHASE11B_EXECUTION_BLOCKED');
    process.exitCode = 1;
  }
}
