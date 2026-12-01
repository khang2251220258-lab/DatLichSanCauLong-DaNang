import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { BASELINE_APPLICATION_TABLES, BASELINE_MIGRATIONS, PRODUCTION_PROJECT_REF,
  assertMigrationRows, exactSet } from './staging-3-to-7-safety.js';

export const STAGING_PROJECT_REF = 'pqdqhfohvoqgwhtznjdw';
export const STAGING_DATABASE = 'postgres';
export const STAGING_BACKUP_USER = 'staging_backup';
export const STAGING_AUDITOR_USER = 'staging_auditor';
export const STAGING_MIGRATION_USER = 'staging_migrator';
export const ISOLATED_RESTORE_USER = 'staging_restore';
export const BACKUP_APPROVAL = 'I_APPROVE_ONE_STAGING_PRE_MIGRATION_BACKUP';
export const BACKUP_PURPOSE = 'STAGING_3_TO_7_PRE_MIGRATION_BACKUP_ONLY';
export const RESTORE_PURPOSE = 'STAGING_3_TO_7_ISOLATED_RESTORE_VERIFY_ONLY';
export const ENCRYPTED_STORAGE_DECLARATION = 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE';

const SAFE_CODES = new Set([
  'STAGING_BACKUP_CONFIG_MISSING', 'STAGING_BACKUP_TARGET_REJECTED',
  'STAGING_BACKUP_FINGERPRINT_MISMATCH', 'STAGING_BACKUP_CA_INVALID',
  'STAGING_BACKUP_TOOLING_MISSING', 'STAGING_BACKUP_OUTPUT_COLLISION',
  'STAGING_BACKUP_APPROVAL_REQUIRED', 'STAGING_BACKUP_TLS_FAILED',
  'STAGING_BACKUP_IDENTITY_MISMATCH', 'STAGING_BACKUP_BASELINE_MISMATCH',
  'STAGING_BACKUP_COVERAGE_INCOMPLETE', 'STAGING_BACKUP_COMMAND_FAILED',
  'STAGING_BACKUP_RESULT_UNKNOWN', 'STAGING_BACKUP_ARCHIVE_INVALID',
  'STAGING_BACKUP_PRIVILEGE_FAILED', 'STAGING_BACKUP_RLS_FAILED',
  'STAGING_BACKUP_ROLLBACK_FAILED', 'STAGING_BACKUP_EVIDENCE_INVALID',
  'STAGING_RESTORE_CONFIG_MISSING', 'STAGING_RESTORE_TARGET_REJECTED',
  'STAGING_RESTORE_FINGERPRINT_MISMATCH', 'STAGING_RESTORE_CA_INVALID',
  'STAGING_RESTORE_ARCHIVE_MISMATCH', 'STAGING_RESTORE_EXECUTION_INVALID',
  'STAGING_RESTORE_SCHEMA_MISMATCH', 'STAGING_RESTORE_SECURITY_MISMATCH',
  'STAGING_RESTORE_EXTENSION_MISMATCH', 'STAGING_RESTORE_COUNTS_MISMATCH',
  'STAGING_RESTORE_OUTPUT_COLLISION', 'STAGING_RESTORE_ROLLBACK_FAILED',
]);

export function fail(code) {
  throw Object.assign(new Error(code), { code });
}

export function safeCode(error) {
  return SAFE_CODES.has(error?.code) ? error.code : 'STAGING_BACKUP_RESTORE_UNKNOWN_FAILED';
}

export function targetFingerprint(identity) {
  return createHash('sha256').update(
    `${identity.projectRef}|${identity.host}|${identity.port}|${identity.database}|${identity.user}`,
  ).digest('hex');
}

function parseUrl(value, errorCode) {
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)
      || !url.hostname || !url.username || !url.password || !url.pathname.slice(1)) fail(errorCode);
    return url;
  } catch (error) {
    if (error?.code === errorCode) throw error;
    fail(errorCode);
  }
}

function readCa(path, dependencies, errorCode) {
  try {
    const ca = (dependencies.readFileSync || readFileSync)(resolve(path), 'utf8');
    new (dependencies.X509Certificate || X509Certificate)(ca);
    return ca;
  } catch {
    fail(errorCode);
  }
}

function assertExclusivePaths(paths, exists = existsSync, errorCode) {
  const resolved = paths.map(path => resolve(path));
  if (new Set(resolved.map(path => path.toLowerCase())).size !== resolved.length
    || resolved.some(path => exists(path))) fail(errorCode);
  return resolved;
}

