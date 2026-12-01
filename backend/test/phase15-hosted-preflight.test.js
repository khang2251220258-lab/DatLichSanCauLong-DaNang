import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { cleanupScope, inspectHosted, phase15DataFingerprint } from '../scripts/phase15-hosted-preflight.js';
import { phase14ReleaseInventory } from '../scripts/phase14-release-review.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const manifest = readFileSync(join(root, 'docs/plans/phase13-cleanup.draft.json'));

test('read-only scope binds all 493 IDs, and edited manifest fails closed', () => {
  const scope = cleanupScope(manifest);
  assert.equal(scope.values.length, 18);
  assert.equal(scope.values.flat().length, 493);
  assert.match(scope.sql, /EXCEPT ALL/);
  assert.throws(() => cleanupScope(Buffer.concat([manifest, Buffer.from(' ')])), /MANIFEST_PIN_MISMATCH/);
});

test('preflight reports simultaneous block reasons and rolls back', async () => {
  const queries = [];
  const client = { async query(sql) {
    queries.push(sql.trim());
    if (sql.includes('current_database()')) return { rows: [{ valid: true, tls: true, actor: true, no_create: true }] };
    if (sql.includes('AS readable')) return { rows: [{ readable: true, unsafe: false }] };
    if (sql.includes('FROM public._prisma_migrations')) return { rows: [] };
    if (sql.includes("json_build_array('relation'")) return { rows: [{ row: 'fixture' }] };
    if (sql.includes('EXCEPT ALL')) return { rows: [{ item: 'facilities', extra: 1, missing: 0 }, { item: 'courts', extra: 0, missing: 2 }] };
    if (sql.includes('unexpected_action')) return { rows: [{ fks: 36, external: 1, invalid: 0, unexpected_action: 0 }] };
    if (sql.includes('AS admins')) return { rows: [{ admins: 1, locks: false, user_triggers: 0 }] };
    return { rows: [] };
  } };
  const result = await inspectHosted(client, {});
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.ledger.status, 'MISMATCH');
  assert.equal(result.catalog, 'REVIEW_PIN_REQUIRED');
  assert.equal(result.scope.length, 2);
  assert.equal(result.graph.external, 1);
  assert.equal(result.invariants.admins, 1);
  assert.match(queries[0], /REPEATABLE READ READ ONLY/);
  assert.equal(queries.at(-1), 'ROLLBACK');
});

test('failed identity never starts reading application data', async () => {
  const queries = [];
  await assert.rejects(inspectHosted({ async query(sql) {
    queries.push(sql.trim());
    return { rows: [{ valid: false, tls: false }] };
  } }, {}), /SESSION_REJECTED/);
  assert.equal(queries.length, 4);
  assert.equal(queries.at(-1), 'ROLLBACK');
});

function fingerprintInventory() {
  return [['table', 26], ['sequence', 21]].flatMap(([kind, count]) =>
    Array.from({ length: count }, (_, index) => ({
      kind, name: `${kind}_${index + 1}`, schema_usage: true, object_select: true,
    })));
}

test('fingerprint ACL scan reports missing schema, table and every denied sequence together before content reads', async () => {
  const inventory = fingerprintInventory();
  inventory[0].schema_usage = false;
  inventory[0].object_select = false;
  inventory[26].object_select = false;
  inventory[46].object_select = false;
  let queries = 0;
  await assert.rejects(phase15DataFingerprint(async sql => {
    queries++;
    assert.match(sql, /CASE WHEN c.relkind='S' THEN pg_catalog.has_sequence_privilege/);
    return inventory;
  }), error => {
    assert.equal(error.code, '42501');
    assert.equal(error.message, 'PHASE15_FINGERPRINT_PRIVILEGES_MISSING');
    const findings = error.fingerprintPermissionFindings;
    assert.deepEqual(findings.map(row => row.object), ['public."table_1"', 'public."sequence_1"', 'public."sequence_21"']);
    assert.deepEqual(findings[0].missingPrivileges, ['USAGE ON SCHEMA public', 'SELECT ON TABLE']);
    assert.ok(findings.slice(1).every(row => row.source === 'EFFECTIVE_ACL'
      && row.statement === 'READ_SEQUENCE_LAST_VALUE_IS_CALLED' && row.missingPrivileges.join() === 'SELECT ON SEQUENCE'));
    return true;
  });
  assert.equal(queries, 1);
});

