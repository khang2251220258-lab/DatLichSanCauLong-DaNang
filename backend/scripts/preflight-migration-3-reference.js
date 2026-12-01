import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createReferenceConfig } from './generate-migration-3-baseline.js';
import {
  REFERENCE_PURPOSE, loadAndVerifySourceProvenance, writeJsonExclusive,
} from './migration-3-reference-safety.js';

function fail(code) { throw Object.assign(new Error(code), { code }); }

export function loadExpectedPlatform(env = process.env, dependencies = {}) {
  const read = dependencies.readFileSync || readFileSync;
  if (!/^\d+$/u.test(env.REFERENCE_M3_EXPECTED_POSTGRES_MAJOR || '')
    || !env.REFERENCE_M3_EXPECTED_EXTENSIONS_PATH || !/^[a-f0-9]{64}$/u.test(env.REFERENCE_M3_EXPECTED_EXTENSIONS_SHA256 || '')) {
    fail('REFERENCE_M3_CONFIG_MISSING');
  }
  let raw; let value;
  try {
    raw = read(resolve(env.REFERENCE_M3_EXPECTED_EXTENSIONS_PATH));
    value = JSON.parse(raw.toString('utf8'));
  } catch { fail('REFERENCE_M3_PLATFORM_INVALID'); }
  if (createHash('sha256').update(raw).digest('hex') !== env.REFERENCE_M3_EXPECTED_EXTENSIONS_SHA256
    || value?.version !== 1 || !Array.isArray(value.extensions)
    || value.extensions.some(item => !item?.name || !item?.version)) fail('REFERENCE_M3_PLATFORM_INVALID');
  return Object.freeze({ major: Number(env.REFERENCE_M3_EXPECTED_POSTGRES_MAJOR), extensions: value.extensions });
}

export async function inspectReferencePreflight(client, config, expectedPlatform, sourceProvenance, now = new Date()) {
  const stream = client?.connection?.stream;
  if (stream?.encrypted !== true || stream?.authorized !== true || stream?.servername !== config.identity.host
    || !String(stream?.getProtocol?.() || '').startsWith('TLSv')) fail('REFERENCE_M3_TLS_FAILED');
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  let failure; let result;
  try {
    await client.query("SET LOCAL statement_timeout='12s'");
    await client.query("SET LOCAL lock_timeout='2s'");
    const identity = (await client.query(`SELECT current_database() database_name,current_user database_user,
      current_schema() schema_name,current_setting('transaction_read_only') read_only,
      inet_server_addr()::text server_address,inet_server_port() server_port`)).rows[0];
    if (identity?.database_name !== config.identity.database || identity?.database_user !== config.identity.user
      || identity?.schema_name !== 'public' || identity?.read_only !== 'on'
      || Number(identity?.server_port) !== config.identity.port) fail('REFERENCE_M3_IDENTITY_MISMATCH');
    const tls = (await client.query('SELECT ssl,version FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0];
    if (tls?.ssl !== true || !String(tls.version || '').startsWith('TLSv')) fail('REFERENCE_M3_TLS_FAILED');
    const platform = (await client.query(`SELECT current_setting('server_version_num')::int version_num,
      coalesce(json_agg(json_build_object('name',extname,'version',extversion) ORDER BY extname)
        FILTER(WHERE extname IS NOT NULL),'[]'::json) extensions FROM pg_extension`)).rows[0];
    const major = Math.trunc(Number(platform?.version_num) / 10000);
    if (major !== expectedPlatform.major
      || JSON.stringify(platform?.extensions || []) !== JSON.stringify(expectedPlatform.extensions)) fail('REFERENCE_M3_PLATFORM_MISMATCH');
    const tables = (await client.query(`SELECT table_name FROM information_schema.tables
      WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`)).rows.map(row => row.table_name);
    if (tables.length !== 0) fail('REFERENCE_M3_NOT_EMPTY');
    result = {
      version: 1, kind: 'MIGRATION_3_REFERENCE_PREFLIGHT', status: 'PASS', verified_at: now.toISOString(),
      reference: { purpose: REFERENCE_PURPOSE, project_ref: config.identity.projectRef, host: config.identity.host,
        port: config.identity.port, database: config.identity.database, user: config.identity.user },
      postgresql_major: major, extensions: platform.extensions,
      public_application_table_count: 0, prisma_migrations_present: false, business_data_present: false,
      source_provenance_sha256: sourceProvenance.approval_sha256, database_writes: 'NONE', rollback_status: 'PASS',
    };
  } catch (error) { failure = error; }
  try { await client.query('ROLLBACK'); } catch { fail('REFERENCE_M3_ROLLBACK_FAILED'); }
  if (failure) throw failure;
  return result;
}

async function main() {
  let client;
  try {
    const config = createReferenceConfig(process.env, { requireGenerationEvidence: false });
    const backendRoot = fileURLToPath(new URL('../', import.meta.url));
    const sourceProvenance = loadAndVerifySourceProvenance(process.env, backendRoot);
    if (sourceProvenance.git_commit !== config.repositoryCommit) fail('REFERENCE_M3_REPOSITORY_PROVENANCE_MISMATCH');
    const platform = loadExpectedPlatform(process.env);
    client = new pg.Client(config.client); await client.connect();
    const artifact = await inspectReferencePreflight(client, config, platform, sourceProvenance);
    writeJsonExclusive(process.env.REFERENCE_M3_PREFLIGHT_OUTPUT_PATH, artifact);
    console.log('MIGRATION 3 REFERENCE PREFLIGHT: PASS');
    console.log(`ARTIFACT SHA256: ${createHash('sha256').update(JSON.stringify(artifact)).digest('hex')}`);
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('MIGRATION 3 REFERENCE PREFLIGHT: BLOCKED');
    console.error(`SAFE ERROR: ${error?.code || 'REFERENCE_M3_PREFLIGHT_FAILED'}`);
    process.exitCode = 1;
  } finally {
    if (client) await client.end().catch(() => {});
    delete process.env.REFERENCE_M3_DATABASE_URL;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