export function createStagingBackupConfig(env = process.env, dependencies = {}, { requireApproval = false } = {}) {
  const required = [
    'STAGING_BACKUP_DATABASE_URL', 'STAGING_BACKUP_PROJECT_REF', 'STAGING_BACKUP_EXPECTED_HOST',
    'STAGING_BACKUP_EXPECTED_DATABASE', 'STAGING_BACKUP_EXPECTED_USER',
    'STAGING_BACKUP_TARGET_FINGERPRINT', 'STAGING_BACKUP_CA_PATH',
    'STAGING_BACKUP_ARCHIVE_PATH', 'STAGING_BACKUP_TOC_PATH',
    'STAGING_BACKUP_METADATA_PATH', 'STAGING_BACKUP_EVIDENCE_PATH',
    'STAGING_BACKUP_PG_DUMP_PATH', 'STAGING_BACKUP_PG_RESTORE_PATH',
    'STAGING_BACKUP_PURPOSE', 'STAGING_BACKUP_ENCRYPTED_STORAGE_VERIFIED',
  ];
  if (required.some(name => !String(env[name] || '').trim())) fail('STAGING_BACKUP_CONFIG_MISSING');
  const url = parseUrl(env.STAGING_BACKUP_DATABASE_URL, 'STAGING_BACKUP_TARGET_REJECTED');
  const identity = Object.freeze({
    projectRef: env.STAGING_BACKUP_PROJECT_REF,
    host: url.hostname.toLowerCase(), port: Number(url.port || 5432),
    database: decodeURIComponent(url.pathname.slice(1)), user: decodeURIComponent(url.username),
  });
  const expectedHost = env.STAGING_BACKUP_EXPECTED_HOST.toLowerCase();
  if (identity.projectRef !== STAGING_PROJECT_REF || identity.projectRef === PRODUCTION_PROJECT_REF
    || identity.host !== expectedHost || identity.host !== `db.${STAGING_PROJECT_REF}.supabase.co`
    || identity.port !== 5432 || identity.database !== STAGING_DATABASE
    || identity.database !== env.STAGING_BACKUP_EXPECTED_DATABASE
    || identity.user !== STAGING_BACKUP_USER || identity.user !== env.STAGING_BACKUP_EXPECTED_USER
    || env.STAGING_BACKUP_PURPOSE !== BACKUP_PURPOSE
    || env.STAGING_BACKUP_ENCRYPTED_STORAGE_VERIFIED !== ENCRYPTED_STORAGE_DECLARATION) {
    fail('STAGING_BACKUP_TARGET_REJECTED');
  }
  if (targetFingerprint(identity) !== env.STAGING_BACKUP_TARGET_FINGERPRINT) {
    fail('STAGING_BACKUP_FINGERPRINT_MISMATCH');
  }
  if (requireApproval && env.STAGING_BACKUP_APPROVAL !== BACKUP_APPROVAL) {
    fail('STAGING_BACKUP_APPROVAL_REQUIRED');
  }
  const exists = dependencies.existsSync || existsSync;
  for (const path of [env.STAGING_BACKUP_PG_DUMP_PATH, env.STAGING_BACKUP_PG_RESTORE_PATH]) {
    if (!exists(resolve(path))) fail('STAGING_BACKUP_TOOLING_MISSING');
  }
  if (!/^pg_dump(?:\.exe)?$/iu.test(basename(env.STAGING_BACKUP_PG_DUMP_PATH))
    || !/^pg_restore(?:\.exe)?$/iu.test(basename(env.STAGING_BACKUP_PG_RESTORE_PATH))) {
    fail('STAGING_BACKUP_TOOLING_MISSING');
  }
  const [archivePath, tocPath, metadataPath, evidencePath] = assertExclusivePaths([
    env.STAGING_BACKUP_ARCHIVE_PATH, env.STAGING_BACKUP_TOC_PATH,
    env.STAGING_BACKUP_METADATA_PATH, env.STAGING_BACKUP_EVIDENCE_PATH,
  ], exists, 'STAGING_BACKUP_OUTPUT_COLLISION');
  if (new Set([archivePath, tocPath, metadataPath, evidencePath].map(path => dirname(path).toLowerCase())).size !== 1) {
    fail('STAGING_BACKUP_TARGET_REJECTED');
  }
  const ca = readCa(env.STAGING_BACKUP_CA_PATH, dependencies, 'STAGING_BACKUP_CA_INVALID');
  return Object.freeze({
    identity,
    paths: Object.freeze({ archivePath, tocPath, metadataPath, evidencePath }),
    tools: Object.freeze({ pgDump: resolve(env.STAGING_BACKUP_PG_DUMP_PATH), pgRestore: resolve(env.STAGING_BACKUP_PG_RESTORE_PATH) }),
    requiredRoles: Object.freeze([STAGING_AUDITOR_USER, STAGING_BACKUP_USER]),
    client: Object.freeze({
      host: identity.host, port: identity.port, database: identity.database, user: identity.user,
      password: decodeURIComponent(url.password),
      ssl: Object.freeze({ ca, rejectUnauthorized: true, servername: identity.host }),
      connectionTimeoutMillis: 12000, query_timeout: 20000,
      application_name: 'booking-staging-pre-migration-backup',
    }),
  });
}

