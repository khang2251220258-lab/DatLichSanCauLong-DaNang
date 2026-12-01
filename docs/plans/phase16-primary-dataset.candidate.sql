BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.facilities
  DROP CONSTRAINT facilities_demo_metadata_check,
  ADD CONSTRAINT facilities_demo_metadata_check CHECK (
    data_classification IS NULL
    OR (
      data_classification = 'SYNTHETIC_GRADUATION_DEMO'
      AND external_key IS NOT NULL
      AND NULLIF(BTRIM(demo_disclosure), '') IS NOT NULL
      AND (
        booking_eligibility = 'PREVIEW_ONLY'
        OR (
          booking_eligibility = 'BOOKABLE'
          AND length(external_key) = 12
          AND external_key ~ '^DEMO-FAC-(00[1-9]|0[1-4][0-9]|050)$'
        )
      )
    )
  );
COMMIT;
