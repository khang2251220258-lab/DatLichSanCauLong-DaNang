BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;

WITH actor AS (
  SELECT oid, rolsuper, current_database()='postgres' AND current_user='production_auditor'
    AND session_user=current_user AND inet_server_port()=5432
    AND current_setting('transaction_read_only')='on'
    AND current_setting('transaction_isolation')='repeatable read'
    AND coalesce((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()),false) AS verified
  FROM pg_roles WHERE rolname=current_user
), target AS (
  SELECT c.oid,c.relkind,c.relowner,c.relacl,c.reloptions
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN actor a
  WHERE n.nspname='pg_catalog' AND c.relname='pg_settings' AND a.verified
), rules AS (
  SELECT r.oid,r.rulename,r.ev_type::text AS event,r.is_instead,r.ev_enabled::text AS enabled,
    pg_get_ruledef(r.oid,false) AS definition
  FROM pg_rewrite r JOIN target t ON t.oid=r.ev_class
), triggers AS (
  SELECT tgname,tgisinternal,tgenabled::text AS enabled
  FROM pg_trigger g JOIN target t ON t.oid=g.tgrelid
), rewrite_functions AS (
  SELECT DISTINCT r.rulename,n.nspname AS schema_name,p.proname,
    pg_get_function_identity_arguments(p.oid) AS argument_types,p.prosecdef,p.prolang,
    p.prosrc IN ('show_all_settings','set_config_by_name') AS known_builtin_symbol
  FROM rules r JOIN pg_depend d ON d.classid='pg_catalog.pg_rewrite'::regclass AND d.objid=r.oid
  JOIN pg_proc p ON d.refclassid='pg_catalog.pg_proc'::regclass AND p.oid=d.refobjid
  JOIN pg_namespace n ON n.oid=p.pronamespace
), grants AS (
  SELECT NULL::name AS column_name,x.* FROM target t
  CROSS JOIN LATERAL aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) x
  UNION ALL
  SELECT c.attname,x.* FROM pg_attribute c JOIN target t ON t.oid=c.attrelid
  CROSS JOIN LATERAL aclexplode(c.attacl) x
  WHERE c.attnum>0 AND NOT c.attisdropped
), effective_grants AS (
  SELECT g.column_name,g.privilege_type,g.is_grantable,
    CASE WHEN g.grantee=0 THEN 'PUBLIC' WHEN g.grantee=a.oid THEN 'DIRECT' ELSE 'INHERITED' END AS source
  FROM grants g CROSS JOIN actor a
  WHERE CASE WHEN g.grantee=0 THEN true ELSE pg_has_role(a.oid,g.grantee,'USAGE') END
), alter_system_acl AS (
  SELECT DISTINCT p.parname
  FROM pg_parameter_acl p CROSS JOIN LATERAL aclexplode(p.paracl) x CROSS JOIN actor a
  WHERE a.verified AND x.privilege_type='ALTER SYSTEM'
    AND CASE WHEN x.grantee=0 THEN true ELSE pg_has_role(a.oid,x.grantee,'USAGE') END
), loaded_alter_system AS (
  SELECT s.name FROM pg_catalog.pg_show_all_settings() s CROSS JOIN actor a
  WHERE a.verified AND has_parameter_privilege(current_user,s.name,'ALTER SYSTEM')
)
SELECT jsonb_build_object(
  'session_verified',coalesce((SELECT verified FROM actor),false),
  'server_version_num',current_setting('server_version_num'),
  'view',(SELECT jsonb_build_object(
    'relkind',t.relkind::text,'owner',pg_get_userbyid(t.relowner),'auditor_has_owner_role',pg_has_role(current_user,t.relowner,'USAGE'),
    'options',t.reloptions,'definition',pg_get_viewdef(t.oid,false))
    FROM target t),
  'rules',coalesce((SELECT jsonb_agg(to_jsonb(r)-'oid' ORDER BY rulename) FROM rules r),'[]'::jsonb),
  'triggers',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY tgname) FROM triggers g),'[]'::jsonb),
  'rewrite_functions',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY rulename,schema_name,proname,argument_types) FROM rewrite_functions f),'[]'::jsonb),
  'expected_builtin_signatures',(SELECT jsonb_agg(jsonb_build_object(
    'oid',p.oid,'name',p.proname,'language',l.lanname,'security_definer',p.prosecdef,
    'source_matches',CASE p.oid WHEN 2078 THEN p.prosrc='set_config_by_name' WHEN 2084 THEN p.prosrc='show_all_settings' END
  ) ORDER BY p.oid) FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
    WHERE p.pronamespace='pg_catalog'::regnamespace AND p.oid IN (2078,2084)),
  'effective_acl_sources',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY column_name,privilege_type,source) FROM effective_grants g),'[]'::jsonb),
  'loaded_alter_system_count',(SELECT count(*) FROM loaded_alter_system),
  'alter_system_acl_count',(SELECT count(*) FROM alter_system_acl),
  'is_superuser',(SELECT rolsuper FROM actor)
);

ROLLBACK;
