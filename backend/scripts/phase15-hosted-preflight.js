import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { phase14M2Proposal, phase14ReleaseInventory, reviewPhase14ReleaseCandidate, verifyPhase14Package } from './phase14-release-review.js';
import { verifyClientTls } from './audit-production-database.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { projectRef } = phase14M2Proposal;
const host = `db.${projectRef}.supabase.co`;
const user = 'production_auditor';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const scriptSha256 = hash(readFileSync(new URL(import.meta.url)));
const statusOf = value => value === true ? 'PASS' : value === false ? 'FAIL' : 'NOT_EVALUATED';
const settingsColumns = 'name, setting, unit, category, short_desc, extra_desc, context, vartype, source, min_val, max_val, enumvals, boot_val, reset_val, sourcefile, sourceline, pending_restart';
const settingsView = `SELECT ${settingsColumns} FROM pg_show_all_settings() a(${settingsColumns});`;
const settingsDefinitions = Object.freeze([
  settingsView,
  `CREATE RULE "_RETURN" AS ON SELECT TO pg_catalog.pg_settings DO INSTEAD ${settingsView}`,
  'CREATE RULE pg_settings_n AS ON UPDATE TO pg_catalog.pg_settings DO INSTEAD NOTHING;',
  'CREATE RULE pg_settings_u AS ON UPDATE TO pg_catalog.pg_settings WHERE (new.name = old.name) DO SELECT set_config(old.name, new.setting, false) AS set_config;',
]);
const manifestPin = '91489a66ff4a268c88ddf766a9199fded15b161e0b48ba40d051289b1f28dca1';
const keyOverrides = {
  court_slot_locks: 'booking_slot_id::text', facility_amenities: "facility_id||':'||amenity_id",
  bank_accounts: 'facility_id::text', cancellation_policies: 'facility_id::text', favorites: "user_id||':'||facility_id",
};
const scopeTables = 'notifications review_images reviews payment_proofs refunds court_slot_locks booking_slots bookings booking_series court_blocks facility_images price_rules facility_amenities bank_accounts cancellation_policies favorites courts facilities'.split(' ');

export function cleanupScope(bytes) {
  if (hash(bytes) !== manifestPin) throw new Error('PHASE15_MANIFEST_PIN_MISMATCH');
  const doc = JSON.parse(bytes);
  if (doc.approved !== false || doc.projectRef !== projectRef || doc.total !== 493) throw new Error('PHASE15_MANIFEST_SCOPE_INVALID');
  const queries = scopeTables.map((table, i) => {
    const key = keyOverrides[table] ?? 'id::text';
    const sql = `SELECT '${table}' AS item,
      (SELECT count(*)::int FROM (SELECT ${key} FROM public.${table} EXCEPT ALL SELECT unnest($${i + 1}::text[])) AS a) AS extra,
      (SELECT count(*)::int FROM (SELECT unnest($${i + 1}::text[]) EXCEPT ALL SELECT ${key} FROM public.${table}) AS b) AS missing`;
    return sql;
  });
  return { sql: queries.join(' UNION ALL ') + ' ORDER BY item', values: scopeTables.map(table => doc.deleteIds[table]) };
}

// Definitions are hashed locally and are never printed. Force schema qualification
// through a fixed search_path in the surrounding transaction.
export const catalogSql = `
  SELECT json_build_array('relation',c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity)::text AS row
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
  UNION ALL
  SELECT json_build_array('column',c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,
   a.attgenerated,coll.collname,pg_get_expr(d.adbin,d.adrelid))::text
  FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum LEFT JOIN pg_collation coll ON coll.oid=a.attcollation
  WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND a.attnum>0 AND NOT a.attisdropped
  UNION ALL
  SELECT json_build_array('constraint',c.relname,k.conname,k.contype,pg_get_constraintdef(k.oid),k.convalidated,
   k.condeferrable,k.condeferred,k.conislocal,k.coninhcount,k.connoinherit)::text
  FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
  UNION ALL
  SELECT json_build_array('index',c.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready,i.indisunique)::text
  FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
  UNION ALL
  SELECT json_build_array('enum',t.typname,e.enumsortorder,e.enumlabel)::text
  FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'
  UNION ALL
  SELECT json_build_array('sequence',sequencename,data_type,start_value,min_value,max_value,increment_by,cycle,cache_size)::text
  FROM pg_sequences WHERE schemaname='public'
  UNION ALL
  SELECT json_build_array('view',c.relname,pg_get_viewdef(c.oid))::text FROM pg_class c
  JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('v','m')
  UNION ALL
  SELECT json_build_array('routine',p.proname,p.prokind,pg_get_function_identity_arguments(p.oid),
    CASE WHEN p.prokind<>'a' THEN pg_get_functiondef(p.oid) END)::text
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
  UNION ALL
  SELECT json_build_array('trigger',c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid))::text
  FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND NOT t.tgisinternal
  UNION ALL
  SELECT json_build_array('policy',tablename,policyname,permissive,roles,cmd,qual,with_check)::text
  FROM pg_policies WHERE schemaname='public'
`;

