BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;

WITH session_identity AS (
  SELECT r.oid AS actor,
    current_database()='postgres' AND current_user='production_auditor' AND session_user=current_user
      AND inet_server_port()=5432 AND current_setting('transaction_read_only')='on'
      AND current_setting('transaction_isolation')='repeatable read'
      AND coalesce((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()),false) AS verified
  FROM pg_roles r WHERE r.rolname=current_user
), objects AS (
  SELECT 'database' AS kind, NULL::name AS schema_name, d.datname AS object_name,
    d.oid, d.datdba AS owner_oid, coalesce(d.datacl,acldefault('d',d.datdba)) AS acl, NULL::"char" AS relkind
  FROM pg_database d WHERE d.datname=current_database()
  UNION ALL
  SELECT 'schema', n.nspname, n.nspname, n.oid, n.nspowner, coalesce(n.nspacl,acldefault('n',n.nspowner)), NULL::"char"
  FROM pg_namespace n
  UNION ALL
  SELECT CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned_table' WHEN 'S' THEN 'sequence'
      WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view' WHEN 'f' THEN 'foreign_table'
      WHEN 'i' THEN 'index' WHEN 'I' THEN 'partitioned_index' WHEN 'c' THEN 'composite_type'
      WHEN 't' THEN 'toast_table' ELSE 'relation_'||c.relkind::text END,
    n.nspname,c.relname,c.oid,c.relowner,
    coalesce(c.relacl,acldefault(CASE WHEN c.relkind='S' THEN 's'::"char" ELSE 'r'::"char" END,c.relowner)),
    c.relkind
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
), object_hits AS (
  SELECT o.*, NULL::name AS column_name, NULL::aclitem[] AS column_acl, p.privilege
  FROM objects o
  CROSS JOIN LATERAL unnest(CASE
    WHEN o.kind='database' THEN ARRAY['CREATE']
    WHEN o.kind='schema' THEN ARRAY['CREATE','OWNERSHIP']
    WHEN o.relkind='S' THEN ARRAY['USAGE','UPDATE','OWNERSHIP']
    WHEN o.relkind IN ('r','p','v','m','f') THEN ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN','OWNERSHIP']
    ELSE ARRAY['OWNERSHIP'] END) p(privilege)
  WHERE CASE
    WHEN p.privilege='OWNERSHIP' THEN pg_has_role(current_user,o.owner_oid,'USAGE')
    WHEN o.kind='database' THEN has_database_privilege(current_user,o.oid,p.privilege)
    WHEN o.kind='schema' THEN has_schema_privilege(current_user,o.oid,p.privilege)
    WHEN o.relkind='S' THEN has_sequence_privilege(current_user,o.oid,p.privilege)
    WHEN o.relkind IN ('r','p','v','m','f') THEN has_table_privilege(current_user,o.oid,p.privilege)
    ELSE false END
), column_hits AS (
  SELECT o.*, a.attname AS column_name,a.attacl AS column_acl,p.privilege
  FROM objects o JOIN pg_attribute a ON o.relkind IN ('r','p','v','m','f') AND a.attrelid=o.oid
  CROSS JOIN unnest(ARRAY['INSERT','UPDATE','REFERENCES']) p(privilege)
  WHERE CASE WHEN o.relkind IN ('r','p','v','m','f') AND a.attnum>0 AND NOT a.attisdropped
    THEN has_column_privilege(current_user,o.oid,a.attnum,p.privilege) ELSE false END
), findings AS (
  SELECT h.schema_name,h.object_name,h.kind,h.column_name,h.privilege,
    pg_get_userbyid(h.owner_oid) AS owner,
    CASE WHEN h.schema_name IS NOT NULL THEN has_schema_privilege(current_user,h.schema_name,'USAGE') END AS auditor_has_schema_usage,
    h.owner_oid=i.actor AS auditor_is_owner,
    pg_has_role(current_user,h.owner_oid,'USAGE') AS auditor_has_owner_role,
    CASE WHEN h.privilege='OWNERSHIP' THEN jsonb_build_array(jsonb_build_object(
      'source',CASE WHEN h.owner_oid=i.actor THEN 'DIRECT_OWNERSHIP' ELSE 'INHERITED_OWNERSHIP' END))
    ELSE coalesce((SELECT jsonb_agg(s.details ORDER BY s.details::text) FROM (
      SELECT jsonb_build_object(
        'source',CASE WHEN x.grantee=0 THEN 'PUBLIC' WHEN x.grantee=i.actor THEN 'DIRECT' ELSE 'INHERITED' END,
        'acl_level',x.acl_level,
        'grantee',CASE WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END
      ) AS details
      FROM (
        SELECT 'OBJECT' AS acl_level,a.* FROM aclexplode(h.acl) a
        UNION ALL
        SELECT 'COLUMN',a.* FROM aclexplode(h.column_acl) a
      ) x
      WHERE x.privilege_type=h.privilege
        AND CASE WHEN x.grantee=0 THEN true ELSE pg_has_role(current_user,x.grantee,'USAGE') END
    ) s),'[]'::jsonb) END AS privilege_sources
  FROM (SELECT * FROM object_hits UNION ALL SELECT * FROM column_hits) h
  CROSS JOIN session_identity i WHERE i.verified
)
SELECT jsonb_build_object(
  'session_verified',coalesce((SELECT verified FROM session_identity),false),
  'failed_privilege_checks',(SELECT count(*) FROM findings),
  'findings',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY schema_name,object_name,kind,column_name,privilege) FROM findings f),'[]'::jsonb)
);

ROLLBACK;
