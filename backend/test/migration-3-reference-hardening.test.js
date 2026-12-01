import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createReferenceConfig } from '../scripts/generate-migration-3-baseline.js';
import {
  EXISTING_STAGING_PROJECT_REF, assertReferencePreflightArtifact, assertReferenceProjectIdentity,
  assertSourceProvenanceApproval, writeJsonExclusive,
} from '../scripts/migration-3-reference-safety.js';
import { inspectReferencePreflight, loadExpectedPlatform } from '../scripts/preflight-migration-3-reference.js';
import { stagingTargetFingerprint } from '../scripts/staging-3-to-7-safety.js';

const projectRef='abcdefghijklmnopqrst';
const identity={projectRef,host:`db.${projectRef}.supabase.co`,port:5432,database:'postgres',user:'reference_migrator'};
const env={REFERENCE_M3_DATABASE_URL:`postgresql://reference_migrator:secret@${identity.host}:5432/postgres`,
  REFERENCE_M3_PROJECT_REF:projectRef,REFERENCE_M3_EXPECTED_HOST:identity.host,REFERENCE_M3_EXPECTED_DATABASE:'postgres',
  REFERENCE_M3_EXPECTED_USER:'reference_migrator',REFERENCE_M3_TARGET_FINGERPRINT:stagingTargetFingerprint(identity),
  REFERENCE_M3_CA_PATH:'ca.pem',REFERENCE_M3_REPOSITORY_COMMIT:'1'.repeat(40),
  REFERENCE_M3_PURPOSE:'EMPTY_MIGRATION_3_REFERENCE_ONLY',REFERENCE_M3_SOURCE_PROVENANCE_PATH:'source.json',
  REFERENCE_M3_SOURCE_PROVENANCE_SHA256:'a'.repeat(64),REFERENCE_M3_PREFLIGHT_PATH:'preflight.json',
  REFERENCE_M3_PREFLIGHT_SHA256:'b'.repeat(64)};
const deps={readFileSync:()=>Buffer.from('ca'),X509Certificate:class{}};

test('production, existing staging, local, unknown identity, pooler and wrong purpose are rejected',()=>{
  for(const value of [
    {...identity,projectRef:'bbjziuzimhvqqxzmsenq',host:'db.bbjziuzimhvqqxzmsenq.supabase.co'},
    {...identity,projectRef:EXISTING_STAGING_PROJECT_REF,host:`db.${EXISTING_STAGING_PROJECT_REF}.supabase.co`},
    {...identity,database:'booking_v3_demo'}, {...identity,projectRef:'unknown'},
    {...identity,host:`aws-0-region.pooler.supabase.com`},
  ]) assert.throws(()=>assertReferenceProjectIdentity(value,'EMPTY_MIGRATION_3_REFERENCE_ONLY'),/TARGET_REJECTED/u);
  assert.throws(()=>assertReferenceProjectIdentity(identity,'OTHER'),/TARGET_REJECTED/u);
  assert.equal(assertReferenceProjectIdentity(identity,'EMPTY_MIGRATION_3_REFERENCE_ONLY'),true);
  assert.throws(()=>createReferenceConfig({...env,REFERENCE_M3_PROJECT_REF:EXISTING_STAGING_PROJECT_REF,
    REFERENCE_M3_EXPECTED_HOST:`db.${EXISTING_STAGING_PROJECT_REF}.supabase.co`,
    REFERENCE_M3_DATABASE_URL:`postgresql://reference_migrator:secret@db.${EXISTING_STAGING_PROJECT_REF}.supabase.co/postgres`},deps));
});

