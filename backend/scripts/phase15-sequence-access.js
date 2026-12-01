import { createHash, X509Certificate } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import pg from 'pg';
import { verifyClientTls } from './audit-production-database.js';

const project = 'bbjziuzimhvqqxzmsenq';
const host = `db.${project}.supabase.co`;
const vault = 'C:/path/to/local-backups/phase14-sancaulong';
const journalPath = join(vault, 'phase15-sequence-select.pending.json');
const plans = fileURLToPath(new URL('../../docs/plans/', import.meta.url));
const fingerprintPin = 'e5d11f79f063b84e98389879117699dd0ed9db84b3dce24577d1eeaa6a4d15f3';
const exactNames = Object.freeze(('amenities auth_sessions bank_accounts booking_series booking_slots bookings cancellation_policies content_pages court_blocks courts facilities facility_images notifications owner_requests password_reset_tokens payment_proofs price_rules refunds review_images reviews users')
  .split(' ').map(name => `${name}_id_seq`));
const identifiers = exactNames.map(name => `public."${name}"`).join(', ');
export const grantSql = `GRANT SELECT ON SEQUENCE ${identifiers} TO production_auditor GRANTED BY postgres`;
export const revokeSql = `REVOKE SELECT ON SEQUENCE ${identifiers} FROM production_auditor GRANTED BY postgres RESTRICT`;
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fail = message => { throw new Error(message); };

export function verifySequenceSnapshot(rows, selecting) {
  if (!Array.isArray(rows) || !equal(rows.map(row => row.name), exactNames)) fail('PHASE15_SEQUENCE_INVENTORY_MISMATCH');
  for (const row of rows) {
    if (row.owner !== 'postgres' || row.can_grant !== true || row.auditor_owner !== false
        || row.auditor_usage !== false || row.auditor_update !== false || row.auditor_grantable !== false
        || row.auditor_select !== selecting || !Array.isArray(row.acl)) fail('PHASE15_SEQUENCE_AUTHORITY_OR_ACL_MISMATCH');
    const auditorEdges = row.acl.filter(edge => edge.grantee === row.auditor_oid);
    if (selecting ? !equal(auditorEdges, [{
      grantor: row.owner_oid, grantee: row.auditor_oid, privilege: 'SELECT', grantable: false,
    }]) : auditorEdges.length !== 0) fail('PHASE15_SEQUENCE_GRANT_SOURCE_MISMATCH');
  }
}

export function aclState(rows) {
  // PostgreSQL may materialize a NULL ACL as explicit default ACL entries.
  return rows.map(({ acl_is_null, ...row }) => row);
}

export function verifyAclDelta(before, after) {
  verifySequenceSnapshot(before, false);
  verifySequenceSnapshot(after, true);
  const stripped = aclState(after.map(row => ({
    ...row, auditor_select: false, acl: row.acl.filter(edge => edge.grantee !== row.auditor_oid),
  })));
  if (!equal(aclState(before), stripped)) fail('PHASE15_SEQUENCE_UNEXPECTED_ACL_DELTA');
}

const snapshotSql = `
  SELECT c.relname AS name,c.oid::text AS oid,c.relowner::text AS owner_oid,a.oid::text AS auditor_oid,
    pg_get_userbyid(c.relowner) AS owner,c.relacl IS NULL AS acl_is_null,
    has_sequence_privilege(current_user,c.oid,'SELECT WITH GRANT OPTION') AS can_grant,
    pg_has_role(a.oid,c.relowner,'USAGE') AS auditor_owner,
    has_sequence_privilege(a.oid,c.oid,'SELECT') AS auditor_select,
    has_sequence_privilege(a.oid,c.oid,'SELECT WITH GRANT OPTION') AS auditor_grantable,
    has_sequence_privilege(a.oid,c.oid,'USAGE') AS auditor_usage,
    has_sequence_privilege(a.oid,c.oid,'UPDATE') AS auditor_update,
    (SELECT coalesce(json_agg(json_build_object('grantor',x.grantor::text,'grantee',x.grantee::text,
      'privilege',x.privilege_type,'grantable',x.is_grantable) ORDER BY x.grantor,x.grantee,x.privilege_type),'[]'::json)
      FROM aclexplode(coalesce(c.relacl,acldefault('s',c.relowner))) x) AS acl
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_roles a ON a.rolname='production_auditor'
  WHERE n.nspname='public' AND c.relkind='S'
  ORDER BY c.relname COLLATE "C"`;

const rows = async client => (await client.query(snapshotSql)).rows;
async function transaction(client, work) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  try {
    await client.query("SET LOCAL search_path=pg_catalog; SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s'");
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* a fresh connection will reconcile the journal */ }
    throw error;
  }
}

async function connect(password) {
  const ca = readFileSync('C:/path/to/project/prod-ca-2021 (2).crt', 'utf8');
  const certificate = new X509Certificate(ca);
  if (Date.now() < Date.parse(certificate.validFrom) || Date.now() > Date.parse(certificate.validTo)) fail('PHASE15_CA_INVALID');
  const client = new pg.Client({ host, database: 'postgres', port: 5432, user: 'postgres', password,
    ssl: { ca, rejectUnauthorized: true, servername: host }, connectionTimeoutMillis: 10000, query_timeout: 12000,
    statement_timeout: 8000, options: '-c search_path=pg_catalog', application_name: 'phase15-temporary-sequence-select' });
  client.on('error', () => {});
  try {
    await client.connect();
    verifyClientTls(client, host);
    const { rows: [identity] } = await client.query(`
      SELECT current_database()='postgres' AND current_user='postgres' AND session_user=current_user
        AND inet_server_port()=5432 AS ok, pg_try_advisory_lock(150026,21) AS locked
    `);
    if (identity?.ok !== true || identity.locked !== true) fail('PHASE15_GRANTOR_IDENTITY_OR_LOCK_FAILED');
    return client;
  } catch (error) {
    await client.end();
    throw error;
  }
}

