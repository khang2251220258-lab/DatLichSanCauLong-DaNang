
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { applicationWorkspaceName, assertIdentity, databaseName, identitySql, role, verifyCluster } from '../scripts/phase11b-local-safety.js';
import { cleanupFixtures, fixtureUuid, prepareFixtures, provisionedOwnerEmail } from './phase11b-fixtures.js';
import { scenarioStep } from './phase11b-app-reporter.js';
import { createBookingService } from '../src/modules/bookings/service.js';
import { createBookingSeriesService } from '../src/modules/bookings/series-service.js';
import { input as bookingInput } from '../src/modules/bookings/rules.js';
import { recurringDirectCreateInput } from '../src/modules/bookings/series-validation.js';
import { createTermsLifecycleService } from '../src/modules/bookings/terms-lifecycle.js';
import { createCourtService } from '../src/modules/courts/service.js';
import { createFacilityService } from '../src/modules/facilities/service.js';
import { createAdminBookingService } from '../src/modules/bookings/admin-service.js';
import { createAdminUserService } from '../src/modules/users/admin/service.js';
import { createOccurrenceInsightsService } from '../src/modules/analytics/occurrence-insights.js';
import { createAuthService } from '../src/modules/auth/service.js';

const config = Object.freeze({exclusiveRoles:true, bookingTermsV2Enabled:true, bookingTermsV2SchemaVerified:true,
  recurringV3DirectEnabled:true,flowVersion:3,flowVariant:'DIRECT_OWNER_CONTACT'});
function injectRollback(db,error) {
  return new Proxy(db,{get(target,key){
    if (key==='$transaction') return (work,options)=>target.$transaction(async tx=>{await work(tx);throw error;},options);
    const value=Reflect.get(target,key,target);
    return typeof value==='function'?value.bind(target):value;
  }});
}
const isoDay = (now, offset) => new Date(+now + (offset*24 + 7)*3600000).toISOString().slice(0,10);

