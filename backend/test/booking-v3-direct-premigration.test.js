import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EXPECTED_PRE_DIRECT_MIGRATIONS,
  assertPreDirectReport,
} from '../scripts/verify-booking-v3-direct-premigration.js';
import { EXPECTED_PRE_DIRECT_V3_COLUMNS } from '../scripts/verify-booking-v3-migrated-fixtures.js';
import { applicationTables } from '../scripts/booking-test-database-safety.js';
import { EXPECTED_FIXTURE_COUNTS, FIXTURE_MARKER } from '../scripts/prepare-booking-v3-baseline-fixtures.js';

const migrations = EXPECTED_PRE_DIRECT_MIGRATIONS.map(migration_name => ({
  migration_name, finished_at:new Date(), rolled_back_at:null,
}));
const common = {
  id:'1',customer_id:'3',court_id:'1',facility_id:'1',duration_seconds:1800,slot_count:1,
  start_at:new Date('2030-01-01T00:00:00Z'),end_at:new Date('2030-01-01T00:30:00Z'),
  total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',cancellation_cutoff_hours_snapshot:0,
  bank_name_snapshot:'Fixture Bank',account_number_snapshot:'1234567890',account_holder_snapshot:'FIXTURE OWNER',
  facility_name_snapshot:FIXTURE_MARKER,facility_address_snapshot:'Isolated rehearsal only',court_name_snapshot:`${FIXTURE_MARKER}_COURT`,
  invalid_slot_relationships:0,transfer_claimed_at:null,payment_issue_reported_at:null,payment_issue_reason:null,
  payment_recheck_requested_at:null,payment_issue_closed_at:null,payment_issue_close_reason:null,
  facility_phone_snapshot:null,bank_bin_snapshot:null,transfer_reference_snapshot:null,
  confirmation_expires_at:null,confirmed_at:new Date(),confirmed_by_user_id:'2',cancelled_at:null,cancelled_by:null,
  proof_status:null,proof_reviewed_by_user_id:null,refund_status:null,refund_amount:null,lock_count:1,
};
const fixture = () => ({
  counts:{...EXPECTED_FIXTURE_COUNTS}, reconciliationEventCount:0, bankBin:null,
  bookings:[
    {...common,id:'10',booking_flow_version:1,status:'CONFIRMED',proof_status:'APPROVED',proof_reviewed_by_user_id:'2'},
    {...common,id:'11',booking_flow_version:1,status:'CANCELLED',start_at:new Date('2030-01-01T01:00:00Z'),end_at:new Date('2030-01-01T01:30:00Z'),proof_status:'APPROVED',proof_reviewed_by_user_id:'2',lock_count:0,refund_status:'PENDING',refund_amount:'24000',cancelled_at:new Date(),cancelled_by:'CUSTOMER'},
    {...common,id:'12',booking_flow_version:2,status:'CONFIRMED',start_at:new Date('2030-01-01T02:00:00Z'),end_at:new Date('2030-01-01T02:30:00Z'),confirmation_expires_at:new Date()},
  ],
});
const valid = () => ({
  tables:[...applicationTables,'booking_reconciliation_events'].sort(), migrations,
  directColumns:[],directConstraints:[],directIndexes:[],directFunctions:[],directTriggers:[],
  preDirectConstraints:['m16_bookings_confirmation_deadline_check','m16_bookings_v3_reconciliation_check',
    'm17_bookings_v3_vietqr_check','m02_bookings_cancelled_by_check','m09_bookings_owner_cancel_reason_check',
    'm02_notifications_event_type_check'],
  preV3Columns:EXPECTED_PRE_DIRECT_V3_COLUMNS.map(([table_name,column_name,udt_name,character_maximum_length])=>({
    table_name,column_name,udt_name,character_maximum_length,is_nullable:'YES',
  })),
  expiresNullable:'NO',bankSnapshotsNullable:['NO','NO','NO'],
  historicalV3Violations:0,historicalEventViolations:0,fixture:fixture(),
});

test('pre-migration report accepts only the exact healthy six-migration schema and preserved baseline', () => {
  assert.equal(assertPreDirectReport(valid()),true);
  const report=valid(); report.migrations=report.migrations.slice(0,-1);
  assert.throws(()=>assertPreDirectReport(report),/MIGRATION_MISMATCH/);
  const applied=valid(); applied.migrations=[...migrations,{migration_name:'20261030000000_booking_v3_direct_contact',finished_at:new Date(),rolled_back_at:null}];
  assert.throws(()=>assertPreDirectReport(applied),/MIGRATION_MISMATCH|ALREADY_APPLIED/);
});

test('pre-migration report fails closed on partial schema, drift and historical V3 violations', () => {
  for (const [field,value,code] of [
    ['directColumns',['bookings.booking_flow_variant'],'PARTIAL_DIRECT_COLUMNS'],
    ['directConstraints',['m18_bookings_flow_variant_check'],'PARTIAL_DIRECT_CONSTRAINTS'],
    ['directIndexes',['bookings_customer_create_request_key'],'PARTIAL_DIRECT_INDEXES'],
    ['directFunctions',['m18_enforce_booking_event_variant'],'PARTIAL_DIRECT_GUARDS'],
    ['historicalV3Violations',1,'HISTORICAL_V3_DATA_INVALID'],
    ['historicalEventViolations',1,'HISTORICAL_V3_EVENT_INVALID'],
  ]) {
    assert.throws(()=>assertPreDirectReport({...valid(),[field]:value}),new RegExp(code));
  }
  assert.throws(()=>assertPreDirectReport({...valid(),expiresNullable:'YES'}),/NULLABILITY_DRIFT/);
  assert.throws(()=>assertPreDirectReport({...valid(),preDirectConstraints:valid().preDirectConstraints.slice(1)}),/CONSTRAINT_MISSING/);
  assert.throws(()=>assertPreDirectReport({...valid(),preV3Columns:valid().preV3Columns.slice(1)}),/PRE_V3_COLUMN_DRIFT/);
  assert.throws(()=>assertPreDirectReport({...valid(),fixture:{...fixture(),counts:{...EXPECTED_FIXTURE_COUNTS,bookings:2}}}),/COUNT_MISMATCH_BOOKINGS/);
});

test('pre-migration verifier source is read-only and does not load dotenv or production URL variables', () => {
  const source=readFileSync(new URL('../scripts/verify-booking-v3-direct-premigration.js',import.meta.url),'utf8');
  assert.match(source,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
  assert.match(source,/ROLLBACK/);
  assert.doesNotMatch(source,/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE|DROP)\b/i);
  assert.doesNotMatch(source,/dotenv|DIRECT_URL|process\.env\.DATABASE_URL/);
});