export function createIsolatedRestoreConfig(env = process.env, dependencies = {}) {
  const required = [
    'STAGING_RESTORE_DATABASE_URL', 'STAGING_RESTORE_PROJECT_REF', 'STAGING_RESTORE_EXPECTED_HOST',
    'STAGING_RESTORE_EXPECTED_DATABASE', 'STAGING_RESTORE_EXPECTED_USER',
    'STAGING_RESTORE_TARGET_FINGERPRINT', 'STAGING_RESTORE_CA_PATH',
    'STAGING_RESTORE_SOURCE_EVIDENCE_PATH', 'STAGING_RESTORE_EXECUTION_EVIDENCE_PATH',
    'STAGING_RESTORE_ARCHIVE_PATH', 'STAGING_RESTORE_REPORT_PATH', 'STAGING_RESTORE_PURPOSE',
  ];
  if (required.some(name => !String(env[name] || '').trim())) fail('STAGING_RESTORE_CONFIG_MISSING');
  const url = parseUrl(env.STAGING_RESTORE_DATABASE_URL, 'STAGING_RESTORE_TARGET_REJECTED');
  const identity = Object.freeze({
    projectRef: env.STAGING_RESTORE_PROJECT_REF,
    host: url.hostname.toLowerCase(), port: Number(url.port || 5432),
    database: decodeURIComponent(url.pathname.slice(1)), user: decodeURIComponent(url.username),
  });
  if (!/^[a-z0-9]{20}$/u.test(identity.projectRef)
    || [PRODUCTION_PROJECT_REF, STAGING_PROJECT_REF].includes(identity.projectRef)
    || identity.host !== env.STAGING_RESTORE_EXPECTED_HOST.toLowerCase()
    || identity.host !== `db.${identity.projectRef}.supabase.co`
    || identity.port !== 5432 || identity.database !== env.STAGING_RESTORE_EXPECTED_DATABASE
    || identity.user !== ISOLATED_RESTORE_USER || identity.user !== env.STAGING_RESTORE_EXPECTED_USER
    || env.STAGING_RESTORE_PURPOSE !== RESTORE_PURPOSE) fail('STAGING_RESTORE_TARGET_REJECTED');
  if (targetFingerprint(identity) !== env.STAGING_RESTORE_TARGET_FINGERPRINT) {
    fail('STAGING_RESTORE_FINGERPRINT_MISMATCH');
  }
  const exists = dependencies.existsSync || existsSync;
  if (!exists(resolve(env.STAGING_RESTORE_SOURCE_EVIDENCE_PATH))
    || !exists(resolve(env.STAGING_RESTORE_EXECUTION_EVIDENCE_PATH))
    || !exists(resolve(env.STAGING_RESTORE_ARCHIVE_PATH))) fail('STAGING_RESTORE_CONFIG_MISSING');
  if (exists(resolve(env.STAGING_RESTORE_REPORT_PATH))) fail('STAGING_RESTORE_OUTPUT_COLLISION');
  const ca = readCa(env.STAGING_RESTORE_CA_PATH, dependencies, 'STAGING_RESTORE_CA_INVALID');
  return Object.freeze({
    identity,
    paths: Object.freeze({
      sourceEvidencePath: resolve(env.STAGING_RESTORE_SOURCE_EVIDENCE_PATH),
      executionEvidencePath: resolve(env.STAGING_RESTORE_EXECUTION_EVIDENCE_PATH),
      archivePath: resolve(env.STAGING_RESTORE_ARCHIVE_PATH),
      reportPath: resolve(env.STAGING_RESTORE_REPORT_PATH),
    }),
    client: Object.freeze({
      host: identity.host, port: identity.port, database: identity.database, user: identity.user,
      password: decodeURIComponent(url.password),
      ssl: Object.freeze({ ca, rejectUnauthorized: true, servername: identity.host }),
      connectionTimeoutMillis: 12000, query_timeout: 20000,
      application_name: 'booking-isolated-staging-restore-verifier',
    }),
  });
}

export function verifyClientTls(client, expectedHost) {
  const stream = client?.connection?.stream;
  if (stream?.encrypted !== true || stream?.authorized !== true || stream?.servername !== expectedHost
    || !String(stream?.getProtocol?.() || '').startsWith('TLSv')) fail('STAGING_BACKUP_TLS_FAILED');
  return true;
}

function canonicalHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const BASELINE_PUBLIC_RELATION_COUNT = BASELINE_APPLICATION_TABLES.length + 1;
const BASELINE_PUBLIC_SEQUENCE_COUNT = 21;

function exactBoolean(value) {
  return value === true || value === false;
}

function validBackupMemberships(roles,memberships) {
  if (!Array.isArray(memberships)) return false;
  const names=new Set(roles.map(row=>row.rolname));
  const edges=new Set();
  let incoming=0;
  for (const edge of memberships) {
    if (!edge || ![edge.member,edge.granted_role,edge.grantor].every(name=>names.has(name))
      || ![edge.admin_option,edge.inherit_option,edge.set_option].every(exactBoolean)) return false;
    const key=JSON.stringify([edge.member,edge.granted_role,edge.grantor]);
    if (edges.has(key) || edge.member===STAGING_BACKUP_USER) return false;
    edges.add(key);
    if (edge.granted_role===STAGING_BACKUP_USER && (++incoming!==1 || edge.member!=='postgres'
      || edge.grantor!=='supabase_admin' || !edge.admin_option || edge.inherit_option || edge.set_option)) return false;
  }
  return true;
}

