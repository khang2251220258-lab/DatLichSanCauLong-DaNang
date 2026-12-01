import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { EXPECTED_CURRENT_MIGRATIONS, EXPECTED_V3_MIGRATIONS } from '../scripts/booking-v3-rehearsal-safety.js';
import { BOOKING_V3_MIGRATIONS, FULL_MIGRATIONS, migrationInventory } from '../scripts/staging-3-to-7-safety.js';

const migrationUrl=new URL('../prisma/migrations/20261115000000_demo_facility_preview_metadata/migration.sql',import.meta.url);
const sql=readFileSync(migrationUrl,'utf8');

test('migration 8 is additive and enforces synthetic PREVIEW_ONLY metadata',()=>{
  assert.match(sql,/ADD COLUMN "external_key"/u);assert.match(sql,/DEFAULT 'BOOKABLE'/u);
  assert.match(sql,/SYNTHETIC_GRADUATION_DEMO/u);assert.match(sql,/"booking_eligibility" = 'PREVIEW_ONLY'/u);
  assert.match(sql,/CREATE TABLE "image_assets"/u);assert.match(sql,/USER_ATTESTED_PERMISSION/u);
  assert.match(sql,/FOREIGN KEY \("image_asset_id"\)/u);assert.doesNotMatch(sql,/\bDROP\b|TRUNCATE|DELETE FROM|UPDATE "facilities"/iu);
});

test('migration provenance preserves seven historical migrations and appends exactly one current migration',()=>{
  const inventory=migrationInventory();
  assert.deepEqual(BOOKING_V3_MIGRATIONS,EXPECTED_V3_MIGRATIONS);
  assert.deepEqual(FULL_MIGRATIONS,EXPECTED_CURRENT_MIGRATIONS);
  assert.deepEqual(inventory.map(row=>row.name),FULL_MIGRATIONS);
  assert.match(inventory.at(-1).checksum,/^[a-f0-9]{64}$/u);
  assert.equal(inventory.at(-1).checksum,createHash('sha256').update(sql).digest('hex'));
});

test('booking services invoke the shared eligibility guard before their first create mutation',()=>{
  for(const relative of ['../src/modules/bookings/service.js','../src/modules/bookings/series-service.js']){
    const source=readFileSync(new URL(relative,import.meta.url),'utf8');
    const guard=source.indexOf('assertFacilityBookingEligible(facility)');
    assert.ok(guard>0);assert.ok(guard<source.indexOf('.booking.create'));
  }
});
