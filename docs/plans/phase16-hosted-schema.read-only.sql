BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
SET LOCAL search_path=pg_catalog;

DO $identity$
BEGIN
  IF current_database()<>'postgres' OR current_user<>'production_auditor' OR session_user<>current_user
    OR inet_server_port() IS DISTINCT FROM 5432 OR current_setting('transaction_read_only')<>'on'
    OR current_setting('transaction_isolation')<>'repeatable read'
    OR NOT coalesce((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()),false)
  THEN RAISE EXCEPTION 'PHASE16_TARGET_REJECTED'; END IF;
END $identity$;

WITH expected_ledger(name,checksum) AS (VALUES
  ('20260922000000_init','88e951537a8d1041d9aff1575cb4bf385ccd460d83fa59f8569d694df72b0d42'),
  ('20261015000000_booking_v2_foundation','0974f5b169a465c8aaeff71eaade9aa196feb2079fbb834265333bddb21e0425'),
  ('20261017000000_recurring_booking_foundation','973b455861ed0643092565a1010bda94dce06390396fe9de2eab3c47fe14ccf3'),
  ('20261027000000_booking_v3_reconciliation','b06560b990665cecbfd27874cf51feefc105f13925113e19e21c040993e893e3'),
  ('20261028000000_booking_v3_vietqr_notification','fb41a4f4a122f16e4ce79023bc6c3c8bdc57de1947d715ad9f3db536b106f99e'),
  ('20261029000000_booking_v3_notification_events','ca8bfd582f80485515d0d1298f7003d966cedb9e4667fd7b9fb45d56a2790f67'),
  ('20261030000000_booking_v3_direct_contact','c1171d0fbbe9125d57bf69534826dfa5851720c736a978342afade4fd116823a'),
  ('20261115000000_demo_facility_preview_metadata','13cb04fad24724427f48dd223aefffc8cf67c3a2efe8a8dbe30da00eb212d679'),
  ('20261124000000_recurring_booking_v3_direct','7e9a101345ab2c3ca0c674a4015d53ade06cfa29a36e6451d12fc47b66717e1e'),
  ('20261125000009_migration9_series_hardening','8b8c24c55d8b6f4966b1e83d0a799cf1819071177569a4f747aedcf45c47c8e5'),
  ('20261125000010_business_scope_v2_foundation','23bf602a8a73abaa9a02b7d6bfd6e08b8a0f189ed31f138e3a2a686935362aa3'),
  ('20261125000011_exclusive_roles','32690812fdd1da42d584fee65296258696db3c17b6364e05ab2c94ef84008947'),
  ('20261125000012_owner_profile_provenance','022f9ebdbe0813fdbca35876295d03e9a92d3f624a79a0e45f204e21ce44b6ec')
), expected_tables(name) AS (
  SELECT unnest(ARRAY['users','auth_sessions','password_reset_tokens','owner_profiles','owner_requests',
    'facilities','facility_images','image_assets','courts','amenities','facility_amenities','price_rules',
    'cancellation_policies','bank_accounts','bookings','booking_reconciliation_events','booking_series',
    'booking_slots','court_slot_locks','payment_proofs','refunds','court_blocks','favorites','reviews',
    'review_images','notifications','content_pages'])
), actual_tables AS (
  SELECT tablename::text AS name FROM pg_catalog.pg_tables WHERE schemaname='public' AND tablename<>'_prisma_migrations'
), expected_checks(relation,name) AS (VALUES
  ('booking_series','booking_series_v3_variant_present_check'),
  ('booking_series','booking_series_cancel_actor_present_check'),
  ('bookings','bookings_contract_check'),('booking_series','booking_series_contract_check'),
  ('facilities','facilities_booking_terms_check'),('owner_profiles','owner_profiles_provenance_check'),
  ('users','m02_users_role_check')
), expected_triggers(relation,name) AS (VALUES
  ('bookings','bookings_guard_terms_snapshot'),('booking_series','booking_series_guard_terms_snapshot'),
  ('owner_profiles','owner_profiles_verify_provisioner')
), expected_users(id,role) AS (VALUES
  (297,'ADMIN'),(1074,'ADMIN'),(298,'OWNER'),(299,'OWNER'),(639,'OWNER'),(1071,'CUSTOMER'),(1072,'CUSTOMER')
), result AS (
  SELECT
    (SELECT count(*) FROM public._prisma_migrations)=13
      AND NOT EXISTS (SELECT FROM expected_ledger e LEFT JOIN public._prisma_migrations m
        ON m.migration_name=e.name AND m.checksum=e.checksum AND m.finished_at IS NOT NULL
          AND m.rolled_back_at IS NULL WHERE m.id IS NULL) AS ledger_exact,
    NOT EXISTS (SELECT name FROM expected_tables EXCEPT SELECT name FROM actual_tables)
      AND NOT EXISTS (SELECT name FROM actual_tables EXCEPT SELECT name FROM expected_tables) AS tables_exact,
    NOT EXISTS (SELECT FROM expected_checks e WHERE NOT EXISTS (
      SELECT FROM pg_catalog.pg_constraint c WHERE c.conrelid=to_regclass('public.'||e.relation)
        AND c.conname=e.name AND c.contype='c' AND c.convalidated)) AS successor_checks,
    NOT EXISTS (SELECT FROM expected_triggers e WHERE NOT EXISTS (
      SELECT FROM pg_catalog.pg_trigger t WHERE t.tgrelid=to_regclass('public.'||e.relation)
        AND t.tgname=e.name AND NOT t.tgisinternal AND t.tgenabled IN ('O','A'))) AS successor_triggers,
    EXISTS (SELECT FROM pg_catalog.pg_constraint c WHERE c.conrelid='public.court_slot_locks'::regclass
      AND c.contype='p' AND c.convalidated AND pg_get_constraintdef(c.oid)='PRIMARY KEY (court_id, start_at)')
      AND EXISTS (SELECT FROM pg_catalog.pg_index i WHERE i.indrelid='public.court_slot_locks'::regclass
       AND i.indisunique AND i.indisvalid AND i.indpred IS NULL AND i.indnkeyatts=1
       AND pg_get_indexdef(i.indexrelid,1,true)='booking_slot_id')
      AND (SELECT count(*) FROM pg_catalog.pg_constraint c WHERE c.conrelid='public.court_slot_locks'::regclass
        AND c.contype='f' AND c.convalidated AND c.confupdtype='r' AND c.confdeltype='r'
        AND ((c.conname='court_slot_locks_court_id_fkey' AND c.confrelid='public.courts'::regclass)
          OR (c.conname='court_slot_locks_booking_slot_id_fkey' AND c.confrelid='public.booking_slots'::regclass)))=2
      AND NOT EXISTS (SELECT FROM public.court_slot_locks) AS slot_lock_invariants,
    NOT EXISTS (SELECT FROM expected_users e LEFT JOIN public.users u ON u.id=e.id AND u.role=e.role AND u.status='ACTIVE'
      WHERE u.id IS NULL)
      AND (SELECT count(*) FROM public.users WHERE role='CUSTOMER')=18
      AND (SELECT count(*) FROM public.users WHERE role='OWNER')=3
      AND (SELECT count(*) FROM public.users WHERE role='ADMIN')=2
      AND (SELECT count(*) FROM public.owner_profiles WHERE user_id IN (298,299,639))=3 AS preserved_roles,
    NOT EXISTS (SELECT FROM public.auth_sessions WHERE user_id IN (298,299,639) AND revoked_at IS NULL) AS sessions_revoked,
    NOT EXISTS (SELECT FROM public.facilities) AND NOT EXISTS (SELECT FROM public.courts)
      AND NOT EXISTS (SELECT FROM public.bookings) AS cleanup_state
)
SELECT to_jsonb(result) || jsonb_build_object('status',
  CASE WHEN ledger_exact AND tables_exact AND successor_checks AND successor_triggers
    AND slot_lock_invariants AND preserved_roles AND sessions_revoked AND cleanup_state THEN 'PASS' ELSE 'BLOCKED' END)
