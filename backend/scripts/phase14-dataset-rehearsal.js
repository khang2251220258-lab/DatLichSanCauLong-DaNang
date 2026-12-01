import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma } from '@prisma/client';
import { validateDemoFacilityCsv } from './demo-facility-csv-import.js';
import { createPublicFacilityService } from '../src/modules/facilities/public/service.js';

const root = 'E:/BOOKING_REHEARSAL/booking-phase14-f71ab79f71934082bd7d905475935911';
const actor = 'phase14_local_a9cad0652819';
const pin = '2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08';
const source = readFileSync(new URL('../../data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv', import.meta.url));
const plan = validateDemoFacilityCsv(source);
assert.ok(process.env.PHASE14_DATASET_APPROVAL === 'I_APPROVE_PHASE14_ISOLATED_DATASET' && process.env.PHASE14_APP_PASSWORD);
assert.ok(createHash('sha256').update(source).digest('hex') === pin && plan.csv_valid);
assert.equal(plan.row_count, 50);
assert.equal(plan.totals.courts, 173);

class IsolatedPool extends pg.Pool {
  connect(callback) {
    const verified = super.connect().then(async client => {
      try {
        const { rows: [row] } = await client.query("SELECT current_database() AS db,current_user AS actor,host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('data_directory') AS dir,current_setting('server_version_num') AS version");
        assert.ok(row.db === 'postgres' && row.actor === actor && row.host === '127.0.0.1' && row.port === 55434
          && row.dir.replaceAll('\\','/').toLowerCase() === (root + '/data').toLowerCase() && row.version === '170011',
        'PHASE14_DATASET_IDENTITY');
        return client;
      } catch (error) { client.release(error); throw error; }
    });
    if (callback) { verified.then(client => callback(null, client, client.release), callback); return; }
    return verified;
  }
}

const pool = new IsolatedPool({ host: '127.0.0.1', port: 55434, database: 'postgres', user: actor,
  password: process.env.PHASE14_APP_PASSWORD, ssl: false, connectionTimeoutMillis: 5000 });
const { PrismaClient } = await import(pathToFileURL(resolve(root,'prisma-rehearsal-BqISMU/generated/index.js')).href);
const db = new PrismaClient({ adapter: new PrismaPg(pool) });
const email = role => `phase14-dataset-${role.toLowerCase()}@example.invalid`;
const time = value => new Date(`1970-01-01T${value}:00.000Z`);
const key = row => row.source_key.toUpperCase();
const terms = 'Dữ liệu mô phỏng phục vụ đồ án. Cơ sở chỉ để xem trước và không nhận đặt sân.';
const rehearsalDistrict = 'Phường Hải Châu';