export function assertBackupActorSecurity({ roles, memberships, ownership, effectivePrivileges,
  tablePrivileges, sequencePrivileges, rowSecurity, routinePrivileges, unexpectedRelations,
  unauthorizedSchemas, defaultAclViolations }) {
  if (!Array.isArray(roles) || roles.some(row=>typeof row?.rolname!=='string'||!row.rolname)
    || new Set(roles.map(row=>row.rolname)).size!==roles.length || !Array.isArray(ownership)
    || ownership.some(row=>typeof row?.owner!=='string'||!row.owner))
    fail('STAGING_BACKUP_PRIVILEGE_FAILED');
  const actorRows = roles.filter(row => row.rolname === STAGING_BACKUP_USER);
  const actor = actorRows[0];
  if (actorRows.length !== 1 || actor?.rolcanlogin !== true || actor?.rolinherit !== false
    || actor?.rolsuper !== false || actor?.rolcreaterole !== false || actor?.rolcreatedb !== false
    || actor?.rolreplication !== false || actor?.rolbypassrls !== false
    || !validBackupMemberships(roles,memberships)
    || ownership.some(row => row.owner === STAGING_BACKUP_USER)) fail('STAGING_BACKUP_PRIVILEGE_FAILED');

  const forbiddenEffectiveKeys = ['database_create','schema_create','has_effective_role_path','can_delegate_database','can_delegate_schema'];
  const expectedEffectiveKeys = ['database_connect','database_temp','schema_usage',...forbiddenEffectiveKeys];
  if (!effectivePrivileges || Object.keys(effectivePrivileges).length !== expectedEffectiveKeys.length
    || expectedEffectiveKeys.some(key => !exactBoolean(effectivePrivileges[key]))
    || effectivePrivileges.database_connect !== true || effectivePrivileges.schema_usage !== true
    || forbiddenEffectiveKeys.some(key=>effectivePrivileges[key]!==false)) {
    fail('STAGING_BACKUP_PRIVILEGE_FAILED');
  }

  const expectedTables = new Set(['_prisma_migrations', ...BASELINE_APPLICATION_TABLES]);
  const tableKeys = ['can_select','can_insert','can_update','can_delete','can_truncate','can_references','can_trigger',
    'can_maintain','can_write_columns','can_delegate_table_select','can_delegate_column_select'];
  if (!Array.isArray(tablePrivileges) || tablePrivileges.length !== BASELINE_PUBLIC_RELATION_COUNT
    || new Set(tablePrivileges.map(row => row?.table_name)).size !== BASELINE_PUBLIC_RELATION_COUNT
    || tablePrivileges.some(row => !expectedTables.has(row?.table_name)
      || tableKeys.some(key => !exactBoolean(row[key])) || row.can_select !== true
      || tableKeys.slice(1).some(key => row[key] !== false))) fail('STAGING_BACKUP_PRIVILEGE_FAILED');

  const sequenceKeys = ['can_select','can_usage','can_update','can_delegate_select'];
  if (!Array.isArray(sequencePrivileges) || sequencePrivileges.length !== BASELINE_PUBLIC_SEQUENCE_COUNT
    || new Set(sequencePrivileges.map(row => row?.sequence_name)).size !== BASELINE_PUBLIC_SEQUENCE_COUNT
    || sequencePrivileges.some(row => typeof row?.sequence_name!=='string'||!row.sequence_name || sequenceKeys.some(key => !exactBoolean(row[key]))
      || row.can_select !== true || sequenceKeys.slice(1).some(key=>row[key]!==false))) {
    fail('STAGING_BACKUP_PRIVILEGE_FAILED');
  }
  if (!Array.isArray(rowSecurity) || rowSecurity.length !== BASELINE_PUBLIC_RELATION_COUNT
    || new Set(rowSecurity.map(row => row?.table_name)).size !== BASELINE_PUBLIC_RELATION_COUNT
    || rowSecurity.some(row => !expectedTables.has(row?.table_name)
      || row.row_security !== false || row.force_row_security !== false)) fail('STAGING_BACKUP_RLS_FAILED');
  if (!Array.isArray(routinePrivileges) || routinePrivileges.length !== 0
    || !Array.isArray(unexpectedRelations) || unexpectedRelations.length !== 0
    || !Array.isArray(unauthorizedSchemas) || unauthorizedSchemas.length !== 0
    || !Array.isArray(defaultAclViolations) || defaultAclViolations.length !== 0) {
    fail('STAGING_BACKUP_PRIVILEGE_FAILED');
  }
  return true;
}

