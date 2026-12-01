import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  BASELINE_APPLICATION_TABLES, BASELINE_MIGRATIONS, assertBaselineApproval,
  assertBaselineManifest, migrationInventory, stagingTargetFingerprint,
} from '../scripts/staging-3-to-7-safety.js';
import {
  collectCanonicalBaseline, createReferenceConfig, inspectEmptyReference,
  validateGeneratedManifest,
} from '../scripts/generate-migration-3-baseline.js';

const ref='abcdefghijklmnopqrst',host=`db.${ref}.supabase.co`,commit='1'.repeat(40);
const identity={projectRef:ref,host,port:5432,database:'postgres',user:'reference_migrator'};
const env={REFERENCE_M3_DATABASE_URL:`postgresql://reference_migrator:secret@${host}:5432/postgres`,
  REFERENCE_M3_PROJECT_REF:ref,REFERENCE_M3_EXPECTED_HOST:host,REFERENCE_M3_EXPECTED_DATABASE:'postgres',
  REFERENCE_M3_EXPECTED_USER:'reference_migrator',REFERENCE_M3_TARGET_FINGERPRINT:stagingTargetFingerprint(identity),
  REFERENCE_M3_CA_PATH:'ca.pem',REFERENCE_M3_REPOSITORY_COMMIT:commit,
  REFERENCE_M3_PURPOSE:'EMPTY_MIGRATION_3_REFERENCE_ONLY',
  REFERENCE_M3_SOURCE_PROVENANCE_PATH:'source.json',REFERENCE_M3_SOURCE_PROVENANCE_SHA256:'a'.repeat(64),
  REFERENCE_M3_PREFLIGHT_PATH:'preflight.json',REFERENCE_M3_PREFLIGHT_SHA256:'b'.repeat(64)};
const deps={readFileSync:()=> 'ca',X509Certificate:class{}};
const catalog=[{kind:'column',name:'users.id',definition:'bigint|int8|NO|||||'}];
const sourceProvenance={approval_sha256:'a'.repeat(64),worktree_dirty:true,dirty_paths:['x'],source_sha256:{x:'b'.repeat(64)}};

class MockClient{
  constructor({tables=0,rollbackFails=false,catalogRows=catalog}={}){this.sql=[];this.tables=tables;this.rollbackFails=rollbackFails;this.catalogRows=catalogRows;}
  async query(sql){const text=String(sql).trim();this.sql.push(text);if(text==='ROLLBACK'&&this.rollbackFails)throw new Error('rollback');
    if(text.startsWith('BEGIN')||text.startsWith('SET LOCAL')||text==='ROLLBACK')return{rows:[]};
    if(text.includes('current_database()'))return{rows:[{database_name:'postgres',database_user:'reference_migrator',schema_name:'public',read_only:'on'}]};
    if(text.includes('pg_stat_ssl'))return{rows:[{ssl:true,version:'TLSv1.3'}]};
    if(text.includes('count(*) count FROM information_schema.tables'))return{rows:[{count:this.tables}]};
    if(text.includes('FROM _prisma_migrations'))return{rows:migrationInventory().slice(0,3).map(row=>({migration_name:row.name,checksum:row.checksum,finished_at:new Date(),rolled_back_at:null}))};
    if(text.includes("table_name<>'_prisma_migrations'"))return{rows:BASELINE_APPLICATION_TABLES.map(table_name=>({table_name}))};
    if(text.startsWith('SELECT (SELECT count'))return{rows:[Object.fromEntries(BASELINE_APPLICATION_TABLES.map(name=>[name,0]))]};
    if(text.includes('SELECT kind,name,definition'))return{rows:this.catalogRows};
    if(text.includes("current_setting('server_version_num')"))return{rows:[{version_num:170000,extensions:[{name:'plpgsql',version:'1.0'}]}]};
    throw new Error(`unexpected ${text}`);
  }
}

test('reference config rejects production, local demo, auditor, wrong fingerprint and wrong purpose',()=>{
  assert.equal(createReferenceConfig(env,deps).identity.projectRef,ref);
  for(const bad of [
    {...env,REFERENCE_M3_PROJECT_REF:'bbjziuzimhvqqxzmsenq'},
    {...env,REFERENCE_M3_EXPECTED_DATABASE:'booking_v3_demo',REFERENCE_M3_DATABASE_URL:`postgresql://reference_migrator:secret@${host}/booking_v3_demo`},
    {...env,REFERENCE_M3_EXPECTED_USER:'production_auditor',REFERENCE_M3_DATABASE_URL:`postgresql://production_auditor:secret@${host}/postgres`},
    {...env,REFERENCE_M3_TARGET_FINGERPRINT:'0'.repeat(64)},
    {...env,REFERENCE_M3_PURPOSE:'OTHER'},
  ])assert.throws(()=>createReferenceConfig(bad,deps));
});

