import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readMigrationInventory } from './audit-production-database.js';

export const PRODUCTION_PROJECT_REF = 'bbjziuzimhvqqxzmsenq';
export const BASELINE_MIGRATIONS = Object.freeze([
  '20260922000000_init',
  '20261015000000_booking_v2_foundation',
  '20261017000000_recurring_booking_foundation',
]);
export const PENDING_MIGRATIONS = Object.freeze([
  '20261027000000_booking_v3_reconciliation',
  '20261028000000_booking_v3_vietqr_notification',
  '20261029000000_booking_v3_notification_events',
  '20261030000000_booking_v3_direct_contact',
]);
export const BOOKING_V3_MIGRATIONS = Object.freeze([...BASELINE_MIGRATIONS, ...PENDING_MIGRATIONS]);
export const DEMO_FACILITY_MIGRATION = '20261115000000_demo_facility_preview_metadata';
export const FULL_MIGRATIONS = Object.freeze([...BOOKING_V3_MIGRATIONS, DEMO_FACILITY_MIGRATION]);
export const BASELINE_APPLICATION_TABLES = Object.freeze([
  'amenities', 'auth_sessions', 'bank_accounts', 'booking_series', 'booking_slots',
  'bookings', 'cancellation_policies', 'content_pages', 'court_blocks',
  'court_slot_locks', 'courts', 'facilities', 'facility_amenities',
  'facility_images', 'favorites', 'notifications', 'owner_profiles',
  'owner_requests', 'password_reset_tokens', 'payment_proofs', 'price_rules',
  'refunds', 'review_images', 'reviews', 'users',
]);

export const PREREQUISITE_CONSTRAINTS = Object.freeze([
  'm02_bookings_status_check', 'm02_bookings_cancelled_by_check',
  'm02_notifications_event_type_check', 'm09_bookings_owner_cancel_reason_check',
  'm15_bookings_flow_version_check', 'm15_bookings_confirmation_deadline_check',
]);
export const PREREQUISITE_INDEXES = Object.freeze([
  'auth_sessions_token_hash_key', 'court_slot_locks_pkey',
  'courts_facility_id_name_key', 'owner_requests_one_pending_per_user',
  'payment_proofs_booking_id_key', 'refunds_booking_id_key',
  'users_email_normalized_key',
]);
export const FORBIDDEN_PARTIAL_OBJECTS = Object.freeze([
  'booking_reconciliation_events', 'booking_reconciliation_events_variant_guard',
  'm18_enforce_booking_event_variant', 'bookings_customer_create_request_key',
  'bookings_direct_pending_customer_idx', 'm16_bookings_flow_version_check',
  'm16_bookings_confirmation_deadline_check', 'm16_bookings_status_check',
  'm16_bookings_v3_reconciliation_check', 'm17_bank_accounts_vietqr_check',
  'm17_bookings_v3_vietqr_check', 'm18_bookings_flow_variant_check',
]);
export const FORBIDDEN_PARTIAL_COLUMNS = Object.freeze([
  'bank_accounts.bank_bin', 'bookings.bank_bin_snapshot',
  'bookings.booking_flow_variant', 'bookings.create_request_id',
  'bookings.facility_phone_snapshot', 'bookings.facility_zalo_snapshot',
  'bookings.payment_issue_reported_at', 'bookings.transfer_claimed_at',
  'bookings.transfer_reference_snapshot', 'facilities.zalo_contact',
]);