export async function inspectBackupSource(client, { config }) {
  let open = false; let failure; let result;
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'); open = true;
    await client.query("SET LOCAL statement_timeout = '20s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    const identity = (await client.query(`SELECT current_database() database_name,current_user database_user,
      current_schema() schema_name,current_setting('transaction_read_only') read_only,
      current_setting('TimeZone') timezone,current_setting('server_version') server_version,
      inet_server_port() server_port`)).rows[0];
    if (identity?.database_name !== config.identity.database || identity?.database_user !== config.identity.user
      || identity?.schema_name !== 'public' || identity?.read_only !== 'on' || identity?.timezone !== 'UTC'
      || Number(identity?.server_port) !== config.identity.port) fail('STAGING_BACKUP_IDENTITY_MISMATCH');
    const tls = (await client.query('SELECT ssl,version,cipher FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0];
    if (tls?.ssl !== true || !String(tls.version || '').startsWith('TLSv')) fail('STAGING_BACKUP_TLS_FAILED');
    const exportedSnapshot = (await client.query('SELECT pg_export_snapshot() snapshot_id')).rows[0]?.snapshot_id;
    if (!exportedSnapshot) fail('STAGING_BACKUP_RESULT_UNKNOWN');
    const migrations = (await client.query(`SELECT migration_name,checksum,finished_at,rolled_back_at
      FROM public._prisma_migrations ORDER BY started_at`)).rows;
    assertMigrationRows(migrations, BASELINE_MIGRATIONS);
    const tables = (await client.query(`SELECT table_name FROM information_schema.tables
      WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`)).rows.map(row => row.table_name);
    if (!exactSet(tables, ['_prisma_migrations', ...BASELINE_APPLICATION_TABLES])) fail('STAGING_BACKUP_BASELINE_MISMATCH');
    const catalog = (await client.query(`SELECT kind,name,definition FROM (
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
    ) x ORDER BY kind,name`)).rows;
    const extensions = (await client.query(`SELECT e.extname name,e.extversion version,n.nspname schema,
      pg_get_userbyid(e.extowner) owner FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace ORDER BY e.extname`)).rows;
    const roles = (await client.query(`SELECT rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,
      rolcanlogin,rolreplication,rolbypassrls FROM pg_roles ORDER BY rolname`)).rows;
    if (!config.requiredRoles.every(name=>roles.some(row=>row.rolname===name))) fail('STAGING_BACKUP_COVERAGE_INCOMPLETE');
    const ownership = (await client.query(`SELECT kind,name,owner FROM (
      SELECT 'database' kind,d.datname name,pg_get_userbyid(d.datdba) owner FROM pg_database d WHERE d.datname=current_database()
      UNION ALL
      SELECT 'schema' kind,n.nspname name,pg_get_userbyid(n.nspowner) owner FROM pg_namespace n WHERE n.nspname='public'
      UNION ALL SELECT CASE c.relkind WHEN 'S' THEN 'sequence' ELSE 'relation' END,c.relname,pg_get_userbyid(c.relowner)
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v','m')
      UNION ALL SELECT 'routine',p.oid::regprocedure::text,pg_get_userbyid(p.proowner)
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
    ) x ORDER BY kind,name`)).rows;
    const grants = (await client.query(`SELECT kind,name,acl FROM (
      SELECT 'database' kind,d.datname name,coalesce(d.datacl::text,'') acl FROM pg_database d WHERE d.datname=current_database()
      UNION ALL
      SELECT 'schema' kind,n.nspname name,coalesce(n.nspacl::text,'') acl FROM pg_namespace n WHERE n.nspname='public'
      UNION ALL SELECT CASE c.relkind WHEN 'S' THEN 'sequence' ELSE 'relation' END,c.relname,coalesce(c.relacl::text,'')
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v','m')
      UNION ALL SELECT 'routine',p.oid::regprocedure::text,coalesce(p.proacl::text,'')
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
      UNION ALL SELECT 'default_acl',d.defaclrole::regrole::text||':'||d.defaclobjtype::text,
        coalesce(d.defaclacl::text,'') FROM pg_default_acl d
      WHERE d.defaclnamespace=0 OR d.defaclnamespace=(SELECT oid FROM pg_namespace WHERE nspname='public')
    ) x ORDER BY kind,name`)).rows;
    if (!Array.isArray(grants) || grants.length===0
      || grants.some(row=>['kind','name','acl'].some(key=>typeof row?.[key]!=='string')))
      fail('STAGING_BACKUP_COVERAGE_INCOMPLETE');
    const memberships = (await client.query(`SELECT member.rolname member,granted.rolname granted_role,grantor.rolname grantor,
      m.admin_option,m.inherit_option,m.set_option
      FROM pg_auth_members m LEFT JOIN pg_roles member ON member.oid=m.member
      LEFT JOIN pg_roles granted ON granted.oid=m.roleid LEFT JOIN pg_roles grantor ON grantor.oid=m.grantor
      ORDER BY member.rolname,granted.rolname,grantor.rolname`)).rows;
    const effectivePrivileges = (await client.query(`SELECT
      has_database_privilege(current_user,current_database(),'CONNECT') database_connect,
      has_database_privilege(current_user,current_database(),'CREATE') database_create,
      has_database_privilege(current_user,current_database(),'TEMP') database_temp,
      has_schema_privilege(current_user,'public','USAGE') schema_usage,
      has_schema_privilege(current_user,'public','CREATE') schema_create,
      EXISTS (SELECT 1 FROM pg_roles WHERE rolname<>current_user AND
        pg_has_role(current_user,oid,'MEMBER, USAGE, SET, MEMBER WITH ADMIN OPTION')) has_effective_role_path,
      has_database_privilege(current_user,current_database(),'CONNECT WITH GRANT OPTION, TEMP WITH GRANT OPTION') can_delegate_database,
      EXISTS (SELECT 1 FROM pg_namespace WHERE nspname IN ('public','extensions') AND
        has_schema_privilege(current_user,oid,'USAGE WITH GRANT OPTION')) can_delegate_schema`)).rows;
    const tablePrivileges = (await client.query(`SELECT table_name,
      has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'SELECT') can_select,
      has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'INSERT') can_insert,
      has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'UPDATE') can_update,
      has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'DELETE') can_delete,
      has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'TRUNCATE') can_truncate,
      has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'REFERENCES') can_references,
      has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'TRIGGER') can_trigger,
      has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'MAINTAIN') can_maintain,
      has_any_column_privilege(current_user,format('%I.%I',table_schema,table_name),'INSERT, UPDATE, REFERENCES') can_write_columns,
      has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'SELECT WITH GRANT OPTION') can_delegate_table_select,
      has_any_column_privilege(current_user,format('%I.%I',table_schema,table_name),'SELECT WITH GRANT OPTION') can_delegate_column_select
      FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`)).rows;
    const sequencePrivileges = (await client.query(`SELECT sequence_name,
      has_sequence_privilege(current_user,format('%I.%I',sequence_schema,sequence_name),'SELECT') can_select,
      has_sequence_privilege(current_user,format('%I.%I',sequence_schema,sequence_name),'USAGE') can_usage,
      has_sequence_privilege(current_user,format('%I.%I',sequence_schema,sequence_name),'UPDATE') can_update,
      has_sequence_privilege(current_user,format('%I.%I',sequence_schema,sequence_name),'SELECT WITH GRANT OPTION') can_delegate_select
      FROM information_schema.sequences WHERE sequence_schema='public' ORDER BY sequence_name`)).rows;
    const rowSecurity = (await client.query(`SELECT c.relname table_name,c.relrowsecurity row_security,
      c.relforcerowsecurity force_row_security FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname`)).rows;
    const routinePrivileges = (await client.query(`SELECT p.oid::regprocedure::text routine,p.prosecdef security_definer,
      has_function_privilege(current_user,p.oid,'EXECUTE') can_execute
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' ORDER BY routine`)).rows;
    const unexpectedRelations = (await client.query(`SELECT c.relname relation_name,c.relkind relation_kind
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('p','v','m','f') ORDER BY c.relname`)).rows;
    // Supabase may expose read-only USAGE on its extension schema; CREATE there or access elsewhere is forbidden.
    const unauthorizedSchemas = (await client.query(`SELECT n.nspname schema_name,
      has_schema_privilege(current_user,n.oid,'USAGE') can_usage,
      has_schema_privilege(current_user,n.oid,'CREATE') can_create
      FROM pg_namespace n WHERE n.nspname!~'^pg_' AND n.nspname NOT IN ('information_schema','public')
      AND (has_schema_privilege(current_user,n.oid,'CREATE')
        OR (n.nspname<>'extensions' AND has_schema_privilege(current_user,n.oid,'USAGE')))
      ORDER BY n.nspname`)).rows;
    const defaultAclViolations = (await client.query(`SELECT owner.rolname owner,n.nspname schema_name,
      d.defaclobjtype object_type,coalesce(grantee.rolname,'PUBLIC') grantee,a.privilege_type
      FROM pg_default_acl d JOIN pg_roles owner ON owner.oid=d.defaclrole
      LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace CROSS JOIN LATERAL aclexplode(d.defaclacl) a
      LEFT JOIN pg_roles grantee ON grantee.oid=a.grantee
      WHERE (a.grantee=0 OR grantee.rolname=current_user) AND CASE d.defaclobjtype
        WHEN 'r' THEN a.privilege_type<>'SELECT' WHEN 'S' THEN a.privilege_type<>'SELECT'
        WHEN 'f' THEN a.privilege_type='EXECUTE' WHEN 'n' THEN a.privilege_type='CREATE' ELSE false END
      ORDER BY owner.rolname,n.nspname,d.defaclobjtype,grantee,a.privilege_type`)).rows;
    if (effectivePrivileges.length !== 1) fail('STAGING_BACKUP_PRIVILEGE_FAILED');
    if (config.identity.user === STAGING_BACKUP_USER) {
      assertBackupActorSecurity({roles,memberships,ownership,effectivePrivileges:effectivePrivileges[0],
        tablePrivileges,sequencePrivileges,rowSecurity,routinePrivileges,unexpectedRelations,
        unauthorizedSchemas,defaultAclViolations});
    }
    const countRows = (await client.query(`SELECT ${BASELINE_APPLICATION_TABLES
      .map(table => `(SELECT count(*)::bigint FROM public."${table}")::text AS "${table}"`).join(',')}`)).rows;
    const counts=countRows[0];
    if (countRows.length!==1 || !counts || !exactSet(Object.keys(counts),BASELINE_APPLICATION_TABLES)
      || Object.values(counts).some(value=>typeof value!=='string'||!/^\d+$/u.test(value))) fail('STAGING_BACKUP_COVERAGE_INCOMPLETE');
    const components = Object.freeze({ migrations, tables, catalog, extensions, roles, memberships, ownership, grants,
      privilege_contract:Object.freeze({effective:effectivePrivileges[0],tables:tablePrivileges,sequences:sequencePrivileges,
        row_security:rowSecurity,routines:routinePrivileges,unexpected_relations:unexpectedRelations,
        unauthorized_schemas:unauthorizedSchemas,default_acl_violations:defaultAclViolations,
        policy_revision:'11C.10', migrator_present:roles.some(row=>row.rolname===STAGING_MIGRATION_USER),
        backup_admin_membership_observed:memberships.some(row=>row.granted_role===STAGING_BACKUP_USER),
        database_temp_exception:'ACCEPTED_SESSION_LOCAL_UNUSED'}),
      row_counts: Object.freeze(Object.fromEntries(BASELINE_APPLICATION_TABLES.map(table => [table, String(counts[table])]))) });
    result = Object.freeze({
      identity: Object.freeze({ database: identity.database_name, user: identity.database_user,
        server_version: identity.server_version, tls_version: tls.version, tls_cipher: tls.cipher || null }),
      snapshot_id: exportedSnapshot, components,
      hashes: Object.freeze({ schema: canonicalHash({migrations,tables,catalog}), extensions: canonicalHash(extensions),
        security: canonicalHash({roles,memberships,ownership,grants}), counts: canonicalHash(components.row_counts) }),
      coverage: Object.freeze({ schema:true,data:true,migrations:true,sequences:true,functions:true,triggers:true,
        indexes:true,constraints:true,roles:true,ownership:true,grants:true,extensions:true }),
    });
  } catch (error) { failure = error; }
  if (failure) {
    if (open) {
      try { await client.query('ROLLBACK'); } catch { fail('STAGING_BACKUP_ROLLBACK_FAILED'); }
    }
    throw failure;
  }
  return Object.freeze({ ...result, async close() {
    if (!open) return;
    try { await client.query('ROLLBACK'); open = false; }
    catch { fail('STAGING_BACKUP_ROLLBACK_FAILED'); }
  }});
}

