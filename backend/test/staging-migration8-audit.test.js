import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  STAGING_M8_AUDITOR, STAGING_M8_DATABASE, STAGING_M8_HOST, STAGING_M8_PROJECT_REF,
  classifyStagingM8ConnectionFailure, classifyStagingMigrations, createStagingM8Config,
  inspectStagingMigration8, runStagingMigration8Audit, stagingM8Fingerprint,
  verifyStagingM8Tls,
} from '../scripts/audit-staging-migration8.js';
import { PINNED_MIGRATION_INVENTORY, productionApplicationTables } from '../scripts/audit-production-database.js';
import { BASELINE_APPLICATION_TABLES } from '../scripts/staging-3-to-7-safety.js';

const identity = {
  projectRef: STAGING_M8_PROJECT_REF, host: STAGING_M8_HOST, port: 5432,
  database: STAGING_M8_DATABASE, user: STAGING_M8_AUDITOR,
};
const env = {
  STAGING_M8_AUDIT_DATABASE_URL: `postgresql://${STAGING_M8_AUDITOR}:secret@${STAGING_M8_HOST}:5432/${STAGING_M8_DATABASE}`,
  STAGING_M8_PROJECT_REF, STAGING_M8_EXPECTED_HOST: STAGING_M8_HOST,
  STAGING_M8_EXPECTED_DATABASE: STAGING_M8_DATABASE,
  STAGING_M8_EXPECTED_USER: STAGING_M8_AUDITOR,
  STAGING_M8_TARGET_FINGERPRINT: stagingM8Fingerprint(identity),
  STAGING_M8_CA_PATH: 'staging-ca.pem',
};
const dependencies = { readFileSync: () => 'CERT', X509Certificate: class {} };
const config = createStagingM8Config(env, dependencies);

function migrations(count, overrides = {}) {
  return PINNED_MIGRATION_INVENTORY.slice(0, count).map((row, index) => ({
    migration_name: row.name, checksum: row.checksum,
    finished_at: new Date('2026-11-16T00:00:00Z'), rolled_back_at: null,
    ...(overrides[index] || {}),
  }));
}

const m8Columns = [
  {table_name:'facilities',column_name:'external_key',is_nullable:'YES',column_default:null,data_type:'character varying',udt_name:'varchar'},
  {table_name:'facilities',column_name:'data_classification',is_nullable:'YES',column_default:null,data_type:'character varying',udt_name:'varchar'},
  {table_name:'facilities',column_name:'booking_eligibility',is_nullable:'NO',column_default:"'BOOKABLE'::character varying",data_type:'character varying',udt_name:'varchar'},
  {table_name:'facilities',column_name:'demo_disclosure',is_nullable:'YES',column_default:null,data_type:'text',udt_name:'text'},
  {table_name:'facility_images',column_name:'image_asset_id',is_nullable:'YES',column_default:null,data_type:'bigint',udt_name:'int8'},
  {table_name:'facility_images',column_name:'derivative_variant',is_nullable:'YES',column_default:null,data_type:'character varying',udt_name:'varchar'},
  {table_name:'facility_images',column_name:'derivative_metadata',is_nullable:'YES',column_default:null,data_type:'jsonb',udt_name:'jsonb'},
  {table_name:'facility_images',column_name:'is_illustrative',is_nullable:'NO',column_default:'false',data_type:'boolean',udt_name:'bool'},
  {table_name:'facility_images',column_name:'disclosure',is_nullable:'YES',column_default:null,data_type:'text',udt_name:'text'},
];
const constraintNames = [
  'facilities_booking_eligibility_check','facilities_demo_metadata_check',
  'image_assets_permission_status_check','facility_images_image_asset_id_fkey',
  'facility_images_derivative_variant_check','facility_images_illustrative_metadata_check',
];
const indexNames = [
  'facilities_external_key_key','image_assets_pkey','image_assets_external_key_key',
  'facility_images_image_asset_id_idx',
];

