import { createHash, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { validateRealFacilityBundle } from './real-facility-import-validator.js';

export const DRY_RUN_MODE = 'DRY_RUN_NO_DATABASE_WRITES';
export const APPLY_CONFIRMATION = 'APPLY_REAL_FACILITIES';
export const IMPORT_LOCK_ID = 2026102601;
const EXPECTED_MIGRATIONS = ['20260922000000_init', '20261015000000_booking_v2_foundation', '20261017000000_recurring_booking_foundation'];

const safeError = code => Object.assign(new Error(code), { code });
const normalize = value => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('vi');
const timeValue = value => new Date(`1970-01-01T${value}:00.000Z`);

export function parseImportArgs(argv = []) {
  const result = { dryRun: true };
  const valued = new Set(['--input', '--manifest', '--inventory', '--result-manifest', '--confirm']);
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (valued.has(arg)) {
      if (!argv[index + 1] || argv[index + 1].startsWith('--')) throw safeError('IMPORT_ARGUMENT_INVALID');
      const key = ({ '--input': 'input', '--manifest': 'manifest', '--inventory': 'inventory', '--result-manifest': 'resultManifest', '--confirm': 'confirm' })[arg];
      if (result[key] !== undefined) throw safeError('IMPORT_ARGUMENT_DUPLICATED');
      result[key] = argv[++index];
    } else if (arg === '--dry-run') result.dryRun = true;
    else if (arg === '--apply') { result.apply = true; result.dryRun = false; }
    else throw safeError('IMPORT_ARGUMENT_UNKNOWN');
  }
  if (!result.input || !result.manifest) throw safeError('IMPORT_INPUT_AND_MANIFEST_REQUIRED');
  return result;
}

export function bundleHash(raw) {
  return createHash('sha256').update(raw).digest('hex');
}

function expectedRecords(bundle) {
  return bundle.facilities.map(record => ({
    source_key: record.source_key,
    action: 'CREATE_NEW_DRAFT',
    existing_facility_id: null,
    courts: record.courts.length,
    price_rules: record.price_rules.length,
    images: record.images.length,
  }));
}

function expectedTotals(records) {
  return {
    facilities: records.length,
    courts: records.reduce((sum, record) => sum + record.courts, 0),
    price_rules: records.reduce((sum, record) => sum + record.price_rules, 0),
    images: records.reduce((sum, record) => sum + record.images, 0),
    bank_accounts: 0,
  };
}

export function validatePlannedManifest(bundle, manifest) {
  const errors = [], records = expectedRecords(bundle), totals = expectedTotals(records);
  if (!manifest || typeof manifest !== 'object' || manifest.apply_authorized !== false || manifest.preserve_existing_facilities !== true) errors.push({ code: 'MANIFEST_SAFETY_FLAGS_INVALID' });
  if (String(manifest?.target_owner_user_id ?? '') !== String(bundle.facilities[0]?.existing_owner_user_id ?? '')) errors.push({ code: 'MANIFEST_OWNER_MISMATCH' });
  if (JSON.stringify(manifest?.records) !== JSON.stringify(records)) errors.push({ code: 'MANIFEST_RECORDS_MISMATCH' });
  if (JSON.stringify(manifest?.totals) !== JSON.stringify(totals)) errors.push({ code: 'MANIFEST_TOTALS_MISMATCH' });
  return { valid: errors.length === 0, errors, records, totals };
}

