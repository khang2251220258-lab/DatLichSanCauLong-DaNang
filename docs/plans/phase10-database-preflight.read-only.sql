-- Run only on an independently verified, explicitly authorized isolated target.
-- Verify TLS, project/database and dedicated auditor role outside this SQL first.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';

SELECT current_database() AS database_name, current_user AS auditor_role,
       current_setting('transaction_read_only') AS read_only,
       current_setting('server_version_num') AS server_version_num;

-- Expected schema and migration table must exist before proceeding to the next statement.
SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS has_migration_history;
SELECT migration_name, checksum, started_at IS NOT NULL AS started,
       finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back
FROM public._prisma_migrations ORDER BY started_at, migration_name;

SELECT relname AS table_name, attname AS column_name,
       pg_catalog.format_type(atttypid,atttypmod) AS data_type, attnotnull AS not_null
FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class t ON t.oid=a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped
  AND t.relname IN ('users','owner_profiles','owner_requests','auth_sessions','facilities','courts',
    'bookings','booking_series','booking_slots','court_slot_locks','court_blocks',
    'notifications','payment_proofs','refunds','image_assets','facility_images')
ORDER BY relname,attnum;

SELECT t.relname AS table_name,c.conname,c.contype,c.convalidated,pg_get_constraintdef(c.oid) AS definition
FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_class t ON t.oid=c.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
WHERE n.nspname='public' AND t.relname IN ('users','owner_profiles','owner_requests','facilities',
    'bookings','booking_series','court_slot_locks','court_blocks','notifications','payment_proofs','refunds')
ORDER BY t.relname,c.conname;

SELECT tablename,indexname,indexdef FROM pg_catalog.pg_indexes WHERE schemaname='public'
  AND tablename IN ('owner_profiles','bookings','booking_series','court_slot_locks','court_blocks','facilities','image_assets')
ORDER BY tablename,indexname;

SELECT c.relname AS table_name,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) AS definition
FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND NOT t.tgisinternal
  AND c.relname IN ('owner_profiles','bookings','booking_series')
ORDER BY c.relname,t.tgname;

-- Aggregate counts only. Optional columns are accessed as JSON keys for older baselines.
SELECT
  count(*) FILTER (WHERE u.role='CUSTOMER' AND p.user_id IS NOT NULL) AS historical_customer_owner_profiles,
  count(*) FILTER (WHERE p.user_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.bookings b WHERE b.customer_id=u.id)) AS owners_with_customer_history,
  count(*) FILTER (WHERE u.role='OWNER' AND p.user_id IS NULL) AS owner_accounts_without_profile,
  count(*) FILTER (WHERE p.user_id IS NOT NULL
    AND coalesce(to_jsonb(p)->>'provisioning_source','LEGACY_APPROVAL')='LEGACY_APPROVAL'
    AND (r.id IS NULL OR r.user_id IS DISTINCT FROM p.user_id OR r.status IS DISTINCT FROM 'APPROVED')) AS invalid_legacy_provenance,
  count(*) FILTER (WHERE p.user_id IS NOT NULL
    AND to_jsonb(p)->>'provisioning_source'='ADMIN_PROVISIONED'
    AND (p.approved_request_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.users a
      WHERE a.id::text=to_jsonb(p)->>'provisioned_by_admin_id' AND a.role='ADMIN'))) AS invalid_admin_provenance
FROM public.users u LEFT JOIN public.owner_profiles p ON p.user_id=u.id
LEFT JOIN public.owner_requests r ON r.id=p.approved_request_id;

SELECT coalesce(to_jsonb(b)->>'booking_contract','LEGACY') AS booking_contract,
       b.status,count(*) AS occurrences,
       count(*) FILTER (WHERE b.deposit_amount IS NOT NULL) AS with_deposit,
       count(*) FILTER (WHERE EXISTS(SELECT 1 FROM public.payment_proofs pp WHERE pp.booking_id=b.id)) AS with_payment_proof,
       count(*) FILTER (WHERE EXISTS(SELECT 1 FROM public.refunds r WHERE r.booking_id=b.id)) AS with_refund
FROM public.bookings b GROUP BY 1,2 ORDER BY 1,2;

SELECT status,count(*) AS refunds FROM public.refunds GROUP BY status ORDER BY status;
ROLLBACK;
