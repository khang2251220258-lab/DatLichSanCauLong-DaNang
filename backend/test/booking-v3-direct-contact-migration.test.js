import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../prisma/migrations/20261030000000_booking_v3_direct_contact/migration.sql', import.meta.url), 'utf8');
const schema = await readFile(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');

test('Direct Contact migration is atomic and fails closed before historical V3 backfill', () => {
  assert.match(migration, /^BEGIN;[\s\S]*COMMIT;\s*$/m);
  const preflight = migration.indexOf('BOOKING_V3_HISTORICAL_DATA_INVALID');
  const addColumns = migration.indexOf('ADD COLUMN "booking_flow_variant"');
  const backfill = migration.indexOf("SET \"booking_flow_variant\" = 'VIETQR_RECONCILIATION'");
  assert.ok(preflight > 0 && preflight < addColumns);
  assert.ok(addColumns < backfill);
  assert.match(migration, /BOOKING_V3_VARIANT_BACKFILL_FAILED/);
  assert.match(migration, /BOOKING_V3_HISTORICAL_EVENT_INVALID/);
  const update = migration.match(/UPDATE "bookings"[\s\S]*?;/)?.[0] ?? '';
  assert.match(update, /WHERE "booking_flow_version" = 3/);
  assert.doesNotMatch(update, /booking_flow_version" IN \(1, 2\)/);
});

test('schema exposes the additive Direct Contact persistence contract', () => {
  for (const field of [
    /zalo_contact\s+String\?\s+@db\.VarChar\(30\)/,
    /booking_flow_variant\s+String\?\s+@db\.VarChar\(32\)/,
    /create_request_id\s+String\?\s+@db\.Uuid/,
    /facility_zalo_snapshot\s+String\?\s+@db\.VarChar\(30\)/,
    /expires_at\s+DateTime\?\s+@db\.Timestamptz\(3\)/,
    /bank_name_snapshot\s+String\?\s+@db\.VarChar\(150\)/,
    /account_number_snapshot\s+String\?\s+@db\.VarChar\(50\)/,
    /account_holder_snapshot\s+String\?\s+@db\.VarChar\(150\)/,
  ]) assert.match(schema, field);
  assert.match(schema, /bookings_customer_create_request_key/);
  assert.match(schema, /bookings_direct_pending_customer_idx/);
});

test('variant constraints preserve V1 V2 and historical VietQR while Direct has no deadline or bank snapshots', () => {
  assert.match(migration, /booking_flow_version" IN \(1, 2\) AND "booking_flow_variant" IS NULL/);
  assert.match(migration, /booking_flow_variant" IN \('VIETQR_RECONCILIATION', 'DIRECT_OWNER_CONTACT'\)/);
  assert.match(migration, /booking_flow_variant" = 'DIRECT_OWNER_CONTACT'[\s\S]*"expires_at" IS NULL AND "confirmation_expires_at" IS NULL/);
  assert.match(migration, /booking_flow_variant" = 'VIETQR_RECONCILIATION'[\s\S]*"bank_bin_snapshot" IS NOT NULL[\s\S]*"transfer_reference_snapshot" IS NOT NULL/);
  assert.match(migration, /booking_flow_variant" = 'DIRECT_OWNER_CONTACT'[\s\S]*"bank_name_snapshot" IS NULL[\s\S]*"qr_image_path_snapshot" IS NULL/);
  assert.match(migration, /facility_phone_snapshot" IS NOT NULL[\s\S]*facility_zalo_snapshot" IS NOT NULL/);
});

test('Direct states and metadata are bounded without admitting VietQR reconciliation state', () => {
  assert.match(migration, /"status" IN \('PENDING_CONFIRMATION','CONFIRMED','COMPLETED','CANCELLED'\)/);
  assert.doesNotMatch(
    migration.match(/m18_bookings_direct_state_check[\s\S]*?m18_bookings_create_request_check/)?.[0] ?? '',
    /PAYMENT_ISSUE|PENDING_PAYMENT|EXPIRED|REJECTED/,
  );
  assert.match(migration, /"status" = 'PENDING_CONFIRMATION'[\s\S]*"confirmed_at" IS NULL/);
  assert.match(migration, /"status" = 'CONFIRMED'[\s\S]*"confirmed_at" IS NOT NULL/);
  assert.match(migration, /"status" = 'CANCELLED'[\s\S]*"cancelled_by" IN \('CUSTOMER','OWNER','ADMIN'\)/);
  assert.match(migration, /char_length\(btrim\("cancellation_reason"\)\) BETWEEN 1 AND 500/);
  assert.match(migration, /"rejected_at" IS NULL[\s\S]*"rejection_reason" IS NULL[\s\S]*"expired_at" IS NULL/);
});

test('idempotency and pending-limit indexes are partial and narrowly scoped', () => {
  assert.match(migration, /CREATE UNIQUE INDEX "bookings_customer_create_request_key"[\s\S]*WHERE "create_request_id" IS NOT NULL/);
  assert.match(migration, /CREATE INDEX "bookings_direct_pending_customer_idx"[\s\S]*booking_flow_variant" = 'DIRECT_OWNER_CONTACT'[\s\S]*status" = 'PENDING_CONFIRMATION'/);
  assert.match(migration, /m18_bookings_create_request_check[\s\S]*DIRECT_OWNER_CONTACT'[\s\S]*create_request_id" IS NOT NULL/);
});

test('audit and notification allowlists preserve historical events and add bounded Direct events', () => {
  for (const action of [
    'CUSTOMER_TRANSFER_CLAIMED',
    'OWNER_PAYMENT_CONFIRMED',
    'CUSTOMER_DIRECT_BOOKING_CREATED',
    'CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED',
    'OWNER_DIRECT_DEPOSIT_CONFIRMED',
    'ADMIN_DIRECT_RESOLUTION_RECORDED',
  ]) assert.match(migration, new RegExp(`'${action}'`));
  for (const event of [
    'BOOKING_CREATED',
    'BOOKING_V3_TRANSFER_CLAIMED',
    'BOOKING_DIRECT_CREATED',
    'BOOKING_DIRECT_CONFIRMED',
    'BOOKING_DIRECT_ADMIN_RESOLUTION',
  ]) assert.match(migration, new RegExp(`'${event}'`));
  assert.match(migration, /booking_reconciliation_events_variant_guard/);
  assert.match(migration, /BOOKING_EVENT_VARIANT_MISMATCH/);
});

test('unconfirmed transfer cancellation is audit evidence and migration never records a refund', () => {
  assert.match(migration, /CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED/);
  assert.doesNotMatch(migration, /INSERT INTO "refunds"|UPDATE "refunds"|DELETE FROM "refunds"/);
});