export function buildDryRunReport({ bundle, rawBundle, manifest, inventory = [], inventoryProvided = inventory.length > 0 }) {
  const validation = validateRealFacilityBundle(bundle, inventory);
  const manifestCheck = validatePlannedManifest(bundle, manifest);
  const errors = [...validation.errors, ...manifestCheck.errors];
  if (inventoryProvided && manifest.inventory_count !== inventory.length) errors.push({ code: 'MANIFEST_INVENTORY_COUNT_MISMATCH' });
  if (validation.plan.some(row => row.action !== 'CREATE_NEW_DRAFT')) errors.push({ code: 'IMPORT_PLAN_NOT_CREATE_ONLY' });
  if (bundle.facilities.some(record => record.mode !== 'DEMO_CATALOG')) errors.push({ code: 'IMPORT_MODE_NOT_DEMO_CATALOG' });
  if (bundle.facilities.some(record => record.images.length || record.amenity_names.length)) errors.push({ code: 'UNSUPPORTED_CHILD_DATA_PRESENT' });
  const ownerIds = new Set(bundle.facilities.map(record => String(record.existing_owner_user_id)));
  if (ownerIds.size !== 1) errors.push({ code: 'MULTIPLE_IMPORT_OWNERS' });
  return {
    mode: DRY_RUN_MODE,
    status: 'NOT_APPLIED',
    valid: errors.length === 0,
    bundle_sha256: bundleHash(rawBundle),
    target_owner_user_id: [...ownerIds][0] ?? null,
    inventory_count: inventory.length,
    inventory_verified: inventoryProvided,
    totals: manifestCheck.totals,
    records: manifestCheck.records,
    errors,
    warnings: validation.warnings,
    database_connected: false,
    database_writes: 'NONE',
    rollback_policy: manifest.rollback_policy,
  };
}

export function assertApplyAuthorization(args, env = {}) {
  if (!args.apply || args.dryRun || args.confirm !== APPLY_CONFIRMATION) throw safeError('IMPORT_APPLY_EXPLICIT_CONFIRMATION_REQUIRED');
  if (env.REAL_FACILITY_IMPORT_ALLOW_APPLY !== APPLY_CONFIRMATION) throw safeError('IMPORT_APPLY_ENVIRONMENT_APPROVAL_REQUIRED');
  for (const key of ['REAL_FACILITY_IMPORT_DATABASE_URL', 'REAL_FACILITY_IMPORT_CA_PATH', 'REAL_FACILITY_IMPORT_EXPECTED_HOST', 'REAL_FACILITY_IMPORT_EXPECTED_PROJECT_REF', 'REAL_FACILITY_IMPORT_EXPECTED_DATABASE', 'REAL_FACILITY_IMPORT_EXPECTED_OWNER_ID']) if (!env[key]) throw safeError('IMPORT_TARGET_CONFIGURATION_INCOMPLETE');
}

export function getImportTargetConfig(env = {}) {
  let url;
  try { url = new URL(env.REAL_FACILITY_IMPORT_DATABASE_URL); } catch { throw safeError('IMPORT_TARGET_URL_INVALID'); }
  const host = url.hostname.replace(/^\[|\]$/g, ''), database = decodeURIComponent(url.pathname.slice(1)), user = decodeURIComponent(url.username), expectedRef = env.REAL_FACILITY_IMPORT_EXPECTED_PROJECT_REF;
  const refMatches = host === `db.${expectedRef}.supabase.co` || user.endsWith(`.${expectedRef}`);
  if (host !== env.REAL_FACILITY_IMPORT_EXPECTED_HOST || database !== env.REAL_FACILITY_IMPORT_EXPECTED_DATABASE || !refMatches) throw safeError('IMPORT_TARGET_IDENTITY_MISMATCH');
  return { host, port: Number(url.port || 5432), database, user, password: decodeURIComponent(url.password), projectRef: expectedRef, ownerId: env.REAL_FACILITY_IMPORT_EXPECTED_OWNER_ID, caPath: env.REAL_FACILITY_IMPORT_CA_PATH };
}

export async function createImportDatabase(env = {}) {
  const config = getImportTargetConfig(env);
  const ca = await readFile(config.caPath, 'utf8');
  try { new X509Certificate(ca); } catch { throw safeError('IMPORT_TARGET_CA_INVALID'); }
  const [{ PrismaClient }, { PrismaPg }] = await Promise.all([import('@prisma/client'), import('@prisma/adapter-pg')]);
  const adapter = new PrismaPg({ host: config.host, port: config.port, user: config.user, password: config.password, database: config.database, ssl: { ca, rejectUnauthorized: true, servername: config.host }, max: 2, connectionTimeoutMillis: 12000, options:'-c timezone=UTC' });
  return { db: new PrismaClient({ adapter, log: [] }), config: { ...config, password: undefined } };
}

