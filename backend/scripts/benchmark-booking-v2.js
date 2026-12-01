// DEVELOPMENT ONLY; manual invocation only. Never imported by application runtime.
import 'dotenv/config';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { prisma } from '../src/config/prisma.js';
import { createBookingService } from '../src/modules/bookings/service.js';
import { supportedDistricts } from '../src/modules/facilities/districts.js';
import { percentile, summarizeSample, summarizeValues } from './benchmark-booking-v2-metrics.js';
import { assertEmptyApplicationDatabase, assertIsolatedDatabaseTarget } from './booking-test-database-safety.js';

const ids={users:[],facilities:[],courts:[],bookings:[]}; let active, operationSequence=0, cleanupAllowed=false;
const nowMs=()=>performance.now();
const mark=name=>{if(active){active.events??=[];active.events.push({name,phase:'point',at:nowMs()-active.started});}};
const begin=name=>{if(!active)return null;active.events??=[];const token={id:++operationSequence,name};active.events.push({...token,phase:'start',at:nowMs()-active.started});return token};
const end=token=>{if(active&&token){active.events??=[];active.events.push({...token,phase:'end',at:nowMs()-active.started});}};
const measured=async(name,run)=>{const token=begin(name);try{return await run()}finally{end(token)}};
function assertIsolatedTarget(){return assertIsolatedDatabaseTarget(process.env,{confirmation:'BOOKING_BENCHMARK_CONFIRM',fingerprint:'BOOKING_BENCHMARK_TARGET_FINGERPRINT',stagingConfirmation:'BOOKING_BENCHMARK_STAGING_CONFIRM'})}
function instrumentModel(model,prefix){return new Proxy(model,{get(target,key){const fn=target[key];if(typeof fn!=='function')return fn;return(...args)=>measured(`${prefix}.${String(key)}`,()=>fn.apply(target,args))}})}
function instrumentTx(tx){return new Proxy(tx,{get(target,key){if(key==='$queryRaw'||key==='$executeRaw')return(...args)=>measured(`tx.${String(key)}`,()=>target[key](...args));const value=target[key];return value&&typeof value==='object'?instrumentModel(value,`tx.${String(key)}`):value}})}
const db=new Proxy(prisma,{get(target,key){if(key==='$transaction')return async(callback,options)=>{mark('transaction_issued');const result=await target.$transaction(async tx=>{mark('transaction_entered');const out=await callback(instrumentTx(tx));mark('transaction_callback_complete');return out},options);mark('transaction_returned');return result};const value=target[key];return value&&typeof value==='object'?instrumentModel(value,`db.${String(key)}`):value}});
const time=v=>new Date(`1970-01-01T${v}:00:00Z`);
function summarize(label,started){const result=summarizeSample(label,started,nowMs(),active?.events||[]);return{...result,ops:result.operations}}
const n=v=>Number(v.toFixed(2)), med=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
function warmSampleCount(){const value=Number(process.env.BENCHMARK_WARM_SAMPLES||10);if(!Number.isSafeInteger(value)||value<5||value>12)throw Error('BENCHMARK_SAMPLE_COUNT_INVALID');return value}
function printMetric(name,samples,field){const stats=summarizeValues(samples.map(sample=>sample[field]));for(const key of ['min','p50','p90','p95','max'])console.log(`${name}_${key.toUpperCase()}_MS: ${n(stats[key])}`)}
function printSample(x,index){console.log(`SAMPLE ${index} ${x.label}`);for(const[k,v]of Object.entries({TOTAL_SERVICE_MS:x.total,PRE_TRANSACTION_MS:x.pre,PRE_TRANSACTION_DB_SUM_MS:x.preDb,TRANSACTION_ACQUISITION_MS:x.acquisition,TRANSACTION_CALLBACK_MS:x.callback,TRANSACTION_DB_OPERATION_SUM_MS:x.txDb,TOTAL_DB_OPERATION_SUM_MS:x.totalDb,NON_DB_CALLBACK_MS:x.nonDb,TRANSACTION_COMMIT_RETURN_MS:x.commit,POST_TRANSACTION_MS:x.post}))console.log(`${k}: ${n(v)}`);console.log(`PRISMA_OPERATION_COUNT: ${x.operations.length}`);console.log('OPERATIONS:');x.operations.forEach((o,i)=>console.log(`${String(i+1).padStart(2,'0')} ${o.name} DB ${n(o.ms)}`))}
async function cleanup(){
  if(!cleanupAllowed)return;
  const discoveredUsers=await prisma.user.findMany({where:{email:{startsWith:tag}},select:{id:true}});
  ids.users=[...new Set([...ids.users,...discoveredUsers.map(row=>row.id)])];
  const discoveredFacilities=await prisma.facility.findMany({where:{OR:[{id:{in:ids.facilities}},{name:tag},{owner_id:{in:ids.users}}]},select:{id:true}});
  ids.facilities=[...new Set([...ids.facilities,...discoveredFacilities.map(row=>row.id)])];
  const discoveredCourts=await prisma.court.findMany({where:{OR:[{id:{in:ids.courts}},{facility_id:{in:ids.facilities}}]},select:{id:true}});
  ids.courts=[...new Set([...ids.courts,...discoveredCourts.map(row=>row.id)])];
  const discoveredBookings=await prisma.booking.findMany({where:{OR:[{id:{in:ids.bookings}},{customer_id:{in:ids.users},court_id:{in:ids.courts}}]},select:{id:true}});
  ids.bookings=[...new Set([...ids.bookings,...discoveredBookings.map(row=>row.id)])];
  await prisma.$transaction(async tx=>{
    await tx.courtSlotLock.deleteMany({where:{court_id:{in:ids.courts}}});
    await tx.bookingSlot.deleteMany({where:{booking_id:{in:ids.bookings}}});
    await tx.booking.deleteMany({where:{id:{in:ids.bookings}}});
    await tx.court.deleteMany({where:{id:{in:ids.courts}}});
    await tx.priceRule.deleteMany({where:{facility_id:{in:ids.facilities}}});
    await tx.bankAccount.deleteMany({where:{facility_id:{in:ids.facilities}}});
    await tx.facility.deleteMany({where:{id:{in:ids.facilities}}});
    await tx.ownerProfile.deleteMany({where:{user_id:{in:ids.users}}});
    await tx.ownerRequest.deleteMany({where:{user_id:{in:ids.users}}});
    await tx.authSession.deleteMany({where:{user_id:{in:ids.users}}});
    await tx.user.deleteMany({where:{id:{in:ids.users}}});
  },{maxWait:20000,timeout:30000});
  const counts=await Promise.all([
    prisma.user.count({where:{id:{in:ids.users}}}),
    prisma.ownerRequest.count({where:{user_id:{in:ids.users}}}),
    prisma.ownerProfile.count({where:{user_id:{in:ids.users}}}),
    prisma.authSession.count({where:{user_id:{in:ids.users}}}),
    prisma.facility.count({where:{id:{in:ids.facilities}}}),
    prisma.court.count({where:{id:{in:ids.courts}}}),
    prisma.priceRule.count({where:{facility_id:{in:ids.facilities}}}),
    prisma.bankAccount.count({where:{facility_id:{in:ids.facilities}}}),
    prisma.booking.count({where:{id:{in:ids.bookings}}}),
    prisma.bookingSlot.count({where:{booking_id:{in:ids.bookings}}}),
    prisma.courtSlotLock.count({where:{court_id:{in:ids.courts}}}),
  ]);
  if(counts.some(Boolean))throw Error('BENCHMARK_CLEANUP_INCOMPLETE');
}
const tag=`benchmark-v2-${randomUUID()}`;
const benchmarkTarget=assertIsolatedTarget();
try {
  await assertEmptyApplicationDatabase(prisma);
  cleanupAllowed=true;
  console.log(`STAGING_AUTHORIZATION: ${benchmarkTarget.staging?'PASS':'NOT_REQUIRED'}`);
  console.log('READ_ONLY_EMPTY_PREFLIGHT: PASS');
} catch {
  await prisma.$disconnect();
  throw new Error('BENCHMARK_READ_ONLY_PREFLIGHT_FAILED');
}
try{assertIsolatedTarget();console.log('BOOKING_V2_BENCHMARK');console.log('DEVELOPMENT_DB_GUARD: PASS');console.log('TIMING_LEVEL: SERVICE');const warmCount=warmSampleCount();console.log(`WARM_SAMPLE_COUNT: ${warmCount}`);console.log(`NODE_VERSION: ${process.version}`);console.log('TRANSACTION_MAXWAIT_MS: 20000');console.log('TRANSACTION_TIMEOUT_MS: 20000');const now=(await prisma.$queryRaw`SELECT clock_timestamp() AS now`)[0].now;const make=async suffix=>{const email=`${tag}-${suffix}@example.invalid`,u=await prisma.user.create({data:{email,email_normalized:email,full_name:'benchmark',google_subject:email,role:'CUSTOMER',status:'ACTIVE',created_at:now}});ids.users.push(u.id);return u};const owner=await make('owner'),customer=await make('customer'),request=await prisma.ownerRequest.create({data:{user_id:owner.id,status:'APPROVED',applicant_name_snapshot:'benchmark',applicant_email_snapshot:owner.email,reviewed_by:customer.id,reviewed_at:now,created_at:now}});await prisma.ownerProfile.create({data:{user_id:owner.id,approved_request_id:request.id,created_at:now}});const facility=await prisma.facility.create({data:{owner_id:owner.id,name:tag,address:'benchmark',district:supportedDistricts[0],phone:'0123456789',opening_time:time('06'),closing_time:time('23'),status:'ACTIVE',created_at:now}});ids.facilities.push(facility.id);const court=await prisma.court.create({data:{facility_id:facility.id,name:'benchmark',status:'ACTIVE',created_at:now}});ids.courts.push(court.id);await prisma.priceRule.create({data:{facility_id:facility.id,start_time:time('06'),end_time:time('23'),hourly_rate:'80000',created_at:now}});await prisma.bankAccount.create({data:{facility_id:facility.id,bank_name:'benchmark',account_number:'123456',account_holder:'benchmark',created_at:now}});const session=await prisma.authSession.create({data:{user_id:customer.id,token_hash:createHash('sha256').update(randomBytes(32)).digest(),csrf_token:randomBytes(16).toString('hex'),created_at:now,expires_at:new Date(+now+86400000)}}),date=new Date(+now+86400000+7*3600000).toISOString().slice(0,10),service=createBookingService(db,undefined,{flowVersion:2}),samples=[],schedule=[['COLD_ISH',7],...Array.from({length:warmCount},(_,index)=>['WARM',index+8])];for(const[label,hour]of schedule){active={label,started:nowMs(),events:[]};const start=new Date(`${date}T${String(hour).padStart(2,'0')}:00:00+07:00`),result=await service.create({id:session.id,user:{id:String(customer.id)}},{court_id:String(court.id),start_at:start.toISOString(),end_at:new Date(+start+3600000).toISOString()});ids.bookings.push(BigInt(result.data.id));samples.push(summarize(label,active.started));active=null}samples.forEach((x,i)=>printSample(x,i+1));const warm=samples.slice(1),all=Object.values(Object.groupBy(warm.flatMap(x=>x.ops),x=>x.name)).map(rows=>({name:rows[0].name,ms:med(rows.map(x=>x.ms))})).sort((a,b)=>b.ms-a.ms);console.log('WARM_SUMMARY');for(const[name,field]of Object.entries({TOTAL:'total',ACQUISITION:'acquisition',CALLBACK:'callback',TRANSACTION_DB_OPERATION_SUM:'txDb',COMMIT_RETURN:'commit'}))printMetric(name,warm,field);console.log('TOP_3_DB_OPERATIONS:');all.slice(0,3).forEach((x,i)=>console.log(`${i+1}. ${x.name} ${n(x.ms)}ms`));}catch(error){console.log(`BENCHMARK_ERROR: ${error?.code||error?.name||'UNKNOWN'}`);process.exitCode=1}finally{if(cleanupAllowed){try{await cleanup();console.log('FIXTURE_CLEANUP: PASS')}catch{console.log('FIXTURE_CLEANUP: FAIL');process.exitCode=1}}else console.log('FIXTURE_CLEANUP: NOT_REQUIRED');await prisma.$disconnect();console.log(`BENCHMARK_RESULT: ${process.exitCode?'FAIL':'PASS'}`)}
