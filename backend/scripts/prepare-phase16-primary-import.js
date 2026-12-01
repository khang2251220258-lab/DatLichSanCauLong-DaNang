import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { phase14M2Proposal, phase14ReleaseInventory } from './phase14-release-review.js';
import { validateDemoFacilityCsv } from './demo-facility-csv-import.js';
import { validateCore } from '../src/modules/facilities/validation.js';
import { approvedCoverRows } from './phase16-primary-images.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const migrationName = '20261128000013_primary_graduation_dataset';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const csvPin = '2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08';
const read = relative => readFileSync(new URL(relative, import.meta.url));
const disclosure = 'Dữ liệu mô phỏng phục vụ đồ án. Đặt lịch chỉ dùng trong phạm vi đồ án, không giữ sân của cơ sở ngoài thực tế.';
const successorPath = 'docs/plans/phase16-primary-dataset.candidate.sql';
export const primaryOwnerIds = Object.freeze(['298', '299', '639']);

function migrationArtifacts() {
  const history = phase14ReleaseInventory(root);
  if (history.length !== 13) throw new Error('PHASE16_PRIMARY_LEDGER_INVENTORY_REJECTED');
  const historyBytes = history.map(({ name, path, sha256 }) => ({ name, bytes: readFileSync(join(root, path)), sha256 }));
  const successor = readFileSync(join(root, successorPath));
  if (hash(successor) !== '7864de201ae30e42accbf578e4c820f84ceac760b5b4f1f32da9404fe9a7a279')
    throw new Error('PHASE16_PRIMARY_M14_PIN_MISMATCH');
  const artifacts = [...historyBytes, { name:migrationName, bytes:successor, sha256:hash(successor) }];
  if (artifacts.some(item => hash(item.bytes) !== item.sha256)) throw new Error('PHASE16_PRIMARY_MIGRATION_DRIFT');
  return artifacts;
}

export function prepareMigrationPackage(outputPath) {
  const artifacts = migrationArtifacts();
  const migrations = artifacts.map(({ name, sha256 }) => ({
    name, sha256, expectedHostedChecksum:name === phase14M2Proposal.migration ? phase14M2Proposal.hostedSha256 : sha256,
  }));
  mkdirSync(outputPath);
  for (const { name, bytes } of artifacts) {
    const directory = join(outputPath, name);
    mkdirSync(directory);
    writeFileSync(join(directory, 'migration.sql'), bytes, { flag:'wx' });
  }
  writeFileSync(join(outputPath, 'migration_lock.toml'), readFileSync(join(root, 'backend/prisma/migrations/migration_lock.toml')), { flag:'wx' });
  return { status:'PREPARED_OFFLINE', approvedForHosted:false, migrations };
}

