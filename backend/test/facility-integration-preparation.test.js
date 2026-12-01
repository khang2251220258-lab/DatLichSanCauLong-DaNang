import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareFacilityManifest, classifyFacilityImport, inspectWebp, reconcileReviewedAsset } from '../scripts/prepare-facility-integration.js';
import { classifyDevelopmentMigrations } from '../scripts/inspect-development-migrations.js';

const csv = readFileSync(new URL('../../data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv',import.meta.url));

test('the dataset plan is deterministic with unique keys and no import execution',()=>{
  const first=prepareFacilityManifest(csv);
  assert.deepEqual(first,prepareFacilityManifest(csv));
  assert.equal(first.facilities.length,50);
  assert.equal(first.summary.courts,173);
  assert.equal(new Set(first.facilities.flatMap(item=>item.courts.map(c=>c.externalKey))).size,173);
  assert.ok(first.facilities.every(item=>item.bookingEligibility==='PREVIEW_ONLY' && !item.importEligible && !item.productionPublicationEligible));
  const [item]=first.facilities;
  assert.deepEqual(classifyFacilityImport(first,[item]).slice(0,2).map(row=>row.action),['NO_CHANGE','CREATE_CANDIDATE']);
  assert.equal(classifyFacilityImport(first,[{...item,rowSha256:'changed'}])[0].action,'REVIEW_CONFLICT');
  assert.throws(()=>classifyFacilityImport(first,[item,item]),/DUPLICATE_EXISTING/);
  const lines=csv.toString('utf8').trimEnd().split('\n');
  assert.throws(()=>prepareFacilityManifest(Buffer.from([...lines,lines[1]].join('\n'))),/DUPLICATE_EXTERNAL_KEY/);
  assert.equal(inspectWebp('invalid.webp',Buffer.from('not an image')).format,'UNSUPPORTED');
});
test('asset replay deduplicates by digest and reconciles a lost acknowledgement',async()=>{
  const asset={format:'WEBP',rights:'VERIFIED',sha256:'a'.repeat(64)};
  const saved=new Map();
  let writes=0;
  const adapter={find:async id=>saved.get(id),upload:async ({publicId,sha256,overwrite})=>{
    assert.equal(overwrite,false);
    writes++;
    saved.set(publicId,{publicId,sha256});
    throw new Error('offline lost acknowledgement');
  }};
  assert.equal((await reconcileReviewedAsset(asset,adapter)).action,'RECONCILED');
  assert.equal((await reconcileReviewedAsset(asset,adapter)).action,'REUSE');
  assert.equal(writes,1);
  await assert.rejects(reconcileReviewedAsset({...asset,rights:'REVIEW_REQUIRED'},adapter),/ASSET_REVIEW_REQUIRED/);
});
test('development inventory reports a candidate without accepting production divergence',()=>{
  const pins=[{name:'01',checksum:'a'}];
  const result=classifyDevelopmentMigrations([...pins,{name:'02',checksum:'b'}],pins);
  assert.equal(result.pinnedBaselineMatches,true);
  assert.equal(result.exactProductionInventory,false);
  assert.equal(result.candidates[0].applicationState,'UNKNOWN');
  assert.deepEqual(classifyDevelopmentMigrations([{name:'01',checksum:'c'}],pins).changed,['01']);
});
