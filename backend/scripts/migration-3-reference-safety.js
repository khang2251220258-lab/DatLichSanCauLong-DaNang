import { createHash } from 'node:crypto';
import {
  closeSync, fsyncSync, openSync, readFileSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  BASELINE_MIGRATIONS, PRODUCTION_PROJECT_REF, exactSet, migrationInventory,
} from './staging-3-to-7-safety.js';

export const EXISTING_STAGING_PROJECT_REF = 'pqdqhfohvoqgwhtznjdw';
export const REFERENCE_PURPOSE = 'EMPTY_MIGRATION_3_REFERENCE_ONLY';
export const SOURCE_PROVENANCE_DECLARATION = 'I_REVIEWED_REFERENCE_GENERATOR_SOURCE_PROVENANCE';
export const SOURCE_PROVENANCE_FILES = Object.freeze([
  'scripts/generate-migration-3-baseline.js',
  'scripts/run-migration-3-reference-generation.ps1',
  'scripts/migration-3-reference-safety.js',
  'scripts/preflight-migration-3-reference.js',
]);

function fail(code) { throw Object.assign(new Error(code), { code }); }
const sha256 = value => createHash('sha256').update(value).digest('hex');

export function assertReferenceProjectIdentity(identity, purpose) {
  if (!identity || !/^[a-z0-9]{20}$/u.test(identity.projectRef || '')
    || [PRODUCTION_PROJECT_REF, EXISTING_STAGING_PROJECT_REF].includes(identity.projectRef)
    || identity.host !== `db.${identity.projectRef}.supabase.co`
    || identity.port !== 5432 || identity.database === 'booking_v3_demo'
    || identity.user === 'production_auditor' || purpose !== REFERENCE_PURPOSE) {
    fail('REFERENCE_M3_TARGET_REJECTED');
  }
  return true;
}

export function collectSourceProvenance(backendRoot, dependencies = {}) {
  const read = dependencies.readFileSync || readFileSync;
  const spawn = dependencies.spawnSync || spawnSync;
  const repositoryRoot = resolve(backendRoot, '..');
  const trackedPaths = [
    ...SOURCE_PROVENANCE_FILES.map(path => resolve(backendRoot, path)),
    ...BASELINE_MIGRATIONS.map(name => resolve(backendRoot, 'prisma', 'migrations', name, 'migration.sql')),
  ];
  const git = spawn('git', ['rev-parse', 'HEAD'], { cwd: repositoryRoot, encoding: 'utf8', windowsHide: true });
  const status = spawn('git', ['status', '--porcelain', '--', ...trackedPaths], {
    cwd: repositoryRoot, encoding: 'utf8', windowsHide: true,
  });
  if (git.status !== 0 || status.status !== 0 || !/^[a-f0-9]{40}$/u.test(git.stdout.trim())) {
    fail('REFERENCE_M3_REPOSITORY_PROVENANCE_MISMATCH');
  }
  const dirtyPaths = status.stdout.split(/\r?\n/u).filter(Boolean)
    .map(line => line.slice(3).replaceAll('\\', '/')).sort();
  return Object.freeze({
    git_commit: git.stdout.trim(),
    worktree_dirty: dirtyPaths.length > 0,
    dirty_paths: dirtyPaths,
    source_sha256: Object.fromEntries(SOURCE_PROVENANCE_FILES.map(path => [path, sha256(read(resolve(backendRoot, path)))])),
    migration_checksums: Object.fromEntries(migrationInventory().slice(0, 3).map(row => [row.name, row.checksum])),
    tracked_paths: trackedPaths.map(path => relative(repositoryRoot, path).replaceAll('\\', '/')),
  });
}