test('Phase 11B isolated application integration', async t => {
  const env = process.env;
  const phase14 = env.PHASE14_APP_APPROVAL === 'I_APPROVE_PHASE14_ISOLATED_APPLICATION_FIXTURES';
  const phase14Review = phase14 ? await import('../scripts/phase14-release-review.js') : null;
  const phase14Root = 'E:/BOOKING_REHEARSAL/booking-phase14-f71ab79f71934082bd7d905475935911';
  const phase14Role = 'phase14_local_a9cad0652819';
  const cleanup = env.PHASE11B_APPROVAL === 'I_APPROVE_PHASE11B_APP_CLEANUP';
  assert.ok(phase14 || cleanup || env.PHASE11B_APPROVAL === 'I_APPROVE_PHASE11B_APP_RUN','PHASE11B_APP_STAGE_APPROVAL_REQUIRED');
  const cluster = phase14 ? phase14Root : env.PHASE11B_CLUSTER_ROOT;
  const runId = phase14 ? 'f71ab79f-7193-4082-bd7d-905475935911' : env.PHASE11B_RUN_ID;
  const password = phase14 ? env.PHASE14_APP_PASSWORD : env.PHASE11B_LOCAL_PASSWORD;
  assert.ok(cluster && password,'PHASE11B_LOCAL_CONFIGURATION_REQUIRED');
  const expectedWorkspace = resolve(cluster, applicationWorkspaceName);
  if (!phase14) assert.equal(resolve(dirname(fileURLToPath(import.meta.url)),'..'),expectedWorkspace);
  const checkCluster = () => verifyCluster(cluster,runId,expectedWorkspace);
  if (!phase14) checkCluster();

  // Every acquisition, including Prisma interactive transactions, checks the live server.
  class GuardedPool extends pg.Pool {
    connect(callback) {
      const verified = super.connect().then(async client => {
        try {
          if (phase14) {
            const { rows } = await client.query("SELECT current_user AS actor, current_database() AS db, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('data_directory') AS dir, current_setting('server_version_num') AS version");
            const { actor, db, host, port, dir, version } = rows[0];
            assert.ok(actor === phase14Role && db === 'postgres' && host === '127.0.0.1' && port === 55434
              && dir.replaceAll('\\','/').toLowerCase() === (phase14Root + '/data').toLowerCase() && version === '170011',
            'PHASE14_APPLICATION_TARGET_MISMATCH');
          } else assertIdentity((await client.query(identitySql)).rows[0],checkCluster(),databaseName);
          return client;
        } catch (error) { client.release(error); throw error; }
      });
      if (callback) { verified.then(client=>callback(null,client,client.release),callback); return; }
      return verified;
    }
  }
  const pool = new GuardedPool({host:'127.0.0.1',port:phase14 ? 55434 : 55432,database:phase14 ? 'postgres' : databaseName,user:phase14 ? phase14Role : role,
    password,ssl:false,connectionTimeoutMillis:5000,
    options:'-c timezone=UTC -c lock_timeout=8000 -c statement_timeout=20000'});
  const { PrismaClient } = await import(phase14
    ? pathToFileURL(resolve(phase14Root, 'prisma-rehearsal-BqISMU/generated/index.js')).href
    : '@prisma/client');
  const { PrismaPg } = await import('@prisma/adapter-pg');
  const db = new PrismaClient({adapter:new PrismaPg(pool)});
  let created = false;
  try {
    const probe=await pool.connect();
    try {
      const {rows:[row]}=await probe.query("SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.booking_series'::regclass AND conname='booking_series_v3_variant_present_check' AND convalidated) AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.owner_profiles'::regclass AND conname='owner_profiles_provenance_check' AND convalidated) AS ready");
      assert.equal(row.ready,true,'PHASE11B_SUCCESSOR_CATALOG_REQUIRED');
      const baseline=phase14
        ? phase14Review.phase14ReleaseInventory(fileURLToPath(new URL('../../',import.meta.url)))
        : JSON.parse(readFileSync(new URL('../baseline.json',import.meta.url),'utf8'));
      const ledgerOrder = phase14 ? 'migration_name' : 'started_at,migration_name';
      const {rows:ledger}=await probe.query(`SELECT migration_name,checksum,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY ${ledgerOrder}`);
      assert.equal(baseline.length,phase14 ? 13 : 3);
      assert.equal(ledger.length,baseline.length);
      for(let index=0;index<baseline.length;index++){
        const artifact=baseline[index];
        assert.equal(ledger[index].migration_name,artifact.name ?? artifact.path.split('/').at(-2));
        assert.equal(ledger[index].checksum,phase14 && artifact.name===phase14Review.phase14M2Proposal.migration
          ? phase14Review.phase14M2Proposal.hostedSha256 : artifact.sha256);
        assert.ok(ledger[index].finished_at);
        assert.equal(ledger[index].rolled_back_at,null);
      }
    } finally {probe.release();}
    if (cleanup) { await cleanupFixtures(db,runId); return; }
    const f=await prepareFixtures(db,runId);
    created=true;
    const {actors:a,revision,now}=f;
    const {court,facility}=f.facilities.owner;
    const writer=createBookingService(db,null,config);
    const series=createBookingSeriesService(db,null,config);
    const lifecycle=createTermsLifecycleService(db,config);
    const courts=createCourtService(db,config);
    const facilities=createFacilityService(db,undefined,config);
    const admin=createAdminBookingService(db,config);
    const consent={terms_accepted:true,terms_revision:revision};
    const day=isoDay(now,5);
    const single=(label,hour,date=day,courtId=court.id)=>bookingInput({court_id:String(courtId),create_request_id:fixtureUuid(runId,label),
      start_at:new Date(date+'T'+hour+':00+07:00').toISOString(),
      end_at:new Date(date+'T'+hour.replace(':00',':30')+':00+07:00').toISOString(),...consent},{directContact:true,termsV2:true});
    const repeat=(label,offset,count,start='13:00',end='13:30',courtId=court.id)=>{
      const first=isoDay(now,offset);
      return recurringDirectCreateInput({court_id:String(courtId),weekday:new Date(first+'T00:00:00Z').getUTCDay() || 7,
        start_date:first,end_date:isoDay(now,offset+7*(count-1)),start_time:start,end_time:end,
        create_request_id:fixtureUuid(runId,label),...consent},{termsV2:true});
    };
    const countLocks=()=>db.courtSlotLock.count({where:{court_id:court.id}});
    let winner, bookingId, termsSeriesId;
    await t.test('concurrent slot, idempotency and scoped recovery',async()=>{
      const intent1=single('one','08:00'),intent2=single('two','08:00');
      const result=await Promise.allSettled([writer.create(a.first,intent1),writer.create(a.second,intent2)]);
      assert.equal(result.filter(item=>item.status==='fulfilled').length,1);
      assert.equal(result.find(item=>item.status==='rejected').reason.code,'SLOT_UNAVAILABLE');
      const i=result.findIndex(item=>item.status==='fulfilled');
      winner=[a.first,a.second][i];
      const intent=[intent1,intent2][i];
      bookingId=BigInt(result[i].value.data.id);
      assert.equal(await countLocks(),1);
      assert.equal((await writer.create(winner,intent)).data.id,String(bookingId));
      // Recover using only the original UUID after discarding the create response on the caller side.
      const recovered=await writer.byCreateRequest(winner,intent.create_request_id);
      assert.equal(recovered.data.id,String(bookingId));
      assert.equal(await db.booking.count({where:{create_request_id:intent.create_request_id}}),1);
      await assert.rejects(writer.byCreateRequest(i===0?a.second:a.first,intent.create_request_id),{status:404});
    });

    await t.test('CourtBlock conflicts in both directions and atomic recurring rejection',async()=>{
      const occupied=single('occupied','08:00');
      const blocked=single('blocked','09:00');
      const range=intent=>({start_at:new Date(intent.start_at),end_at:new Date(intent.end_at),reason:'Synthetic block'});
      await assert.rejects(courts.createBlock(a.owner,court.id,range(occupied)),{code:'COURT_BLOCK_CONFLICT'});
      await courts.createBlock(a.owner,court.id,range(blocked));
      const before=await countLocks();
      await assert.rejects(writer.create(a.budget,blocked),{code:'SLOT_UNAVAILABLE'});
      const intent=repeat('blocked-series',5,2,'09:00','09:30');
      await assert.rejects(series.create(a.series,intent),{code:'SLOT_UNAVAILABLE'});
      assert.equal(await db.bookingSeries.count({where:{create_request_id:intent.create_request_id}}),0);
      assert.equal(await countLocks(),before);
    });

    await t.test('shared budget is two requests and fourteen occurrences',async()=>{
      const thirteen=repeat('thirteen',6,13);
      const result=await series.create(a.budget,thirteen);
      assert.equal(result.data.occurrence_count,13);
      termsSeriesId=BigInt(result.data.id);
      const tooMany=repeat('two-extra',6,2,'15:00','15:30');
      await assert.rejects(series.create(a.budget,tooMany),{code:'PENDING_OCCURRENCE_LIMIT_REACHED'});
      await writer.create(a.budget,single('fourteenth','10:00'));
      await assert.rejects(writer.create(a.budget,single('third-request','11:00')),{code:'PENDING_BOOKING_LIMIT_REACHED'});
      assert.equal((await series.create(a.budget,thirteen)).data.id,result.data.id);
    });

    await t.test('recurring pending cancellation releases only its own locks',async()=>{
      const intent=repeat('cancel-series',7,2);
      const result=await series.create(a.series,intent);
      const before=await countLocks();
      await series.cancelSeries(a.series,BigInt(result.data.id),{reason:'Synthetic cancellation'});
      assert.equal(await countLocks(),before-2);
      assert.equal((await series.byCreateRequest(a.series,intent.create_request_id)).data.status,'CANCELLED');
    });

    await t.test('PostgreSQL rollback after the real recurring writer has persisted every child',async()=>{
      const rollback = new Error('PHASE11B_INJECTED_ROLLBACK');
      const adapter = injectRollback(db,rollback);
      const intent=repeat('rollback',7,3);
      const before=await countLocks();
      await assert.rejects(createBookingSeriesService(adapter,null,config).create(a.series,intent),error=>error===rollback);
      assert.equal(await countLocks(),before);
      assert.equal(await db.bookingSeries.count({where:{create_request_id:intent.create_request_id}}),0);
      await assert.rejects(series.byCreateRequest(a.series,intent.create_request_id),{status:404});
    });

    await t.test('M9 constraints reject NULL variant and actor, preserve V2 compatibility',async()=>{
      assert.equal(f.legacySeries.booking_flow_version,2);
      assert.equal(f.legacySeries.booking_flow_variant,null);
      const legacy=await db.bookingSeries.findUniqueOrThrow({where:{id:f.legacySeries.id}});
      const {id,updated_at,...copy}=legacy;
      const direct=await db.bookingSeries.create({data:{...copy,booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',
        status:'PENDING_CONFIRMATION',create_request_id:fixtureUuid(runId,'m9-legacy-direct'),confirmation_expires_at:null,
        bank_name_snapshot:null,account_number_snapshot:null,account_holder_snapshot:null,facility_phone_snapshot:facility.phone,
        confirmed_at:null,confirmed_by_user_id:null}});
      for(const seriesId of [direct.id,termsSeriesId]){
        await assert.rejects(pool.query('UPDATE public.booking_series SET booking_flow_variant=NULL WHERE id=$1',[String(seriesId)]),
          error=>error.code==='23514'&&['booking_series_v3_variant_present_check','booking_series_contract_check'].includes(error.constraint));
        await assert.rejects(pool.query("UPDATE public.booking_series SET status='CANCELLED',cancelled_at=clock_timestamp(),cancellation_reason='Synthetic reason',cancelled_by=NULL WHERE id=$1",[String(seriesId)]),
          error=>error.code==='23514'&&['booking_series_cancel_actor_present_check','booking_series_contract_check'].includes(error.constraint));
      }
    });

    await t.test('exclusive permissions, snapshot immutability and precise release',async()=>{
      await assert.rejects(writer.create(a.owner,single('wrong-role','12:00')),{status:403});
      await assert.rejects(admin.detail(a.admin,bookingId),{status:404});
      await assert.rejects(lifecycle(a.outsider,bookingId,'confirm'),{status:404});
      const before=await db.booking.findUniqueOrThrow({where:{id:bookingId}});
      assert.equal(before.booking_contract,'TERMS_V2');
      assert.equal(before.accepted_terms_revision,revision);
      assert.equal(before.accepted_terms_text,'Synthetic terms revision 1');
      assert.ok(before.terms_accepted_at instanceof Date);
      await assert.rejects(pool.query('UPDATE public.bookings SET accepted_terms_text=$1 WHERE id=$2',['altered',String(bookingId)]),
        error=>error.code==='23514'&&error.message.includes('immutable'));
      const replacement=fixtureUuid(runId,'new-terms');
      await db.facility.update({where:{id:facility.id},data:{booking_terms_revision:replacement,booking_terms_text:'Updated synthetic terms',booking_terms_updated_at:now}});
      await assert.rejects(writer.create(a.series,single('stale','12:00')),{code:'BOOKING_TERMS_REVISION_STALE'});
      assert.equal((await db.booking.findUniqueOrThrow({where:{id:bookingId}})).accepted_terms_text,before.accepted_terms_text);
      const locks=await countLocks();
      await lifecycle(a.owner,bookingId,'confirm');
      await assert.rejects(lifecycle(winner,bookingId,'customerCancel','Fixture'),{code:'INVALID_BOOKING_STATE'});
      await lifecycle(a.owner,bookingId,'ownerCancel','Synthetic cancellation');
      assert.equal(await countLocks(),locks-1);
      for (const model of [db.refund,db.paymentProof,db.bookingReconciliationEvent])
        assert.equal(await model.count({where:{booking_id:bookingId}}),0);
    });

    await t.test('Admin assigns Facility and concurrent approval emits one Owner notification',async()=>{
      const input={name:f.prefix+'assigned',address:'Synthetic fixture only',district:facility.district,phone:facility.phone,
        opening_time:'06:00',closing_time:'22:00'};
      await assert.rejects(facilities.create(a.owner,input),{status:403});
      await assert.rejects(facilities.createAssigned(a.admin,BigInt(a.first.user.id),input),{code:'FACILITY_OWNER_UNAVAILABLE'});
      const draft=await facilities.createAssigned(a.admin,BigInt(a.owner.user.id),input);
      const id=BigInt(draft.id);
      await facilities.transition(a.owner,id,'submit');
      const rollback = new Error('PHASE11B_NOTIFICATION_ROLLBACK');
      const failedApproval=createFacilityService(injectRollback(db,rollback),undefined,config);
      await assert.rejects(failedApproval.transition(a.admin,id,'approve'),error=>error===rollback);
      assert.equal((await db.facility.findUniqueOrThrow({where:{id}})).status,'PENDING');
      assert.equal(await db.notification.count({where:{facility_id:id,event_type:'FACILITY_APPROVED'}}),0);
      const decisions=await Promise.allSettled([facilities.transition(a.admin,id,'approve'),facilities.transition(a.admin,id,'approve')]);
      assert.equal(decisions.filter(item=>item.status==='fulfilled').length,1);
      await facilities.transition(a.admin,id,'suspend','Synthetic reason');
      for (const event_type of ['FACILITY_APPROVED','FACILITY_SUSPENDED'])
        assert.equal(await db.notification.count({where:{facility_id:id,event_type,recipient_id:BigInt(a.owner.user.id)}}),1);
      const rejected=await facilities.createAssigned(a.admin,BigInt(a.owner.user.id),{...input,name:f.prefix+'rejected'});
      const rejectId=BigInt(rejected.id);
      await facilities.transition(a.owner,rejectId,'submit');
      await facilities.transition(a.admin,rejectId,'reject','Synthetic reason');
      assert.equal(await db.notification.count({where:{facility_id:rejectId,event_type:'FACILITY_REJECTED',recipient_id:BigInt(a.owner.user.id)}}),1);
      const insight=createOccurrenceInsightsService(db,config);
      const {data}=await insight(a.owner,{from:day,to:isoDay(now,93),facility_id:facility.id,court_id:court.id});
      assert.equal(data.current.occurrences,17);
      assert.equal(data.current.booking_value,'510000');
      assert.equal(data.current.completed_value,'0');
      const legacyRange={from:'2026-02-01',to:'2026-02-01',facility_id:facility.id,court_id:court.id};
      const historical=(await insight(a.owner,legacyRange)).data.current;
      assert.equal(historical.occurrences,2);
      assert.equal(historical.recurring,1);
      assert.equal(historical.booking_value,'120000');
      const mixed=(await insight(a.owner,{...legacyRange,to:isoDay(now,93)})).data.current;
      assert.equal(mixed.occurrences,19);
      assert.equal(mixed.recurring,16);
      assert.equal(mixed.booking_value,'630000');
      assert.equal((await insight(a.admin,{from:day,to:isoDay(now,93)},true)).data.current.occurrences,17);
      await assert.rejects(insight(a.first,{from:day,to:day},true),{status:403});
      const proof=await db.paymentProof.findUniqueOrThrow({where:{booking_id:f.proofBooking.id}});
      const refund=await db.refund.findUniqueOrThrow({where:{booking_id:f.proofBooking.id}});
      assert.equal(proof.status,'APPROVED');
      assert.equal(refund.status,'PENDING');
      assert.equal(refund.amount.toFixed(0),'18000');
      await assert.rejects(insight(a.outsider,{from:day,to:day,facility_id:facility.id,court_id:court.id}),{status:404});
    });

    await t.test('Admin provisions an exclusive Owner and assigns a facility',async()=>{
      const users=createAdminUserService(db,config);
      const input={role:'OWNER',email:provisionedOwnerEmail(runId),password:'SyntheticOwner11',full_name:'Provisioned fixture'};
      await assert.rejects(users.create(a.first,input),{status:403});
      const result=await users.create(a.admin,input);
      const id=BigInt(result.id);
      const profile=await db.ownerProfile.findUniqueOrThrow({where:{user_id:id}});
      assert.deepEqual(result.capabilities,['OWNER']);
      assert.equal(profile.provisioning_source,'ADMIN_PROVISIONED');
      assert.equal(profile.provisioned_by_admin_id,BigInt(a.admin.user.id));
      assert.equal(profile.approved_request_id,null);
      const assigned=await facilities.createAssigned(a.admin,id,{name:f.prefix+'provisioned-owner',
        address:'Synthetic only',district:facility.district,phone:facility.phone,opening_time:'06:00',closing_time:'22:00'});
      assert.equal((await db.facility.findUniqueOrThrow({where:{id:BigInt(assigned.id)}})).owner_id,id);
    });

    await t.test('concurrent booking and CourtBlock leave exactly one winner',async()=>{
      const otherCourt=f.facilities.outsider.court.id;
      const intent=single('court-block-race','16:00',day,otherCourt);
      const before=await db.courtSlotLock.count({where:{court_id:otherCourt}});
      const outcomes=await Promise.allSettled([
        writer.create(a.first,intent),
        courts.createBlock(a.outsider,otherCourt,{start_at:intent.start_at,end_at:intent.end_at,reason:'Synthetic race'}),
      ]);
      assert.equal(outcomes.filter(item=>item.status==='fulfilled').length,1);
      const [booking,block]=outcomes;
      if (booking.status==='fulfilled') assert.equal(block.reason.code,'COURT_BLOCK_CONFLICT');
      else assert.equal(booking.reason.code,'SLOT_UNAVAILABLE');
      assert.equal(await db.courtSlotLock.count({where:{court_id:otherCourt}}),before+(booking.status==='fulfilled'?1:0));
      assert.equal(await db.courtBlock.count({where:{court_id:otherCourt}}),block.status==='fulfilled'?1:0);
    });

    await t.test('Owner confirms recurring series and cancels only the selected occurrence',async()=>{
      const otherCourt=f.facilities.outsider.court.id;
      const intent=repeat('owner-series',8,2,'17:00','17:30',otherCourt);
      const id=await scenarioStep('CREATE_SERIES',async()=>{
        const result=await series.create(a.history,intent);
        return BigInt(result.data.id);
      });
      await scenarioStep('ASSERT_ACCEPTED_TERMS',async()=>{
        const accepted=await db.bookingSeries.findUniqueOrThrow({where:{id}});
        assert.equal(accepted.booking_contract,'TERMS_V2');
        assert.equal(accepted.accepted_terms_revision,revision);
        assert.equal(accepted.accepted_terms_text,'Synthetic terms revision 1');
        assert.ok(accepted.terms_accepted_at instanceof Date);
      });
      await scenarioStep('ASSERT_TERMS_IMMUTABLE',()=>assert.rejects(
        pool.query('UPDATE public.booking_series SET accepted_terms_text=$1 WHERE id=$2',
          ['Changed synthetic terms',String(id)]), error=>error.code==='23514'&&error.message.includes('immutable')));
      await scenarioStep('ASSERT_RECOVERY_OWNERSHIP',()=>
        assert.rejects(series.byCreateRequest(a.first,intent.create_request_id),{status:404}));
      await scenarioStep('ASSERT_WRONG_OWNER_DENIED',()=>assert.rejects(series.confirm(a.owner,id),{status:404}));
      const {data:confirmed}=await scenarioStep('CONFIRM_SERIES',()=>series.confirm(a.outsider,id));
      const [firstId,secondId]=await scenarioStep('ASSERT_CONFIRMED_OCCURRENCES',()=>{
        assert.equal(confirmed.status,'CONFIRMED');
        assert.deepEqual(confirmed.occurrences.map(occurrence=>occurrence.status),['CONFIRMED','CONFIRMED']);
        const ids=confirmed.occurrences.map(occurrence=>{
          assert.match(occurrence.booking_id,/^[1-9][0-9]*$/u);
          return BigInt(occurrence.booking_id);
        });
        assert.notEqual(ids[0],ids[1]);
        return ids;
      });
      const locksFor=bookingId=>db.courtSlotLock.count({where:{bookingSlot:{booking_id:bookingId}}});
      await scenarioStep('ASSERT_CONFIRMED_LOCKS',async()=>{
        assert.equal(await locksFor(firstId),1);
        assert.equal(await locksFor(secondId),1);
      });
      const reason='Synthetic cancellation';
      const {data:partial}=await scenarioStep('CANCEL_SELECTED_OCCURRENCE',()=>
        series.ownerCancel(a.outsider,id,reason,firstId));
      await scenarioStep('ASSERT_PARTIAL_CANCEL_RESULT',()=>{
        assert.deepEqual(partial.cancelled_booking_ids,[String(firstId)]);
        assert.equal(partial.cancelled_count,1);
        assert.equal(partial.preserved_count,1);
        assert.equal(partial.status,'CONFIRMED');
      });
      await scenarioStep('ASSERT_PARTIAL_CANCEL_STATE',async()=>{
        const actual=await db.bookingSeries.findUniqueOrThrow({where:{id},select:{status:true}});
        const first=await db.booking.findUniqueOrThrow({where:{id:firstId}});
        const second=await db.booking.findUniqueOrThrow({where:{id:secondId}});
        assert.equal(actual.status,'CONFIRMED');
        assert.equal(first.status,'CANCELLED');
        assert.equal(first.cancelled_by,'OWNER');
        assert.equal(first.cancellation_reason,reason);
        assert.ok(first.cancelled_at instanceof Date);
        assert.equal(second.status,'CONFIRMED');
        assert.equal(second.cancelled_at,null);
      });
      await scenarioStep('ASSERT_PARTIAL_CANCEL_LOCKS',async()=>{
        assert.equal(await locksFor(firstId),0);
        assert.equal(await locksFor(secondId),1);
      });
      const {data:final}=await scenarioStep('CANCEL_REMAINING_OCCURRENCE',()=>series.ownerCancel(a.outsider,id,reason));
      await scenarioStep('ASSERT_FINAL_CANCEL_STATE',async()=>{
        assert.equal(final.status,'CANCELLED');
        assert.deepEqual(final.cancelled_booking_ids,[String(secondId)]);
        assert.equal(await locksFor(secondId),0);
      });
      await scenarioStep('ASSERT_LIFECYCLE_NOTIFICATIONS',async()=>{
        const notifications=await db.notification.findMany({
          where:{booking_series_id:id,event_type:{in:['BOOKING_SERIES_DIRECT_CONFIRMED','BOOKING_SERIES_TERMS_OWNER_CANCELLED']}},
          select:{event_key:true,recipient_id:true},orderBy:{event_key:'asc'},
        });
        assert.deepEqual(notifications.map(row=>row.event_key).sort(),[
          `booking-series:${id}:confirmed`,`booking-series:${id}:owner-cancel:${firstId}`,`booking-series:${id}:owner-cancel:${secondId}`,
        ].sort());
        assert.ok(notifications.every(row=>row.recipient_id===BigInt(a.history.user.id)));
      });
      await scenarioStep('ASSERT_NO_FINANCIAL_RECORDS',async()=>{
        const where={booking_id:{in:[firstId,secondId]}};
        assert.equal(await db.paymentProof.count({where}),0);
        assert.equal(await db.refund.count({where}),0);
        assert.equal(await db.bookingReconciliationEvent.count({where}),0);
      });
    });
    if (phase14) await t.test('real database enforces exclusive login portals and Owner rejection', async () => {
      const auth = createAuthService(db, null, config);
      const password = randomBytes(32).toString('base64url');
      const hash = await argon2.hash(password);
      await scenarioStep('ASSERT_EXCLUSIVE_PORTALS', async () => { for (const label of ['first','owner','admin']) {
        const actor = a[label];
        const account = await db.user.update({ where: { id: BigInt(actor.user.id) }, data: { password_hash: hash },
          select: { email_normalized: true } });
        const input = { email: account.email_normalized, password };
        await auth.login(input, actor.user.role);
        const count = await db.authSession.count({ where: { user_id: BigInt(actor.user.id) } });
        for (const wrongRole of ['CUSTOMER','OWNER','ADMIN'].filter(role => role !== actor.user.role)) {
          await assert.rejects(auth.login(input, wrongRole), { code: 'INVALID_CREDENTIALS' });
        }
        assert.equal(await db.authSession.count({ where: { user_id: BigInt(actor.user.id) } }), count);
      } });
      const created = await scenarioStep('CREATE_REJECTION_FIXTURE', async () => {
        const current = await db.facility.findUniqueOrThrow({ where: { id: facility.id }, select: { booking_terms_revision: true } });
        return writer.create(a.first, { ...single('portal-owner-reject', '08:00', isoDay(now,10)), terms_revision: current.booking_terms_revision });
      });
      const bookingId = BigInt(created.data.id);
      const rejected = await scenarioStep('REJECT_TERMS_BOOKING', () => lifecycle(a.owner, bookingId, 'reject', 'Synthetic rejection'));
      await scenarioStep('ASSERT_REJECTION_EFFECTS', async () => {
      assert.equal(rejected.data.status, 'REJECTED');
      assert.equal(await db.courtSlotLock.count({ where: { bookingSlot: { booking_id: bookingId } } }), 0);
      assert.equal(await db.notification.count({ where: { booking_id: bookingId, event_type: 'BOOKING_TERMS_REJECTED' } }), 1);
      assert.equal(await db.paymentProof.count({ where: { booking_id: bookingId } }), 0);
      assert.equal(await db.refund.count({ where: { booking_id: bookingId } }), 0);
      });
    });

  } finally {
    try { if (created) await cleanupFixtures(db,runId); }
    finally { await db.$disconnect(); await pool.end(); }
  }
});
