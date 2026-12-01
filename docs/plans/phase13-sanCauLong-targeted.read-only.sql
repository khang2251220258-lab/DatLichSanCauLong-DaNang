BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';

SELECT current_database(), current_user, session_user, current_setting('transaction_read_only'),
       (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS tls;

SELECT migration_name, checksum, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back
FROM public._prisma_migrations
WHERE migration_name = '20261015000000_booking_v2_foundation'
ORDER BY started_at;

SELECT p.user_id, u.role,
       EXISTS (SELECT 1 FROM public.owner_requests r WHERE r.user_id = p.user_id AND r.status = 'APPROVED') AS approved_request_present,
       (SELECT count(*) FROM public.bookings b WHERE b.customer_id = p.user_id) AS customer_booking_count,
       (SELECT count(*) FROM public.facilities f WHERE f.owner_id = p.user_id) AS assigned_facility_count
FROM public.owner_profiles p JOIN public.users u ON u.id = p.user_id ORDER BY p.user_id;

SELECT count(*) FILTER (WHERE s.id IS NULL OR b.id IS NULL) AS missing_links,
       count(*) FILTER (WHERE b.court_id IS DISTINCT FROM l.court_id OR s.start_at IS DISTINCT FROM l.start_at) AS slot_identity_mismatch,
       count(*) FILTER (WHERE s.end_at - s.start_at <> interval '30 minutes'
         OR s.start_at < b.start_at OR s.end_at > b.end_at) AS slot_interval_mismatch
FROM public.court_slot_locks l
LEFT JOIN public.booking_slots s ON s.id = l.booking_slot_id
LEFT JOIN public.bookings b ON b.id = s.booking_id;

ROLLBACK;
