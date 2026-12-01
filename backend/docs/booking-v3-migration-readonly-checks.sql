-- Booking V3 migration preflight. SELECT-only; run with a read-only role/session.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '12s';
SET LOCAL lock_timeout = '3s';

SELECT current_database() AS database_name,
       current_user AS database_user,
       current_schema() AS current_schema,
       current_setting('transaction_read_only') AS transaction_read_only;

SELECT migration_name,
       started_at IS NOT NULL AS started,
       finished_at IS NOT NULL AS finished,
       rolled_back_at IS NOT NULL AS rolled_back,
       applied_steps_count
FROM public._prisma_migrations
ORDER BY started_at, migration_name;

SELECT booking_flow_version, count(*) AS booking_count
FROM public.bookings
GROUP BY booking_flow_version
ORDER BY booking_flow_version;

SELECT status, count(*) AS booking_count
FROM public.bookings
GROUP BY status
ORDER BY status;

SELECT count(*) FILTER (WHERE booking_flow_version NOT IN (1, 2)) AS unsupported_current_flow,
       count(*) FILTER (WHERE status NOT IN ('PENDING_PAYMENT','PENDING_CONFIRMATION','CONFIRMED','COMPLETED','EXPIRED','REJECTED','CANCELLED')) AS unsupported_current_status,
       count(*) FILTER (WHERE (booking_flow_version = 1 AND confirmation_expires_at IS NOT NULL)
                            OR (booking_flow_version = 2 AND confirmation_expires_at IS NULL)) AS invalid_current_deadline
FROM public.bookings;

SELECT 'users' AS table_name, count(*) AS row_count FROM public.users
UNION ALL SELECT 'auth_sessions', count(*) FROM public.auth_sessions
UNION ALL SELECT 'password_reset_tokens', count(*) FROM public.password_reset_tokens
UNION ALL SELECT 'owner_profiles', count(*) FROM public.owner_profiles
UNION ALL SELECT 'owner_requests', count(*) FROM public.owner_requests
UNION ALL SELECT 'facilities', count(*) FROM public.facilities
UNION ALL SELECT 'facility_images', count(*) FROM public.facility_images
UNION ALL SELECT 'courts', count(*) FROM public.courts
UNION ALL SELECT 'amenities', count(*) FROM public.amenities
UNION ALL SELECT 'facility_amenities', count(*) FROM public.facility_amenities
UNION ALL SELECT 'price_rules', count(*) FROM public.price_rules
UNION ALL SELECT 'cancellation_policies', count(*) FROM public.cancellation_policies
UNION ALL SELECT 'bank_accounts', count(*) FROM public.bank_accounts
UNION ALL SELECT 'bookings', count(*) FROM public.bookings
UNION ALL SELECT 'booking_slots', count(*) FROM public.booking_slots
UNION ALL SELECT 'court_slot_locks', count(*) FROM public.court_slot_locks
UNION ALL SELECT 'payment_proofs', count(*) FROM public.payment_proofs
UNION ALL SELECT 'refunds', count(*) FROM public.refunds
UNION ALL SELECT 'court_blocks', count(*) FROM public.court_blocks
UNION ALL SELECT 'favorites', count(*) FROM public.favorites
UNION ALL SELECT 'reviews', count(*) FROM public.reviews
UNION ALL SELECT 'review_images', count(*) FROM public.review_images
UNION ALL SELECT 'notifications', count(*) FROM public.notifications
UNION ALL SELECT 'content_pages', count(*) FROM public.content_pages
UNION ALL SELECT 'booking_series', count(*) FROM public.booking_series
ORDER BY table_name;

SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND ((table_name = 'bookings' AND column_name IN (
         'booking_flow_version','facility_phone_snapshot','bank_bin_snapshot',
         'transfer_reference_snapshot','transfer_claimed_at','payment_issue_reported_at',
         'payment_issue_reason','payment_recheck_requested_at','payment_issue_closed_at',
         'payment_issue_close_reason'))
       OR (table_name = 'bank_accounts' AND column_name = 'bank_bin'))
ORDER BY table_name, column_name;

SELECT conrelid::regclass::text AS table_name,
       conname,
       contype,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
  AND conname IN (
    'm02_bookings_status_check',
    'm15_bookings_flow_version_check',
    'm15_bookings_confirmation_deadline_check',
    'm16_bookings_flow_version_check',
    'm16_bookings_confirmation_deadline_check',
    'm16_bookings_status_check',
    'm16_bookings_v3_reconciliation_check',
    'm17_bank_accounts_vietqr_check',
    'm17_bookings_v3_vietqr_check')
ORDER BY conname;

SELECT to_regclass('public.booking_reconciliation_events') AS reconciliation_table,
       to_regclass('public.notifications') AS notification_table;

ROLLBACK;