export function assertSourceProvenanceApproval(approval, current, expectedFileSha256, raw) {
  if (!approval || approval.version !== 1 || approval.kind !== 'MIGRATION_3_SOURCE_PROVENANCE_APPROVAL'
    || approval.status !== 'APPROVED' || approval.declaration !== SOURCE_PROVENANCE_DECLARATION
    || approval.git_commit !== current.git_commit || approval.worktree_dirty !== current.worktree_dirty
    || !exactSet(approval.dirty_paths || [], current.dirty_paths)
    || JSON.stringify(approval.source_sha256) !== JSON.stringify(current.source_sha256)
    || JSON.stringify(approval.migration_checksums) !== JSON.stringify(current.migration_checksums)
    || !/^[a-f0-9]{64}$/u.test(expectedFileSha256 || '')
    || sha256(raw) !== expectedFileSha256) fail('REFERENCE_M3_SOURCE_PROVENANCE_MISMATCH');
  return true;
}

export function loadAndVerifySourceProvenance(env, backendRoot, dependencies = {}) {
  if (!env.REFERENCE_M3_SOURCE_PROVENANCE_PATH || !env.REFERENCE_M3_SOURCE_PROVENANCE_SHA256) {
    fail('REFERENCE_M3_CONFIG_MISSING');
  }
  const read = dependencies.readFileSync || readFileSync;
  let raw; let approval;
  try {
    raw = read(resolve(env.REFERENCE_M3_SOURCE_PROVENANCE_PATH));
    approval = JSON.parse(raw.toString('utf8'));
  } catch { fail('REFERENCE_M3_SOURCE_PROVENANCE_MISMATCH'); }
  const current = collectSourceProvenance(backendRoot, dependencies);
  assertSourceProvenanceApproval(approval, current, env.REFERENCE_M3_SOURCE_PROVENANCE_SHA256, raw);
  return Object.freeze({ ...current, approval_sha256: env.REFERENCE_M3_SOURCE_PROVENANCE_SHA256 });
}

export function writeJsonExclusive(path, value, dependencies = {}) {
  const open = dependencies.openSync || openSync;
  const write = dependencies.writeFileSync || writeFileSync;
  const sync = dependencies.fsyncSync || fsyncSync;
  const close = dependencies.closeSync || closeSync;
  const unlink = dependencies.unlinkSync || unlinkSync;
  let descriptor; let created = false; let failure;
  try {
    descriptor = open(resolve(path), 'wx', 0o600); created = true;
    write(descriptor, JSON.stringify(value)); sync(descriptor);
  } catch (error) { failure = error; }
  try { if (descriptor !== undefined) close(descriptor); } catch (error) { failure ||= error; }
  if (failure) {
    if (created) { try { unlink(resolve(path)); } catch { /* preserve the original failure */ } }
    fail(failure?.code === 'EEXIST' ? 'REFERENCE_M3_OUTPUT_EXISTS' : 'REFERENCE_M3_OUTPUT_FAILED');
  }
  return true;
}

export function assertReferencePreflightArtifact(artifact, config, sourceProvenance, now = Date.now()) {
  const verified = Date.parse(artifact?.verified_at || '');
  if (!artifact || artifact.version !== 1 || artifact.kind !== 'MIGRATION_3_REFERENCE_PREFLIGHT'
    || artifact.status !== 'PASS' || artifact.database_writes !== 'NONE'
    || artifact.reference?.purpose !== REFERENCE_PURPOSE
    || artifact.reference?.project_ref !== config.identity.projectRef
    || artifact.reference?.host !== config.identity.host
    || artifact.reference?.database !== config.identity.database
    || artifact.reference?.user !== config.identity.user
    || artifact.source_provenance_sha256 !== sourceProvenance.approval_sha256
    || !Number.isInteger(artifact.postgresql_major)
    || !Array.isArray(artifact.extensions) || artifact.public_application_table_count !== 0
    || artifact.prisma_migrations_present !== false || artifact.business_data_present !== false
    || !Number.isFinite(verified) || verified > now || now - verified > 300000) {
    fail('REFERENCE_M3_PREFLIGHT_INVALID');
  }
  return true;
}
