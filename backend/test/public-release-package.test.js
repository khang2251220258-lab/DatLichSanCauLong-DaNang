import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CATALOG_RELATIONS, createCatalogRoleConfig, PRODUCTION_CATALOG_ROLE,
  PROVISION_APPROVAL, provisionCatalogRole, REQUIRED_MIGRATIONS,
} from '../scripts/provision-production-catalog-role.js';
import { productionTargetFingerprint } from '../scripts/audit-production-database.js';

const rootFile = relative => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
const host = 'db.bbjziuzimhvqqxzmsenq.supabase.co';
const identity = { projectRef: 'bbjziuzimhvqqxzmsenq', host, port: 5432, database: 'postgres', user: 'postgres' };
const env = {
  PRODUCTION_CATALOG_ADMIN_DATABASE_URL: `postgresql://postgres:admin-secret@${host}:5432/postgres`,
  PRODUCTION_CATALOG_TARGET_FINGERPRINT: productionTargetFingerprint(identity),
  PRODUCTION_CATALOG_CA_PATH: 'fixture-ca.pem',
  PRODUCTION_CATALOG_NEW_PASSWORD: 'fixture-password-with-24-characters',
  PRODUCTION_CATALOG_ROLE_APPROVAL: PROVISION_APPROVAL,
};
const dependencies = { readFileSync: () => 'fixture-ca', X509Certificate: class {} };
const inventory = REQUIRED_MIGRATIONS.map(name => ({ name, checksum: `checksum-${name}` }));

class MockClient {
  constructor({ rls = false, commitFails = false } = {}) {
    this.statements = [];
    this.rls = rls;
    this.commitFails = commitFails;
  }

  async query(sql) {
    const text = String(sql).trim();
    this.statements.push(text);
    if (text === 'COMMIT' && this.commitFails) throw new Error('socket lost');
    if (text.startsWith('BEGIN') || text.startsWith('SET LOCAL')
      || text.startsWith('SELECT pg_advisory_xact_lock') || text.startsWith('CREATE ROLE')
      || text.startsWith('GRANT ') || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] };
    if (text.includes('FROM pg_roles r WHERE')) return { rows: [{
      rolcanlogin: true, rolsuper: false, rolinherit: false, rolcreaterole: false,
      rolcreatedb: false, rolreplication: false, rolbypassrls: false,
      has_memberships: false, can_connect: true, can_use_public: true,
      can_create_public: false, sensitive_usage: false, can_select_required: true,
      can_write_required: false, can_select_unapproved: false,
    }] };
    if (text.includes('current_database()')) return { rows: [{
      database_name: 'postgres', database_user: 'postgres', schema_name: 'public',
      timezone: 'UTC', server_port: 5432,
    }] };
    if (text.includes('FROM pg_class c')) return { rows: CATALOG_RELATIONS.map(table_name => ({
      table_name, rls_enabled: this.rls, rls_forced: false,
    })) };
    if (text.includes('FROM public._prisma_migrations')) return { rows: inventory.map(row => ({
      migration_name: row.name, checksum: row.checksum, finished_at: new Date(), rolled_back_at: null,
    })) };
    if (text.startsWith('SELECT EXISTS (SELECT 1 FROM pg_roles')) return { rows: [{ exists: false }] };
    throw new Error(`Unexpected query: ${text}`);
  }
}

test('Fly package pins Sydney, HTTPS, health readiness and contains no migration hook', () => {
  const dockerfile = rootFile('Dockerfile');
  const dockerignore = rootFile('.dockerignore');
  const databaseConfig = rootFile('backend/src/config/database.js');
  const rehearsalSafety = rootFile('backend/scripts/booking-v3-rehearsal-safety.js');
  const demoSafety = rootFile('backend/scripts/booking-v3-demo-safety.js');
  const fly = rootFile('fly.toml');
  assert.match(dockerfile, /node:24\.14\.1-bookworm-slim/u);
  assert.match(dockerfile, /npm ci --include=dev/u);
  assert.match(dockerfile, /npx prisma generate --schema=prisma\/schema\.prisma/u);
  assert.match(dockerfile, /booking-v3-rehearsal-safety\.js/u);
  assert.match(dockerfile, /booking-v3-demo-safety\.js/u);
  const ignoreLines = dockerignore.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  assert.equal(ignoreLines.includes('backend/scripts/*'), true);
  assert.equal(ignoreLines.includes('backend/scripts'), false);
  assert.deepEqual(
    ignoreLines.filter(line => line.startsWith('!backend/scripts/')),
    [
      '!backend/scripts/booking-v3-rehearsal-safety.js',
      '!backend/scripts/booking-v3-demo-safety.js',
    ],
  );
  assert.equal(ignoreLines.some(line => /^!backend\/scripts\/(?:\*|\*\*)/u.test(line)), false);
  assert.match(databaseConfig, /\.\.\/\.\.\/scripts\/booking-v3-rehearsal-safety\.js/u);
  assert.match(databaseConfig, /\.\.\/\.\.\/scripts\/booking-v3-demo-safety\.js/u);
  assert.equal(rehearsalSafety.length > 0, true);
  assert.equal(demoSafety.length > 0, true);
  assert.match(dockerfile, /USER node/u);
  assert.doesNotMatch(dockerfile, /migrate|seed|db push/iu);
  assert.match(fly, /primary_region = "syd"/u);
  assert.match(fly, /force_https = true/u);
  assert.match(fly, /path = "\/api\/v1\/ready"/u);
  assert.match(fly, /PUBLIC_VERIFIED_FACILITY_IDS = ""/u);
  assert.doesNotMatch(fly, /release_command|DATABASE_URL|migrate|seed/iu);
});