export function canonicalizePhase15Catalog(rows) {
  return Buffer.from(JSON.stringify(rows.map(item => item.row).sort((a,b) => Buffer.compare(Buffer.from(a),Buffer.from(b)))));
}

function fingerprintPermissionError(code, findings) {
  return Object.assign(new Error(code), { code: '42501', fingerprintPermissionFindings: findings });
}

async function fingerprintQuery(query, sql, target) {
  try {
    return await query(sql);
  } catch (error) {
    if (error?.code !== '42501') throw error;
    // The driver error may contain SQL or other private data. Only emit our
    // fixed operation label and validated catalog identifier.
    throw fingerprintPermissionError('PHASE15_FINGERPRINT_STATEMENT_DENIED', [
      { ...target, source: 'STATEMENT_DENIED', missingPrivileges: null },
    ]);
  }
}

export async function phase15DataFingerprint(query) {
  const inventory = await fingerprintQuery(query, `
    SELECT c.relname AS name,
      CASE WHEN c.relkind='S' THEN 'sequence' ELSE 'table' END AS kind,
      pg_catalog.has_schema_privilege(current_user,n.oid,'USAGE') AS schema_usage,
      CASE WHEN c.relkind='S' THEN pg_catalog.has_sequence_privilege(current_user,c.oid,'SELECT')
           WHEN c.relkind IN ('r','p') THEN pg_catalog.has_table_privilege(current_user,c.oid,'SELECT')
           ELSE false END AS object_select
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p','S')
    ORDER BY CASE WHEN c.relkind='S' THEN 1 ELSE 0 END, c.relname COLLATE "C"
  `, { statement: 'READ_FINGERPRINT_INVENTORY' });
  const tables = inventory.filter(row => row.kind === 'table');
  const sequences = inventory.filter(row => row.kind === 'sequence');
  if (inventory.length !== 47 || tables.length !== 26 || sequences.length !== 21
      || new Set(inventory.map(row => row.name)).size !== 47) throw new Error('PHASE15_DATA_INVENTORY_MISMATCH');
  const quote = name => {
    if (!/^[a-z_][a-z_0-9]*$/.test(name)) throw new Error('PHASE15_DATA_IDENTIFIER_REJECTED');
    return `public."${name}"`;
  };
  const targets = inventory.map(row => {
    const object = quote(row.name);
    if (typeof row.schema_usage !== 'boolean' || typeof row.object_select !== 'boolean') {
      throw new Error('PHASE15_FINGERPRINT_ACL_EVIDENCE_INVALID');
    }
    const statement = row.kind === 'sequence' ? 'READ_SEQUENCE_LAST_VALUE_IS_CALLED' : 'READ_TABLE_ROW_DIGEST';
    const requiredPrivilege = `SELECT ON ${row.kind.toUpperCase()}`;
    const missingPrivileges = [
      ...(!row.schema_usage ? ['USAGE ON SCHEMA public'] : []),
      ...(!row.object_select ? [requiredPrivilege] : []),
    ];
    return { statement, object, kind: row.kind, requiredPrivilege, missingPrivileges };
  });
  const missing = targets.filter(target => target.missingPrivileges.length);
  if (missing.length) throw fingerprintPermissionError('PHASE15_FINGERPRINT_PRIVILEGES_MISSING',
    missing.map(target => ({ ...target, source: 'EFFECTIVE_ACL' })));

  const fingerprint = [];
  for (const [index, { name }] of tables.entries()) {
    const [row] = await fingerprintQuery(query, `SELECT count(*)::text AS count,
      encode(sha256(convert_to(coalesce(string_agg(to_jsonb(t)::text, E'\\n' ORDER BY to_jsonb(t)::text COLLATE "C"),''),'UTF8')),'hex') AS digest FROM ${quote(name)} t`, targets[index]);
    if (!row || !/^\d+$/.test(row.count) || !/^[a-f0-9]{64}$/.test(row.digest)) throw new Error('PHASE15_FINGERPRINT_TABLE_RESULT_INVALID');
    fingerprint.push({ kind: 'table', name, ...row });
  }
  for (const [index, { name }] of sequences.entries()) {
    const [row] = await fingerprintQuery(query, `SELECT last_value::text AS last_value, is_called FROM ${quote(name)}`, targets[tables.length + index]);
    if (!row || !/^-?\d+$/.test(row.last_value) || typeof row.is_called !== 'boolean') throw new Error('PHASE15_FINGERPRINT_SEQUENCE_RESULT_INVALID');
    fingerprint.push({ kind: 'sequence', name, digest: hash(JSON.stringify([row.last_value, row.is_called])) });
  }
  return fingerprint;
}

