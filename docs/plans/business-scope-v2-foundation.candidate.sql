-- Offline candidate. Requires the reconciled Migration 9 series layout.
BEGIN;

ALTER TABLE facilities ADD COLUMN booking_terms_text TEXT,
  ADD COLUMN booking_terms_revision UUID, ADD COLUMN booking_terms_updated_at TIMESTAMPTZ(3),
  ADD CONSTRAINT facilities_booking_terms_check CHECK (
    (booking_terms_text IS NULL AND booking_terms_revision IS NULL AND booking_terms_updated_at IS NULL)
    OR (booking_terms_text IS NOT NULL AND btrim(booking_terms_text) <> ''
      AND booking_terms_revision IS NOT NULL AND booking_terms_updated_at IS NOT NULL)
  );

ALTER TABLE bookings
  ADD COLUMN booking_contract VARCHAR(32) NOT NULL DEFAULT 'LEGACY',
  ADD COLUMN accepted_terms_text TEXT,
  ADD COLUMN accepted_terms_revision UUID,
  ADD COLUMN terms_accepted_at TIMESTAMPTZ(3),
  ALTER COLUMN deposit_amount DROP NOT NULL,
  ALTER COLUMN remaining_amount DROP NOT NULL,
  ADD CONSTRAINT bookings_contract_check CHECK (
    (booking_contract = 'LEGACY' AND deposit_amount IS NOT NULL AND remaining_amount IS NOT NULL
      AND accepted_terms_text IS NULL AND accepted_terms_revision IS NULL AND terms_accepted_at IS NULL)
    OR (booking_contract = 'TERMS_V2' AND booking_flow_version = 3
      AND booking_flow_variant IS NOT DISTINCT FROM 'DIRECT_OWNER_CONTACT'
      AND total_amount >= 0 AND deposit_amount IS NULL AND remaining_amount IS NULL
      AND accepted_terms_text IS NOT NULL AND btrim(accepted_terms_text) <> ''
      AND accepted_terms_revision IS NOT NULL AND terms_accepted_at IS NOT NULL
      AND facility_phone_snapshot IS NOT NULL AND facility_phone_snapshot ~ '^[+]?[0-9]{8,15}$'
      AND (facility_zalo_snapshot IS NULL OR facility_zalo_snapshot ~ '^[+]?[0-9]{8,15}$')
      AND confirmation_expires_at IS NULL AND create_request_id IS NOT NULL
      AND bank_name_snapshot IS NULL AND account_number_snapshot IS NULL
      AND account_holder_snapshot IS NULL AND qr_image_path_snapshot IS NULL
      AND bank_bin_snapshot IS NULL AND transfer_reference_snapshot IS NULL AND expired_at IS NULL
      AND ((status = 'COMPLETED') = (completed_at IS NOT NULL))
      AND status IN ('PENDING_CONFIRMATION','CONFIRMED','REJECTED','CANCELLED','COMPLETED')
      AND ((status = 'REJECTED' AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL
           AND char_length(btrim(rejection_reason)) BETWEEN 1 AND 500)
        OR (status <> 'REJECTED' AND rejected_at IS NULL AND rejection_reason IS NULL))
      AND ((status = 'CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL
           AND cancelled_by IN ('CUSTOMER','OWNER') AND cancellation_reason IS NOT NULL
           AND char_length(btrim(cancellation_reason)) BETWEEN 1 AND 500)
        OR (status <> 'CANCELLED' AND cancelled_at IS NULL AND cancelled_by IS NULL AND cancellation_reason IS NULL))
      AND (confirmed_at IS NULL) = (confirmed_by_user_id IS NULL)
      AND (status NOT IN ('PENDING_CONFIRMATION','REJECTED') OR confirmed_at IS NULL)
      AND (status NOT IN ('CONFIRMED','COMPLETED') OR confirmed_at IS NOT NULL))
  );

