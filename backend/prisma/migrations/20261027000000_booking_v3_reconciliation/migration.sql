-- Booking V3 additive foundation. This migration is intentionally not applied by repository tasks.
-- Keep the constraint replacement and audit-table creation atomic. PostgreSQL DDL is
-- transactional, but Prisma does not implicitly wrap every PostgreSQL migration file.
BEGIN;

ALTER TABLE "bookings"
  ADD COLUMN "transfer_claimed_at" TIMESTAMPTZ(3),
  ADD COLUMN "payment_issue_reported_at" TIMESTAMPTZ(3),
  ADD COLUMN "payment_issue_reason" TEXT,
  ADD COLUMN "payment_recheck_requested_at" TIMESTAMPTZ(3),
  ADD COLUMN "payment_issue_closed_at" TIMESTAMPTZ(3),
  ADD COLUMN "payment_issue_close_reason" TEXT;
ALTER TABLE "bookings" ADD COLUMN "facility_phone_snapshot" VARCHAR(30);

ALTER TABLE "bookings" DROP CONSTRAINT "m15_bookings_flow_version_check";
ALTER TABLE "bookings" ADD CONSTRAINT "m16_bookings_flow_version_check"
  CHECK ("booking_flow_version" IN (1, 2, 3));

ALTER TABLE "bookings" DROP CONSTRAINT "m15_bookings_confirmation_deadline_check";
ALTER TABLE "bookings" ADD CONSTRAINT "m16_bookings_confirmation_deadline_check"
  CHECK (
    ("booking_flow_version" IN (1, 3) AND "confirmation_expires_at" IS NULL)
    OR ("booking_flow_version" = 2 AND "confirmation_expires_at" IS NOT NULL)
  );

ALTER TABLE "bookings" DROP CONSTRAINT "m02_bookings_status_check";
ALTER TABLE "bookings" ADD CONSTRAINT "m16_bookings_status_check"
  CHECK ("status" IN ('PENDING_PAYMENT', 'PENDING_CONFIRMATION', 'PAYMENT_ISSUE', 'CONFIRMED', 'COMPLETED', 'EXPIRED', 'REJECTED', 'CANCELLED'));

ALTER TABLE "bookings" ADD CONSTRAINT "m16_bookings_v3_reconciliation_check" CHECK (
  ("booking_flow_version" <> 3 AND "transfer_claimed_at" IS NULL AND "payment_issue_reported_at" IS NULL
    AND "payment_issue_reason" IS NULL AND "payment_recheck_requested_at" IS NULL
    AND "payment_issue_closed_at" IS NULL AND "payment_issue_close_reason" IS NULL)
  OR
  ("booking_flow_version" = 3
    AND ("status" NOT IN ('PENDING_CONFIRMATION', 'PAYMENT_ISSUE', 'CONFIRMED', 'COMPLETED', 'CANCELLED') OR "transfer_claimed_at" IS NOT NULL)
    AND ("status" <> 'PAYMENT_ISSUE' OR ("payment_issue_reported_at" IS NOT NULL AND "payment_issue_reason" IS NOT NULL))
    AND ("payment_issue_closed_at" IS NULL OR "payment_issue_close_reason" IS NOT NULL))
);

CREATE TABLE "booking_reconciliation_events" (
  "id" BIGSERIAL NOT NULL,
  "booking_id" BIGINT NOT NULL,
  "actor_user_id" BIGINT NOT NULL,
  "action" VARCHAR(64) NOT NULL,
  "previous_status" VARCHAR(32) NOT NULL,
  "next_status" VARCHAR(32) NOT NULL,
  "reason" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "booking_reconciliation_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "booking_reconciliation_events_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "booking_reconciliation_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "booking_reconciliation_events_action_check" CHECK ("action" IN ('CUSTOMER_TRANSFER_CLAIMED','OWNER_PAYMENT_CONFIRMED','OWNER_PAYMENT_NOT_RECEIVED','CUSTOMER_RECHECK_REQUESTED','OWNER_PAYMENT_ISSUE_CLOSED')),
  CONSTRAINT "booking_reconciliation_events_reason_check" CHECK ("reason" IS NULL OR char_length(btrim("reason")) BETWEEN 1 AND 500)
);

CREATE INDEX "booking_reconciliation_events_booking_id_created_at_idx" ON "booking_reconciliation_events"("booking_id", "created_at");
CREATE INDEX "booking_reconciliation_events_actor_user_id_created_at_idx" ON "booking_reconciliation_events"("actor_user_id", "created_at");

COMMIT;
