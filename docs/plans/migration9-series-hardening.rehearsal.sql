-- Disposable database only. Seed authorized valid V2 and Direct V3 pending
-- series first (both LEGACY and TERMS_V2 Direct at the successor checkpoint).
BEGIN;
SET LOCAL lock_timeout = '2s';

DO $test$
DECLARE
  candidate record;
  violated text;
  tested_v2 boolean := false;
  tested_v3 boolean := false;
BEGIN
  FOR candidate IN
    SELECT s.id, s.booking_flow_version
    FROM public.booking_series s JOIN public.users u ON u.id = s.customer_id
    WHERE s.status = 'PENDING_CONFIRMATION'
      AND starts_with(u.email_normalized, 'phase10-rehearsal-20261126-')
  LOOP
    IF candidate.booking_flow_version = 2 THEN
      UPDATE public.booking_series SET booking_flow_variant = NULL WHERE id = candidate.id;
      tested_v2 := true;
    ELSIF candidate.booking_flow_version = 3 THEN
      UPDATE public.booking_series SET booking_flow_variant = 'DIRECT_OWNER_CONTACT' WHERE id = candidate.id;
      tested_v3 := true;
      BEGIN
        UPDATE public.booking_series SET booking_flow_variant = NULL WHERE id = candidate.id;
        RAISE EXCEPTION 'Expected nullable variant rejection';
      EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS violated = CONSTRAINT_NAME;
        IF violated NOT IN ('booking_series_v3_variant_present_check', 'booking_series_contract_check') THEN RAISE; END IF;
      END;
    END IF;

    BEGIN
      UPDATE public.booking_series
      SET status = 'CANCELLED', cancelled_at = clock_timestamp(),
          cancellation_reason = 'Isolated rehearsal', cancelled_by = NULL
      WHERE id = candidate.id;
      RAISE EXCEPTION 'Expected nullable actor rejection';
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS violated = CONSTRAINT_NAME;
      IF violated NOT IN ('booking_series_cancel_actor_present_check', 'booking_series_contract_check') THEN RAISE; END IF;
    END;

    UPDATE public.booking_series
    SET status = 'CANCELLED', cancelled_at = clock_timestamp(),
        cancellation_reason = 'Isolated rehearsal', cancelled_by = 'CUSTOMER'
    WHERE id = candidate.id;
  END LOOP;

  IF NOT tested_v2 OR NOT tested_v3 THEN RAISE EXCEPTION 'Missing valid V2 or V3 fixture'; END IF;
END;
$test$;

ROLLBACK;