async function runBatch() {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT TRUE AS acquired FROM pg_advisory_xact_lock(2026112801)`;
    const [{ now }] = await tx.$queryRaw`SELECT clock_timestamp() AS now`;
    const scope = { external_key: { in: plan.mapped_records.map(key) } };
    const existing = await tx.facility.findMany({ where: scope, include: {
      courts: true, priceRules: true, amenities: true, images: true,
    } });
    assert.ok([0, 50].includes(existing.length), 'PHASE14_DATASET_PARTIAL_IMPORT');
    if (existing.length === 0) {
      assert.equal(await tx.facility.count(), 0, 'PHASE14_DATASET_TARGET_NOT_EMPTY');
      const accounts = {};
      for (const role of ['ADMIN','OWNER']) {
        const address = email(role);
        accounts[role] = await tx.user.create({ data: {
          email: address, email_normalized: address, full_name: `Fixture Phase 14 ${role}`, role, status: 'ACTIVE', created_at: now,
        } });
      }
      await tx.ownerProfile.create({ data: { user_id: accounts.OWNER.id, provisioning_source: 'ADMIN_PROVISIONED',
        provisioned_by_admin_id: accounts.ADMIN.id, created_at: now } });
      for (const row of plan.mapped_records) {
        const { district, opening_time, closing_time, ...fields } = row.facility;
        const revision = createHash('sha256').update(`${pin}:${key(row)}:preview-terms-v1`).digest('hex');
        const uuid = `${revision.slice(0,8)}-${revision.slice(8,12)}-4${revision.slice(13,16)}-8${revision.slice(17,20)}-${revision.slice(20,32)}`;
        await tx.facility.create({ data: {
          ...fields, phone: '0000000000', owner_id: accounts.OWNER.id, district: district ?? rehearsalDistrict,
          opening_time: time(opening_time), closing_time: time(closing_time), status: 'DRAFT', created_at: now,
          external_key: key(row), data_classification: 'SYNTHETIC_GRADUATION_DEMO', booking_eligibility: 'PREVIEW_ONLY',
          demo_disclosure: district ? terms : terms + ' Phường gán tạm cho rehearsal, chưa xác minh.',
          booking_terms_text: terms, booking_terms_revision: uuid, booking_terms_updated_at: now,
          courts: { create: row.courts.map(court => ({ ...court, status: 'INACTIVE', created_at: now })) },
          priceRules: { create: row.price_rules.map(rule => ({
            start_time: time(rule.start_time), end_time: time(rule.end_time), hourly_rate: rule.hourly_rate, created_at: now,
          })) },
        } });
      }
    }
    const verified = await tx.facility.findMany({ where: scope, include: {
      owner: { select: { user: { select: { role: true, email_normalized: true } } } },
      courts: true, priceRules: true, amenities: true, images: true,
    } });
    assert.equal(verified.length, 50);
    assert.equal(await tx.facility.count(), 50, 'PHASE14_DATASET_UNRELATED_FACILITY');
    const expected = new Map(plan.mapped_records.map(row => [key(row), row]));
    for (const row of verified) {
      const input = expected.get(row.external_key);
      assert.ok(input && row.status === 'DRAFT' && row.booking_eligibility === 'PREVIEW_ONLY' && row.booking_terms_text === terms);
      assert.equal(row.owner.user.role, 'OWNER');
      assert.equal(row.owner.user.email_normalized, email('OWNER'));
      assert.equal(row.opening_time.toISOString(), time(input.facility.opening_time).toISOString());
      assert.equal(row.closing_time.toISOString(), time(input.facility.closing_time).toISOString());
      assert.equal(row.district, input.facility.district ?? rehearsalDistrict);
      assert.deepEqual(row.courts.map(court => court.name).sort(), input.courts.map(court => court.name).sort());
      assert.ok(row.courts.every(court => court.status === 'INACTIVE'));
      assert.equal(row.priceRules.length, 1);
      assert.equal(String(row.priceRules[0].hourly_rate), String(input.price_rules[0].hourly_rate));
      assert.equal(row.priceRules[0].start_time.toISOString(), time(input.price_rules[0].start_time).toISOString());
      assert.equal(row.priceRules[0].end_time.toISOString(), time(input.price_rules[0].end_time).toISOString());
      assert.equal(row.images.length + row.amenities.length, 0);
    }
    const courtCount = verified.reduce((n, facility) => n + facility.courts.length, 0);
    assert.equal(courtCount, 173);
    return { created: existing.length === 0 ? 50 : 0, facilities: verified.length, courts: courtCount,
      ids: verified.map(row => String(row.id)).sort() };
  }, { timeout: 60000 });
}

let stage = 'first-batch';
try {
  const first = await runBatch();
  stage = 'idempotency';
  const second = await runBatch();
  assert.equal(second.created, 0);
  assert.deepEqual(second.ids, first.ids);
  stage = 'public-read';
  // The service builds SQL fragments using the application's Prisma namespace.
  // Execute those fragments through pg to avoid mixing Prisma runtime instances.
  const publicRead = { async $queryRaw(strings, ...values) {
    const statement = Prisma.sql(strings, ...values);
    return (await pool.query(statement.text, statement.values)).rows;
  } };
  const result = await createPublicFacilityService(publicRead, null).list({ page: 1, page_size: 100 });
  assert.equal(result.total, 0);
  assert.equal(result.items.length, 0, 'PHASE14_REHEARSAL_DRAFTS_PUBLIC');
  console.log(JSON.stringify({ stage: 'phase14-dataset', status: 'PASS', facilities: first.facilities, courts: first.courts,
    idempotent: true, publicDrafts: 0, bookable: 0, unresolvedDistricts: plan.district_mapping.unresolved }));
} catch (error) {
  const code = /^(?:P\d{4}|ERR_ASSERTION)$/.test(error?.code ?? '') ? error.code : null;
  const reason = /^PHASE14_[A-Z_]+$/.test(error?.message ?? '') ? error.message : null;
  const field = /Unknown argument `(\w+)`/.exec(error?.message ?? '')?.[1] ?? null;
  const rawState = error?.meta?.code ?? error?.code ?? '';
  const sqlstate = /^[0-9A-Z]{5}$/.test(rawState) && !/^P\d{4}$/.test(rawState) ? rawState : null;
  console.log(JSON.stringify({ stage: 'phase14-dataset', status: 'FAIL', step: stage, code, sqlstate, reason, field }));
  process.exitCode = 1;
} finally {
  await db.$disconnect();
  await pool.end();
}
