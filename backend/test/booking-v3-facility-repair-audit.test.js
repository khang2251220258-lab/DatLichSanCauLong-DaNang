import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  TARGET_FACILITIES, assertFacilityRepairAuditReport, auditBookingV3FacilityRepair,
  collectFacilityRepairAudit, facilityContractViolations,
} from '../scripts/audit-booking-v3-facility-repair.js';
import { fingerprintBaselineSnapshot } from '../scripts/booking-v3-manual-fixture.js';
import { EXPECTED_V3_MIGRATIONS, rehearsalTarget, rehearsalTargetFingerprint } from '../scripts/booking-v3-rehearsal-safety.js';

const url = 'postgresql://booking_v3_runner:secret@127.0.0.1:5432/booking_v3_rehearsal';
const env = overrides => ({
  NODE_ENV: 'development',
  BOOKING_V3_REHEARSAL_DATABASE_URL: url,
  BOOKING_V3_REHEARSAL_EXPECTED_HOST: '127.0.0.1',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE: 'booking_v3_rehearsal',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID: '16949',
  BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT: rehearsalTargetFingerprint(url),
  ...overrides,
});

const facility = (id, name, reviewer) => ({
  id:String(id),owner_id:id === 8 ? '45' : '2',name,address:'Local rehearsal only',district:'Phường Hải Châu',
  latitude:null,longitude:null,phone:'0900000000',zalo_contact:id === 8 ? '0900000001' : null,description:null,
  opening_time:'06:00:00',closing_time:'23:00:00',status:'ACTIVE',submitted_at:null,reviewed_by:String(reviewer),
  reviewed_at:'2026-10-31T12:03:44.307Z',rejection_reason:null,suspended_at:null,suspension_reason:null,
  created_at:'2026-10-31T12:03:44.307Z',updated_at:'2026-10-31T12:03:44.307Z',
  reviewer_exists:true,reviewer_role:'ADMIN',reviewer_status:'ACTIVE',
});

const facilities = [facility(1, TARGET_FACILITIES[0].marker, 1), facility(8, TARGET_FACILITIES[1].marker, 46)];
const baselineSnapshot = { users:[],owner_requests:[],owner_profiles:[],facilities:[{...facilities[0]}],courts:[],price_rules:[],policies:[],bank_accounts:[],bookings:[],booking_slots:[],locks:[],proofs:[],refunds:[] };
const baselineFingerprint = fingerprintBaselineSnapshot(baselineSnapshot);
const manifest = target => ({
  run_id:'manual_fixture_cce1de38-a43e-4a21-b384-05497dd1552a',type:'BOOKING_V3_MANUAL_FIXTURE',
  database_identity:{host:target.host,port:target.port,database:target.database,user:target.user,oid:target.expectedDatabaseOid,fingerprint:target.fingerprint},
  baseline_fingerprint:baselineFingerprint,
  records:{users:['44','45','46'],owner_requests:['8'],owner_profiles:['45'],facilities:['8'],courts:['8'],price_rules:['8'],cancellation_policies:['8'],bank_accounts:[]},
});

function queryClient(overrides = {}) {
  const calls = [];
  return { calls, async query(sql) {
    calls.push(String(sql));
    if (overrides.query) { const value = await overrides.query(sql); if (value) return value; }
    if (String(sql).includes('_prisma_migrations')) return {rows:EXPECTED_V3_MIGRATIONS.map(migration_name=>({migration_name,finished_at:new Date(),rolled_back_at:null}))};
    if (String(sql).includes('FROM facilities f LEFT JOIN users')) return {rows:facilities};
    if (String(sql).includes('FROM bookings b WHERE')) return {rows:[{id:'46',status:'CANCELLED',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',customer_id:'44',court_id:'8',slot_count:1,lock_count:0},{id:'47',status:'CONFIRMED',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',customer_id:'44',court_id:'8',slot_count:1,lock_count:1}]};
    if (String(sql).includes('FROM courts WHERE')) return {rows:[{id:'8',facility_id:'8',status:'ACTIVE'}]};
    if (String(sql).includes('FROM users u LEFT JOIN owner_profiles')) return {rows:[{id:'44',role:'CUSTOMER',status:'ACTIVE',has_owner_profile:false},{id:'45',role:'CUSTOMER',status:'ACTIVE',has_owner_profile:true},{id:'46',role:'ADMIN',status:'ACTIVE',has_owner_profile:false}]};
    if (String(sql).includes('FROM auth_sessions')) return {rows:[{user_id:'44',session_count:1}]};
    return {rows:[]};
  }};
}

