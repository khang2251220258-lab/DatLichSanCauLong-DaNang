import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import sharp from 'sharp';
import { amenityInput, idsInput, imageInput, MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, catalogQuery } from '../src/modules/facilities/presentation/validation.js';
import { createImageStorage, storageErrorCode } from '../src/modules/facilities/presentation/storage.js';
import { createPresentationService } from '../src/modules/facilities/presentation/service.js';

test('exclusive presentation reads reject obsolete OwnerProfile and retain facility scope',async()=>{
  const now=new Date();
  const actor={id:1n,user:{id:'2'}};
  const session={user_id:2n,expires_at:new Date(+now+60000),user:{role:'CUSTOMER',status:'ACTIVE',ownerProfile:{}}};
  let childReads=0;
  const db={$queryRaw:async()=>[{now}],authSession:{findUnique:async()=>session},
    facility:{findFirst:async({where})=>where.id===44n&&where.owner_id===2n?{id:44n}:null},
    facilityImage:{findMany:async()=>{childReads++;return [];}},
  };
  const service=createPresentationService(db,{},console,{exclusiveRoles:true});
  for(const method of ['listImages','readAmenities']) await assert.rejects(service[method](actor,44n),{status:403});
  session.user.role='ADMIN';
  await assert.rejects(service.listImages(actor,44n),{status:403});
  session.user.role='OWNER';
  await assert.rejects(service.listImages(actor,45n),{status:404});
  session.revoked_at=now;
  await assert.rejects(service.listImages(actor,44n),{status:401});
  assert.equal(childReads,0);
  session.revoked_at=null;
  assert.deepEqual(await service.listImages(actor,44n),[]);
  assert.equal(childReads,1);
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5XcAAAAASUVORK5CYII=', 'base64');
test('only an active Admin session can review images before facility publication', async () => {
  const now = new Date();
  const actor = { id:1n, user:{ id:'2' } };
  const session = { user_id:2n, expires_at:new Date(+now+60000), user:{ role:'ADMIN', status:'ACTIVE' } };
  const db = { $queryRaw:async()=>[{now}], authSession:{ findUnique:async()=>session },
    facility:{ findUnique:async ({where}) => where.id===44n ? { id:44n } : null },
    facilityImage:{ findMany:async()=>[{ id:1n, facility_id:44n, image_path:'fixture', sort_order:0, created_at:now, updated_at:now }] } };
  const service = createPresentationService(db, { url:()=>'https://example.test/cover.webp' });
  const [image] = await service.listReviewImages(actor,44n);
  assert.equal(image.sort_order,0);
  assert.equal(Object.hasOwn(image,'image_path'),false);
  await assert.rejects(service.listReviewImages(actor,45n),{status:404});
  session.user.role='OWNER';
  await assert.rejects(service.listReviewImages(actor,44n),{status:403});
});
test('Presentation normalization, strict bodies, IDs and pagination', () => {
  assert.equal(amenityInput({ name: '  Ca\u0300 phe\u0302  ' }).name, 'Cà phê');
  assert.deepEqual(amenityInput({ is_active: false }, true), { is_active: false });
  assert.deepEqual(idsInput({ amenity_ids: [] }, 'amenity_ids'), []);
  for (const value of [{}, { name: '' }, { name: 'a'.repeat(101) }, { name: 1 }, { name: 'x', is_active: true }]) assert.throws(() => amenityInput(value), { status: 422 });
  assert.throws(() => amenityInput({ is_active: 'false' }, true), { status: 422 });
  for (const value of [['1', '1'], ['0'], [1], ['01'], ['9223372036854775808']]) assert.throws(() => idsInput({ amenity_ids: value }, 'amenity_ids'), { status: 422 });
  assert.deepEqual(catalogQuery({}), { page: 1, page_size: 20 });
  for (const q of [{ page_size: '101' }, { page: '0' }, { status: 'ACTIVE' }]) assert.throws(() => catalogQuery(q), { status: 422 });
});
test('Image validation fully decodes JPEG, PNG and WebP', async () => {
  for (const [format, mimetype] of [['jpeg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp']]) {
    const buffer = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#16834f' } }).toFormat(format).toBuffer();
    assert.equal(await imageInput({ buffer, mimetype }), buffer);
  }
});
test('Image validation rejects spoofed, malformed, truncated, oversized and excessive-pixel inputs', async () => {
  await assert.rejects(imageInput({ buffer: Buffer.alloc(MAX_IMAGE_BYTES + 1), mimetype: 'image/png' }), { status: 413 });
  for (const file of [{ buffer: png, mimetype: 'image/jpeg' }, { buffer: Buffer.from('<svg/>'), mimetype: 'image/png' }, { buffer: Buffer.from('no image'), mimetype: 'image/webp' }]) await assert.rejects(imageInput(file), { status: 415 });
  const valid = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#16834f' } }).png().toBuffer();
  await assert.rejects(imageInput({ buffer: valid.subarray(0, Math.floor(valid.length / 2)), mimetype: 'image/png' }), { status: 422, code: 'INVALID_IMAGE' });
  const tooManyPixels = await sharp({ create: { width: 5001, height: 5000, channels: 3, background: '#fff' } }).png().toBuffer();
  assert.ok(5001 * 5000 > MAX_IMAGE_PIXELS);
  await assert.rejects(imageInput({ buffer: tooManyPixels, mimetype: 'image/png' }), { status: 422, code: 'INVALID_IMAGE' });
  await assert.rejects(imageInput(undefined), { status: 422 });
  await assert.rejects(imageInput({ buffer: png, mimetype: 'image/png' }, { public_id: 'x' }), { status: 422 });
});
test('Cloudinary adapter preserves fixed-folder behavior and uses fixed image/upload, no overwrite', async () => {
  assert.throws(() => createImageStorage({}).ready(), { code: 'IMAGE_STORAGE_NOT_CONFIGURED' });
  let uploadOptions, destroyOptions, urlOptions;
  const sdk = {
    url: (id, opts) => { urlOptions = opts; return `https://test.invalid/${id}`; },
    uploader: {
      upload_stream: (opts, cb) => { uploadOptions = opts; const s = new PassThrough(); s.on('finish', () => cb(null, { public_id: opts.public_id, resource_type: 'image', type: 'upload' })); return s; },
      destroy: async (_id, opts) => { destroyOptions = opts; return { result: 'ok' }; },
    },
  };
  // Fake adapter configuration only; never sent over the network.
  const storage = createImageStorage({ CLOUDINARY_CLOUD_NAME: 'unit', CLOUDINARY_API_KEY: 'unit', CLOUDINARY_API_SECRET: 'unit' }, sdk);
  assert.equal(await storage.upload(png, 'facility-images/unit'), 'facility-images/unit');
  assert.equal(uploadOptions.overwrite, false); assert.equal(uploadOptions.resource_type, 'image'); assert.equal(uploadOptions.type, 'upload');
  assert.equal(uploadOptions.asset_folder, undefined);
  assert.deepEqual(uploadOptions.allowed_formats, ['jpg', 'png', 'webp']);
  await storage.destroy('facility-images/unit'); assert.equal(destroyOptions.invalidate, true);
  assert.match(storage.url('facility-images/unit'), /^https:/); assert.equal(urlOptions.secure, true); assert.equal(urlOptions.api_secret, undefined);
  sdk.uploader.destroy = async () => ({ result: 'unexpected' }); await assert.rejects(storage.destroy('x'), { code: 'IMAGE_STORAGE_UNAVAILABLE' });
  sdk.uploader.upload_stream = (_opts, cb) => { const s = new PassThrough(); s.on('finish', () => cb({ message: 'sensitive-provider-message' })); return s; };
  await assert.rejects(storage.upload(png, 'x'), e => e.code === 'IMAGE_STORAGE_UNAVAILABLE' && !e.message.includes('sensitive'));
  assert.equal(storageErrorCode({ message: 'secret', code: 'secret' }), 'STORAGE_ERROR');
  assert.equal(storageErrorCode({ http_code: 503 }), 'HTTP_503');
});
test('Cloudinary dynamic-folder upload keeps public_id and scopes the asset folder without changing destroy', async () => {
  let uploadOptions, destroyedId;
  const sdk = { uploader: {
    upload_stream: (opts, cb) => {
      uploadOptions = opts;
      const stream = new PassThrough();
      stream.on('finish', () => cb(null, { public_id: opts.public_id, resource_type: 'image', type: 'upload' }));
      return stream;
    },
    destroy: async id => { destroyedId = id; return { result: 'ok' }; },
  } };
  const storage = createImageStorage({
    CLOUDINARY_CLOUD_NAME: 'unit', CLOUDINARY_API_KEY: 'unit', CLOUDINARY_API_SECRET: 'unit',
    CLOUDINARY_FOLDER_MODE: 'dynamic',
  }, sdk);
  const publicId = 'facility-images/44/fixture-uuid';
  assert.equal(await storage.upload(png, publicId), publicId);
  assert.equal(uploadOptions.public_id, publicId);
  assert.equal(uploadOptions.asset_folder, 'facility-images');
  assert.equal(uploadOptions.folder, undefined);
  assert.equal(uploadOptions.public_id_prefix, undefined);
  await storage.destroy(publicId);
  assert.equal(destroyedId, publicId);
});
test('Database error cleanup preserves original error and never destroys an uncertain/committed asset', async () => {
  for (const outcome of ['rollback', 'committed', 'unknown']) {
    const original = new Error('Original database error'), deleted = [], logged = [];
    const actor = { id: 1n, user: { id: '1' } };
    const tx = {
      $queryRaw: async strings => {
        const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
        if (sql.includes('clock_timestamp')) return [{ now: new Date() }];
        if (sql.includes('INSERT INTO facility_images')) throw original;
        return [];
      },
      authSession: { findUnique: async () => ({ user_id: 1n, expires_at: new Date(Date.now() + 10000), user: { status: 'ACTIVE', role: 'CUSTOMER', ownerProfile: {} } }) },
      facility: { findFirst: async () => ({ id: 2n, owner_id: 1n, status: 'DRAFT' }) },
      facilityImage: { count: async () => 0 },
    };
    const db = { ...tx, $transaction: fn => fn(tx), facilityImage: { count: async () => { if (outcome === 'unknown') throw new Error('Unavailable'); return outcome === 'committed' ? 1 : 0; } } };
    const storage = { ready() {}, upload: async (_buffer, id) => id, destroy: async id => { deleted.push(id); throw { http_code: 503 }; } };
    const service = createPresentationService(db, storage, { error: row => logged.push(row) });
    await assert.rejects(service.upload(actor, 2n, png), error => error === original);
    assert.equal(deleted.length, outcome === 'rollback' ? 1 : 0);
    if (outcome === 'rollback') assert.equal(logged[0].code, 'HTTP_503');
    if (outcome === 'unknown') assert.equal(logged[0].code, 'DB_COMMIT_OUTCOME_UNKNOWN');
    if (outcome === 'committed') assert.equal(logged.length, 0);
  }
});
test('Upload writes only baseline-seven FacilityImage columns and returns the committed DTO', async () => {
  const actor = { id: 1n, user: { id: '1' } };
  const timestamp = new Date('2026-11-21T07:00:00.000Z');
  const rawStatements = [];
  const tx = {
    $queryRaw: async (strings, ...values) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
      rawStatements.push({ sql, values });
      if (sql.includes('clock_timestamp')) return [{ now: timestamp }];
      if (sql.includes('INSERT INTO facility_images')) return [{
        id: 9n, facility_id: 44n, image_path: values[1], sort_order: values[2],
        created_at: values[3], updated_at: values[4],
      }];
      return [];
    },
    authSession: { findUnique: async () => ({ user_id: 1n, expires_at: new Date('2027-01-01T00:00:00.000Z'), user: { status: 'ACTIVE', role: 'CUSTOMER', ownerProfile: {} } }) },
    facility: { findFirst: async () => ({ id: 44n, owner_id: 1n, status: 'DRAFT' }) },
    facilityImage: { count: async () => 0, create: async () => { throw new Error('Prisma create must not be used'); } },
  };
  const db = { ...tx, $transaction: fn => fn(tx) };
  const storage = {
    ready() {},
    upload: async (_buffer, id) => id,
    destroy: async () => { throw new Error('Cleanup must not run'); },
    url: id => `https://images.example.test/${id}`,
  };
  const result = await createPresentationService(db, storage).upload(actor, 44n, png);
  assert.equal(result.id, '9');
  assert.equal(result.facility_id, '44');
  assert.match(result.url, /^https:\/\/images\.example\.test\/facility-images\/44\//);
  const insert = rawStatements.find(value => value.sql.includes('INSERT INTO facility_images'));
  assert.ok(insert);
  assert.match(insert.sql, /\(facility_id, image_path, sort_order, created_at, updated_at\)/);
  for (const migrationEightField of ['image_asset_id', 'derivative_variant', 'derivative_metadata', 'is_illustrative', 'disclosure']) {
    assert.doesNotMatch(insert.sql, new RegExp(migrationEightField));
  }
  assert.match(insert.sql, /RETURNING id, facility_id, image_path, sort_order, created_at, updated_at/);
});
test('Response formatting failure never cleans up an already committed Cloudinary asset', async () => {
  const actor = { id: 1n, user: { id: '1' } };
  const timestamp = new Date('2026-11-21T07:00:00.000Z');
  const tx = {
    $queryRaw: async (strings, ...values) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
      if (sql.includes('clock_timestamp')) return [{ now: timestamp }];
      if (sql.includes('INSERT INTO facility_images')) return [{
        id: 10n, facility_id: 44n, image_path: values[1], sort_order: values[2],
        created_at: values[3], updated_at: values[4],
      }];
      return [];
    },
    authSession: { findUnique: async () => ({ user_id: 1n, expires_at: new Date('2027-01-01T00:00:00.000Z'), user: { status: 'ACTIVE', role: 'CUSTOMER', ownerProfile: {} } }) },
    facility: { findFirst: async () => ({ id: 44n, owner_id: 1n, status: 'DRAFT' }) },
    facilityImage: { count: async () => 0 },
  };
  let destroyed = 0;
  const storage = {
    ready() {}, upload: async (_buffer, id) => id,
    destroy: async () => { destroyed += 1; },
    url: () => { throw new Error('SIMULATED_RESPONSE_FORMAT_FAILURE'); },
  };
  await assert.rejects(
    createPresentationService({ ...tx, $transaction: fn => fn(tx) }, storage).upload(actor, 44n, png),
    /SIMULATED_RESPONSE_FORMAT_FAILURE/,
  );
  assert.equal(destroyed, 0);
});

const presentationActor = { user: { id: '10' } };
const legacyImage = {
  id: 5n,
  facility_id: 44n,
  image_path: 'facility-images/44/cover',
  sort_order: 0,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-02T00:00:00.000Z'),
};
function presentationReadDatabase({ owned = true, images = [legacyImage], amenities = [] } = {}) {
  const calls = {};
  return {
    calls,
    db: {
      facility: {
        findFirst: async input => {
          calls.facility = input;
          return owned ? { id: 44n, owner_id: 10n, status: 'DRAFT' } : null;
        },
      },
      facilityImage: {
        findMany: async input => {
          calls.images = input;
          return images;
        },
      },
      facilityAmenity: {
        findMany: async input => {
          calls.amenities = input;
          return amenities.map(amenity => ({ amenity }));
        },
      },
    },
  };
}
const readStorage = { url: path => `https://images.example.test/${path}` };

test('Owner image GET selects only baseline-seven Facility and FacilityImage fields', async () => {
  const { db, calls } = presentationReadDatabase();
  const result = await createPresentationService(db, readStorage).listImages(presentationActor, 44n);
  assert.deepEqual(result, [{
    id: '5',
    facility_id: '44',
    url: 'https://images.example.test/facility-images/44/cover',
    sort_order: 0,
    created_at: legacyImage.created_at,
    updated_at: legacyImage.updated_at,
  }]);
  assert.deepEqual(calls.facility.select, { id: true, owner_id: true, status: true });
  assert.deepEqual(calls.images.select, {
    id: true,
    facility_id: true,
    image_path: true,
    sort_order: true,
    created_at: true,
    updated_at: true,
  });
  for (const migrationEightField of ['image_asset_id', 'derivative_variant', 'derivative_metadata', 'is_illustrative', 'disclosure']) {
    assert.equal(calls.images.select[migrationEightField], undefined);
  }
});

test('Owner presentation GET returns empty image and amenity states', async () => {
  const { db } = presentationReadDatabase({ images: [], amenities: [] });
  const service = createPresentationService(db, readStorage);
  assert.deepEqual(await service.listImages(presentationActor, 44n), []);
  assert.deepEqual(await service.readAmenities(presentationActor, 44n), []);
});

test('Owner presentation GET preserves ownership isolation before child reads', async () => {
  for (const method of ['listImages', 'readAmenities']) {
    const { db, calls } = presentationReadDatabase({ owned: false });
    await assert.rejects(createPresentationService(db, readStorage)[method](presentationActor, 44n), { status: 404, code: 'RESOURCE_NOT_FOUND' });
    assert.equal(calls.images, undefined);
    assert.equal(calls.amenities, undefined);
  }
});

test('Owner assigned amenity GET returns the existing DTO without Migration 8 dependencies', async () => {
  const amenities = [
    { id: 2n, name: 'Bãi đỗ xe', description: null, icon: 'parking', is_active: true },
    { id: 3n, name: 'Phòng thay đồ', description: 'Tầng 1', icon: null, is_active: false },
  ];
  const { db, calls } = presentationReadDatabase({ amenities });
  const result = await createPresentationService(db, readStorage).readAmenities(presentationActor, 44n);
  assert.deepEqual(result, amenities.map(row => ({ ...row, id: String(row.id) })));
  assert.deepEqual(calls.amenities.include, { amenity: true });
});