async function verifyLiveTarget(tx, config) {
  const [identity] = await tx.$queryRawUnsafe('SELECT current_database() AS database, current_schema() AS schema, current_user AS user');
  if (!identity || identity.database !== config.database || identity.schema !== 'public') throw safeError('IMPORT_LIVE_TARGET_IDENTITY_MISMATCH');
  const migrations = await tx.$queryRawUnsafe("SELECT migration_name FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name");
  if (JSON.stringify(migrations.map(row => row.migration_name)) !== JSON.stringify(EXPECTED_MIGRATIONS)) throw safeError('IMPORT_MIGRATION_SET_MISMATCH');
}

export async function applyRealFacilityBundle({ db, config, bundle, rawBundle, manifest }) {
  if (String(config.ownerId) !== String(manifest.target_owner_user_id)) throw safeError('IMPORT_OWNER_TARGET_MISMATCH');
  const initial = buildDryRunReport({ bundle, rawBundle, manifest, inventory: [] });
  if (!initial.valid) throw safeError('IMPORT_PREFLIGHT_FAILED');
  const result = await db.$transaction(async tx => {
    await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(${IMPORT_LOCK_ID})`);
    await verifyLiveTarget(tx, config);
    await tx.$queryRawUnsafe('SELECT id FROM users WHERE id = $1::bigint FOR UPDATE', String(config.ownerId));
    const owner = await tx.user.findUnique({ where: { id: BigInt(config.ownerId) }, include: { ownerProfile: true } });
    if (!owner || owner.role !== 'CUSTOMER' || owner.status !== 'ACTIVE' || !owner.ownerProfile) throw safeError('IMPORT_OWNER_NOT_ELIGIBLE');
    const inventory = await tx.facility.findMany({ select: { id: true, name: true, address: true } });
    const checked = buildDryRunReport({ bundle, rawBundle, manifest, inventory: inventory.map(row => ({ ...row, id: String(row.id) })) });
    if (!checked.valid) throw safeError('IMPORT_CONCURRENT_PRECHECK_FAILED');
    const [clock] = await tx.$queryRawUnsafe('SELECT clock_timestamp() AS now');
    const created = [];
    for (const record of bundle.facilities) {
      const core = record.facility;
      const facility = await tx.facility.create({ data: { owner_id: BigInt(config.ownerId), name: core.name.trim().normalize('NFC'), address: core.address.trim().normalize('NFC'), district: core.district.trim().normalize('NFC'), latitude: core.latitude, longitude: core.longitude, phone: core.phone.trim(), description: core.description?.trim() || null, opening_time: timeValue(core.opening_time), closing_time: timeValue(core.closing_time), status: 'DRAFT', created_at: clock.now }, select: { id: true } });
      const courts = [];
      for (const court of record.courts) courts.push(await tx.court.create({ data: { facility_id: facility.id, name: court.name.trim().normalize('NFC'), description: court.description?.trim() || null, status: 'ACTIVE', created_at: clock.now }, select: { id: true } }));
      const rules = [];
      for (const rule of record.price_rules) rules.push(await tx.priceRule.create({ data: { facility_id: facility.id, start_time: timeValue(rule.start_time), end_time: timeValue(rule.end_time), hourly_rate: rule.hourly_rate, created_at: clock.now }, select: { id: true } }));
      created.push({ source_key: record.source_key, facility_id: String(facility.id), court_ids: courts.map(row => String(row.id)), price_rule_ids: rules.map(row => String(row.id)) });
    }
    return created;
  }, { isolationLevel: 'Serializable', maxWait: 20000, timeout: 60000 });
  return { mode: 'APPLIED', status: 'APPLIED', bundle_sha256: bundleHash(rawBundle), database_target: { host: config.host, database: config.database, project_ref: config.projectRef }, owner_id: String(config.ownerId), created: result, totals: { facilities: result.length, courts: result.reduce((sum, row) => sum + row.court_ids.length, 0), price_rules: result.reduce((sum, row) => sum + row.price_rule_ids.length, 0) }, verification: 'TRANSACTION_COMMITTED', rollback_policy: manifest.rollback_policy };
}