class MockClient {
  constructor({ count = 7, migrationRows, partial = false, extraTable = false,
    identityRow, tls = true, writable = false } = {}) {
    this.calls = []; this.count = count; this.migrationRows = migrationRows;
    this.partial = partial; this.extraTable = extraTable; this.identityRow = identityRow;
    this.tls = tls; this.writable = writable;
  }
  async query(sql) {
    const text = String(sql).trim(); this.calls.push(text);
    if (text.startsWith('BEGIN') || text.startsWith('SET LOCAL') || text === 'ROLLBACK') return { rows: [] };
    if (text.includes('current_database()')) return { rows: [this.identityRow || {
      database_name: STAGING_M8_DATABASE, database_user: STAGING_M8_AUDITOR,
      schema_name: 'public', read_only: 'on', timezone: 'UTC',
      server_version: '17.6', server_port: 5432,
    }] };
    if (text.includes('pg_stat_ssl')) return { rows: [{ ssl: this.tls, version: this.tls ? 'TLSv1.3' : null, cipher: 'fixture' }] };
    if (text.includes('FROM public._prisma_migrations')) return { rows: this.migrationRows || migrations(this.count) };
    const state = classifyStagingMigrations(this.migrationRows || migrations(this.count));
    const expectedTables = state === 'LEGACY_3_OF_8' ? BASELINE_APPLICATION_TABLES
      : state === 'BOOKING_V3_7_OF_8' ? productionApplicationTables.filter(name => name !== 'image_assets')
        : productionApplicationTables;
    if (text.includes('information_schema.tables')) return { rows: ['_prisma_migrations', ...expectedTables,
      ...(this.extraTable ? ['unexpected_table'] : [])].map(table_name => ({ table_name })) };
    if (text.includes('information_schema.columns')) return { rows: this.count === 8 ? m8Columns : this.partial ? [m8Columns[0]] : [] };
    if (text.includes('FROM pg_constraint')) return { rows: this.count === 8 ? constraintNames.map(name => ({
      name, constraint_type: name.endsWith('_fkey') ? 'f' : 'c',
      definition: name.endsWith('_fkey') ? 'FOREIGN KEY (image_asset_id) REFERENCES image_assets(id)' : 'CHECK (true)',
    })) : this.partial ? [{name:constraintNames[0],constraint_type:'c',definition:'CHECK (true)'}] : [] };
    if (text.includes('FROM pg_class c JOIN pg_index')) return { rows: this.count === 8 ? indexNames.map(name => ({
      name, is_unique: name.endsWith('external_key_key') || name === 'image_assets_pkey', is_valid: true,
    })) : this.partial ? [{name:indexNames[0],is_unique:true,is_valid:true}] : [] };
    if (text.includes('bool_and(has_table_privilege')) return { rows: [{
      can_select_all: true, has_write: this.writable, can_create: false,
    }] };
    if (text.includes('FROM pg_roles')) return { rows: [{
      rolsuper:false,rolinherit:false,rolcreaterole:false,rolcreatedb:false,
      rolreplication:false,rolbypassrls:false,has_memberships:false,
    }] };
    if (text.startsWith('SELECT (SELECT count')) return { rows: [Object.fromEntries(expectedTables.map(name => [name, '0']))] };
    throw new Error(`Unexpected SQL: ${text}`);
  }
}

test('config requires dedicated staging variables and never falls back to DATABASE_URL', () => {
  assert.throws(() => createStagingM8Config({ DATABASE_URL: env.STAGING_M8_AUDIT_DATABASE_URL }, dependencies), /CONFIG_MISSING/);
  assert.equal(config.identity.projectRef, STAGING_M8_PROJECT_REF);
  assert.equal(config.identity.user, STAGING_M8_AUDITOR);
  assert.equal(Object.hasOwn(config.client, 'connectionString'), false);
});

