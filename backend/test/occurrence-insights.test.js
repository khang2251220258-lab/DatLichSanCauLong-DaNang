import test from 'node:test';
import assert from 'node:assert/strict';
import { createOccurrenceInsightsService, occurrenceInsightsSql, summarizePeriod } from '../src/modules/analytics/occurrence-insights.js';
import { overviewCapacitySql } from '../src/modules/analytics/owner-service.js';
import { createNotificationService } from '../src/modules/notifications/service.js';

const input={from:'2026-11-24',to:'2026-11-27',facility_id:41n,court_id:62n};
const actor={id:1n,user:{id:'7'}};
const now=new Date('2026-11-25T10:00:00Z');

test('analytics uses scheduled Vietnam boundaries, counts booking rows and binds owner/court scope',()=>{
  const sql=occurrenceInsightsSql(7n,input);
  assert.match(sql.text,/Asia\/Ho_Chi_Minh/);
  assert.match(sql.text,/last_day\+1/);
  assert.match(sql.text,/booking_series_id IS NOT NULL AS recurring/);
  assert.doesNotMatch(sql.text,/JOIN booking_series/);
  assert.match(sql.text,/f.owner_id = \$\d+/);
  assert.match(sql.text,/c.id = \$\d+/);
  for (const id of [7n,41n,62n]) assert.ok(sql.values.includes(id));
  assert.match(occurrenceInsightsSql(null,{...input,facility_id:null,court_id:null}).text,/SYNTHETIC_GRADUATION_DEMO/);
  assert.match(overviewCapacitySql(7n,input).text,/c.status = 'ACTIVE'/);
  assert.match(overviewCapacitySql(7n,input).text,/NOT c.blocked AND c.occupied/);
});
test('period metrics distinguish cancelled counts and zero denominators',()=>{
  assert.equal(summarizePeriod(null).cancellation_rate,null);
  assert.equal(summarizePeriod({occurrences:3,cancelled:1}).cancellation_rate,33.33);
});
test('service rechecks role and session, rejects foreign court, and returns current and comparison DTO',async()=>{
  let role='OWNER', status='ACTIVE', scope_valid=true, calls=0;
  const tx={authSession:{findUnique:async()=>({user_id:7n,user:{role,status},expires_at:new Date(+now+60000)})},
    $queryRaw:async sql=>{
      if (Array.isArray(sql)) return [{now}];
      calls++;
      return [{scope_valid,server_time:now,previous_from:'2026-11-20',previous_to:'2026-11-23',
        returning_customers:1,groups:[{kind:'status',label:'REJECTED',count:1}],
        current:{occurrences:2,recurring:1,one_time:1,cancelled:0,customers:1,booking_value:'60',completed_value:'30'},
        previous:null}];
    }};
  const insights=createOccurrenceInsightsService({$transaction:fn=>fn(tx)},{exclusiveRoles:true});
  await assert.rejects(insights(actor,input,true),{status:403});
  assert.equal(calls,0);
  status='LOCKED';
  await assert.rejects(insights(actor,input),{status:401});
  assert.equal(calls,0);
  status='ACTIVE';scope_valid=false;
  await assert.rejects(insights(actor,input),{status:404});
  scope_valid=true;
  const {data}=await insights(actor,input);
  assert.equal(data.current.recurring,1);
  assert.equal(data.groups[0].label,'REJECTED');
  assert.equal(data.returning_customers,1);
  assert.equal(data.previous.occurrences,0);
});
test('mark-all updates only unread notifications for authenticated recipient',async()=>{
  let call;
  const service=createNotificationService({$queryRaw:async()=>[{now}],notification:{updateMany:async args=>{call=args;return {count:2};}}});
  assert.equal((await service.markAllRead(actor)).data.updated_count,2);
  assert.deepEqual(call.where,{recipient_id:7n,read_at:null});
  assert.equal(call.data.read_at,now);
});

test('occurrence DTO handles Terms-only, legacy-only and mixed aggregate fixtures without finance fields',async()=>{
  const bookingRows=[
    {contract:'TERMS_V2',series:1,status:'CONFIRMED',amount:40},
    {contract:'TERMS_V2',series:1,status:'COMPLETED',amount:60},
    {contract:'LEGACY',series:null,status:'COMPLETED',amount:30},
  ];
  for(const [selection,value,completed,count,recurring] of [['TERMS_V2','100','60',2,2],['LEGACY','30','30',1,0],['mixed','130','90',3,2]]){
    const rows=bookingRows.filter(row=>selection==='mixed'||row.contract===selection);
    const tx={authSession:{findUnique:async()=>({user_id:7n,user:{role:'OWNER',status:'ACTIVE'},expires_at:new Date(+now+60000)})},
      $queryRaw:async sql=>Array.isArray(sql)?[{now}]:[{scope_valid:true,server_time:now,groups:[],previous:null,
        current:{occurrences:rows.length,recurring:rows.filter(row=>row.series!==null).length,
          one_time:rows.filter(row=>row.series===null).length,cancelled:0,customers:1,
          booking_value:String(rows.reduce((sum,row)=>sum+row.amount,0)),
          completed_value:String(rows.reduce((sum,row)=>sum+(row.status==='COMPLETED'?row.amount:0),0))}}]};
    const insights=createOccurrenceInsightsService({$transaction:fn=>fn(tx)},{exclusiveRoles:true});
    const {data:{current}}=await insights(actor,input);
    assert.equal(current.booking_value,value);
    assert.equal(current.completed_value,completed);
    assert.equal(current.occurrences,count);
    assert.equal(current.recurring,recurring);
    assert.ok(Object.keys(current).every(key=>!/deposit|refund/.test(key)));
  }
});
