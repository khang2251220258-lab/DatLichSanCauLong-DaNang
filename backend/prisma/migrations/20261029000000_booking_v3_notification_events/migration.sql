-- Extend the existing bounded Notification event allowlist for Booking V3.
-- This migration intentionally preserves the CHECK constraint instead of weakening validation.
BEGIN;

ALTER TABLE "notifications"
  DROP CONSTRAINT "m02_notifications_event_type_check";

ALTER TABLE "notifications"
  ADD CONSTRAINT "m02_notifications_event_type_check" CHECK (
    "event_type" IN (
      'BOOKING_CREATED',
      'PAYMENT_PROOF_SUBMITTED',
      'PAYMENT_CONFIRMED',
      'PAYMENT_REJECTED',
      'BOOKING_CANCELLED',
      'BOOKING_EXPIRED',
      'OWNER_REQUEST_APPROVED',
      'OWNER_REQUEST_REJECTED',
      'FACILITY_APPROVED',
      'FACILITY_REJECTED',
      'NEW_REVIEW',
      'BOOKING_V3_TRANSFER_CLAIMED',
      'BOOKING_V3_RECHECK_REQUESTED',
      'BOOKING_V3_OWNER_PAYMENT_CONFIRMED',
      'BOOKING_V3_OWNER_PAYMENT_NOT_RECEIVED',
      'BOOKING_V3_OWNER_PAYMENT_ISSUE_CLOSED'
    )
  );

COMMIT;