test('fingerprint reads all 47 objects or fails without publishing partial hashes or raw errors', async () => {
  const inventory = fingerprintInventory();
  let denied = false;
  const query = async sql => {
    if (sql.includes('AS object_select')) return inventory;
    if (sql.includes('count(*)::text')) return [{ count: '0', digest: 'a'.repeat(64) }];
    if (denied && sql.includes('public."sequence_3"')) {
      throw Object.assign(new Error('private message'), { code: '42501', detail: 'private detail' });
    }
    return [{ last_value: '7', is_called: false }];
  };
  const complete = await phase15DataFingerprint(query);
  assert.equal(complete.length, 47);
  assert.equal(complete.filter(row => row.kind === 'sequence').length, 21);
  denied = true;
  await assert.rejects(phase15DataFingerprint(query), error => {
    assert.equal(error.message, 'PHASE15_FINGERPRINT_STATEMENT_DENIED');
    assert.deepEqual(error.fingerprintPermissionFindings, [{
      statement: 'READ_SEQUENCE_LAST_VALUE_IS_CALLED', object: 'public."sequence_3"', kind: 'sequence',
      requiredPrivilege: 'SELECT ON SEQUENCE', source: 'STATEMENT_DENIED', missingPrivileges: null,
    }]);
    assert.doesNotMatch(JSON.stringify(error), /private|ababab/);
    return true;
  });
  await assert.rejects(phase15DataFingerprint(async () => inventory.slice(0, -1)), /DATA_INVENTORY_MISMATCH/);
});

