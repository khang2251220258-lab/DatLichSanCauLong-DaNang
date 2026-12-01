BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;
SET LOCAL TimeZone = 'UTC';
SET LOCAL DateStyle = 'ISO, YMD';
SET LOCAL bytea_output = 'hex';

-- Portable data: every row of every public table, including the complete ledger.
-- Per-row hashes allow ordering without copying raw rows into client output.
SELECT format($sql$
  SELECT jsonb_build_object('kind','table','relation',%L,'count',count(*),'sha256',
    encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h COLLATE "C"),''),'UTF8')),'hex'))
  FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS h
    FROM public.%I t) hashed
$sql$, c.relname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p')
ORDER BY c.relname COLLATE "C"
\gexec

SELECT format($sql$
  SELECT jsonb_build_object('kind','sequence','relation',%L,'sha256',
    encode(sha256(convert_to(jsonb_build_array(last_value,is_called)::text,'UTF8')),'hex'))
  FROM public.%I
$sql$, c.relname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind='S'
ORDER BY c.relname COLLATE "C"
\gexec
ROLLBACK;