export function createBackupEvidence({ config, snapshot, archiveSha256, tocSha256, archiveBytes,
  pgDumpVersion, pgRestoreVersion, createdAt = new Date().toISOString() }) {
  if (!snapshot || Object.values(snapshot.coverage || {}).some(value => value !== true)
    || !/^[a-f0-9]{64}$/u.test(archiveSha256 || '') || !/^[a-f0-9]{64}$/u.test(tocSha256 || '')
    || !Number.isSafeInteger(archiveBytes) || archiveBytes <= 0) fail('STAGING_BACKUP_COVERAGE_INCOMPLETE');
  return Object.freeze({
    version:1, kind:'STAGING_3_TO_7_PRE_MIGRATION_BACKUP', status:'PASS',
    source_project_ref:config.identity.projectRef, source_database:config.identity.database,
    source_user:config.identity.user, source_fingerprint:targetFingerprint(config.identity),
    archive_file:basename(config.paths.archivePath), toc_file:basename(config.paths.tocPath),
    metadata_file:basename(config.paths.metadataPath),
    archive_sha256:archiveSha256, toc_sha256:tocSha256, archive_bytes:archiveBytes,
    custom_format:true, pg_restore_list_verified:true, encrypted_storage_verified:true,
    migration_state:'LEGACY_3_OF_8', migration_count:BASELINE_MIGRATIONS.length,
    application_table_count:BASELINE_APPLICATION_TABLES.length,
    snapshot_hashes:snapshot.hashes, coverage:snapshot.coverage,
    limitations:Object.freeze({ global_roles_in_archive:false, roles_captured_in_metadata:true,
      supabase_managed_objects_portable:false, restore_rehearsal_verified:false }),
    pg_dump_version:String(pgDumpVersion), pg_restore_version:String(pgRestoreVersion),
    created_at:createdAt, database_writes:'NONE', secrets_included:false,
  });
}

