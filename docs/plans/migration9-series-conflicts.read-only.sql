BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';

-- Execute after verifying the exact M9 structure. Counts may overlap.
SELECT count(*) FILTER (WHERE booking_flow_version = 3 AND booking_flow_variant IS NULL)
         AS missing_v3_variant,
       count(*) FILTER (WHERE status = 'CANCELLED' AND cancelled_by IS NULL)
         AS missing_cancel_actor
FROM public.booking_series;

ROLLBACK;
