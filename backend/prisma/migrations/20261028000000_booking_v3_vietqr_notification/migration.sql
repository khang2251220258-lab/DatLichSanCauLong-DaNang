-- Additive Booking V3 VietQR snapshots. Intentionally not applied by this repository task.
-- Apply the new columns and their compatibility constraints as one unit.
BEGIN;

ALTER TABLE "bank_accounts" ADD COLUMN "bank_bin" VARCHAR(6);
ALTER TABLE "bookings"
  ADD COLUMN "bank_bin_snapshot" VARCHAR(6),
  ADD COLUMN "transfer_reference_snapshot" VARCHAR(25);

ALTER TABLE "bank_accounts" ADD CONSTRAINT "m17_bank_accounts_vietqr_check"
  CHECK ("bank_bin" IS NULL OR ("bank_bin" ~ '^[0-9]{6}$' AND "account_number" ~ '^[0-9]{6,19}$'));
ALTER TABLE "bookings" ADD CONSTRAINT "m17_bookings_v3_vietqr_check" CHECK (
  ("booking_flow_version" <> 3 AND "bank_bin_snapshot" IS NULL AND "transfer_reference_snapshot" IS NULL)
  OR ("booking_flow_version" = 3 AND "bank_bin_snapshot" ~ '^[0-9]{6}$'
    AND "account_number_snapshot" ~ '^[0-9]{6,19}$'
    AND "transfer_reference_snapshot" ~ '^[A-Z0-9 ]{1,25}$')
);

COMMIT;
