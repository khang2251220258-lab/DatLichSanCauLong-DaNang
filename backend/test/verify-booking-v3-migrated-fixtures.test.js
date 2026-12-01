import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPECTED_V3_COLUMNS,
  EXPECTED_V3_CONSTRAINTS,
  assertV3FixtureReport,
  assertV3SchemaReport,
} from '../scripts/verify-booking-v3-migrated-fixtures.js';
import { EXPECTED_V3_MIGRATIONS } from '../scripts/booking-v3-rehearsal-safety.js';
import { EXPECTED_FIXTURE_COUNTS, FIXTURE_MARKER } from '../scripts/prepare-booking-v3-baseline-fixtures.js';
import { applicationTables } from '../scripts/booking-test-database-safety.js';

const migrations = EXPECTED_V3_MIGRATIONS.map(migration_name => ({ migration_name, finished_at:new Date(), rolled_back_at:null }));
const columns = EXPECTED_V3_COLUMNS.map(([table_name,column_name,udt_name,character_maximum_length]) => ({
  table_name,column_name,udt_name,character_maximum_length,is_nullable:'YES',column_default:null,
}));
const definitions={
  m18_bookings_flow_variant_check:'CHECK booking_flow_variant VIETQR_RECONCILIATION DIRECT_OWNER_CONTACT',
  m18_bookings_deadline_by_variant_check:'CHECK booking_flow_variant expires_at confirmation_expires_at',
  m18_facilities_zalo_contact_check:'CHECK zalo_contact',
  m18_bookings_snapshots_by_variant_check:'CHECK facility_zalo_snapshot bank_bin_snapshot transfer_reference_snapshot',
  m18_bookings_reconciliation_by_variant_check:'CHECK transfer_claimed_at payment_issue_reported_at payment_issue_closed_at',
  m18_bookings_direct_state_check:'CHECK PENDING_CONFIRMATION CONFIRMED COMPLETED CANCELLED',
  m18_bookings_create_request_check:'CHECK create_request_id DIRECT_OWNER_CONTACT',
  m18_bookings_cancelled_by_check:'CHECK CUSTOMER OWNER ADMIN',
  m18_bookings_privileged_cancel_reason_check:'CHECK cancellation_reason OWNER ADMIN',
  booking_reconciliation_events_action_check:'CHECK CUSTOMER_DIRECT_BOOKING_CREATED OWNER_DIRECT_DEPOSIT_CONFIRMED ADMIN_DIRECT_RESOLUTION_RECORDED',
  m02_notifications_event_type_check:'CHECK BOOKING_DIRECT_CREATED BOOKING_DIRECT_CONFIRMED BOOKING_DIRECT_ADMIN_RESOLUTION',
};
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
const validReport = () => ({
  tables:[...applicationTables,'booking_reconciliation_events'].sort(),migrations,columns,
  constraints:EXPECTED_V3_CONSTRAINTS.map(name=>({name,definition:definitions[name]||'CHECK preserved'})),
  indexes:[
    {name:'bookings_customer_create_request_key',definition:'CREATE UNIQUE INDEX ON bookings(customer_id,create_request_id) WHERE create_request_id IS NOT NULL'},
    {name:'bookings_direct_pending_customer_idx',definition:"CREATE INDEX ON bookings(customer_id) WHERE booking_flow_variant='DIRECT_OWNER_CONTACT'"},
  ],
  variantTrigger:{name:'booking_reconciliation_events_variant_guard',function_name:'m18_enforce_booking_event_variant',enabled:'O'},
  variantViolations:0,counts:{...EXPECTED_FIXTURE_COUNTS},reconciliationEventCount:0,bankBin:null,
  bookings:[
    {...common,id:'10',booking_flow_version:1,status:'CONFIRMED',proof_status:'APPROVED',proof_reviewed_by_user_id:'2'},
    {...common,id:'11',booking_flow_version:1,status:'CANCELLED',start_at:new Date('2030-01-01T01:00:00Z'),end_at:new Date('2030-01-01T01:30:00Z'),proof_status:'APPROVED',proof_reviewed_by_user_id:'2',lock_count:0,
      refund_status:'PENDING',refund_amount:'24000',cancelled_at:new Date(),cancelled_by:'CUSTOMER'},
    {...common,id:'12',booking_flow_version:2,status:'CONFIRMED',start_at:new Date('2030-01-01T02:00:00Z'),end_at:new Date('2030-01-01T02:30:00Z'),confirmation_expires_at:new Date()},
  ],
});

test('V3 migrated schema requires exact additive columns, constraints and migrations', () => {
  const report=validReport();
  assert.equal(assertV3SchemaReport(report),true);
  assert.throws(()=>assertV3SchemaReport({...report,tables:report.tables.slice(1)}),/TABLE_SET_MISMATCH/);
  assert.throws(()=>assertV3SchemaReport({...report,columns:report.columns.slice(1)}),/COLUMN_MISMATCH/);
  assert.throws(()=>assertV3SchemaReport({...report,columns:report.columns.map(row=>row.column_name==='zalo_contact'?{...row,column_default:"''::character varying"}:row)}),/COLUMN_MISMATCH_FACILITIES_ZALO_CONTACT/);
  assert.throws(()=>assertV3SchemaReport({...report,constraints:report.constraints.slice(1)}),/CONSTRAINT_MISMATCH/);
  assert.throws(()=>assertV3SchemaReport({...report,constraints:report.constraints.map(row=>row.name==='m18_bookings_flow_variant_check'?{...row,definition:'CHECK wrong'}:row)}),/CONSTRAINT_DEFINITION_MISMATCH/);
  assert.throws(()=>assertV3SchemaReport({...report,indexes:report.indexes.slice(1)}),/INDEX_MISMATCH/);
  assert.throws(()=>assertV3SchemaReport({...report,variantTrigger:null}),/TRIGGER_MISMATCH/);
  assert.throws(()=>assertV3SchemaReport({...report,variantViolations:1}),/FLOW_VARIANT_BACKFILL_MISMATCH/);
  assert.throws(()=>assertV3SchemaReport({...report,migrations:report.migrations.slice(0,4)}),/MIGRATION_MISMATCH/);
});

test('V3 migrated fixtures preserve exact V1/V2 lifecycle graphs and null V3 fields', () => {
  const report=validReport();
  assert.equal(assertV3FixtureReport(report),true);
  assert.throws(()=>assertV3FixtureReport({...report,reconciliationEventCount:1}),/UNEXPECTED_RECONCILIATION_EVENTS/);
  assert.throws(()=>assertV3FixtureReport({...report,bookings:report.bookings.map((row,index)=>index===0?{...row,transfer_claimed_at:new Date()}:row)}),/BOOKING_DATA_MISMATCH/);
  assert.throws(()=>assertV3FixtureReport({...report,bookings:report.bookings.map((row,index)=>index===1?{...row,lock_count:1}:row)}),/V1_CANCELLED_MISMATCH/);
  assert.throws(()=>assertV3FixtureReport({...report,counts:{...report.counts,refunds:0}}),/COUNT_MISMATCH_REFUNDS/);
});
