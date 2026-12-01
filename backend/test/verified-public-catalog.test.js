import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicFacilityService } from '../src/modules/facilities/public/service.js';
import { createRecurringSearchService } from '../src/modules/facilities/recurring/service.js';
import { createAvailabilityService } from '../src/modules/courts/availability/service.js';

const storage = { url: value => `https://images.invalid/${value}` };
const renderSql = value => {
  if (!value || !Array.isArray(value.strings) || !Array.isArray(value.values)) return '?';
  return value.strings.reduce((text, part, index) => text + part
    + (index < value.values.length ? renderSql(value.values[index]) : ''), '');
};
const sqlValues = value => value && Array.isArray(value.values)
  ? value.values.flatMap(sqlValues)
  : [value];
const queryShape = args => ({
  text: args[0].reduce((text, part, index) => text + part
    + (index + 1 < args.length ? renderSql(args[index + 1]) : ''), ''),
  values: args.slice(1).flatMap(sqlValues),
});

test('empty allowlist denies list, detail, interval and recurring search in SQL', async () => {
  const captured = [];
  const db = { $queryRaw: async (...args) => {
    const query = queryShape(args); captured.push(query);
    if (query.text.includes('requested_date')) return [{ today: '2030-01-01', total: 0, items: [] }];
    if (query.text.includes('occurrence_dates')) return [{ total: 0, occurrence_count: 4, items: [] }];
    if (query.text.includes('SELECT f.id::text')) return [];
    return [{ total: 0, items: [] }];
  } };
  const publicService = createPublicFacilityService(db, storage, []);
  assert.deepEqual(await publicService.list({ page: 1, page_size: 20 }), { total: 0, items: [] });
  await assert.rejects(publicService.detail(299n), { status: 404, code: 'RESOURCE_NOT_FOUND' });
  await publicService.list({ page: 2, page_size: 10, interval: {
    date: '2030-01-01', start_time: '18:00', end_time: '19:00',
  } });
  await createRecurringSearchService(db, storage, []).list({ page: 1, page_size: 20, weekday: 1,
    start_date: '2030-01-01', end_date: '2030-01-31', start_time: '18:00', end_time: '19:00' });
  assert.equal(captured.length, 4);
  assert.ok(captured.every(query => /FALSE/.test(query.text)));
});

test('allowlist is parameterized and preserves list counts and pagination inputs', async () => {
  let query;
  const db = { $queryRaw: async (...args) => { query = queryShape(args); return [{ total: 1, items: [{
    id: '6', name: 'Verified', district: 'D', address: 'A', image_path: null, amenities: [],
  }] }]; } };
  const result = await createPublicFacilityService(db, storage, [6n]).list({ page: 3, page_size: 5 });
  assert.equal(result.total, 1); assert.equal(result.items[0].id, '6');
  assert.match(query.text, /f\.id IN/);
  assert.ok(query.values.includes(6n));
  assert.ok(query.values.includes(10));
  assert.ok(query.values.includes(5));
  assert.equal((query.text.match(/f\.id IN/g) || []).length, 2);
});

