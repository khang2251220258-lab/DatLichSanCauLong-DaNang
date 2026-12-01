-- Booking V3 Direct Owner Contact. Additive only: historical V1/V2 rows stay
-- variant-less and every pre-existing V3 row is classified as VietQR.
BEGIN;

-- Fail closed before changing the schema if a historical V3 row does not
-- satisfy the already-approved VietQR/reconciliation contract.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "bookings"
    WHERE "booking_flow_version" = 3
      AND (
        "confirmation_expires_at" IS NOT NULL
        OR "expires_at" IS NULL
        OR "bank_name_snapshot" IS NULL
        OR "account_number_snapshot" IS NULL
        OR "account_holder_snapshot" IS NULL
        OR "bank_bin_snapshot" IS NULL
        OR "transfer_reference_snapshot" IS NULL
        OR "bank_bin_snapshot" !~ '^[0-9]{6}$'
        OR "account_number_snapshot" !~ '^[0-9]{6,19}$'
        OR "transfer_reference_snapshot" !~ '^[A-Z0-9 ]{1,25}$'
        OR ("status" IN ('PENDING_CONFIRMATION','PAYMENT_ISSUE','CONFIRMED','COMPLETED','CANCELLED') AND "transfer_claimed_at" IS NULL)
        OR ("status" = 'PAYMENT_ISSUE' AND ("payment_issue_reported_at" IS NULL OR "payment_issue_reason" IS NULL))
        OR ("payment_issue_closed_at" IS NOT NULL AND "payment_issue_close_reason" IS NULL)
      )
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'check_violation',
      MESSAGE = 'BOOKING_V3_HISTORICAL_DATA_INVALID';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "booking_reconciliation_events" e
    JOIN "bookings" b ON b."id" = e."booking_id"
    WHERE b."booking_flow_version" <> 3
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'check_violation',
      MESSAGE = 'BOOKING_V3_HISTORICAL_EVENT_INVALID';
  END IF;
END $$;

ALTER TABLE "facilities"
  ADD COLUMN "zalo_contact" VARCHAR(30);

ALTER TABLE "bookings"
  ADD COLUMN "booking_flow_variant" VARCHAR(32),
  ADD COLUMN "facility_zalo_snapshot" VARCHAR(30),
  ADD COLUMN "create_request_id" UUID;

UPDATE "bookings"
SET "booking_flow_variant" = 'VIETQR_RECONCILIATION'
WHERE "booking_flow_version" = 3;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "bookings" WHERE "booking_flow_version" = 3 AND "booking_flow_variant" IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'check_violation', MESSAGE = 'BOOKING_V3_VARIANT_BACKFILL_FAILED';
  END IF;
END $$;

ALTER TABLE "bookings"
  ALTER COLUMN "expires_at" DROP NOT NULL,
  ALTER COLUMN "bank_name_snapshot" DROP NOT NULL,
  ALTER COLUMN "account_number_snapshot" DROP NOT NULL,
  ALTER COLUMN "account_holder_snapshot" DROP NOT NULL;

ALTER TABLE "bookings" DROP CONSTRAINT "m16_bookings_confirmation_deadline_check";
ALTER TABLE "bookings" DROP CONSTRAINT "m16_bookings_v3_reconciliation_check";
ALTER TABLE "bookings" DROP CONSTRAINT "m17_bookings_v3_vietqr_check";
ALTER TABLE "bookings" DROP CONSTRAINT "m02_bookings_cancelled_by_check";
ALTER TABLE "bookings" DROP CONSTRAINT "m09_bookings_owner_cancel_reason_check";

ALTER TABLE "bookings" ADD CONSTRAINT "m18_bookings_flow_variant_check" CHECK (
  ("booking_flow_version" IN (1, 2) AND "booking_flow_variant" IS NULL)
  OR ("booking_flow_version" = 3 AND "booking_flow_variant" IN ('VIETQR_RECONCILIATION', 'DIRECT_OWNER_CONTACT'))
);