ALTER TABLE booking_series
  ADD COLUMN booking_contract VARCHAR(32) NOT NULL DEFAULT 'LEGACY',
  ADD COLUMN accepted_terms_text TEXT,
  ADD COLUMN accepted_terms_revision UUID,
  ADD COLUMN terms_accepted_at TIMESTAMPTZ(3),
  ALTER COLUMN deposit_amount DROP NOT NULL,
  ALTER COLUMN remaining_amount DROP NOT NULL,
  ADD CONSTRAINT booking_series_contract_check CHECK (
    (booking_contract = 'LEGACY' AND deposit_amount IS NOT NULL AND remaining_amount IS NOT NULL
      AND accepted_terms_text IS NULL AND accepted_terms_revision IS NULL AND terms_accepted_at IS NULL)
    OR (booking_contract = 'TERMS_V2' AND booking_flow_version = 3
      AND booking_flow_variant IS NOT DISTINCT FROM 'DIRECT_OWNER_CONTACT'
      AND total_amount >= 0 AND deposit_amount IS NULL AND remaining_amount IS NULL
      AND accepted_terms_text IS NOT NULL AND btrim(accepted_terms_text) <> ''
      AND accepted_terms_revision IS NOT NULL AND terms_accepted_at IS NOT NULL
      AND facility_phone_snapshot IS NOT NULL AND facility_phone_snapshot ~ '^[+]?[0-9]{8,15}$'
      AND (facility_zalo_snapshot IS NULL OR facility_zalo_snapshot ~ '^[+]?[0-9]{8,15}$')
      AND confirmation_expires_at IS NULL AND create_request_id IS NOT NULL
      AND bank_name_snapshot IS NULL AND account_number_snapshot IS NULL
      AND account_holder_snapshot IS NULL AND qr_image_path_snapshot IS NULL
      AND deposit_transfer_status IS NULL
      AND status IN ('PENDING_CONFIRMATION','CONFIRMED','REJECTED','CANCELLED')
      AND ((status = 'REJECTED' AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL
           AND char_length(btrim(rejection_reason)) BETWEEN 1 AND 500)
        OR (status <> 'REJECTED' AND rejected_at IS NULL AND rejection_reason IS NULL))
      AND ((status = 'CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL
           AND cancelled_by IN ('CUSTOMER','OWNER') AND cancellation_reason IS NOT NULL
           AND char_length(btrim(cancellation_reason)) BETWEEN 1 AND 500)
        OR (status <> 'CANCELLED' AND cancelled_at IS NULL AND cancelled_by IS NULL AND cancellation_reason IS NULL))
      AND (confirmed_at IS NULL) = (confirmed_by_user_id IS NULL)
      AND (status NOT IN ('PENDING_CONFIRMATION','REJECTED') OR confirmed_at IS NULL)
      AND (status NOT IN ('CONFIRMED','COMPLETED') OR confirmed_at IS NOT NULL))
  );

ALTER TABLE bookings DROP CONSTRAINT "m18_bookings_snapshots_by_variant_check";
ALTER TABLE bookings ADD CONSTRAINT "m18_bookings_snapshots_by_variant_check" CHECK (
  booking_contract = 'TERMS_V2' OR (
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
  )
);

ALTER TABLE bookings DROP CONSTRAINT "m18_bookings_direct_state_check";
ALTER TABLE bookings ADD CONSTRAINT "m18_bookings_direct_state_check" CHECK (
  booking_contract = 'TERMS_V2' OR (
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
  )
);

CREATE FUNCTION guard_booking_terms_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.booking_contract = 'TERMS_V2' THEN
      NEW.terms_accepted_at := clock_timestamp();
    END IF;
  ELSIF ROW(NEW.booking_contract, NEW.accepted_terms_text, NEW.accepted_terms_revision, NEW.terms_accepted_at)
      IS DISTINCT FROM ROW(OLD.booking_contract, OLD.accepted_terms_text, OLD.accepted_terms_revision, OLD.terms_accepted_at) THEN
    RAISE EXCEPTION 'Booking contract and terms acceptance are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bookings_guard_terms_snapshot BEFORE INSERT OR UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION guard_booking_terms_snapshot();
CREATE TRIGGER booking_series_guard_terms_snapshot BEFORE INSERT OR UPDATE ON booking_series
  FOR EACH ROW EXECUTE FUNCTION guard_booking_terms_snapshot();

ALTER TABLE notifications DROP CONSTRAINT m02_notifications_event_type_check;
ALTER TABLE notifications ADD CONSTRAINT m02_notifications_event_type_check CHECK (
  event_type IN (
    'BOOKING_CREATED','PAYMENT_PROOF_SUBMITTED','PAYMENT_CONFIRMED','PAYMENT_REJECTED',
    'BOOKING_CANCELLED','BOOKING_EXPIRED','OWNER_REQUEST_APPROVED','OWNER_REQUEST_REJECTED',
    'FACILITY_APPROVED','FACILITY_REJECTED','FACILITY_SUSPENDED','NEW_REVIEW',
    'BOOKING_V3_TRANSFER_CLAIMED','BOOKING_V3_RECHECK_REQUESTED','BOOKING_V3_OWNER_PAYMENT_CONFIRMED',
    'BOOKING_V3_OWNER_PAYMENT_NOT_RECEIVED','BOOKING_V3_OWNER_PAYMENT_ISSUE_CLOSED',
    'BOOKING_DIRECT_CREATED','BOOKING_DIRECT_CONFIRMED','BOOKING_DIRECT_CUSTOMER_CANCELLED',
    'BOOKING_DIRECT_OWNER_CANCELLED','BOOKING_DIRECT_ADMIN_CANCELLED','BOOKING_DIRECT_ADMIN_RESOLUTION',
    'BOOKING_SERIES_DIRECT_CREATED','BOOKING_SERIES_DIRECT_CONFIRMED','BOOKING_SERIES_DIRECT_REJECTED',
    'BOOKING_SERIES_DIRECT_CUSTOMER_CANCELLED','BOOKING_TERMS_REJECTED','BOOKING_SERIES_TERMS_OWNER_CANCELLED'
  )
);

COMMIT;