test('public list reads optional Migration 8 metadata without requiring those physical columns', async () => {
  let query;
  const db = { $queryRaw: async (...args) => { query = queryShape(args); return [{ total: 1, items: [{
    id: '6', name: 'Legacy V3', district: 'D', address: 'A', external_key: null,
    data_classification: null, booking_eligibility: 'BOOKABLE', demo_disclosure: null,
    image_path: null, amenities: [],
  }] }]; } };
  const result = await createPublicFacilityService(db, storage, null).list({ page: 1, page_size: 20 });
  assert.deepEqual(result.items[0], {
    id: '6', name: 'Legacy V3', district: 'D', address: 'A', external_key: null,
    data_classification: null, booking_eligibility: 'BOOKABLE', demo_disclosure: null,
    cover_image_url: null, amenities: [],
  });
  assert.match(query.text, /to_jsonb\(f\).*external_key/s);
  assert.match(query.text, /COALESCE\(to_jsonb\(f\).*booking_eligibility.*BOOKABLE/s);
  assert.doesNotMatch(query.text, /\bf\.(?:external_key|data_classification|booking_eligibility|demo_disclosure)\b/);
});

test('public detail remains readable on the seven-migration schema', async () => {
  let query;
  const db = { $queryRaw: async (...args) => { query = queryShape(args); return [{
    id: '6', name: 'Legacy V3', district: 'D', address: 'A', phone: '0', description: null,
    opening_time: '06:00', closing_time: '22:00', latitude: null, longitude: null,
    external_key: null, data_classification: null, booking_eligibility: 'BOOKABLE', demo_disclosure: null,
    has_image_assets: false, images: [{ image_path: 'legacy/cover', sort_order: 0, role: null,
      is_illustrative: false, disclosure: null, image_asset_id: null }],
    amenities: [], courts: [], price_rules: [], cancellation_policy: null,
  }]; } };
  const result = await createPublicFacilityService(db, storage, null).detail(6n);
  assert.equal(result.booking_eligibility, 'BOOKABLE');
  assert.deepEqual(result.gallery, [{ sort_order: 0, role: null, is_illustrative: false, disclosure: null,
    asset_external_key: null, source_url: null, author_credit: null, permission_status: null,
    attribution_text: null, watermark_text: null, url: 'https://images.invalid/legacy/cover' }]);
  assert.match(query.text, /to_regclass\('public\.image_assets'\)/);
  assert.doesNotMatch(query.text, /\b(?:f|fi)\.(?:external_key|data_classification|booking_eligibility|demo_disclosure|derivative_variant|is_illustrative|disclosure|image_asset_id)\b/);
  assert.doesNotMatch(query.text, /\bJOIN\s+image_assets\b/i);
});

test('public detail loads Migration 8 image attribution only when the optional table exists', async () => {
  const queries=[];
  const db = { $queryRaw: async (...args) => {
    const query=queryShape(args);queries.push(query);
    if(queries.length===1)return [{ id:'6',name:'Demo',district:'D',address:'A',phone:'0',description:null,
      opening_time:'06:00',closing_time:'22:00',latitude:null,longitude:null,external_key:'DEMO-FAC-005',
      data_classification:'SYNTHETIC_GRADUATION_DEMO',booking_eligibility:'PREVIEW_ONLY',demo_disclosure:'Demo',
      has_image_assets:true,images:[{image_path:'demo/cover',sort_order:0,role:'COVER',is_illustrative:true,
        disclosure:'Minh họa',image_asset_id:'9'}],amenities:[],courts:[],price_rules:[],cancellation_policy:null }];
    return [{id:'9',external_key:'IMG-009',original_source_url:'https://source.invalid/9',author_credit:'Author',
      permission_status:'VERIFIED',attribution_text:'Credit',watermark_text:null}];
  } };
  const result=await createPublicFacilityService(db,storage,null).detail(6n);
  assert.equal(queries.length,2);assert.match(queries[1].text,/FROM image_assets WHERE id IN/);
  assert.equal(result.gallery[0].asset_external_key,'IMG-009');
  assert.equal(result.gallery[0].source_url,'https://source.invalid/9');
});

test('availability hides courts outside the verified Facility allowlist', async () => {
  let query;
  const now = new Date('2030-01-01T00:00:00.000Z');
  const db = { $queryRaw: async (...args) => { query = queryShape(args); return [{ now, today: '2030-01-01',
    day_start: now, day_end: new Date('2030-01-02T00:00:00.000Z'), session_timezone: 'UTC',
    court_id: null, facility_id: null, opening_time: null, closing_time: null,
    rules: [], blocks: [], bookings: [], locked_bookings: [],
  }]; } };
  await assert.rejects(createAvailabilityService(db, []).read(16n, '2030-01-01'), {
    status: 404, code: 'RESOURCE_NOT_FOUND',
  });
  assert.match(query.text, /FALSE/);
  assert.equal(query.values.includes(16n), true);
});

test('allowed availability query remains exact Facility scoped', async () => {
  let query;
  const now = new Date('2030-01-01T00:00:00.000Z');
  const db = { $queryRaw: async (...args) => { query = queryShape(args); return [{ now, today: '2030-01-01',
    day_start: now, day_end: new Date('2030-01-02T00:00:00.000Z'), session_timezone: 'UTC',
    court_id: null, facility_id: null, opening_time: null, closing_time: null,
    rules: [], blocks: [], bookings: [], locked_bookings: [],
  }]; } };
  await assert.rejects(createAvailabilityService(db, [6n]).read(999n, '2030-01-01'), { status: 404 });
  assert.match(query.text, /f\.id IN/);
  assert.ok(query.values.includes(6n));
});
