import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source=await readFile(new URL('./booking-v3.integration.js',import.meta.url),'utf8');
const runner=await readFile(new URL('../scripts/run-booking-v3-integration.ps1',import.meta.url),'utf8');
const notificationMigration=await readFile(new URL('../prisma/migrations/20261029000000_booking_v3_notification_events/migration.sql',import.meta.url),'utf8');

test('fixture creation is sequential and does not leave Promise.all writes running after rejection',()=>{
  assert.doesNotMatch(source,/Promise\.all\(\[owner, otherOwner, customerA, customerB\]/);
  assert.match(source,/owner = await makeUser\('owner'\)/);
  assert.match(source,/for \(const user of \[owner, otherOwner, customerA, customerB\]\) sessions\.push\(await makeSession\(user\)\)/);
  assert.match(source,/Promise\.allSettled\(\[v3\.create/);
});

test('cleanup is scoped only to IDs created by the current run',()=>{
  assert.match(source,/booking_id:\{in:ids\.bookings\}/);
  assert.match(source,/facility_id:\{in:ids\.facilities\}/);
  assert.match(source,/id:\{in:ids\.users\}/);
  assert.doesNotMatch(source,/deleteMany\(\{\}\)/);
  assert.doesNotMatch(source,/deleteMany\(\)/);
  assert.doesNotMatch(source,/FIXTURE_MARKER/);
  assert.match(source,/DELETE FROM booking_reconciliation_events WHERE booking_id = ANY\(\$1::bigint\[\]\)/);
  assert.match(source,/new AggregateError\(\[testFailure, cleanupFailure\]/);
});

test('PowerShell runner preserves the Node coordinator exit code through cleanup',()=>{
  assert.match(runner,/\$integrationExitCode = \$LASTEXITCODE/);
  assert.match(runner,/finally \{[\s\S]*Remove-Item Env:BOOKING_V3_REHEARSAL_LIVE_TEST_CONFIRM/);
  assert.match(runner,/exit \$integrationExitCode/);
  assert.doesNotMatch(runner,/if \(\$LASTEXITCODE -ne 0\) \{ exit \$LASTEXITCODE \}/);
});

test('notification constraint migration keeps the old allowlist and adds all V3 events',()=>{
  for(const event of ['BOOKING_CREATED','PAYMENT_PROOF_SUBMITTED','PAYMENT_CONFIRMED','PAYMENT_REJECTED','BOOKING_CANCELLED','BOOKING_EXPIRED','OWNER_REQUEST_APPROVED','OWNER_REQUEST_REJECTED','FACILITY_APPROVED','FACILITY_REJECTED','NEW_REVIEW','BOOKING_V3_TRANSFER_CLAIMED','BOOKING_V3_RECHECK_REQUESTED','BOOKING_V3_OWNER_PAYMENT_CONFIRMED','BOOKING_V3_OWNER_PAYMENT_NOT_RECEIVED','BOOKING_V3_OWNER_PAYMENT_ISSUE_CLOSED']) assert.match(notificationMigration,new RegExp(`'${event}'`));
  assert.match(notificationMigration,/DROP CONSTRAINT "m02_notifications_event_type_check"/);
  assert.match(notificationMigration,/ADD CONSTRAINT "m02_notifications_event_type_check" CHECK/);
  assert.match(notificationMigration,/^BEGIN;[\s\S]*COMMIT;\s*$/m);
});