function writeJournal(before, after) {
  const descriptor = openSync(journalPath, 'wx');
  try {
    writeFileSync(descriptor, JSON.stringify({ project, host, database: 'postgres', actor: 'production_auditor', before, after }));
    fsyncSync(descriptor);
  } finally { closeSync(descriptor); }
}

async function restoreAcl(client) {
  if (lstatSync(journalPath).isSymbolicLink()) fail('PHASE15_JOURNAL_UNSAFE');
  const journal = JSON.parse(readFileSync(journalPath));
  if (journal.project !== project || journal.host !== host || journal.database !== 'postgres'
      || journal.actor !== 'production_auditor') fail('PHASE15_JOURNAL_TARGET_MISMATCH');
  verifyAclDelta(journal.before, journal.after);
  await transaction(client, async () => {
    const actual = await rows(client);
    if (!equal(aclState(actual), aclState(journal.before))) {
      if (!equal(aclState(actual), aclState(journal.after))) fail('PHASE15_ACL_DRIFT_REVIEW_REQUIRED');
      await client.query(revokeSql);
      if (!equal(aclState(await rows(client)), aclState(journal.before))) fail('PHASE15_SEQUENCE_ACL_RESTORE_MISMATCH');
    }
  });
  const actual = await rows(client);
  if (!equal(aclState(actual), aclState(journal.before))) fail('PHASE15_SEQUENCE_ACL_POSTCOMMIT_MISMATCH');
  const materializedDefaultAcls = actual.filter((row, index) => journal.before[index].acl_is_null && !row.acl_is_null).length;
  renameSync(journalPath, join(vault, `phase15-sequence-select.restored-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
  console.log(JSON.stringify({ stage: 'sequence-acl-restoration', status: 'PASS', sequences: 21, materializedDefaultAcls }));
}

async function main() {
  const password = process.env.PHASE15_SEQUENCE_GRANTOR_PASSWORD;
  delete process.env.PHASE15_SEQUENCE_GRANTOR_PASSWORD;
  const mode = process.argv[2];
  if (!password || !['I_APPROVE_TEMPORARY_PHASE15_SEQUENCE_SELECT','I_APPROVE_PHASE15_SEQUENCE_SELECT_RECOVERY'].includes(mode)) fail('PHASE15_EXACT_APPROVAL_REQUIRED');
  const recovery = mode.endsWith('_RECOVERY');
  if (!lstatSync(vault).isDirectory() || lstatSync(vault).isSymbolicLink()) fail('PHASE15_VAULT_UNSAFE');
  if (existsSync(journalPath) !== recovery) fail(recovery ? 'PHASE15_RECOVERY_JOURNAL_MISSING' : 'PHASE15_RECOVERY_REQUIRED');
  const pinFile = readFileSync(join(plans, 'phase15-maintenance-restore-fingerprint.json'));
  const sequenceNames = JSON.parse(pinFile).dataFingerprint.filter(row => row.kind === 'sequence').map(row => row.name);
  if (createHash('sha256').update(pinFile).digest('hex') !== fingerprintPin || !equal(sequenceNames, exactNames)) fail('PHASE15_SEQUENCE_PIN_MISMATCH');
  const client = await connect(password);
  let runStatus = 1;
  let wroteJournal = false;
  try {
    if (recovery) {
      await restoreAcl(client);
      return;
    }
    await transaction(client, async () => {
      const before = await rows(client);
      verifySequenceSnapshot(before, false);
      await client.query(grantSql);
      const after = await rows(client);
      verifyAclDelta(before, after);
      writeJournal(before, after);
      wroteJournal = true;
    });
    const wrapper = fileURLToPath(new URL('./run-phase15-hosted-preflight.ps1', import.meta.url));
    const run = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', wrapper,
      '-ReviewPath', join(plans, 'phase15-catalog-attestation.json'),
      '-ReviewSha256', '1805474c720acc6e7e7d65af878e6488913ff64e26c816b07839703ce472bfd8', '-DataFingerprint'],
    { stdio: 'inherit', timeout: 180000 });
    runStatus = run.status ?? 1;
  } finally {
    try {
      if (wroteJournal) {
        try {
          await restoreAcl(client);
        } catch {
          await client.end().catch(() => {});
          const retry = await connect(password);
          try { await restoreAcl(retry); } finally { await retry.end(); }
        }
      }
    } finally { await client.end().catch(() => {}); }
  }
  console.log(JSON.stringify({ stage: 'phase15-sequence-access', comparison: runStatus === 0 ? 'MATCH_47' : 'BLOCKED',
    backupFreshness: runStatus === 0 ? 'PASS_IF_CONTINUOUS_WRITE_FREEZE_CONFIRMED' : 'NOT_VERIFIED', approvedForHosted: false }));
  process.exitCode = runStatus;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    const code = /^PHASE15_[A-Z_]+$/.test(error?.message ?? '') ? error.message : 'PHASE15_SEQUENCE_ACCESS_FAILED';
    const sqlstate = /^[A-Z0-9]{5}$/.test(error?.code ?? '') ? error.code : null;
    console.log(JSON.stringify({ status: 'BLOCKED', code, sqlstate, recoveryJournalPresent: existsSync(journalPath), approvedForHosted: false }));
    process.exitCode = 1;
  });
}