test('Cloudflare Pages package has SPA fallback and documented API-only variables', () => {
  assert.equal(rootFile('frontend/public/_redirects').trim(), '/* /index.html 200');
  const docs = rootFile('docs/PUBLIC_ONLY_RELEASE.md');
  assert.match(docs, /Root directory: `frontend`/u);
  assert.match(docs, /VITE_PUBLIC_CATALOG_MODE=api-only/u);
  assert.match(docs, /PUBLIC_VERIFIED_FACILITY_IDS=` \(empty/u);
});

test('Owner BankAccount UI is documented as removed while historical compatibility remains', () => {
  const uiSpec = rootFile('docs/UI_UX_SPEC.md');
  const references = rootFile('docs/ui-reference/README.md');
  const routes = rootFile('frontend/src/routes/AppRoutes.jsx');
  const legacyBank = rootFile('backend/src/modules/bookings/legacy-bank.js');
  assert.match(uiSpec, /owner-bank-account-desktop\.png` từng là reference/u);
  assert.match(uiSpec, /HISTORICAL\/SUPERSEDED/u);
  assert.match(references, /owner-bank-account-desktop\.png[^\r\n]+REMOVED\/SUPERSEDED/u);
  assert.match(references, /Điện thoại & Zalo/u);
  assert.doesNotMatch(routes, /OwnerBankAccount|\/bank-account/u);
  assert.match(routes, /OwnerFacilityContact|\/contact/u);
  assert.match(legacyBank, /persisted V1\/V2 and V3 VietQR booking snapshots/u);
});

test('catalog role config pins direct production target and exact approval', () => {
  assert.deepEqual(createCatalogRoleConfig(env, dependencies).identity, identity);
  assert.throws(() => createCatalogRoleConfig({ ...env, PRODUCTION_CATALOG_ROLE_APPROVAL: 'wrong' }, dependencies), /APPROVAL_INVALID/u);
  assert.throws(() => createCatalogRoleConfig({
    ...env, PRODUCTION_CATALOG_ADMIN_DATABASE_URL: 'postgresql://postgres:secret@pooler.example.test:5432/postgres',
  }, dependencies), /TARGET_REJECTED/u);
});

test('catalog reader gets exact read-only grants under SERIALIZABLE and advisory lock', async () => {
  const client = new MockClient();
  const result = await provisionCatalogRole(client, createCatalogRoleConfig(env, dependencies), inventory);
  assert.equal(result.status, 'PROVISIONED_VERIFIED');
  assert.equal(result.role, PRODUCTION_CATALOG_ROLE);
  assert.deepEqual(result.granted_relations, CATALOG_RELATIONS);
  assert.match(client.statements[0], /SERIALIZABLE/u);
  assert.equal(client.statements.some(sql => sql.startsWith('SELECT pg_advisory_xact_lock')), true);
  assert.equal(client.statements.filter(sql => sql.startsWith('GRANT SELECT')).length, CATALOG_RELATIONS.length);
  assert.equal(client.statements.some(sql => /GRANT (INSERT|UPDATE|DELETE|CREATE|TRUNCATE)/u.test(sql)), false);
  assert.equal(client.statements.at(-1), 'COMMIT');
});

test('RLS incompatibility blocks and rolls back without creating a role', async () => {
  const client = new MockClient({ rls: true });
  await assert.rejects(
    provisionCatalogRole(client, createCatalogRoleConfig(env, dependencies), inventory),
    /RLS_UNSUPPORTED/u,
  );
  assert.equal(client.statements.at(-1), 'ROLLBACK');
  assert.equal(client.statements.some(sql => sql.startsWith('CREATE ROLE')), false);
});

test('commit ambiguity is fail-closed and never retried', async () => {
  const client = new MockClient({ commitFails: true });
  await assert.rejects(
    provisionCatalogRole(client, createCatalogRoleConfig(env, dependencies), inventory),
    error => error.code === 'PRODUCTION_CATALOG_ROLE_COMMIT_UNKNOWN' && error.rollbackVerified === false,
  );
  assert.equal(client.statements.filter(sql => sql.startsWith('CREATE ROLE')).length, 1);
  assert.equal(client.statements.includes('ROLLBACK'), false);
});

test('PowerShell tools are Windows PowerShell 5.1 compatible and clean secrets', () => {
  const wrapper = rootFile('backend/scripts/run-production-catalog-role-provisioning.ps1');
  const smoke = rootFile('scripts/test-public-only-release.ps1');
  assert.match(wrapper, /ValidateSet\('CREATE_EXACT_PRODUCTION_CATALOG_READER'\)/u);
  assert.equal((wrapper.match(/Read-Host[^\r\n]+-AsSecureString/gu) || []).length, 3);
  assert.match(wrapper, /finally\s*\{/u);
  assert.match(wrapper, /ZeroFreeBSTR/u);
  assert.equal((wrapper.match(/\.Dispose\(\)/gu) || []).length, 3);
  assert.match(smoke, /Invoke-WebRequest/u);
  assert.match(smoke, /UseBasicParsing/u);
  assert.doesNotMatch(smoke, /SkipHttpErrorCheck/u);
  assert.match(smoke, /MUTATION ROUTES: NOT MOUNTED/u);
});