test('empty reference inspection is read-only and rollback is authoritative',async()=>{
  const client=new MockClient();assert.equal(await inspectEmptyReference(client,createReferenceConfig(env,deps)),true);
  assert.match(client.sql[0],/REPEATABLE READ READ ONLY/);assert.equal(client.sql.at(-1),'ROLLBACK');
  await assert.rejects(inspectEmptyReference(new MockClient({tables:1}),createReferenceConfig(env,deps)),/NOT_EMPTY/);
  await assert.rejects(inspectEmptyReference(new MockClient({rollbackFails:true}),createReferenceConfig(env,deps)),/ROLLBACK_FAILED/);
});

test('generator creates canonical unreviewed manifest with exact checksums and no business data',async()=>{
  const manifest=await collectCanonicalBaseline(new MockClient(),{config:createReferenceConfig(env,deps),sourceProvenance});
  assert.equal(manifest.trust_status,'PREPARED_UNREVIEWED');assert.deepEqual(manifest.migrations,BASELINE_MIGRATIONS);
  assert.equal(manifest.catalog_sha256,createHash('sha256').update(JSON.stringify(catalog)).digest('hex'));
  assert.equal(manifest.contains_credentials,false);assert.equal(manifest.contains_personal_data,false);
  assert.match(validateGeneratedManifest(manifest),/^[a-f0-9]{64}$/u);
});

test('manifest detects table, type, nullability, constraint, index, checksum, provenance and hash drift',async()=>{
  const base=await collectCanonicalBaseline(new MockClient(),{config:createReferenceConfig(env,deps),sourceProvenance});
  const cases=[
    {...base,tables:base.tables.slice(1)}, {...base,tables:[...base.tables,'extra']},
    {...base,catalog:[{...catalog[0],definition:'text|text|NO|||||'}]},
    {...base,catalog:[{...catalog[0],definition:'bigint|int8|YES|||||'}]},
    {...base,catalog:[{kind:'constraint',name:'renamed',definition:'c|CHECK (true)'}]},
    {...base,catalog:[{kind:'index',name:'wrong',definition:'CREATE INDEX wrong'}]},
    {...base,migration_checksums:{...base.migration_checksums,[BASELINE_MIGRATIONS[0]]:'0'.repeat(64)}},
    {...base,repository_commit:'bad'}, {...base,catalog_sha256:'0'.repeat(64)},
  ];
  for(const value of cases){const sha=createHash('sha256').update(JSON.stringify(value)).digest('hex');assert.throws(()=>assertBaselineManifest(value,sha));}
});

test('target cannot approve its own manifest and independent approval pins all provenance',async()=>{
  const manifest=await collectCanonicalBaseline(new MockClient(),{config:createReferenceConfig(env,deps),sourceProvenance});
  const sha=createHash('sha256').update(JSON.stringify(manifest)).digest('hex');assertBaselineManifest(manifest,sha);
  const approval={version:1,kind:'BOOKING_V3_MIGRATION_3_BASELINE_APPROVAL',status:'APPROVED',manifest_sha256:sha,
    catalog_sha256:manifest.catalog_sha256,repository_commit:commit,source_provenance_sha256:sourceProvenance.approval_sha256,
    reviewed_at:'2026-11-08T00:00:00Z',
    declaration:'I_REVIEWED_AND_APPROVE_THIS_MIGRATION_3_BASELINE'};
  assert.equal(assertBaselineApproval(approval,{manifestSha256:sha,manifest}),true);
  assert.throws(()=>assertBaselineApproval({...approval,status:'SELF_APPROVED_BY_GENERATOR'},{manifestSha256:sha,manifest}));
});

test('partial Booking V3 object changes canonical hash and cannot match approved baseline',async()=>{
  const manifest=await collectCanonicalBaseline(new MockClient(),{config:createReferenceConfig(env,deps),sourceProvenance});
  const partial=[...manifest.catalog,{kind:'column',name:'bookings.booking_flow_variant',definition:'character varying|varchar|YES|32||||'}];
  assert.notEqual(createHash('sha256').update(JSON.stringify(partial)).digest('hex'),manifest.catalog_sha256);
});

test('PowerShell wrapper protects password and never targets production or runs destructive reset',()=>{
  const source=readFileSync(new URL('../scripts/run-migration-3-reference-generation.ps1',import.meta.url),'utf8');
  assert.match(source,/Read-Host[^\r\n]+-AsSecureString/u);assert.match(source,/ZeroFreeBSTR/u);assert.match(source,/securePassword\.Dispose\(\)/u);
  assert.match(source,/bbjziuzimhvqqxzmsenq/u);assert.match(source,/pqdqhfohvoqgwhtznjdw/u);
  assert.doesNotMatch(source,/migrate reset|migrate dev|db push|migrate resolve/iu);
});