const CODES = new Set([
  'STAGING_37_CONFIG_MISSING', 'STAGING_37_TARGET_REJECTED',
  'STAGING_37_FINGERPRINT_MISMATCH', 'STAGING_37_CA_INVALID',
  'STAGING_37_TLS_FAILED', 'STAGING_37_IDENTITY_MISMATCH',
  'STAGING_37_MIGRATION_HISTORY_INVALID', 'STAGING_37_MIGRATION_CHECKSUM_MISMATCH',
  'STAGING_37_SCHEMA_DRIFT', 'STAGING_37_PREREQUISITE_MISSING',
  'STAGING_37_PARTIAL_V3_OBJECT', 'STAGING_37_DATA_INVARIANT_FAILED',
  'STAGING_37_ROLLBACK_FAILED', 'STAGING_37_BASELINE_MANIFEST_INVALID',
  'STAGING_37_BACKUP_EVIDENCE_INVALID', 'STAGING_37_RESTORE_PROVENANCE_INVALID',
  'STAGING_37_APPROVAL_REQUIRED', 'STAGING_37_FRESHNESS_EXPIRED',
  'STAGING_37_MIGRATION_ORDER_INVALID', 'STAGING_37_RESULT_UNKNOWN',
  'STAGING_37_POST_VERIFY_FAILED',
]);

export function fail(code) {
  throw Object.assign(new Error(code), { code });
}

export function safeCode(error) {
  return CODES.has(error?.code) ? error.code : 'STAGING_37_UNKNOWN_FAILED';
}

export function exactSet(actual, expected) {
  const left = [...actual].sort();
  const right = [...expected].sort();
  return left.length === right.length && new Set(left).size === left.length
    && left.every((value, index) => value === right[index]);
}

export function stagingTargetFingerprint(identity) {
  return createHash('sha256')
    .update(`${identity.projectRef}|${identity.host}|${identity.port}|${identity.database}|${identity.user}`)
    .digest('hex');
}

export function migrationInventory() {
  const inventory = readMigrationInventory();
  if (!exactSet(inventory.map(row => row.name), FULL_MIGRATIONS)) fail('STAGING_37_MIGRATION_ORDER_INVALID');
  return inventory;
}

function parseJsonFile(path, dependencies = {}) {
  try { return JSON.parse((dependencies.readFileSync || readFileSync)(resolve(path), 'utf8')); }
  catch { fail('STAGING_37_BASELINE_MANIFEST_INVALID'); }
}

export function assertBaselineManifest(manifest, expectedSha256) {
  if (!manifest || manifest.version !== 1 || manifest.kind !== 'BOOKING_V3_MIGRATION_3_BASELINE'
    || manifest.trust_status !== 'PREPARED_UNREVIEWED'
    || manifest.database_state !== 'EXACT_THREE_MIGRATIONS'
    || !exactSet(manifest.migrations || [], BASELINE_MIGRATIONS)
    || !exactSet(manifest.tables || [], BASELINE_APPLICATION_TABLES)
    || !Array.isArray(manifest.catalog) || manifest.catalog.length === 0
    || !Array.isArray(manifest.extensions)
    || !Number.isInteger(manifest.postgresql_major) || manifest.postgresql_major < 14
    || !/^[a-f0-9]{40}$/u.test(manifest.repository_commit || '')
    || !Number.isFinite(Date.parse(manifest.created_at || ''))
    || manifest.reference?.purpose !== 'EMPTY_MIGRATION_3_REFERENCE_ONLY'
    || manifest.reference?.production_project_ref === manifest.reference?.project_ref
    || manifest.reference?.staging_project_ref === manifest.reference?.project_ref
    || manifest.reference?.database === 'booking_v3_demo'
    || !/^[a-f0-9]{64}$/u.test(manifest.source_provenance?.approval_sha256 || '')
    || typeof manifest.source_provenance?.worktree_dirty !== 'boolean'
    || !Array.isArray(manifest.source_provenance?.dirty_paths)
    || !manifest.source_provenance?.source_sha256
    || !/^[a-f0-9]{64}$/u.test(manifest.catalog_sha256 || '')
    || !/^[a-f0-9]{64}$/u.test(expectedSha256 || '')) fail('STAGING_37_BASELINE_MANIFEST_INVALID');
  const inventory=new Map(migrationInventory().slice(0,3).map(row=>[row.name,row.checksum]));
  if(!exactSet(Object.keys(manifest.migration_checksums||{}),BASELINE_MIGRATIONS)
    || Object.entries(manifest.migration_checksums).some(([name,checksum])=>inventory.get(name)!==checksum)){
    fail('STAGING_37_BASELINE_MANIFEST_INVALID');
  }
  const catalogHash=createHash('sha256').update(JSON.stringify(manifest.catalog)).digest('hex');
  if(catalogHash!==manifest.catalog_sha256)fail('STAGING_37_BASELINE_MANIFEST_INVALID');
  const contentHash = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  if (contentHash !== expectedSha256) fail('STAGING_37_BASELINE_MANIFEST_INVALID');
  return Object.freeze({ manifest, contentHash });
}