export function validateBackupEvidence(evidence) {
  const coverage = ['schema','data','migrations','sequences','functions','triggers','indexes','constraints',
    'roles','ownership','grants','extensions'];
  assertNoSensitiveEvidence(evidence);
  const allowed=new Set(['version','kind','status','source_project_ref','source_database','source_user','source_fingerprint',
    'archive_file','toc_file','metadata_file','archive_sha256','toc_sha256','archive_bytes','custom_format',
    'pg_restore_list_verified','encrypted_storage_verified','migration_state','migration_count','application_table_count',
    'snapshot_hashes','coverage','limitations','pg_dump_version','pg_restore_version','created_at','database_writes','secrets_included']);
  if (!evidence || Object.keys(evidence).some(key=>!allowed.has(key))
    || evidence.version !== 1 || evidence.kind !== 'STAGING_3_TO_7_PRE_MIGRATION_BACKUP'
    || evidence.status !== 'PASS' || evidence.source_project_ref !== STAGING_PROJECT_REF
    || evidence.source_database !== STAGING_DATABASE || evidence.source_user !== STAGING_BACKUP_USER
    || evidence.custom_format !== true || evidence.pg_restore_list_verified !== true
    || evidence.encrypted_storage_verified !== true || evidence.migration_state !== 'LEGACY_3_OF_8'
    || evidence.migration_count !== 3 || evidence.application_table_count !== 25
    || coverage.some(name => evidence.coverage?.[name] !== true)
    || evidence.limitations?.global_roles_in_archive !== false
    || evidence.limitations?.roles_captured_in_metadata !== true
    || evidence.limitations?.restore_rehearsal_verified !== false
    || [evidence.archive_file,evidence.toc_file,evidence.metadata_file].some(name=>!name||basename(name)!==name)
    || !/^[a-f0-9]{64}$/u.test(evidence.archive_sha256 || '')
    || !/^[a-f0-9]{64}$/u.test(evidence.toc_sha256 || '')
    || !/^[a-f0-9]{64}$/u.test(evidence.source_fingerprint || '')
    || ['schema','security','extensions','counts'].some(name=>!/^[a-f0-9]{64}$/u.test(evidence.snapshot_hashes?.[name]||''))
    || !/^pg_dump \(PostgreSQL\) 17\./u.test(evidence.pg_dump_version||'')
    || !/^pg_restore \(PostgreSQL\) 17\./u.test(evidence.pg_restore_version||'')
    || !Number.isFinite(Date.parse(evidence.created_at || ''))
    || evidence.database_writes !== 'NONE' || evidence.secrets_included !== false) {
    fail('STAGING_BACKUP_EVIDENCE_INVALID');
  }
  return true;
}