test('config rejects production, wrong identity, non-auditor and fingerprint drift', () => {
  for (const bad of [
    {...env,STAGING_M8_PROJECT_REF:'bbjziuzimhvqqxzmsenq'},
    {...env,STAGING_M8_EXPECTED_HOST:'db.bbjziuzimhvqqxzmsenq.supabase.co'},
    {...env,STAGING_M8_EXPECTED_DATABASE:'booking_v3_demo'},
    {...env,STAGING_M8_EXPECTED_USER:'postgres'},
    {...env,STAGING_M8_TARGET_FINGERPRINT:'0'.repeat(64)},
  ]) assert.throws(() => createStagingM8Config(bad, dependencies));
});

test('TLS verification requires encryption, authorization, protocol and exact SNI', () => {
  const stream={encrypted:true,authorized:true,servername:STAGING_M8_HOST,
    getProtocol:()=> 'TLSv1.3',getCipher:()=>({name:'fixture'})};
  assert.equal(verifyStagingM8Tls({connection:{stream}},STAGING_M8_HOST).protocol,'TLSv1.3');
  assert.throws(()=>verifyStagingM8Tls({connection:{stream:{...stream,authorized:false}}},STAGING_M8_HOST),/TLS_VERIFICATION_FAILED/);
});

test('connection errors are classified without retaining unsafe provider messages', () => {
  const cases = [
    ['28P01','STAGING_M8_INVALID_PASSWORD'],
    ['28000','STAGING_M8_ROLE_AUTHORIZATION_FAILED'],
    ['42501','STAGING_M8_ROLE_AUTHORIZATION_FAILED'],
    ['ERR_TLS_CERT_ALTNAME_INVALID','STAGING_M8_TLS_VERIFICATION_FAILED'],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE','STAGING_M8_TLS_VERIFICATION_FAILED'],
    ['ERR_SSL_WRONG_VERSION_NUMBER','STAGING_M8_TLS_HANDSHAKE_FAILED'],
    ['ERR_TLS_HANDSHAKE_TIMEOUT','STAGING_M8_TLS_HANDSHAKE_FAILED'],
    ['ETIMEDOUT','STAGING_M8_CONNECTION_TIMEOUT'],
    ['ERR_SOCKET_CONNECTION_TIMEOUT','STAGING_M8_CONNECTION_TIMEOUT'],
    ['ECONNREFUSED','STAGING_M8_CONNECTION_REFUSED'],
    ['ENETUNREACH','STAGING_M8_NETWORK_UNREACHABLE'],
    ['EHOSTUNREACH','STAGING_M8_NETWORK_UNREACHABLE'],
    ['ENOTFOUND','STAGING_M8_NETWORK_UNREACHABLE'],
    ['SOMETHING_ELSE','STAGING_M8_CONNECTION_FAILED_UNKNOWN'],
  ];
  for (const [providerCode,expected] of cases) {
    const classified=classifyStagingM8ConnectionFailure({
      code:providerCode,message:'unsafe connection string and password detail',
    });
    assert.equal(classified.code,expected);
    assert.equal(classified.message,expected);
    assert.doesNotMatch(classified.message,/unsafe|connection string|provider detail/iu);
  }
});

test('connection-timeout message without a code remains bounded and classified', () => {
  assert.equal(classifyStagingM8ConnectionFailure({
    message:'Connection terminated due to connection timeout',
  }).code,'STAGING_M8_CONNECTION_TIMEOUT');
});

test('live runner surfaces the bounded connect-stage classification and always closes client', async () => {
  for (const [providerCode,expected] of [
    ['28P01','STAGING_M8_INVALID_PASSWORD'],
    ['ECONNREFUSED','STAGING_M8_CONNECTION_REFUSED'],
    ['ENETUNREACH','STAGING_M8_NETWORK_UNREACHABLE'],
  ]) {
    let ended=false;
    class FailingClient {
      async connect() {
        throw Object.assign(new Error('unsafe password detail'),{code:providerCode});
      }
      async end() { ended=true; }
    }
    await assert.rejects(runStagingMigration8Audit({
      env,Client:FailingClient,dependencies,
    }),error=>error.code===expected&&error.message===expected);
    assert.equal(ended,true);
  }
});