export function assertBaselineApproval(approval,{manifestSha256,manifest}={}){
  if(!approval||approval.version!==1||approval.kind!=='BOOKING_V3_MIGRATION_3_BASELINE_APPROVAL'
    || approval.status!=='APPROVED'||approval.manifest_sha256!==manifestSha256
    || approval.catalog_sha256!==manifest?.catalog_sha256
    || approval.repository_commit!==manifest?.repository_commit
    || approval.source_provenance_sha256!==manifest?.source_provenance?.approval_sha256
    || approval.declaration!=='I_REVIEWED_AND_APPROVE_THIS_MIGRATION_3_BASELINE'
    || !Number.isFinite(Date.parse(approval.reviewed_at||'')))fail('STAGING_37_BASELINE_MANIFEST_INVALID');
  return true;
}

export function createStaging37Config(env = process.env, dependencies = {}) {
  const names = [
    'STAGING_37_DATABASE_URL', 'STAGING_37_PROJECT_REF', 'STAGING_37_EXPECTED_HOST',
    'STAGING_37_EXPECTED_DATABASE', 'STAGING_37_EXPECTED_USER',
    'STAGING_37_TARGET_FINGERPRINT', 'STAGING_37_CA_PATH',
    'STAGING_37_BASELINE_MANIFEST_PATH', 'STAGING_37_BASELINE_MANIFEST_SHA256',
    'STAGING_37_BASELINE_APPROVAL_PATH', 'STAGING_37_REPOSITORY_COMMIT',
  ];
  if (names.some(name => !String(env[name] || '').trim())) fail('STAGING_37_CONFIG_MISSING');
  let url;
  try { url = new URL(env.STAGING_37_DATABASE_URL); } catch { fail('STAGING_37_TARGET_REJECTED'); }
  const identity = Object.freeze({
    projectRef: env.STAGING_37_PROJECT_REF,
    host: url.hostname.toLowerCase(), port: Number(url.port || 5432),
    database: decodeURIComponent(url.pathname.slice(1)), user: decodeURIComponent(url.username),
  });
  const expectedHost = env.STAGING_37_EXPECTED_HOST.toLowerCase();
  if (!/^[a-z0-9]{20}$/u.test(identity.projectRef)
    || identity.projectRef === PRODUCTION_PROJECT_REF
    || identity.host !== expectedHost || identity.host !== `db.${identity.projectRef}.supabase.co`
    || identity.port !== 5432 || identity.database !== env.STAGING_37_EXPECTED_DATABASE
    || identity.database.toLowerCase() === 'booking_v3_demo'
    || identity.user !== env.STAGING_37_EXPECTED_USER
    || identity.user === 'production_auditor' || !url.password
    || !['postgres:', 'postgresql:'].includes(url.protocol)) fail('STAGING_37_TARGET_REJECTED');
  if (stagingTargetFingerprint(identity) !== env.STAGING_37_TARGET_FINGERPRINT) fail('STAGING_37_FINGERPRINT_MISMATCH');
  let ca;
  try {
    ca = (dependencies.readFileSync || readFileSync)(resolve(env.STAGING_37_CA_PATH), 'utf8');
    new (dependencies.X509Certificate || X509Certificate)(ca);
  } catch { fail('STAGING_37_CA_INVALID'); }
  const manifest = parseJsonFile(env.STAGING_37_BASELINE_MANIFEST_PATH, dependencies);
  const baseline = assertBaselineManifest(manifest, env.STAGING_37_BASELINE_MANIFEST_SHA256);
  if(manifest.repository_commit!==env.STAGING_37_REPOSITORY_COMMIT
    ||manifest.reference.project_ref===identity.projectRef)fail('STAGING_37_BASELINE_MANIFEST_INVALID');
  const approval=parseJsonFile(env.STAGING_37_BASELINE_APPROVAL_PATH,dependencies);
  assertBaselineApproval(approval,{manifestSha256:baseline.contentHash,manifest});
  return Object.freeze({
    identity, baseline,
    client: Object.freeze({ ...identity, password: decodeURIComponent(url.password),
      ssl: Object.freeze({ ca, rejectUnauthorized: true, servername: identity.host }),
      connectionTimeoutMillis: 12000, query_timeout: 20000,
      application_name: 'booking-staging-3-to-7' }),
  });
}

