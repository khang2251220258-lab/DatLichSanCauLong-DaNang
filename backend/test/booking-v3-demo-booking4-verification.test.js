import assert from 'node:assert/strict';
import test from 'node:test';
import { EXPECTED, RUN_ID, assertBooking4Snapshot, assertRunEvidence } from '../scripts/verify-booking-v3-demo-booking4.js';

const evidence = () => ({ run_id:RUN_ID,result:'PASS',target:{facility_id:'6',court_id:'16',customer_id:'3'},
  exact_ids:{booking_id:'4',booking_slot_ids:['7','8'],reconciliation_event_ids:['6','7'],notification_ids:['6','7']},
  deposit:{mode:'DEMO_ONLY',real_transfer:false} });
const rows = () => ({
  booking:{id:'4',customer_id:'3',facility_id:'6',court_id:'16',owner_id:'3',status:'CONFIRMED',booking_flow_version:3,
    booking_flow_variant:'DIRECT_OWNER_CONTACT',start_at:EXPECTED.startAt,end_at:EXPECTED.endAt,total_amount:'60000',deposit_amount:'18000',remaining_amount:'42000',
    confirmed_by_user_id:'3',confirmed_at:EXPECTED.endAt,cancelled_at:null,rejected_at:null,payment_proofs:0,refunds:0},
  slots:[{id:'7',booking_id:'4',start_at:EXPECTED.startAt,end_at:'2026-11-10T23:30:00.000Z',hourly_rate_snapshot:'60000',slot_amount:'30000'},
    {id:'8',booking_id:'4',start_at:'2026-11-10T23:30:00.000Z',end_at:EXPECTED.endAt,hourly_rate_snapshot:'60000',slot_amount:'30000'}],
  locks:[{court_id:'16',start_at:EXPECTED.startAt,booking_slot_id:'7',booking_id:'4'},
    {court_id:'16',start_at:'2026-11-10T23:30:00.000Z',booking_slot_id:'8',booking_id:'4'}],
  overlaps:[{booking_id:'4',booking_slot_id:'7'},{booking_id:'4',booking_slot_id:'8'}],
  events:[{id:'6',booking_id:'4',actor_user_id:'3',action:'CUSTOMER_DIRECT_BOOKING_CREATED'},
    {id:'7',booking_id:'4',actor_user_id:'3',action:'OWNER_DIRECT_DEPOSIT_CONFIRMED'}],
  notifications:[{id:'6',booking_id:'4',recipient_id:'3',facility_id:'6',event_type:'BOOKING_DIRECT_CREATED'},
    {id:'7',booking_id:'4',recipient_id:'3',facility_id:'6',event_type:'BOOKING_DIRECT_CONFIRMED'}],
  historical:[{id:'1',customer_id:'3',court_id:'1',status:'CANCELLED',active_locks:0},
    {id:'2',customer_id:'3',court_id:'1',status:'CONFIRMED',active_locks:2},
    {id:'3',customer_id:'3',court_id:'16',status:'PENDING_CONFIRMATION',active_locks:2}],
  resources:{facility_status:'ACTIVE',facility_owner_id:'3',court_status:'ACTIVE',court_facility_id:'6'},
  graph:{bookings:4,slots:8,locks:6,events:7,notifications:7,refunds:0},
});

test('accepts exact sanitized E2E evidence and authoritative Booking #4 graph', () => {
  assert.equal(assertRunEvidence(evidence()), true);
  assert.equal(assertBooking4Snapshot(rows()), true);
});

test('evidence drift and invented payment claim fail closed', () => {
  assert.throws(() => assertRunEvidence({...evidence(),deposit:{mode:'DEMO_ONLY',real_transfer:true}}), /BOOKING4_RUN_EVIDENCE_INVALID/);
  assert.throws(() => assertRunEvidence({...evidence(),result:'BLOCKED'}), /BOOKING4_RUN_EVIDENCE_INVALID/);
});

test('booking status, ownership, time and money drift fail closed', () => {
  for (const patch of [{status:'PENDING_CONFIRMATION'},{customer_id:'9'},{facility_id:'1'},{court_id:'1'},{total_amount:'0'}]) {
    const value=rows(); Object.assign(value.booking,patch);
    assert.throws(() => assertBooking4Snapshot(value), /BOOKING4_ROW_INVALID/);
  }
});

test('missing slots, released locks and overlap fail closed', () => {
  for (const key of ['slots','locks','overlaps']) { const value=rows(); value[key]=value[key].slice(0,1); assert.throws(() => assertBooking4Snapshot(value)); }
});

test('audit, notification and historical drift fail closed', () => {
  const audit=rows(); audit.events[1].action='WRONG'; assert.throws(() => assertBooking4Snapshot(audit), /BOOKING4_AUDIT_INVALID/);
  const notice=rows(); notice.notifications[1].event_type='WRONG'; assert.throws(() => assertBooking4Snapshot(notice), /BOOKING4_NOTIFICATION_INVALID/);
  const history=rows(); history.historical[2].status='CONFIRMED'; assert.throws(() => assertBooking4Snapshot(history), /BOOKING4_HISTORICAL_GRAPH_DRIFT/);
});

test('unexpected global graph fails closed', () => {
  const value=rows(); value.graph.bookings=5;
  assert.throws(() => assertBooking4Snapshot(value), /BOOKING4_GLOBAL_GRAPH_INVALID/);
});