test('facility contract identifies only the known ACTIVE submitted_at violation', () => {
  assert.deepEqual(facilityContractViolations(facilities[0]), ['ACTIVE_METADATA_INVALID','SUBMITTED_AT_REQUIRED']);
});

test('read-only collector verifies exact targets, fingerprint and preservation', async () => {
  const client=queryClient();
  const target=rehearsalTarget(env());
  const report=await collectFacilityRepairAudit(client,target,manifest(target),{
    readBaselineSnapshot:async()=>structuredClone(baselineSnapshot),readSessionSummary:async()=>({count:2,booking_ids:['46','47']}),
  });
  assert.equal(assertFacilityRepairAuditReport(report),true);
  assert.notEqual(report.current_baseline_fingerprint,report.projected_baseline_fingerprint);
  assert.match(client.calls[0],/REPEATABLE READ READ ONLY/);
  assert.match(client.calls.at(-1),/ROLLBACK/);
  assert.equal(client.calls.some(sql=>/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/i.test(sql)),false);
});

test('wrong target row, status, submitted_at and baseline fingerprint fail closed', async t => {
  const base={facilities,facility_violations:facilities.map(row=>({id:row.id,violations:facilityContractViolations(row)})),
    current_baseline_fingerprint:baselineFingerprint,manifest_baseline_fingerprint:baselineFingerprint,projected_baseline_fingerprint:'different',
    manifest_facility_ids:['8'],preservation:{bookings:[{id:'46'},{id:'47'}],court:{id:'8',facility_id:'8'},users:[{id:'44'},{id:'45'},{id:'46'}]}};
  await t.test('marker',()=>assert.throws(()=>assertFacilityRepairAuditReport({...base,facilities:[{...facilities[0],name:'wrong'},facilities[1]]}),/TARGET_MISMATCH/));
  await t.test('status',()=>assert.throws(()=>assertFacilityRepairAuditReport({...base,facilities:[{...facilities[0],status:'DRAFT'},facilities[1]]}),/STATUS_MISMATCH/));
  await t.test('submitted',()=>assert.throws(()=>assertFacilityRepairAuditReport({...base,facilities:[{...facilities[0],submitted_at:new Date()},facilities[1]]}),/UNEXPECTED_SUBMITTED_AT/));
  await t.test('fingerprint',()=>assert.throws(()=>assertFacilityRepairAuditReport({...base,manifest_baseline_fingerprint:'wrong'}),/FINGERPRINT_MISMATCH/));
});

test('missing config, wrong host/database/OID and fingerprint are rejected before Client construction', async t => {
  const cases=[
    [{...env(),BOOKING_V3_REHEARSAL_DATABASE_URL:''},/MISSING_REQUIRED_CONFIG/],
    [env({BOOKING_V3_REHEARSAL_EXPECTED_HOST:'localhost'}),/TARGET_INVALID/],
    [env({BOOKING_V3_REHEARSAL_EXPECTED_DATABASE:'postgres'}),/TARGET_INVALID/],
    [env({BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID:'16950'}),/TARGET_INVALID/],
    [env({BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:'0'.repeat(24)}),/FINGERPRINT_MISMATCH/],
  ];
  for (const [value,pattern] of cases) await t.test(pattern.source,()=>assert.rejects(auditBookingV3FacilityRepair(value,{ClientClass:class { constructor(){ throw new Error('CLIENT_MUST_NOT_BE_CREATED'); } }}),pattern));
});

test('database connection failure is safely propagated without query or mutation', async () => {
  class FailedClient { async connect(){throw new Error('ECONNREFUSED');} async end(){} }
  const target=rehearsalTarget(env());
  await assert.rejects(auditBookingV3FacilityRepair(env(),{ClientClass:FailedClient,readManifest:async()=>manifest(target)}),/ECONNREFUSED/);
});

test('audit source has no database mutation path or dotenv fallback', async () => {
  const source=await readFile(new URL('../scripts/audit-booking-v3-facility-repair.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|COMMIT)\b/i);
  assert.doesNotMatch(source,/dotenv|\bDATABASE_URL\b|\bDIRECT_URL\b|config\/env/);
  assert.match(source,/REPEATABLE READ READ ONLY/);
  assert.match(source,/statement_timeout/);
  assert.match(source,/lock_timeout/);
});
