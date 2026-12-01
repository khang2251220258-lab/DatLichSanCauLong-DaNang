-- Prepared postflight checks for the isolated successor schema only.
-- Run after approved synthetic fixtures and concurrency cases. Example:
-- psql -X -v ON_ERROR_STOP=1 -v rehearsal_fixture_prefix=phase10-rehearsal-20261126- -f <this file>
\if :{?rehearsal_fixture_prefix}
\else
  \echo 'Missing rehearsal_fixture_prefix'
  \quit 3
\endif
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';

WITH fixture_users AS (
  SELECT id FROM public.users
  WHERE :'rehearsal_fixture_prefix' ~ '^phase10-rehearsal-[0-9]{8}-$'
    AND left(email_normalized,length(:'rehearsal_fixture_prefix'))=:'rehearsal_fixture_prefix'
    AND email_normalized LIKE '%@example.invalid'
), fixture_bookings AS (
  SELECT b.* FROM public.bookings b JOIN fixture_users u ON u.id=b.customer_id
), fixture_series AS (
  SELECT s.* FROM public.booking_series s JOIN fixture_users u ON u.id=s.customer_id
), terms_bookings AS (
  SELECT * FROM fixture_bookings WHERE booking_contract='TERMS_V2'
), requests AS (
  SELECT customer_id,count(*) AS pending FROM (
    SELECT customer_id FROM fixture_bookings WHERE booking_series_id IS NULL
      AND booking_flow_version=3 AND booking_flow_variant='DIRECT_OWNER_CONTACT' AND status='PENDING_CONFIRMATION'
    UNION ALL SELECT customer_id FROM fixture_series
      WHERE booking_flow_version=3 AND booking_flow_variant='DIRECT_OWNER_CONTACT' AND status='PENDING_CONFIRMATION'
  ) s GROUP BY customer_id
), occurrences AS (
  SELECT customer_id,count(*) AS pending FROM fixture_bookings
  WHERE booking_flow_version=3 AND booking_flow_variant='DIRECT_OWNER_CONTACT' AND status='PENDING_CONFIRMATION'
  GROUP BY customer_id
), findings AS (
  SELECT 'FIXTURE_USERS' AS check_name,count(*) AS count FROM fixture_users
  UNION ALL SELECT 'TERMS_BOOKINGS',count(*) FROM terms_bookings
  UNION ALL SELECT 'PENDING_REQUEST_LIMIT',count(*) FROM requests WHERE pending>2
  UNION ALL SELECT 'PENDING_OCCURRENCE_LIMIT',count(*) FROM occurrences WHERE pending>14
  UNION ALL SELECT 'INCONSISTENT_SERIES_CHILDREN',count(*) FROM fixture_series s
    WHERE s.booking_contract='TERMS_V2' AND (
      (SELECT count(*) FROM fixture_bookings b WHERE b.booking_series_id=s.id)<>s.occurrence_count
      OR EXISTS(SELECT 1 FROM fixture_bookings b WHERE b.booking_series_id=s.id AND (
        b.booking_contract IS DISTINCT FROM s.booking_contract OR
        b.accepted_terms_revision IS DISTINCT FROM s.accepted_terms_revision OR
        b.accepted_terms_text IS DISTINCT FROM s.accepted_terms_text)))
  UNION ALL SELECT 'INVALID_TERMS_FINANCIAL_EVIDENCE',count(*) FROM terms_bookings b
    WHERE b.deposit_amount IS NOT NULL OR b.remaining_amount IS NOT NULL
      OR EXISTS(SELECT 1 FROM public.payment_proofs p WHERE p.booking_id=b.id)
      OR EXISTS(SELECT 1 FROM public.refunds r WHERE r.booking_id=b.id)
      OR EXISTS(SELECT 1 FROM public.booking_reconciliation_events e WHERE e.booking_id=b.id)
  UNION ALL SELECT 'LOCK_STATUS_OR_IDENTITY_MISMATCH',count(*)
    FROM terms_bookings b JOIN public.booking_slots s ON s.booking_id=b.id
    LEFT JOIN public.court_slot_locks l ON l.booking_slot_id=s.id
    WHERE (b.status IN ('PENDING_CONFIRMATION','CONFIRMED') AND
      (l.booking_slot_id IS NULL OR l.court_id IS DISTINCT FROM b.court_id OR l.start_at IS DISTINCT FROM s.start_at))
      OR (b.status IN ('REJECTED','CANCELLED') AND l.booking_slot_id IS NOT NULL)
)
SELECT * FROM findings ORDER BY check_name;
-- Require positive fixture/Terms counts and zero violation counts before recording PASS.
ROLLBACK;