test('migration classifier distinguishes exact 3/8, 7/8 and 8/8', () => {
  assert.equal(classifyStagingMigrations(migrations(3)),'LEGACY_3_OF_8');
  assert.equal(classifyStagingMigrations(migrations(7)),'BOOKING_V3_7_OF_8');
  assert.equal(classifyStagingMigrations(migrations(8)),'CURRENT_8_OF_8');
});

test('migration classifier blocks missing, failed, unexpected and modified history', () => {
  assert.equal(classifyStagingMigrations(migrations(6)),'INCONSISTENT');
  assert.equal(classifyStagingMigrations(migrations(8,{7:{finished_at:null}})),'INCONSISTENT');
  assert.equal(classifyStagingMigrations([...migrations(7),{migration_name:'unexpected',checksum:'x',finished_at:new Date(),rolled_back_at:null}]),'INCONSISTENT');
  assert.equal(classifyStagingMigrations(migrations(8,{7:{checksum:'0'.repeat(64)}})),'INCONSISTENT');
});

for (const [count,state,recommendation] of [
  [3,'LEGACY_3_OF_8','DO_NOT_APPLY_MIGRATION8_DIRECTLY'],
  [7,'BOOKING_V3_7_OF_8','ELIGIBLE_FOR_SEPARATE_MIGRATION8_REHEARSAL_APPROVAL'],
  [8,'CURRENT_8_OF_8','DO_NOT_REAPPLY_MIGRATION8'],
]) test(`read-only audit accepts exact ${state}`, async () => {
  const client=new MockClient({count});
  const result=await inspectStagingMigration8(client,{config});
  assert.equal(result.migration_state,state);assert.equal(result.recommendation,recommendation);
  assert.match(client.calls[0],/REPEATABLE READ READ ONLY/);assert.equal(client.calls.at(-1),'ROLLBACK');
});

test('partial Migration 8 schema and unexpected table drift block', async () => {
  await assert.rejects(inspectStagingMigration8(new MockClient({count:7,partial:true}),{config}),/PARTIAL_SCHEMA/);
  await assert.rejects(inspectStagingMigration8(new MockClient({count:7,extraTable:true}),{config}),/SCHEMA_DRIFT/);
});

test('unexpected Migration 8 index blocks exact post-state', async () => {
  const client=new MockClient({count:8});
  const original=client.query.bind(client);
  client.query=async sql=>{
    const result=await original(sql);
    if(String(sql).includes('FROM pg_class c JOIN pg_index')) {
      return {rows:[...result.rows,{name:'image_assets_unexpected_idx',is_unique:false,is_valid:true}]};
    }
    return result;
  };
  await assert.rejects(inspectStagingMigration8(client,{config}),/SCHEMA_DRIFT/);
});

test('invalid identity, server TLS and write privileges block', async () => {
  await assert.rejects(inspectStagingMigration8(new MockClient({identityRow:{
    database_name:'postgres',database_user:'wrong',schema_name:'public',read_only:'on',
    timezone:'UTC',server_version:'17.6',server_port:5432,
  }}),{config}),/IDENTITY_MISMATCH/);
  await assert.rejects(inspectStagingMigration8(new MockClient({tls:false}),{config}),/TLS_VERIFICATION_FAILED/);
  await assert.rejects(inspectStagingMigration8(new MockClient({writable:true}),{config}),/PRIVILEGE_FAILED/);
});

test('mock execution contains no writes and always explicitly rolls back', async () => {
  const client=new MockClient({count:8});await inspectStagingMigration8(client,{config});
  assert.equal(client.calls.some(sql=>/^\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|COMMIT)\b/iu.test(sql)),false);
  assert.equal(client.calls.at(-1),'ROLLBACK');
});

test('verifier source contains no generic URL fallback or migration command', () => {
  const source=readFileSync(new URL('../scripts/audit-staging-migration8.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/process\.env\.(?:DATABASE_URL|DIRECT_URL)/u);
  assert.doesNotMatch(source,/migrate deploy|migrate dev|db push|migrate reset/iu);
  assert.match(source,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/u);
  assert.match(source,/finally[\s\S]+ROLLBACK/u);
});
