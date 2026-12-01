import test from 'node:test';
import assert from 'node:assert/strict';
import { buildManifest } from '../scripts/seed-graduation-analytics.js';
import { adminInventorySql, occurrenceInsightsSql } from '../src/modules/analytics/occurrence-insights.js';
import { courtsSql, overviewFactsSql, overviewCapacitySql } from '../src/modules/analytics/owner-service.js';

const anchor = '2026-11-29';
const fixture = {
  now: '2026-11-29T01:00:00Z', ledger: 14, collision: false, busy: [],
  facilities: Array.from({length:50}, (_,i) => ({
    id:String(838+i), owner_id:['298','299','639'][Math.floor(i/17)],
    external_key:'DEMO-FAC-'+String(i+1).padStart(3,'0'),
    terms:'Synthetic fixture terms',revision:'123e4567-e89b-42d3-a456-426614174000',phone:'0900000000',
    opening_time:'06:00:00',closing_time:'22:00:00',
    courts:Array.from({length:i===0?2:i<25?4:3}, (_,j)=>({id:String(i===0?892+j:1000+i*4+j)})),
    rules:[{start_time:'06:00:00',end_time:'22:00:00',hourly_rate:'80000'}],
  })),
};
// 2 + 24*4 + 25*3 = 173 courts.

test('future manifest is reproducible, allocates exact batch, and keeps UAT courts unlocked', () => {
  const manifest = buildManifest(fixture, anchor);
  assert.deepEqual(buildManifest(fixture, anchor), manifest);
  assert.deepEqual(manifest.counts,{customers:282,bookings:1000,series:50,slots:2000,locks:1340});
  assert.deepEqual(Object.fromEntries(Object.entries(manifest.distribution.status).map(([status,r])=>[status,r.count])),
    {CONFIRMED:650,CANCELLED:230,REJECTED:100,PENDING_CONFIRMATION:20});
  assert.equal(Object.keys(manifest.distribution.facility).length,50);
  const reservations = manifest.bookings.filter(b=>['CONFIRMED','PENDING_CONFIRMATION'].includes(b.status));
  assert.ok(reservations.every(b=>!['892','893'].includes(b.court_id)));
  const slotKeys = reservations.flatMap(b=>b.slots.map(s=>b.court_id+':'+s.start_at.toISOString()));
  assert.equal(new Set(slotKeys).size,1340);
  assert.equal(new Set(manifest.bookings.map(b=>b.request_id)).size,1000);
  assert.equal(new Set(manifest.bookings.filter(b=>b.status==='PENDING_CONFIRMATION').map(b=>b.customer)).size,20);
  for (const row of manifest.series) {
    const children = manifest.bookings.filter(b=>b.series_request_id===row.request_id);
    assert.equal(children.length,3);
    assert.ok(children.every(b=>b.status===row.status&&b.customer===row.customer&&b.court_id===row.court_id));
    assert.equal(row.total_amount,'240000');
  }
});

test('manifest rejects wrong anchor, ledger, and collisions', () => {
  assert.throws(()=>buildManifest(fixture,'2026-11-30'),/ANCHOR/);
  assert.throws(()=>buildManifest({...fixture,ledger:13},anchor),/SCOPE/);
  assert.throws(()=>buildManifest({...fixture,collision:true},anchor),/SCOPE/);
});

test('analytics eligibility remains opt-in and scopes the reviewed keys, active status, and Owner', () => {
  const input={from:'2026-11-30',to:'2026-12-28',facility_id:838n,page:1,page_size:20};
  const ownerQueries=[
    ...[overviewFactsSql,overviewCapacitySql,courtsSql].map(query=>options=>query(298n,input,options)),
    options=>occurrenceInsightsSql(298n,input,options),
  ];
  for (const query of [...ownerQueries,options=>adminInventorySql(input,options),options=>occurrenceInsightsSql(null,input,options)]) {
    const disabled = query({exclusiveRoles:true});
    const enabled = query({exclusiveRoles:true,graduationDemoAnalytics:true});
    assert.match(disabled.sql,/PREVIEW_ONLY/);
    assert.ok(!disabled.values.includes('DEMO-FAC-001'));
    assert.match(enabled.sql,/f.status = 'ACTIVE'/);
    assert.match(enabled.sql,/booking_eligibility' = 'BOOKABLE'/);
    assert.equal(new Set(enabled.values.filter(v=>typeof v==='string'&&v.startsWith('DEMO-FAC-'))).size,50);
    if (ownerQueries.includes(query)) assert.ok(enabled.values.includes(298n));
  }
});