export function phase15CatalogEntryDigests(rows) {
  return JSON.parse(canonicalizePhase15Catalog(rows)).map(raw => {
    const [kind, object, third, fourth] = JSON.parse(raw);
    const qualifier = kind === 'column' || kind === 'enum' ? fourth
      : kind === 'index' ? /^CREATE (?:UNIQUE )?INDEX ("(?:[^"]|"")+"|\S+) ON /.exec(third)?.[1]
      : ['constraint', 'trigger', 'policy'].includes(kind) ? third : null;
    return { kind, object, qualifier: qualifier ?? null, sha256: hash(raw) };
  });
}

export async function inspectHosted(client, env) {
  const report = {};
  let open = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    open = true;
    await client.query("SET LOCAL statement_timeout = '8s'; SET LOCAL lock_timeout = '2s'; SET LOCAL search_path = pg_catalog");
    const { rows: [identity] } = await client.query(`
      SELECT current_database()='postgres' AND current_user='production_auditor' AND session_user=current_user
        AND inet_server_port()=5432 AND current_setting('transaction_read_only')='on'
        AND current_setting('transaction_isolation')='repeatable read' AS valid,
        (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls,
        EXISTS (SELECT FROM pg_roles r WHERE r.rolname=current_user
          AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
          AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.member=r.oid)) AS actor,
        NOT has_database_privilege(current_user,current_database(),'CREATE,TEMP')
          AND NOT has_schema_privilege(current_user,'public','CREATE') AS no_create,
        current_database()='postgres' AS database_match,
        current_user='production_auditor' AND session_user=current_user AS role_match,
        inet_server_port()=5432 AS port_match,
        current_setting('transaction_read_only')='on' AS read_only,
        current_setting('transaction_isolation')='repeatable read' AS repeatable_read,
        (SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
          FROM pg_catalog.pg_roles WHERE rolname=current_user) AS role_attributes_safe,
        NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles r ON r.oid=m.member
          WHERE r.rolname=current_user) AS no_outbound_memberships,
        NOT has_database_privilege(current_user,current_database(),'CREATE') AS no_database_create,
        NOT has_schema_privilege(current_user,'public','CREATE') AS no_public_schema_create,
        NOT has_database_privilege(current_user,current_database(),'TEMP') AS no_effective_temp
    `);
    report.identity = identity?.valid === true && identity?.tls === true;
    const predicates = {
      database: statusOf(identity?.database_match),
      role: statusOf(identity?.role_match),
      port: statusOf(identity?.port_match),
      direct_host: statusOf(client.connectionParameters?.host === host),
      server_tls: statusOf(identity?.tls),
      client_tls_verify_full: 'NOT_EVALUATED',
      read_only: statusOf(identity?.read_only),
      repeatable_read: statusOf(identity?.repeatable_read),
      role_attributes: statusOf(identity?.role_attributes_safe),
      outbound_memberships_absent: statusOf(identity?.no_outbound_memberships),
      database_create_absent: statusOf(identity?.no_database_create),
      public_schema_create_absent: statusOf(identity?.no_public_schema_create),
      fresh_namespace: 'NOT_EVALUATED',
      public_only_temp: 'NOT_EVALUATED',
      persistent_write_acl_absent: 'NOT_EVALUATED',
      executable_definer_or_routine_ownership_absent: 'NOT_EVALUATED',
    };
    // This diagnostic never feeds the acceptance branch.
    if (client.connectionParameters?.host === host) {
      try {
        verifyClientTls(client, host);
        predicates.client_tls_verify_full = 'PASS';
      } catch {
        predicates.client_tls_verify_full = 'FAIL';
      }
    }
    report.sessionPredicates = predicates;
    // The existing no-CREATE / no-TEMP path remains authoritative by default.
    // The Phase 15 operator-approved exception is available only to the exact
    // verified direct connection and only after positive, fail-closed evidence.
    let reviewedTemp = false;
    if (report.identity && identity.actor === true && identity.no_create === false
        && client.connectionParameters?.host === host) {
      verifyClientTls(client, host);
      const { rows: [evidence] } = await client.query(`
        WITH verified_settings AS MATERIALIZED (
          SELECT c.oid FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='pg_catalog' AND c.relname='pg_settings' AND c.relkind='v'
            AND current_setting('server_version_num')='170006'
            AND pg_get_userbyid(c.relowner)='supabase_admin' AND NOT pg_has_role(current_user,c.relowner,'USAGE')
            AND c.reloptions IS NULL
            AND btrim(regexp_replace(pg_get_viewdef(c.oid,false),'[[:space:]]+',' ','g'))=$1
            AND NOT EXISTS (SELECT FROM pg_catalog.pg_trigger t WHERE t.tgrelid=c.oid)
            AND (SELECT count(*) FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid)=3
            AND (SELECT count(*) FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid AND r.ev_enabled='O'
              AND btrim(regexp_replace(pg_get_ruledef(r.oid,false),'[[:space:]]+',' ','g')) IN ($2,$3,$4))=3
            AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
              WHERE p.pronamespace=n.oid AND l.lanname='internal' AND NOT p.prosecdef AND p.proconfig IS NULL
              AND ((p.oid=2078 AND p.proname='set_config' AND p.prosrc='set_config_by_name'
                    AND p.proargtypes='25 25 16'::oidvector AND p.prorettype='pg_catalog.text'::regtype AND NOT p.proretset)
                OR (p.oid=2084 AND p.proname='pg_show_all_settings' AND p.prosrc='show_all_settings'
                    AND p.pronargs=0 AND p.prorettype='pg_catalog.record'::regtype AND p.proretset)))=2
            AND (SELECT array_agg(x.privilege_type ORDER BY x.privilege_type)
              FROM aclexplode(c.relacl) x WHERE x.grantee=0 AND NOT x.is_grantable)=ARRAY['SELECT','UPDATE']::text[]
            AND NOT EXISTS (SELECT FROM aclexplode(c.relacl) x
              WHERE CASE WHEN x.grantee=0 THEN x.is_grantable OR x.privilege_type NOT IN ('SELECT','UPDATE')
                         ELSE pg_has_role(current_user,x.grantee,'USAGE') END)
            AND NOT EXISTS (SELECT FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attacl IS NOT NULL)
            AND NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=current_user AND r.rolsuper)
            AND NOT EXISTS (SELECT FROM pg_catalog.pg_parameter_acl p CROSS JOIN LATERAL aclexplode(p.paracl) x
              WHERE x.privilege_type='ALTER SYSTEM'
                AND CASE WHEN x.grantee=0 THEN true ELSE pg_has_role(current_user,x.grantee,'USAGE') END)
            AND NOT EXISTS (SELECT FROM pg_catalog.pg_show_all_settings() s
              WHERE has_parameter_privilege(current_user,s.name,'ALTER SYSTEM'))
        )
        SELECT pg_my_temp_schema() = 0 AS fresh_namespace,
          has_database_privilege(current_user,current_database(),'TEMP') AND EXISTS (
            SELECT FROM pg_catalog.pg_database d
            WHERE d.datname=current_database() AND NOT pg_has_role(current_user,d.datdba,'USAGE')
              AND EXISTS (SELECT FROM aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) x
                WHERE x.grantee=0 AND x.privilege_type='TEMPORARY' AND x.is_grantable=false)
              AND NOT EXISTS (SELECT FROM aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) x
                JOIN pg_catalog.pg_roles r ON r.oid=x.grantee
                WHERE r.rolname=current_user AND x.privilege_type='TEMPORARY')
          ) AS public_only,
          NOT has_database_privilege(current_user,current_database(),'CREATE')
          AND NOT EXISTS (SELECT FROM pg_catalog.pg_namespace n
            WHERE has_schema_privilege(current_user,n.oid,'CREATE') OR pg_has_role(current_user,n.nspowner,'USAGE'))
          AND NOT EXISTS (SELECT FROM pg_catalog.pg_class c
            WHERE pg_has_role(current_user,c.relowner,'USAGE')
              OR CASE WHEN c.relkind='S' THEN has_sequence_privilege(current_user,c.oid,'USAGE,UPDATE')
                 WHEN c.relkind IN ('r','p','v','m','f') THEN
                   has_table_privilege(current_user,c.oid,'INSERT,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
                   OR (has_table_privilege(current_user,c.oid,'UPDATE') AND c.oid NOT IN (SELECT oid FROM verified_settings))
                   OR EXISTS (SELECT FROM pg_catalog.pg_attribute a
                     WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
                       AND (has_column_privilege(current_user,c.oid,a.attnum,'INSERT,REFERENCES')
                         OR (has_column_privilege(current_user,c.oid,a.attnum,'UPDATE') AND c.oid NOT IN (SELECT oid FROM verified_settings))))
                 ELSE false END
          ) AS no_persistent_write_acl,
          NOT EXISTS (SELECT FROM pg_catalog.pg_proc p
            WHERE pg_has_role(current_user,p.proowner,'USAGE')
              OR (p.prosecdef AND has_schema_privilege(current_user,p.pronamespace,'USAGE')
                  AND has_function_privilege(current_user,p.oid,'EXECUTE'))
          ) AS no_executable_definer
      `, settingsDefinitions);
      reviewedTemp = evidence?.fresh_namespace === true && evidence.public_only === true
        && evidence.no_persistent_write_acl === true && evidence.no_executable_definer === true;
      predicates.fresh_namespace = statusOf(evidence?.fresh_namespace);
      predicates.public_only_temp = statusOf(evidence?.public_only);
      predicates.persistent_write_acl_absent = statusOf(evidence?.no_persistent_write_acl);
      predicates.executable_definer_or_routine_ownership_absent = statusOf(evidence?.no_executable_definer);
      report.tempPolicy = reviewedTemp ? 'PHASE15_PUBLIC_ONLY_VERIFIED' : 'BLOCKED';
    }
    report.auditor = identity?.actor === true && (identity?.no_create === true || reviewedTemp);
    if (!report.identity || !report.auditor) {
      throw Object.assign(new Error('PHASE15_SESSION_REJECTED'), {
        sessionPredicates: predicates,
        failedPredicates: Object.keys(predicates).filter(key => predicates[key] === 'FAIL'),
        tempAccess: identity?.no_effective_temp === true ? 'ABSENT' : identity?.no_effective_temp === false ? 'PRESENT' : 'UNKNOWN',
      });
    }
    const { rows: [privileges] } = await client.query(`
      SELECT bool_and(has_table_privilege(current_user,c.oid,'SELECT')) AS readable,
      bool_or(has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR EXISTS(SELECT FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
          AND has_column_privilege(current_user,c.oid,a.attnum,'INSERT,UPDATE,REFERENCES'))
        OR c.relrowsecurity) AS unsafe
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p')
    `);
    if (privileges?.readable !== true || privileges?.unsafe !== false) throw new Error('PHASE15_AUDITOR_PRIVILEGES_REJECTED');

    const { rows: ledger } = await client.query(`SELECT migration_name AS name,checksum,finished_at IS NOT NULL AS finished,
      rolled_back_at IS NOT NULL AS "rolledBack" FROM public._prisma_migrations ORDER BY migration_name`);
    const { rows: definitions } = await client.query(catalogSql);
    const catalog = canonicalizePhase15Catalog(definitions);
    report.catalogSha256 = hash(catalog);
    if (env.PHASE15_DATA_FINGERPRINT === '1') {
      const query = async sql => (await client.query(sql)).rows;
      await fingerprintQuery(query, "SET LOCAL TimeZone='UTC'", { statement: 'SET_FINGERPRINT_TIMEZONE', object: 'TimeZone' });
      await fingerprintQuery(query, "SET LOCAL DateStyle='ISO, YMD'", { statement: 'SET_FINGERPRINT_DATESTYLE', object: 'DateStyle' });
      await fingerprintQuery(query, "SET LOCAL bytea_output='hex'", { statement: 'SET_FINGERPRINT_BYTEA_OUTPUT', object: 'bytea_output' });
      report.dataFingerprint = await phase15DataFingerprint(query);
    }
    if (env.PHASE15_CATALOG_DIAGNOSTICS === '1') report.catalogEntries = phase15CatalogEntryDigests(definitions);
    const observation = { projectRef, host, database: 'postgres', tlsVerifyFull: true, repeatableReadOnly: true,
      ledger, state: 'before', canonicalCatalog: catalog };
    // Report ledger diagnostics separately; only an independently pinned catalog can pass the release guard below.
    const expectedLedger = phase14ReleaseInventory(root).slice(0, 3);
    const observedLedger = new Map(ledger.map(row => [row.name, row]));
    const ledgerDifferences = expectedLedger.filter(item => {
      const row = observedLedger.get(item.name);
      const expected = item.name === phase14M2Proposal.migration ? phase14M2Proposal.hostedSha256 : item.sha256;
      return row?.checksum !== expected || row.finished !== true || row.rolledBack !== false;
    }).map(item => item.name);
    report.ledger = {
      status: ledger.length === 3 && ledgerDifferences.length === 0 ? 'M3_MATCH_WITH_PINNED_M2_PAIR' : 'MISMATCH',
      rows: ledger.length, mismatchedExpectedNames: ledgerDifferences,
    };
    report.catalog = 'REVIEW_PIN_REQUIRED';
    if (env.PHASE15_REVIEW_PATH && env.PHASE15_REVIEW_SHA256) {
      try {
        reviewPhase14ReleaseCandidate(root, { migrationDir: env.PHASE15_MIGRATIONS,
          reviewBytes: readFileSync(env.PHASE15_REVIEW_PATH), reviewSha256: env.PHASE15_REVIEW_SHA256, observation });
        report.catalog = 'PINNED_MATCH';
      } catch {
        report.catalog = 'REVIEW_MISMATCH';
      }
    }
    const scope = cleanupScope(readFileSync(new URL('../../docs/plans/phase13-cleanup.draft.json', import.meta.url)));
    const { rows: differences } = await client.query(scope.sql, scope.values);
    report.scope = differences;
    const { rows: [graph] } = await client.query(`
      WITH targets AS (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname=ANY($1::text[]))
      SELECT count(*)::int AS fks, count(*) FILTER(WHERE NOT convalidated)::int AS invalid,
        count(*) FILTER(WHERE confrelid IN (SELECT oid FROM targets) AND conrelid NOT IN (SELECT oid FROM targets))::int AS external,
        count(*) FILTER(WHERE confrelid IN (SELECT oid FROM targets) AND confdeltype NOT IN ('a','r'))::int AS unexpected_action
      FROM pg_constraint WHERE contype='f' AND (conrelid IN (SELECT oid FROM targets) OR confrelid IN (SELECT oid FROM targets))
    `, [scopeTables]);
    report.graph = graph;
    const { rows: [invariants] } = await client.query(`
      SELECT (SELECT count(*)::int FROM public.users WHERE id IN (297,1074) AND role='ADMIN' AND status='ACTIVE') AS admins,
        NOT EXISTS(SELECT FROM public.court_slot_locks l JOIN public.booking_slots s ON s.id=l.booking_slot_id
          JOIN public.bookings b ON b.id=s.booking_id WHERE l.court_id IS DISTINCT FROM b.court_id
          OR l.start_at IS DISTINCT FROM s.start_at OR s.end_at-s.start_at IS DISTINCT FROM interval '30 minutes'
          OR s.start_at<b.start_at OR s.end_at>b.end_at) AS locks,
        (SELECT count(*)::int FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND NOT t.tgisinternal AND t.tgenabled<>'D') AS user_triggers
    `, [scopeTables]);
    report.invariants = invariants;
    report.status = report.ledger.status === 'M3_MATCH_WITH_PINNED_M2_PAIR' && report.catalog === 'PINNED_MATCH' && differences.length === 18
      && differences.every(row => row.extra === 0 && row.missing === 0) && graph.fks === 35 && graph.invalid === 0
      && graph.external === 0 && graph.unexpected_action === 0 && invariants.admins === 2 && invariants.locks && invariants.user_triggers === 0
      ? 'PASS' : 'BLOCKED';
    return report;
  } finally {
    if (open) await client.query('ROLLBACK');
  }
}

