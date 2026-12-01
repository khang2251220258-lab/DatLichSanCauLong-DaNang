BEGIN;

ALTER TABLE "booking_series"
  ADD COLUMN "booking_flow_version" SMALLINT NOT NULL DEFAULT 2,
  ADD COLUMN "booking_flow_variant" VARCHAR(32),
  ADD COLUMN "create_request_id" UUID,
  ADD COLUMN "facility_phone_snapshot" VARCHAR(30),
  ADD COLUMN "facility_zalo_snapshot" VARCHAR(30),
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(3),
  ADD COLUMN "cancelled_by" VARCHAR(16),
  ADD COLUMN "cancellation_reason" TEXT,
  ADD COLUMN "deposit_transfer_status" VARCHAR(32);

ALTER TABLE "booking_series"
  ALTER COLUMN "confirmation_expires_at" DROP NOT NULL,
  ALTER COLUMN "bank_name_snapshot" DROP NOT NULL,
  ALTER COLUMN "account_number_snapshot" DROP NOT NULL,
  ALTER COLUMN "account_holder_snapshot" DROP NOT NULL;

ALTER TABLE "booking_series" DROP CONSTRAINT "booking_series_status_check";
ALTER TABLE "booking_series" ADD CONSTRAINT "booking_series_status_check" CHECK (
  "status" IN ('PENDING_CONFIRMATION','CONFIRMED','REJECTED','EXPIRED','CANCELLED')
);
ALTER TABLE "booking_series" ADD CONSTRAINT "booking_series_flow_check" CHECK (
  ("booking_flow_version" = 2
    AND "booking_flow_variant" IS NULL
    AND "create_request_id" IS NULL
    AND "confirmation_expires_at" IS NOT NULL
    AND "bank_name_snapshot" IS NOT NULL
    AND "account_number_snapshot" IS NOT NULL
    AND "account_holder_snapshot" IS NOT NULL
    AND "facility_phone_snapshot" IS NULL
    AND "facility_zalo_snapshot" IS NULL)
  OR
  ("booking_flow_version" = 3
    AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT'
    AND "create_request_id" IS NOT NULL
    AND "confirmation_expires_at" IS NULL
    AND "bank_name_snapshot" IS NULL
    AND "account_number_snapshot" IS NULL
    AND "account_holder_snapshot" IS NULL
    AND "qr_image_path_snapshot" IS NULL
    AND "facility_phone_snapshot" IS NOT NULL)
);
ALTER TABLE "booking_series" ADD CONSTRAINT "booking_series_cancel_check" CHECK (
  ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL AND "cancelled_by" IN ('CUSTOMER','OWNER'))
  OR
  ("status" <> 'CANCELLED' AND "cancelled_at" IS NULL AND "cancelled_by" IS NULL
    AND "cancellation_reason" IS NULL AND "deposit_transfer_status" IS NULL)
);
ALTER TABLE "booking_series" ADD CONSTRAINT "booking_series_deposit_transfer_status_check" CHECK (
  "deposit_transfer_status" IS NULL OR "deposit_transfer_status" IN ('NOT_TRANSFERRED','TRANSFERRED_UNCONFIRMED')
);

CREATE UNIQUE INDEX "booking_series_customer_create_request_key"
  ON "booking_series"("customer_id", "create_request_id") WHERE "create_request_id" IS NOT NULL;
CREATE INDEX "booking_series_direct_pending_customer_idx"
  ON "booking_series"("customer_id")
  WHERE "booking_flow_version" = 3 AND "booking_flow_variant" = 'DIRECT_OWNER_CONTACT' AND "status" = 'PENDING_CONFIRMATION';

ALTER TABLE "notifications" ADD COLUMN "booking_series_id" BIGINT;
CREATE INDEX "notifications_booking_series_id_created_at_idx" ON "notifications"("booking_series_id", "created_at");
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_booking_series_id_fkey"
  FOREIGN KEY ("booking_series_id") REFERENCES "booking_series"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "notifications" DROP CONSTRAINT "m02_notifications_event_type_check";
ALTER TABLE "notifications" ADD CONSTRAINT "m02_notifications_event_type_check" CHECK (
  "event_type" IN (
    'BOOKING_CREATED','PAYMENT_PROOF_SUBMITTED','PAYMENT_CONFIRMED','PAYMENT_REJECTED',
    'BOOKING_CANCELLED','BOOKING_EXPIRED','OWNER_REQUEST_APPROVED','OWNER_REQUEST_REJECTED',
    'FACILITY_APPROVED','FACILITY_REJECTED','NEW_REVIEW',
    'BOOKING_V3_TRANSFER_CLAIMED','BOOKING_V3_RECHECK_REQUESTED',
    'BOOKING_V3_OWNER_PAYMENT_CONFIRMED','BOOKING_V3_OWNER_PAYMENT_NOT_RECEIVED',
    'BOOKING_V3_OWNER_PAYMENT_ISSUE_CLOSED','BOOKING_DIRECT_CREATED','BOOKING_DIRECT_CONFIRMED',
    'BOOKING_DIRECT_CUSTOMER_CANCELLED','BOOKING_DIRECT_OWNER_CANCELLED',
    'BOOKING_DIRECT_ADMIN_CANCELLED','BOOKING_DIRECT_ADMIN_RESOLUTION',
    'BOOKING_SERIES_DIRECT_CREATED','BOOKING_SERIES_DIRECT_CONFIRMED',
    'BOOKING_SERIES_DIRECT_REJECTED','BOOKING_SERIES_DIRECT_CUSTOMER_CANCELLED'
  )
);

COMMIT;
