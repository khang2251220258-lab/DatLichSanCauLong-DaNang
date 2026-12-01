import test from 'node:test';
import assert from 'node:assert/strict';
import { recurringBookingInput, recurringQuoteQuery, seriesListQuery, seriesReference, seriesRejectInput } from '../src/modules/bookings/series-validation.js';
import { createBookingSeriesService } from '../src/modules/bookings/series-service.js';
import { assertRefundInvariant } from '../src/modules/refunds/service.js';

const valid = { court_id: '12', weekday: 1, start_date: '2026-11-02', end_date: '2026-11-30', start_time: '18:00', end_time: '19:00' };

test('recurring create accepts only authoritative intent and re-expands occurrences', () => {
  const value = recurringBookingInput(valid);
  assert.equal(value.court_id, 12n);
  assert.equal(value.occurrences.length, 5);
  assert.equal(value.occurrences[0].start_at.toISOString(), '2026-11-02T11:00:00.000Z');
  assert.throws(() => recurringBookingInput({ ...valid, total_amount: '1' }), error => error.code === 'VALIDATION_ERROR');
  assert.throws(() => recurringBookingInput({ ...valid, weekday: '1' }), error => error.code === 'VALIDATION_ERROR');
});

test('recurring quote query is strict and converts only the weekday query field',()=>{
  const value=recurringQuoteQuery({...valid,weekday:'1'});
  assert.equal(value.weekday,1);assert.equal(value.occurrences.length,5);
  assert.throws(()=>recurringQuoteQuery({...valid,weekday:'x'}),error=>error.code==='VALIDATION_ERROR');
  assert.throws(()=>recurringQuoteQuery({...valid,weekday:'1',total_amount:'1'}),error=>error.code==='VALIDATION_ERROR');
});

test('recurring quote uses one read-only snapshot and authoritative pricing without persistence writes',async()=>{
  const now=new Date('2026-10-20T00:00:00.000Z'),actor={id:'session-1',user:{id:'7'}},calls=[];
  const tx={
    $executeRaw:async()=>{calls.push('READ_ONLY')},
    $queryRaw:async strings=>String(strings[0]).includes('clock_timestamp')?[{now}]:[{booking_eligibility:'BOOKABLE',data_classification:null}],
    authSession:{findUnique:async()=>({id:'session-1',user_id:7n,revoked_at:null,expires_at:new Date('2027-01-01T00:00:00Z'),user:{id:7n,role:'CUSTOMER',status:'ACTIVE'}})},
    court:{findUnique:async()=>({id:12n,status:'ACTIVE',facility_id:4n,facility:{id:4n,owner_id:9n,name:'Demo',address:'Demo',opening_time:new Date('1970-01-01T06:00:00Z'),closing_time:new Date('1970-01-01T22:00:00Z'),status:'ACTIVE',owner:{user:{status:'ACTIVE'}}}})},
    booking:{findMany:async()=>[]},courtBlock:{findMany:async()=>[]},
    priceRule:{findMany:async()=>[{start_time:new Date('1970-01-01T18:00:00Z'),end_time:new Date('1970-01-01T19:00:00Z'),hourly_rate:'60000'}]},
  };
  const db={$transaction:async(callback,options)=>{calls.push(options.isolationLevel);return callback(tx)}};
  const result=await createBookingSeriesService(db,{}).quote(actor,recurringQuoteQuery({court_id:'12',weekday:'2',start_date:'2026-11-24',end_date:'2026-12-15',start_time:'18:00',end_time:'18:30'}));
  assert.deepEqual(calls,['RepeatableRead','READ_ONLY']);
  assert.equal(result.data.occurrence_count,4);assert.equal(result.data.total_amount,'120000');assert.equal(result.data.deposit_amount,'36000');assert.equal(result.data.remaining_amount,'84000');
  assert.deepEqual(result.data.occurrences.map(row=>row.total_amount),['30000','30000','30000','30000']);
});

test('refund invariant distinguishes V1 proof, V2 confirmation and V3 reconciliation evidence',()=>{
  const base={status:'PENDING',amount:{toString:()=> '30000'},proof_image_path:null,proof_mime_type:null,proof_size_bytes:null,proof_submitted_at:null,confirmed_at:null,refunded_at:null,
    booking:{status:'CANCELLED',deposit_amount:{toString:()=> '30000'},booking_flow_version:1,booking_series_id:null,paymentProof:{status:'APPROVED'},bookingSeries:null}};
  assert.doesNotThrow(()=>assertRefundInvariant(base));
  const at=new Date('2030-01-01T00:00:00Z'),uid=9n;
  const recurring={...base,booking:{...base.booking,booking_flow_version:2,booking_series_id:4n,paymentProof:null,confirmed_at:at,confirmed_by_user_id:uid,bookingSeries:{status:'CONFIRMED',confirmed_at:at,confirmed_by_user_id:uid}}};
  assert.doesNotThrow(()=>assertRefundInvariant(recurring));
  assert.doesNotThrow(()=>assertRefundInvariant({...recurring,booking:{...recurring.booking,booking_series_id:null,reconciliationEvents:[]}}));
  const v3={...recurring,booking:{...recurring.booking,booking_flow_version:3,booking_series_id:null,reconciliationEvents:[{action:'OWNER_PAYMENT_CONFIRMED'}]}};
  assert.doesNotThrow(()=>assertRefundInvariant(v3));
  assert.throws(()=>assertRefundInvariant({...v3,booking:{...v3.booking,reconciliationEvents:[]}}),error=>error.code==='INCONSISTENT_PAYMENT_STATE');
  assert.throws(()=>assertRefundInvariant({...recurring,booking:{...recurring.booking,booking_series_id:null,confirmed_at:null}}),error=>error.code==='INCONSISTENT_PAYMENT_STATE');
  assert.throws(()=>assertRefundInvariant({...base,booking:{...base.booking,paymentProof:null}}),error=>error.code==='INCONSISTENT_PAYMENT_STATE');
});

test('series list pagination/status and server-generated transfer reference are strict', () => {
  assert.deepEqual(seriesListQuery({}), { page: 1, page_size: 20 });
  assert.deepEqual(seriesListQuery({ page: '2', page_size: '100', status: 'CONFIRMED' }), { page: 2, page_size: 100, status: 'CONFIRMED' });
  assert.deepEqual(seriesListQuery({ status: 'CANCELLED' }), { page: 1, page_size: 20, status: 'CANCELLED' });
  assert.throws(() => seriesListQuery({ status: 'PENDING_PAYMENT' }), error => error.code === 'VALIDATION_ERROR');
  assert.throws(() => seriesListQuery({ sort: 'id' }), error => error.code === 'VALIDATION_ERROR');
  assert.equal(seriesReference(52n), 'CLDNS 52');
});

test('series rejection requires one trimmed rejection_reason of 1..500 Unicode characters', () => {
  assert.equal(seriesRejectInput({ rejection_reason: '  Lịch không phù hợp  ' }), 'Lịch không phù hợp');
  assert.throws(() => seriesRejectInput({ reason: 'Sai field' }), error => error.code === 'VALIDATION_ERROR');
  assert.throws(() => seriesRejectInput({ rejection_reason: '   ' }), error => error.code === 'REJECTION_REASON_REQUIRED');
  assert.throws(() => seriesRejectInput({ rejection_reason: 'ạ'.repeat(501) }), error => error.code === 'VALIDATION_ERROR');
});