export function verifyClientTls(client, host) {
  const stream = client?.connection?.stream;
  if (stream?.encrypted !== true || stream?.authorized !== true || stream?.servername !== host
    || !String(stream?.getProtocol?.() || '').startsWith('TLSv')) fail('STAGING_37_TLS_FAILED');
  return true;
}

export function assertMigrationRows(rows, expectedNames) {
  const inventory = new Map(migrationInventory().map(row => [row.name, row.checksum]));
  if (rows.length !== expectedNames.length
    || rows.some((row, index) => row.migration_name !== expectedNames[index] || !row.finished_at || row.rolled_back_at)) {
    fail('STAGING_37_MIGRATION_HISTORY_INVALID');
  }
  if (rows.some(row => row.checksum !== inventory.get(row.migration_name))) fail('STAGING_37_MIGRATION_CHECKSUM_MISMATCH');
}

export function assertBackupEvidence(evidence, { stagingProjectRef, now = Date.now() } = {}) {
  const allowed=new Set(['version','status','production_project_ref','staging_project_ref','encrypted',
    'pg_restore_list_verified','restore_verified','identity_isolated','includes_schema','includes_data',
    'includes_migrations','includes_functions_triggers_sequences_constraints','backup_sha256',
    'restore_source_backup_sha256','verified_at']);
  if(!evidence||Object.keys(evidence).some(key=>!allowed.has(key)
    ||/(password|secret|token|url|booking|customer|email|phone|zalo|cookie)/iu.test(key)))fail('STAGING_37_BACKUP_EVIDENCE_INVALID');
  if (!evidence || evidence.version !== 1 || evidence.status !== 'PASS'
    || evidence.production_project_ref !== PRODUCTION_PROJECT_REF
    || evidence.staging_project_ref !== stagingProjectRef
    || evidence.staging_project_ref === PRODUCTION_PROJECT_REF
    || evidence.encrypted !== true || evidence.pg_restore_list_verified !== true
    || evidence.restore_verified !== true || evidence.identity_isolated !== true
    || evidence.includes_schema !== true || evidence.includes_data !== true
    || evidence.includes_migrations !== true || evidence.includes_functions_triggers_sequences_constraints !== true
    || !/^[a-f0-9]{64}$/u.test(evidence.backup_sha256 || '')
    || !Number.isFinite(Date.parse(evidence.verified_at || ''))
    || Date.parse(evidence.verified_at) > now) fail('STAGING_37_BACKUP_EVIDENCE_INVALID');
  if (evidence.restore_source_backup_sha256 !== evidence.backup_sha256) fail('STAGING_37_RESTORE_PROVENANCE_INVALID');
  return true;
}

export function assertMigrationOrder(names) {
  if (!exactSet(names, PENDING_MIGRATIONS) || names.some((name, index) => name !== PENDING_MIGRATIONS[index])) {
    fail('STAGING_37_MIGRATION_ORDER_INVALID');
  }
  return true;
}

export function isFresh(verifiedAt, now = Date.now(), maxAgeMs = 300000) {
  const time = Date.parse(verifiedAt || '');
  if (!Number.isFinite(time) || time > now || now - time > maxAgeMs) fail('STAGING_37_FRESHNESS_EXPIRED');
  return true;
}