FROM result;

-- Optional effective-privilege inventory for an existing proposed runtime actor.
-- Set the psql variable runtime_role; this query neither authenticates as that
-- actor nor establishes that all its grants are approved.
\if :{?runtime_role}
WITH actor AS (
  SELECT oid,rolname,rolcanlogin,
    NOT(rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND NOT EXISTS(SELECT FROM pg_catalog.pg_auth_members WHERE member=r.oid) AS unprivileged
  FROM pg_catalog.pg_roles r WHERE r.rolname=:'runtime_role'
    AND r.rolname NOT IN ('postgres','production_auditor','production_catalog_reader')
), relations AS (
  SELECT c.oid,c.relname,c.relkind,c.relowner
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p','S')
)
SELECT jsonb_build_object('stage','runtime-acl-inventory','role_exists',EXISTS(SELECT FROM actor),
  'login',(SELECT rolcanlogin FROM actor),'role_attributes_and_memberships_safe',(SELECT unprivileged FROM actor),
  'no_database_or_public_create',(SELECT NOT has_database_privilege(oid,current_database(),'CREATE') AND
    NOT has_schema_privilege(oid,'public','CREATE') FROM actor),
  'schema_usage',(SELECT has_schema_privilege(oid,'public','USAGE') FROM actor),
  'public_object_ownership',(SELECT count(*) FROM actor a CROSS JOIN relations o WHERE pg_has_role(a.oid,o.relowner,'USAGE')),
  'accessible_relations',(SELECT jsonb_agg(jsonb_build_object('name',o.relname,'privileges',
    array_remove(CASE WHEN o.relkind='S' THEN ARRAY[
       CASE WHEN has_sequence_privilege(a.oid,o.oid,'USAGE') THEN 'USAGE' END,
       CASE WHEN has_sequence_privilege(a.oid,o.oid,'SELECT') THEN 'SELECT' END,
       CASE WHEN has_sequence_privilege(a.oid,o.oid,'UPDATE') THEN 'UPDATE' END]
      ELSE ARRAY[CASE WHEN has_table_privilege(a.oid,o.oid,'SELECT') THEN 'SELECT' END,
       CASE WHEN has_table_privilege(a.oid,o.oid,'INSERT') THEN 'INSERT' END,
       CASE WHEN has_table_privilege(a.oid,o.oid,'UPDATE') THEN 'UPDATE' END,
       CASE WHEN has_table_privilege(a.oid,o.oid,'DELETE') THEN 'DELETE' END,
       CASE WHEN has_table_privilege(a.oid,o.oid,'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') THEN 'OTHER' END]
      END,NULL)) ORDER BY o.relname) FROM actor a CROSS JOIN relations o));
\endif
ROLLBACK;