test('manifest output is exclusive, race-safe and removes only a newly failed output',()=>{
  const root=mkdtempSync(resolve(tmpdir(),'m3-output-'));const output=resolve(root,'manifest.json');
  try{
    assert.equal(writeJsonExclusive(output,{status:'first'}),true);
    assert.throws(()=>writeJsonExclusive(output,{status:'second'}),/OUTPUT_EXISTS/u);
    assert.deepEqual(JSON.parse(readFileSync(output,'utf8')),{status:'first'});
    const failed=resolve(root,'failed.json');
    assert.throws(()=>writeJsonExclusive(failed,{status:'x'},{fsyncSync:()=>{throw new Error('sync');}}),/OUTPUT_FAILED/u);
    assert.throws(()=>readFileSync(failed));
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('source provenance pins git, dirty paths, source hashes and migration checksums',()=>{
  const current={git_commit:'1'.repeat(40),worktree_dirty:true,dirty_paths:['backend/x'],source_sha256:{x:'2'.repeat(64)},migration_checksums:{m:'3'.repeat(64)}};
  const approval={version:1,kind:'MIGRATION_3_SOURCE_PROVENANCE_APPROVAL',status:'APPROVED',...current,
    declaration:'I_REVIEWED_REFERENCE_GENERATOR_SOURCE_PROVENANCE'};
  const raw=Buffer.from(JSON.stringify(approval));const sha=createHash('sha256').update(raw).digest('hex');
  assert.equal(assertSourceProvenanceApproval(approval,current,sha,raw),true);
  for(const changed of [{...current,git_commit:'4'.repeat(40)},{...current,dirty_paths:['other']},
    {...current,source_sha256:{x:'5'.repeat(64)}},{...current,migration_checksums:{m:'6'.repeat(64)}}]) {
    assert.throws(()=>assertSourceProvenanceApproval(approval,changed,sha,raw),/PROVENANCE_MISMATCH/u);
  }
  assert.throws(()=>assertSourceProvenanceApproval({...approval,status:'SELF_APPROVED'},current,sha,raw));
});

class PreflightClient{
  constructor({tables=[],major=17,extensions=[{name:'plpgsql',version:'1.0'}],rollbackFails=false}={}){
    this.tables=tables;this.major=major;this.extensions=extensions;this.rollbackFails=rollbackFails;this.sql=[];
    this.connection={stream:{encrypted:true,authorized:true,servername:identity.host,getProtocol:()=> 'TLSv1.3'}};
  }
  async query(sql){const text=String(sql).trim();this.sql.push(text);
    if(text==='ROLLBACK'){if(this.rollbackFails)throw new Error('rollback');return{rows:[]};}
    if(text.startsWith('BEGIN')||text.startsWith('SET LOCAL'))return{rows:[]};
    if(text.includes('current_database()'))return{rows:[{database_name:'postgres',database_user:'reference_migrator',schema_name:'public',read_only:'on',server_address:'::1',server_port:5432}]};
    if(text.includes('pg_stat_ssl'))return{rows:[{ssl:true,version:'TLSv1.3'}]};
    if(text.includes("server_version_num"))return{rows:[{version_num:this.major*10000,extensions:this.extensions}]};
    if(text.includes('information_schema.tables'))return{rows:this.tables.map(table_name=>({table_name}))};
    throw new Error(`unexpected:${text}`);
  }
}

test('independent preflight validates platform and emptiness and always rolls back',async()=>{
  const config=createReferenceConfig(env,deps);const source={approval_sha256:'a'.repeat(64)};
  const client=new PreflightClient();const artifact=await inspectReferencePreflight(client,config,{major:17,extensions:[{name:'plpgsql',version:'1.0'}]},source);
  assert.equal(artifact.status,'PASS');assert.equal(client.sql.at(-1),'ROLLBACK');
  assert.equal(assertReferencePreflightArtifact(artifact,config,source,Date.parse(artifact.verified_at)),true);
  for(const bad of [new PreflightClient({major:16}),new PreflightClient({extensions:[]}),new PreflightClient({tables:['users']})]){
    await assert.rejects(inspectReferencePreflight(bad,config,{major:17,extensions:[{name:'plpgsql',version:'1.0'}]},source));
    assert.equal(bad.sql.at(-1),'ROLLBACK');
  }
  await assert.rejects(inspectReferencePreflight(new PreflightClient({rollbackFails:true}),config,{major:17,extensions:[{name:'plpgsql',version:'1.0'}]},source),/ROLLBACK_FAILED/u);
});

test('platform evidence checksum and shape are exact',()=>{
  const raw=Buffer.from(JSON.stringify({version:1,extensions:[{name:'plpgsql',version:'1.0'}]}));
  const platform=loadExpectedPlatform({REFERENCE_M3_EXPECTED_POSTGRES_MAJOR:'17',REFERENCE_M3_EXPECTED_EXTENSIONS_PATH:'x',
    REFERENCE_M3_EXPECTED_EXTENSIONS_SHA256:createHash('sha256').update(raw).digest('hex')},{readFileSync:()=>raw});
  assert.equal(platform.major,17);
  assert.throws(()=>loadExpectedPlatform({REFERENCE_M3_EXPECTED_POSTGRES_MAJOR:'16',REFERENCE_M3_EXPECTED_EXTENSIONS_PATH:'x',
    REFERENCE_M3_EXPECTED_EXTENSIONS_SHA256:'0'.repeat(64)},{readFileSync:()=>raw}),/PLATFORM_INVALID/u);
});

test('PowerShell preflight and generator clean credentials and reject forbidden targets',()=>{
  for(const file of ['run-migration-3-reference-preflight.ps1','run-migration-3-reference-generation.ps1']){
    const source=readFileSync(new URL(`../scripts/${file}`,import.meta.url),'utf8');
    assert.match(source,/Read-Host[^\r\n]+-AsSecureString/u);assert.match(source,/ZeroFreeBSTR/u);
    assert.match(source,/securePassword\.Dispose\(\)/u);assert.match(source,/pqdqhfohvoqgwhtznjdw/u);
    assert.match(source,/Remove-Item "Env:\$name"/u);assert.doesNotMatch(source,/pooler\.supabase/u);
  }
});