test('Phase 15 PUBLIC-only TEMP accepts only positive TLS, namespace, ACL and routine evidence', async () => {
  const host = 'db.bbjziuzimhvqqxzmsenq.supabase.co';
  const evidence = { fresh_namespace: true, public_only: true, no_persistent_write_acl: true, no_executable_definer: true };
  function fixture(proof, overrides = {}) {
    const queries = [];
    let settingsParameters;
    const client = {
      connectionParameters: { host },
      connection: { stream: { encrypted: true, authorized: true, servername: host, getProtocol: () => 'TLSv1.3' } },
      async query(sql, parameters) {
        queries.push(sql.trim());
        if (sql.includes('AS valid')) return { rows: [{ valid: true, tls: true, actor: true, no_create: false }] };
        if (sql.includes('pg_my_temp_schema')) {
          settingsParameters = parameters;
          return { rows: proof ? [proof] : [] };
        }
        if (sql.includes('AS readable')) return { rows: [{ readable: true, unsafe: false }] };
        if (sql.includes('EXCEPT ALL')) return { rows: [] };
        if (sql.includes('unexpected_action')) return { rows: [{ fks: 0 }] };
        if (sql.includes('AS admins')) return { rows: [{ admins: 0 }] };
        return { rows: [] };
      },
      ...overrides,
    };
    return { client, queries, settingsParameters: () => settingsParameters };
  }
  const ok = fixture(evidence);
  const result = await inspectHosted(ok.client, {});
  assert.equal(result.tempPolicy, 'PHASE15_PUBLIC_ONLY_VERIFIED');
  assert.equal(result.status, 'BLOCKED', 'the exception must not approve ledger, catalog or scope mismatches');
  assert.equal(ok.queries.at(-1), 'ROLLBACK');
  const several = fixture({ fresh_namespace: false, public_only: false, no_persistent_write_acl: false, no_executable_definer: false });
  await assert.rejects(inspectHosted(several.client, {}), error => {
    assert.deepEqual(error.failedPredicates, [
      'fresh_namespace', 'public_only_temp', 'persistent_write_acl_absent', 'executable_definer_or_routine_ownership_absent',
    ]);
    assert.equal(error.sessionPredicates.client_tls_verify_full, 'PASS');
    assert.equal(error.sessionPredicates.database, 'NOT_EVALUATED');
    return error.message === 'PHASE15_SESSION_REJECTED';
  });
  const sql = ok.queries.find(query => query.includes('pg_my_temp_schema'));
  for (const fragment of ['x.grantee=0', "x.privilege_type='TEMPORARY'", 'p.prosecdef', 'has_function_privilege', 'has_sequence_privilege']) {
    assert.ok(sql.includes(fragment));
  }
  assert.equal(ok.settingsParameters().length, 4);
  assert.match(ok.settingsParameters()[0], /FROM pg_show_all_settings\(\) a\(/);
  assert.match(ok.settingsParameters()[2], /DO INSTEAD NOTHING;$/);
  assert.match(ok.settingsParameters()[3], /WHERE \(new\.name = old\.name\).*set_config\(old\.name, new\.setting, false\)/);
  for (const guard of [
    "n.nspname='pg_catalog' AND c.relname='pg_settings' AND c.relkind='v'",
    "current_setting('server_version_num')='170006'", "r.ev_enabled='O'", 't.tgrelid=c.oid',
    "p.oid=2078 AND p.proname='set_config'", "p.oid=2084 AND p.proname='pg_show_all_settings'",
    "ARRAY['SELECT','UPDATE']::text[]", 'a.attacl IS NOT NULL',
    "has_parameter_privilege(current_user,s.name,'ALTER SYSTEM')",
    "has_table_privilege(current_user,c.oid,'INSERT,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')",
    "has_column_privilege(current_user,c.oid,a.attnum,'INSERT,REFERENCES')",
  ]) assert.ok(sql.includes(guard), guard);
  assert.equal((sql.match(/c\.oid NOT IN \(SELECT oid FROM verified_settings\)/g) ?? []).length, 2);
  for (const proof of [null, ...Object.keys(evidence).flatMap(key => [
    { ...evidence, [key]: false }, { ...evidence, [key]: 'true' },
  ])]) {
    const blocked = fixture(proof);
    await assert.rejects(inspectHosted(blocked.client, {}), /PHASE15_SESSION_REJECTED/);
    assert.equal(blocked.queries.some(query => query.includes('AS readable')), false);
    assert.equal(blocked.queries.at(-1), 'ROLLBACK');
  }
  for (const overrides of [{ connectionParameters: { host: 'wrong.example' } }, { connection: {} }]) {
    const blocked = fixture(evidence, overrides);
    await assert.rejects(inspectHosted(blocked.client, {}), /PHASE15_SESSION_REJECTED|PRODUCTION_AUDIT_TLS_FAILED/);
    assert.equal(blocked.queries.some(query => query.includes('pg_my_temp_schema')), false);
    assert.equal(blocked.queries.at(-1), 'ROLLBACK');
  }
});

test('Windows PowerShell wrapper validates real pins and CA offline without reading a password', { skip: process.platform !== 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'phase15-package-'));
  const inventory = phase14ReleaseInventory(root);
  copyFileSync(join(root, 'backend/prisma/migrations/migration_lock.toml'), join(dir, 'migration_lock.toml'));
  for (const artifact of inventory) {
    mkdirSync(join(dir, artifact.name));
    copyFileSync(join(root, artifact.path), join(dir, artifact.name, 'migration.sql'));
  }
  t.after(() => {
    for (const { name } of inventory) {
      unlinkSync(join(dir, name, 'migration.sql'));
      rmdirSync(join(dir, name));
    }
    unlinkSync(join(dir, 'migration_lock.toml'));
    rmdirSync(dir);
  });
  const wrapper = join(root, 'backend/scripts/run-phase15-hosted-preflight.ps1');
  const caPath = join(root, 'backend/certs/supabase-ca.crt');
  const args = ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', wrapper, '-OfflineCheck', '-MigrationDir', dir, '-CaPath', caPath];
  const run = spawnSync('powershell.exe', args, { encoding: 'utf8', timeout: 15000 });
  assert.equal(run.status, 0, run.stdout);
  assert.equal(JSON.parse(run.stdout).status, 'OFFLINE_PASS');
  const failed = spawnSync('powershell.exe', [...args, '-ReviewPath', wrapper], { encoding: 'utf8', timeout: 15000 });
  assert.equal(failed.status, 1);
  assert.equal(JSON.parse(failed.stdout).code, 'PHASE15_REVIEW_INPUT_INCOMPLETE');
});
