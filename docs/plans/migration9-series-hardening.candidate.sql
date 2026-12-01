BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Keep the original M9 checks and validate historical rows without repairing them.
ALTER TABLE public.booking_series
  ADD CONSTRAINT booking_series_v3_variant_present_check
    CHECK (booking_flow_version <> 3 OR booking_flow_variant IS NOT NULL),
  ADD CONSTRAINT booking_series_cancel_actor_present_check
    CHECK (status <> 'CANCELLED' OR cancelled_by IS NOT NULL);

COMMIT;