ALTER TABLE "bookings" ADD CONSTRAINT "m18_bookings_deadline_by_variant_check" CHECK (
  ("booking_flow_version" = 1 AND "expires_at" IS NOT NULL AND "confirmation_expires_at" IS NULL)
  OR ("booking_flow_version" = 2 AND "expires_at" IS NOT NULL AND "confirmation_expires_at" IS NOT NULL)
  OR ("booking_flow_version" = 3 AND "booking_flow_variant" = 'VIETQR_RECONCILIATION'
      AND "expires_at" IS NOT NULL AND "confirmation_expires_at" IS NULL)
  OR ("booking_flow_version" = 3 AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT'
      AND "expires_at" IS NULL AND "confirmation_expires_at" IS NULL)
);

ALTER TABLE "facilities" ADD CONSTRAINT "m18_facilities_zalo_contact_check" CHECK (
  "zalo_contact" IS NULL OR "zalo_contact" ~ '^\+?[0-9]{8,15}$'
);

ALTER TABLE "bookings" ADD CONSTRAINT "m18_bookings_snapshots_by_variant_check" CHECK (
  ("booking_flow_version" = 3 AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT'
    AND "facility_phone_snapshot" IS NOT NULL
    AND "facility_phone_snapshot" ~ '^\+?[0-9]{8,15}$'
    AND "facility_zalo_snapshot" IS NOT NULL
    AND "facility_zalo_snapshot" ~ '^\+?[0-9]{8,15}$'
    AND "bank_name_snapshot" IS NULL
    AND "bank_bin_snapshot" IS NULL
    AND "account_number_snapshot" IS NULL
    AND "account_holder_snapshot" IS NULL
    AND "qr_image_path_snapshot" IS NULL
    AND "transfer_reference_snapshot" IS NULL)
  OR
  (NOT ("booking_flow_version" = 3 AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT')
    AND "facility_zalo_snapshot" IS NULL
    AND "bank_name_snapshot" IS NOT NULL
    AND "account_number_snapshot" IS NOT NULL
    AND "account_holder_snapshot" IS NOT NULL
    AND (
      ("booking_flow_version" <> 3 AND "bank_bin_snapshot" IS NULL AND "transfer_reference_snapshot" IS NULL)
      OR ("booking_flow_version" = 3 AND "booking_flow_variant" = 'VIETQR_RECONCILIATION'
        AND "bank_bin_snapshot" IS NOT NULL
        AND "bank_bin_snapshot" ~ '^[0-9]{6}$'
        AND "account_number_snapshot" ~ '^[0-9]{6,19}$'
        AND "transfer_reference_snapshot" IS NOT NULL
        AND "transfer_reference_snapshot" ~ '^[A-Z0-9 ]{1,25}$')
    ))
);

ALTER TABLE "bookings" ADD CONSTRAINT "m18_bookings_reconciliation_by_variant_check" CHECK (
  ("booking_flow_version" IN (1, 2)
    AND "transfer_claimed_at" IS NULL AND "payment_issue_reported_at" IS NULL
    AND "payment_issue_reason" IS NULL AND "payment_recheck_requested_at" IS NULL
    AND "payment_issue_closed_at" IS NULL AND "payment_issue_close_reason" IS NULL)
  OR
  ("booking_flow_version" = 3 AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT'
    AND "transfer_claimed_at" IS NULL AND "payment_issue_reported_at" IS NULL
    AND "payment_issue_reason" IS NULL AND "payment_recheck_requested_at" IS NULL
    AND "payment_issue_closed_at" IS NULL AND "payment_issue_close_reason" IS NULL)
  OR
  ("booking_flow_version" = 3 AND "booking_flow_variant" = 'VIETQR_RECONCILIATION'
    AND ("status" NOT IN ('PENDING_CONFIRMATION','PAYMENT_ISSUE','CONFIRMED','COMPLETED','CANCELLED') OR "transfer_claimed_at" IS NOT NULL)
    AND ("status" <> 'PAYMENT_ISSUE' OR ("payment_issue_reported_at" IS NOT NULL AND "payment_issue_reason" IS NOT NULL))
    AND ("payment_issue_closed_at" IS NULL OR "payment_issue_close_reason" IS NOT NULL))
);

ALTER TABLE "bookings" ADD CONSTRAINT "m18_bookings_direct_state_check" CHECK (
  NOT ("booking_flow_version" = 3 AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT')
  OR (
    "status" IN ('PENDING_CONFIRMATION','CONFIRMED','COMPLETED','CANCELLED')
    AND (("confirmed_at" IS NULL AND "confirmed_by_user_id" IS NULL)
      OR ("confirmed_at" IS NOT NULL AND "confirmed_by_user_id" IS NOT NULL))
    AND (
      ("status" = 'PENDING_CONFIRMATION'
        AND "confirmed_at" IS NULL AND "confirmed_by_user_id" IS NULL
        AND "completed_at" IS NULL AND "cancelled_at" IS NULL AND "cancelled_by" IS NULL)
      OR ("status" = 'CONFIRMED'
        AND "confirmed_at" IS NOT NULL AND "confirmed_by_user_id" IS NOT NULL
        AND "completed_at" IS NULL AND "cancelled_at" IS NULL AND "cancelled_by" IS NULL)
      OR ("status" = 'COMPLETED'
        AND "confirmed_at" IS NOT NULL AND "confirmed_by_user_id" IS NOT NULL
        AND "completed_at" IS NOT NULL AND "cancelled_at" IS NULL AND "cancelled_by" IS NULL)
      OR ("status" = 'CANCELLED'
        AND "completed_at" IS NULL
        AND "cancelled_at" IS NOT NULL
        AND "cancelled_by" IN ('CUSTOMER','OWNER','ADMIN')
        AND "cancellation_reason" IS NOT NULL
        AND char_length(btrim("cancellation_reason")) BETWEEN 1 AND 500)
    )
    AND "rejected_at" IS NULL
    AND "rejection_reason" IS NULL
    AND "expired_at" IS NULL
  )
);

ALTER TABLE "bookings" ADD CONSTRAINT "m18_bookings_create_request_check" CHECK (
  ("booking_flow_version" = 3 AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT' AND "create_request_id" IS NOT NULL)
  OR (NOT ("booking_flow_version" = 3 AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT') AND "create_request_id" IS NULL)
);

ALTER TABLE "bookings" ADD CONSTRAINT "m18_bookings_cancelled_by_check" CHECK (
  "cancelled_by" IS NULL OR "cancelled_by" IN ('CUSTOMER','OWNER','ADMIN')
);

ALTER TABLE "bookings" ADD CONSTRAINT "m18_bookings_privileged_cancel_reason_check" CHECK (
  "cancelled_by" NOT IN ('OWNER','ADMIN')
  OR ("cancellation_reason" IS NOT NULL AND char_length(btrim("cancellation_reason")) BETWEEN 1 AND 500)
);

CREATE UNIQUE INDEX "bookings_customer_create_request_key"
  ON "bookings"("customer_id", "create_request_id")
  WHERE "create_request_id" IS NOT NULL;

CREATE INDEX "bookings_direct_pending_customer_idx"
  ON "bookings"("customer_id")
  WHERE "booking_flow_version" = 3
    AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT'
    AND "status" = 'PENDING_CONFIRMATION';

ALTER TABLE "booking_reconciliation_events"
  DROP CONSTRAINT "booking_reconciliation_events_action_check";

ALTER TABLE "booking_reconciliation_events"
  ADD CONSTRAINT "booking_reconciliation_events_action_check" CHECK (
    "action" IN (
      'CUSTOMER_TRANSFER_CLAIMED',
      'OWNER_PAYMENT_CONFIRMED',
      'OWNER_PAYMENT_NOT_RECEIVED',
      'CUSTOMER_RECHECK_REQUESTED',
      'OWNER_PAYMENT_ISSUE_CLOSED',
      'CUSTOMER_DIRECT_BOOKING_CREATED',
      'CUSTOMER_DIRECT_BOOKING_CANCELLED',
      'CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED',
      'OWNER_DIRECT_DEPOSIT_CONFIRMED',
      'OWNER_DIRECT_BOOKING_CANCELLED',
      'ADMIN_DIRECT_BOOKING_CANCELLED',
      'ADMIN_DIRECT_RESOLUTION_RECORDED'
    )
  );

-- A CHECK cannot inspect the parent booking. This trigger keeps the two bounded
-- action families aligned with the persisted flow variant.
CREATE FUNCTION "m18_enforce_booking_event_variant"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_version SMALLINT;
  parent_variant VARCHAR(32);
BEGIN
  SELECT "booking_flow_version", "booking_flow_variant"
    INTO parent_version, parent_variant
    FROM "bookings"
    WHERE "id" = NEW."booking_id";

  IF NEW."action" IN (
    'CUSTOMER_TRANSFER_CLAIMED','OWNER_PAYMENT_CONFIRMED','OWNER_PAYMENT_NOT_RECEIVED',
    'CUSTOMER_RECHECK_REQUESTED','OWNER_PAYMENT_ISSUE_CLOSED'
  ) AND NOT (parent_version = 3 AND parent_variant = 'VIETQR_RECONCILIATION') THEN
    RAISE EXCEPTION USING ERRCODE = 'check_violation', MESSAGE = 'BOOKING_EVENT_VARIANT_MISMATCH';
  END IF;

  IF NEW."action" IN (
    'CUSTOMER_DIRECT_BOOKING_CREATED','CUSTOMER_DIRECT_BOOKING_CANCELLED',
    'CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED','OWNER_DIRECT_DEPOSIT_CONFIRMED',
    'OWNER_DIRECT_BOOKING_CANCELLED','ADMIN_DIRECT_BOOKING_CANCELLED',
    'ADMIN_DIRECT_RESOLUTION_RECORDED'
  ) AND NOT (parent_version = 3 AND parent_variant = 'DIRECT_OWNER_CONTACT') THEN
    RAISE EXCEPTION USING ERRCODE = 'check_violation', MESSAGE = 'BOOKING_EVENT_VARIANT_MISMATCH';
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER "booking_reconciliation_events_variant_guard"
  BEFORE INSERT OR UPDATE OF "booking_id", "action"
  ON "booking_reconciliation_events"
  FOR EACH ROW EXECUTE FUNCTION "m18_enforce_booking_event_variant"();

ALTER TABLE "notifications" DROP CONSTRAINT "m02_notifications_event_type_check";
ALTER TABLE "notifications" ADD CONSTRAINT "m02_notifications_event_type_check" CHECK (
  "event_type" IN (
    'BOOKING_CREATED','PAYMENT_PROOF_SUBMITTED','PAYMENT_CONFIRMED','PAYMENT_REJECTED',
    'BOOKING_CANCELLED','BOOKING_EXPIRED','OWNER_REQUEST_APPROVED','OWNER_REQUEST_REJECTED',
    'FACILITY_APPROVED','FACILITY_REJECTED','NEW_REVIEW',
    'BOOKING_V3_TRANSFER_CLAIMED','BOOKING_V3_RECHECK_REQUESTED',
    'BOOKING_V3_OWNER_PAYMENT_CONFIRMED','BOOKING_V3_OWNER_PAYMENT_NOT_RECEIVED',
    'BOOKING_V3_OWNER_PAYMENT_ISSUE_CLOSED',
    'BOOKING_DIRECT_CREATED','BOOKING_DIRECT_CONFIRMED',
    'BOOKING_DIRECT_CUSTOMER_CANCELLED','BOOKING_DIRECT_OWNER_CANCELLED',
    'BOOKING_DIRECT_ADMIN_CANCELLED','BOOKING_DIRECT_ADMIN_RESOLUTION'
  )
);

COMMIT;
