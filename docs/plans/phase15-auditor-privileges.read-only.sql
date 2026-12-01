BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;

WITH database_acl AS (
  SELECT a.grantee, a.privilege_type
  FROM pg_database d
  CROSS JOIN LATERAL aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
  WHERE d.datname = current_database()
), table_checks AS (
  SELECT c.relname AS table_name,
    has_table_privilege(current_user,c.oid,'SELECT') AS can_select,
    array_remove(ARRAY[
      CASE WHEN has_table_privilege(current_user,c.oid,'INSERT') THEN 'INSERT' END,
      CASE WHEN has_table_privilege(current_user,c.oid,'UPDATE') THEN 'UPDATE' END,
      CASE WHEN has_table_privilege(current_user,c.oid,'DELETE') THEN 'DELETE' END,
      CASE WHEN has_table_privilege(current_user,c.oid,'TRUNCATE') THEN 'TRUNCATE' END,
      CASE WHEN has_table_privilege(current_user,c.oid,'REFERENCES') THEN 'REFERENCES' END,
      CASE WHEN has_table_privilege(current_user,c.oid,'TRIGGER') THEN 'TRIGGER' END,
      CASE WHEN has_table_privilege(current_user,c.oid,'MAINTAIN') THEN 'MAINTAIN' END
    ],NULL) AS unsafe_table_privileges,
    (SELECT count(*) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
      AND has_column_privilege(current_user,c.oid,a.attnum,'INSERT,UPDATE,REFERENCES')) AS unsafe_columns,
    c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p')
), role_impact AS (
  SELECT r.rolname, r.rolcanlogin, has_database_privilege(r.oid,current_database(),'TEMP') AS effective_temp,
    r.rolsuper OR EXISTS (
      SELECT FROM database_acl a WHERE a.privilege_type='TEMPORARY'
      AND CASE WHEN a.grantee=0 THEN false ELSE pg_has_role(r.oid,a.grantee,'USAGE') END
    ) AS temp_without_public
  FROM pg_roles r
), known_roles AS (
  SELECT rolname, effective_temp, temp_without_public
  FROM role_impact
  WHERE rolname IN ('postgres','supabase_admin','supabase_etl_admin','supabase_storage_admin',
    'supabase_auth_admin','dashboard_user','authenticator','anon','authenticated','service_role','production_auditor')
)
SELECT jsonb_build_object(
  'correct_session', current_database()='postgres' AND current_user='production_auditor' AND session_user=current_user
    AND inet_server_port()=5432 AND current_setting('transaction_read_only')='on'
    AND current_setting('transaction_isolation')='repeatable read'
    AND coalesce((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()),false),
  'role_attributes_safe', (SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
    FROM pg_roles WHERE rolname=current_user),
  'outbound_memberships', (SELECT count(*) FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=current_user),
  'database_create', has_database_privilege(current_user,current_database(),'CREATE'),
  'public_schema_create', has_schema_privilege(current_user,'public','CREATE'),
  'effective_temp', has_database_privilege(current_user,current_database(),'TEMP'),
  'public_temp', EXISTS(SELECT FROM database_acl WHERE grantee=0 AND privilege_type='TEMPORARY'),
  'auditor_temp_without_public', (SELECT temp_without_public FROM role_impact WHERE rolname=current_user),
  'public_table_count', (SELECT count(*) FROM table_checks),
  'all_public_tables_selectable', coalesce((SELECT bool_and(can_select) FROM table_checks),false),
  'unsafe_public_tables', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY table_name) FROM table_checks t
    WHERE NOT can_select OR cardinality(unsafe_table_privileges)>0 OR unsafe_columns>0 OR rls_enabled OR rls_forced),'[]'::jsonb),
  'login_roles_relying_on_public_temp', (SELECT count(*) FROM role_impact WHERE rolcanlogin AND effective_temp AND NOT temp_without_public),
  'known_role_impact', coalesce((SELECT jsonb_agg(to_jsonb(k) ORDER BY rolname) FROM known_roles k),'[]'::jsonb)
);

ROLLBACK;