async function main() {
  const env = process.env;
  if (!env.PHASE15_CA_PATH || !env.PHASE15_MIGRATIONS) throw new Error('PHASE15_INPUT_REQUIRED');
  verifyPhase14Package(root, env.PHASE15_MIGRATIONS);
  cleanupScope(readFileSync(new URL('../../docs/plans/phase13-cleanup.draft.json', import.meta.url)));
  const ca = readFileSync(env.PHASE15_CA_PATH, 'utf8');
  const certificate = new X509Certificate(ca);
  if (Date.now() < Date.parse(certificate.validFrom) || Date.now() > Date.parse(certificate.validTo)) {
    throw new Error('PHASE15_CA_EXPIRED_OR_NOT_YET_VALID');
  }
  if (process.argv.includes('--offline')) {
    console.log(JSON.stringify({ projectRef, scriptSha256, status: 'OFFLINE_PASS', approvedForHosted: false }));
    return;
  }
  const encoded = readFileSync(0, 'ascii').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error('PHASE15_PASSWORD_REQUIRED');
  const password = Buffer.from(encoded, 'base64').toString('utf8');
  const client = new pg.Client({ host, port: 5432, database: 'postgres', user, password,
    ssl: { ca, rejectUnauthorized: true, servername: host }, connectionTimeoutMillis: 10000, query_timeout: 12000,
    application_name: 'phase15-read-only-preflight' });
  try {
    await client.connect();
    verifyClientTls(client, host);
    const report = await inspectHosted(client, env);
    console.log(JSON.stringify({ projectRef, scriptSha256, ...report, rollback: 'PASS', approvedForHosted: false }));
    if (report.status !== 'PASS') process.exitCode = 2;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    const code = /^(?:PHASE1[45]_[A-Z_]+|PRODUCTION_AUDIT_TLS_FAILED)$/.test(error?.message ?? '') ? error.message : 'PHASE15_UNCLASSIFIED_FAILURE';
    const sqlstate = /^[0-9A-Z]{5}$/.test(error?.code ?? '') ? error.code : null;
    const diagnostics = code === 'PHASE15_SESSION_REJECTED' ? {
      sessionPredicates: error.sessionPredicates, failedPredicates: error.failedPredicates, tempAccess: error.tempAccess,
    } : code === 'PHASE15_FINGERPRINT_PRIVILEGES_MISSING' || code === 'PHASE15_FINGERPRINT_STATEMENT_DENIED'
      ? { fingerprintPermissionFindings: error.fingerprintPermissionFindings } : {};
    console.log(JSON.stringify({ projectRef, scriptSha256, status: 'BLOCKED', code, sqlstate, ...diagnostics, approvedForHosted: false }));
    process.exitCode = 1;
  });
}