export function validateRestoreExecution(evidence, { backup, target }) {
  assertNoSensitiveEvidence(evidence);
  const allowed=new Set(['version','kind','status','source_project_ref','target_project_ref','archive_sha256',
    'pg_restore_exit_code','no_automatic_retry','completed_at']);
  if (!evidence || Object.keys(evidence).some(key=>!allowed.has(key))
    || evidence.version !== 1 || evidence.kind !== 'STAGING_3_TO_7_ISOLATED_RESTORE_EXECUTION'
    || evidence.status !== 'PASS' || evidence.source_project_ref !== STAGING_PROJECT_REF
    || evidence.target_project_ref !== target.projectRef || evidence.target_project_ref === STAGING_PROJECT_REF
    || evidence.archive_sha256 !== backup.archive_sha256 || evidence.pg_restore_exit_code !== 0
    || evidence.no_automatic_retry !== true || !Number.isFinite(Date.parse(evidence.completed_at || ''))) {
    fail('STAGING_RESTORE_EXECUTION_INVALID');
  }
  return true;
}

export function compareRestoredSnapshot(source, restored) {
  if (source.hashes?.schema !== restored.hashes?.schema) fail('STAGING_RESTORE_SCHEMA_MISMATCH');
  if (source.hashes?.security !== restored.hashes?.security) {
    const legacyMemberships=source.components?.memberships;
    const restoredComponents=restored.components;
    if (source.components?.privilege_contract?.policy_revision!==undefined
      || !Array.isArray(legacyMemberships) || legacyMemberships.some(row=>Object.hasOwn(row,'grantor'))
      || !restoredComponents) fail('STAGING_RESTORE_SECURITY_MISMATCH');
    const {roles,memberships,ownership,grants}=restoredComponents;
    const legacyHash=canonicalHash({roles,memberships:memberships.map(({grantor,...edge})=>edge),ownership,grants});
    if (source.hashes?.security!==legacyHash) fail('STAGING_RESTORE_SECURITY_MISMATCH');
  }
  if (source.hashes?.extensions !== restored.hashes?.extensions) fail('STAGING_RESTORE_EXTENSION_MISMATCH');
  if (source.hashes?.counts !== restored.hashes?.counts) fail('STAGING_RESTORE_COUNTS_MISMATCH');
  return true;
}

export function assertNoSensitiveEvidence(value) {
  const text = JSON.stringify(value);
  if (/"(?:password|cookie|authorization|database_url|direct_url|rolpassword|access_token|refresh_token)"\s*:/iu.test(text)) {
    fail('STAGING_BACKUP_EVIDENCE_INVALID');
  }
  return true;
}
