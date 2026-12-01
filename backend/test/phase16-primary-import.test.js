import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { basename, dirname } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { buildPrimaryImport } from '../scripts/prepare-phase16-primary-import.js';
import { supportedDistricts } from '../src/modules/facilities/districts.js';
import { approvedCoverRows, demoKeys, makeImagePlan, publishPlan, readCloudinaryCoverAsset, sha256 } from '../scripts/phase16-primary-images.js';

const fixtureHash = 'a'.repeat(64);
const imageEvidence = { status:'DELIVERY_VERIFIED', planSha256:fixtureHash, cloudName:'fixture-cloud',
  covers:demoKeys.map(key => ({ key, kind:'svg-illustration', sha256:fixtureHash,
    publicId:`facility-images/phase16-primary/${key.toLowerCase()}-${fixtureHash}`,
    sourceUrl:null, licenseUrl:null, author:'Fixture', attribution:'Fixture illustration' })) };

const input = {
  contacts: { '298': { phone:'0900000000' }, '299': { phone:'0900000001' }, '639': { phone:'0900000002' } },
  terms: "Fixture with an apostrophe ' and a $guard$ delimiter.",
  districts: Object.fromEntries(['006', '019', '020', '036', '044', '046', '048']
    .map(id => ['DEMO-FAC-' + id, supportedDistricts[0]])),
};

test('primary import stages all approved keys and 173 courts with prepared values', () => {
  const sql = buildPrimaryImport(input, imageEvidence);
  const encoded = /decode\('([0-9a-f]+)','hex'\)/.exec(sql)?.[1];
  assert.ok(encoded);
  const rows = JSON.parse(Buffer.from(encoded, 'hex').toString('utf8'));
  assert.deepEqual(rows.map(row => row.key),
    Array.from({ length: 50 }, (_, index) => 'DEMO-FAC-' + String(index + 1).padStart(3, '0')));
  assert.equal(rows.reduce((sum, row) => sum + row.courts.length, 0), 173);
  assert.ok(rows.every(row => row.terms === input.terms && row.rate > 0 && row.opens < row.closes));
  assert.equal(new Set(rows.map(row => row.cover.public_id)).size, 50);
  assert.ok(rows.every(row => row.cover.asset_key.length <= 100));
  assert.match(sql, /INSERT INTO public\.image_assets/);
  assert.match(sql, /INSERT INTO public\.facility_images/);
  assert.match(sql, /cover_count<>50/);
  assert.ok(!sql.includes(input.contacts['298'].phone) && !sql.includes(input.terms));
  assert.match(sql, /'BOOKABLE',disclosure,owner_id/);
  for (const [id, facilities, courts] of [['298', 17, 58], ['299', 17, 59], ['639', 16, 56]]) {
    const assigned = rows.filter(row => row.owner_id === id);
    assert.equal(assigned.length, facilities);
    assert.equal(assigned.reduce((sum, row) => sum + row.courts.length, 0), courts);
    assert.ok(assigned.every(row => row.phone === input.contacts[id].phone));
  }
  assert.match(sql, /'DRAFT',terms,gen_random_uuid\(\)/);
  assert.match(sql, /PHASE16_PRIMARY_EXISTING_SCOPE_REVIEW_REQUIRED/);
});

test('primary import rejects missing wards, unknown districts and malformed contact', () => {
  assert.throws(() => buildPrimaryImport({ ...input, districts: {} }), /PHASE16_PRIMARY_DISTRICTS_REQUIRED/);
  assert.throws(() => buildPrimaryImport({
    ...input, districts: { ...input.districts, 'DEMO-FAC-044': 'not in registry' },
  }, imageEvidence), { code: 'INVALID_DISTRICT' });
  assert.throws(() => buildPrimaryImport({
    ...input, contacts:{ ...input.contacts, '298':{ phone:'invalid' } },
  }), /PHASE16_PRIMARY_INPUT_REJECTED/);
});