export function buildPrimaryImport(input, imageEvidence) {
  const csv = read('../../data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv');
  const source = validateDemoFacilityCsv(csv);
  if (hash(csv) !== csvPin || !source.csv_valid || source.row_count !== 50 || source.totals.courts !== 173)
    throw new Error('PHASE16_PRIMARY_SOURCE_REJECTED');
  const { contacts, terms, districts } = input;
  const validPhone = value => typeof value === 'string' && /^\+?[0-9]{8,15}$/.test(value);
  if (!contacts || JSON.stringify(Object.keys(contacts).sort()) !== JSON.stringify(primaryOwnerIds)
    || primaryOwnerIds.some(id => !validPhone(contacts[id]?.phone)
      || (contacts[id].zalo != null && !validPhone(contacts[id].zalo)))
    || typeof terms !== 'string' || !terms.trim() || [...terms.trim()].length > 5000 || terms.includes('\0')
    || !districts || Array.isArray(districts) || typeof districts !== 'object')
    throw new Error('PHASE16_PRIMARY_INPUT_REJECTED');
  const unresolved = [...source.district_mapping.unresolved_demo_ids].sort();
  if (JSON.stringify(Object.keys(districts).sort()) !== JSON.stringify(unresolved))
    throw new Error('PHASE16_PRIMARY_DISTRICTS_REQUIRED');
  const covers = approvedCoverRows(imageEvidence);
  const records = source.mapped_records.map(row => {
    const key = row.source_key.toUpperCase();
    const number = Number(key.slice(-3));
    const ownerId = primaryOwnerIds[number <= 17 ? 0 : number <= 34 ? 1 : 2];
    const { phone, zalo = null } = contacts[ownerId];
    const core = validateCore({ ...row.facility, phone, district: districts[key] ?? row.facility.district });
    return {
      key, owner_id: ownerId, name: core.name, address: core.address, district: core.district, phone, zalo,
      opens: core.opening_time, closes: core.closing_time, rate: row.price_rules[0].hourly_rate,
      courts: row.courts, terms: terms.trim(), disclosure, cover: covers.get(key),
    };
  });
  const ledger = migrationArtifacts().map(({ name, sha256 }) =>
    [name, name === phase14M2Proposal.migration ? phase14M2Proposal.hostedSha256 : sha256]);
  const expectedLedger = ledger.map(([name, sha256]) => `('${name}','${sha256}')`).join(',\n      ');
  // Hex-encode JSON to keep operator inputs out of SQL syntax, including dollar quotes.
  const payload = Buffer.from(JSON.stringify(records), 'utf8').toString('hex');
  return `-- PHASE16_PRIMARY_IMPORT_WITH_50_COVERS_V1
\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
DO $guard$
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres' OR session_user <> current_user
    OR inet_server_port() IS DISTINCT FROM 5432
    OR NOT EXISTS (SELECT FROM pg_stat_ssl WHERE pid = pg_backend_pid() AND ssl)
  THEN RAISE EXCEPTION 'PHASE16_PRIMARY_TARGET_REJECTED'; END IF;
  IF (SELECT count(*) FROM public._prisma_migrations) <> 14 OR EXISTS (
    SELECT FROM (VALUES ${expectedLedger}) AS e(name, checksum)
    WHERE NOT EXISTS (SELECT FROM public._prisma_migrations m
      WHERE m.migration_name=e.name AND m.checksum=e.checksum AND m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL)
  ) THEN RAISE EXCEPTION 'PHASE16_PRIMARY_LEDGER_REJECTED'; END IF;
  IF (SELECT count(*) FROM (
    SELECT u.id FROM public.users u JOIN public.owner_profiles o ON o.user_id=u.id
    WHERE u.id IN (${primaryOwnerIds.join(',')}) AND u.role='OWNER' AND u.status='ACTIVE'
    ORDER BY u.id FOR UPDATE OF u, o
  ) AS locked_owners) <> 3 THEN RAISE EXCEPTION 'PHASE16_PRIMARY_OWNER_REJECTED'; END IF;
END
$guard$;
LOCK TABLE public.facilities IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE phase16_input ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset(convert_from(decode('${payload}','hex'),'UTF8')::jsonb) AS r(
  key text, owner_id bigint, name text, address text, district text, phone text, zalo text, opens time, closes time,
  rate numeric, courts jsonb, terms text, disclosure text, cover jsonb
);
DO $import$
DECLARE facility_count integer; court_count integer; price_count integer; asset_count integer; cover_count integer;
BEGIN
  IF EXISTS (SELECT FROM public.facilities f JOIN pg_temp.phase16_input i
    ON f.external_key=i.key OR (
      lower(regexp_replace(btrim(f.name),'[[:space:]]+',' ','g'))=lower(regexp_replace(btrim(i.name),'[[:space:]]+',' ','g'))
      AND lower(regexp_replace(btrim(f.address),'[[:space:][:punct:]]+',' ','g'))=lower(regexp_replace(btrim(i.address),'[[:space:][:punct:]]+',' ','g'))
    )
  ) THEN RAISE EXCEPTION 'PHASE16_PRIMARY_EXISTING_SCOPE_REVIEW_REQUIRED'; END IF;
  INSERT INTO public.facilities (
    external_key, data_classification, booking_eligibility, demo_disclosure, owner_id, name, address,
    district, phone, zalo_contact, opening_time, closing_time, status,
    booking_terms_text, booking_terms_revision, booking_terms_updated_at, created_at, updated_at
  )
  SELECT key,'SYNTHETIC_GRADUATION_DEMO','BOOKABLE',disclosure,owner_id,name,address,
    district,phone,zalo,opens,closes,'DRAFT',terms,gen_random_uuid(),now(),now(),now()
  FROM pg_temp.phase16_input ORDER BY key;
  GET DIAGNOSTICS facility_count=ROW_COUNT;
  INSERT INTO public.courts (facility_id, name, description, status, created_at, updated_at)
  SELECT f.id,c.name,c.description,'ACTIVE',now(),now()
  FROM pg_temp.phase16_input i JOIN public.facilities f ON f.external_key=i.key
  CROSS JOIN LATERAL jsonb_to_recordset(i.courts) AS c(name text, description text);
  GET DIAGNOSTICS court_count=ROW_COUNT;
  INSERT INTO public.price_rules (facility_id,start_time,end_time,hourly_rate,created_at,updated_at)
  SELECT f.id,i.opens,i.closes,i.rate,now(),now()
  FROM pg_temp.phase16_input i JOIN public.facilities f ON f.external_key=i.key;
  GET DIAGNOSTICS price_count=ROW_COUNT;
  INSERT INTO public.image_assets (
    external_key, original_source_url, author_credit, permission_status, attribution_text, created_at, updated_at
  )
  SELECT cover->>'asset_key',cover->>'source_url',cover->>'author','USER_ATTESTED_PERMISSION',
    cover->>'attribution',now(),now()
  FROM pg_temp.phase16_input;
  GET DIAGNOSTICS asset_count=ROW_COUNT;
  INSERT INTO public.facility_images (
    facility_id, image_asset_id, image_path, sort_order, derivative_variant,
    is_illustrative, disclosure, created_at, updated_at
  )
  SELECT f.id,a.id,i.cover->>'public_id',0,'COVER',true,'Ảnh minh họa · Không phải ảnh chụp cơ sở',now(),now()
  FROM pg_temp.phase16_input i JOIN public.facilities f ON f.external_key=i.key
  JOIN public.image_assets a ON a.external_key=i.cover->>'asset_key';
  GET DIAGNOSTICS cover_count=ROW_COUNT;
  IF facility_count<>50 OR court_count<>173 OR price_count<>50 OR asset_count<>50 OR cover_count<>50
  THEN RAISE EXCEPTION 'PHASE16_PRIMARY_COUNT_REJECTED'; END IF;
END
$import$;
COMMIT;
`;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [inputPath, outputPath, imageEvidencePath, imageEvidenceHash] = process.argv.slice(2);
    if (!inputPath || !outputPath) throw new Error('PHASE16_PRIMARY_INPUT_AND_OUTPUT_REQUIRED');
    if (inputPath === '--migration-package') {
      if (process.argv.length !== 4) throw new Error('PHASE16_PRIMARY_MIGRATION_ARGUMENTS_INVALID');
      console.log(JSON.stringify(prepareMigrationPackage(outputPath)));
    } else {
      if (process.argv.length !== 6) throw new Error('PHASE16_PRIMARY_IMAGE_EVIDENCE_REQUIRED');
      const evidenceBytes = readFileSync(imageEvidencePath);
      if (hash(evidenceBytes) !== imageEvidenceHash) throw new Error('PHASE16_PRIMARY_IMAGE_EVIDENCE_HASH_MISMATCH');
      const sql = buildPrimaryImport(JSON.parse(readFileSync(inputPath === '-' ? 0 : inputPath, 'utf8').replace(/^\uFEFF/, '')),
        JSON.parse(evidenceBytes));
      writeFileSync(outputPath, sql, { flag: 'wx' });
      console.log(JSON.stringify({ status:'PREPARED_OFFLINE', sha256:hash(sql), facilities:50, courts:173, priceRules:50, covers:50 }));
    }
  } catch (error) {
    console.error(/^PHASE16_[A-Z0-9_]+$/.test(error?.message ?? '') ? error.message : 'PHASE16_PRIMARY_PLAN_BLOCKED');
    process.exitCode = 1;
  }
}