test('blocks data-only or incomplete-evidence imports', () => {
  assert.throws(() => buildPrimaryImport(input), /PHASE16_IMAGE_DELIVERY_EVIDENCE_REQUIRED/);
  assert.throws(() => approvedCoverRows({ ...imageEvidence, covers:imageEvidence.covers.slice(1) }),
    /PHASE16_IMAGE_DELIVERY_EVIDENCE_REQUIRED/);
});

test('only confirmed Admin API not-found permits a new upload', async () => {
  const rejectWith = error => () => Promise.reject(error);
  assert.equal(await readCloudinaryCoverAsset(rejectWith({ error:{ http_code:404 } })), null);
  assert.equal(await readCloudinaryCoverAsset(rejectWith({ http_code:404 })), null);
  await assert.rejects(readCloudinaryCoverAsset(rejectWith({ error:{ http_code:401 } })),
    /PHASE16_IMAGE_ADMIN_READ_FAILED/);
  await assert.rejects(readCloudinaryCoverAsset(rejectWith(Object.assign(new Error('network'), { code:'ETIMEDOUT' }))),
    /PHASE16_IMAGE_ADMIN_READ_FAILED/);
});

test('inventory decodes all source assets and makes one labeled fallback for every facility', async t => {
  const sourceDir = fileURLToPath(new URL('../../50_anh_cau_long', import.meta.url));
  const fixtures = new Map(await Promise.all(Array.from({ length: 46 }, async (_, i) => [
    String(i + 1).padStart(2, '0') + '.webp',
    await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: i * 5, g: 120, b: 40 } } })
      .webp({ lossless: true }).toBuffer(),
  ])));
  const { readFileSync, readdirSync } = fs;
  t.mock.method(fs, 'readdirSync', (path, ...args) => path === sourceDir
    ? [...fixtures.keys()] : readdirSync(path, ...args));
  t.mock.method(fs, 'readFileSync', (path, ...args) => typeof path === 'string' && dirname(path) === sourceDir
    ? fixtures.get(basename(path)) : readFileSync(path, ...args));
  syncBuiltinESMExports();
  let plan;
  try {
    plan = await makeImagePlan();
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(plan.referenceSources, 4);
  assert.equal(plan.webpInventory.length, 46);
  assert.equal(new Set(plan.webpInventory.map(row => row.sha256)).size, 46);
  assert.equal(plan.svgInventory.length, 5);
  assert.deepEqual(plan.records.map(row => row.key), demoKeys);
  assert.ok(plan.records.every(row => row.kind === 'svg-illustration'));
  const row = plan.records[0];
  const delivered = new Map();
  let uploads = 0;
  const storage = { upload: (bytes, id) => { uploads++; delivered.set(id,bytes); } };
  const delivery = {
    getAsset: id => delivered.has(id) ? { public_id:id, resource_type:'image', type:'upload',
      format:'webp', bytes:delivered.get(id).length, version:123 } : null,
    readDelivery: (id, version) => {
      assert.equal(version,123);
      return delivered.get(id);
    },
  };
  const subset = { records:[row] };
  const [cover] = await publishPlan(subset, storage, delivery);
  assert.equal(sha256(delivered.get(cover.publicId)), row.sha256);
  assert.deepEqual(await publishPlan(subset,storage,delivery), [cover]);
  await assert.rejects(publishPlan(subset,storage,{ ...delivery, readDelivery:() => null }),
    { message:'PHASE16_IMAGE_DELIVERY_UNAVAILABLE', coverKey:row.key, property:'http_404' });
  await assert.rejects(publishPlan(subset,storage,{ ...delivery, readDelivery:() => Buffer.from('different') }),
    { message:'PHASE16_IMAGE_DELIVERY_MISMATCH', coverKey:row.key, property:'sha256' });
  await assert.rejects(publishPlan(subset,storage,{ ...delivery,
    getAsset:id => ({ ...delivery.getAsset(id), format:'jpeg' }) }),
  { message:'PHASE16_IMAGE_ASSET_MISMATCH', coverKey:row.key, property:'format' });
  await assert.rejects(publishPlan(subset,storage,{ ...delivery, getAsset:() => { throw new Error('admin denied'); } }),
    /admin denied/);
  assert.equal(uploads, 1);
});
