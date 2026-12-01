import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  createBackupEvidence, createStagingBackupConfig, inspectBackupSource,
  assertNoSensitiveEvidence, safeCode, verifyClientTls,
} from './staging-backup-restore-safety.js';

function hashFile(path, dependencies = {}) {
  const bytes = (dependencies.readFileSync || readFileSync)(path);
  return createHash('sha256').update(bytes).digest('hex');
}

function writeExclusive(path, value, dependencies = {}) {
  (dependencies.writeFileSync || writeFileSync)(path, value, { encoding:'utf8', flag:'wx' });
}

function childEnvironment(config, env) {
  return Object.freeze({
    SystemRoot: env.SystemRoot, PATH: env.PATH, TEMP: env.TEMP, TMP: env.TMP,
    PGPASSWORD: config.client.password, PGSSLMODE:'verify-full', PGSSLROOTCERT:env.STAGING_BACKUP_CA_PATH,
  });
}

function runCommand(execute, command, args, options) {
  const result = execute(command, args, options);
  if (result?.error || result?.signal || result?.status === null || result?.status === undefined) {
    throw Object.assign(new Error('STAGING_BACKUP_RESULT_UNKNOWN'), { code:'STAGING_BACKUP_RESULT_UNKNOWN' });
  }
  if (result.status !== 0) {
    throw Object.assign(new Error('STAGING_BACKUP_COMMAND_FAILED'), { code:'STAGING_BACKUP_COMMAND_FAILED' });
  }
  return result;
}

export async function executeStagingBackup({ env=process.env, Client=pg.Client,
  execute=spawnSync, dependencies={} }={}) {
  const config = createStagingBackupConfig(env, dependencies, {requireApproval:true});
  const client = new Client(config.client);
  let inspection;
  try {
    await client.connect();
    verifyClientTls(client, config.identity.host);
    inspection = await inspectBackupSource(client, {config});
    const childEnv = childEnvironment(config, env);
    runCommand(execute, config.tools.pgDump, [
      `--host=${config.identity.host}`, `--port=${config.identity.port}`,
      `--username=${config.identity.user}`, `--dbname=${config.identity.database}`,
      '--format=custom', '--schema=public', '--no-password',
      `--snapshot=${inspection.snapshot_id}`, `--file=${config.paths.archivePath}`,
    ], { encoding:'utf8', windowsHide:true, env:childEnv });
    const list = runCommand(execute, config.tools.pgRestore, ['--list', config.paths.archivePath],
      { encoding:'utf8', windowsHide:true, env:childEnv });
    if (!String(list.stdout || '').trim()) {
      throw Object.assign(new Error('STAGING_BACKUP_ARCHIVE_INVALID'), {code:'STAGING_BACKUP_ARCHIVE_INVALID'});
    }
    writeExclusive(config.paths.tocPath, String(list.stdout), dependencies);
    const snapshotForEvidence = Object.freeze({
      identity:inspection.identity, components:inspection.components,
      hashes:inspection.hashes, coverage:inspection.coverage,
    });
    assertNoSensitiveEvidence(snapshotForEvidence);
    writeExclusive(config.paths.metadataPath, JSON.stringify(snapshotForEvidence, null, 2), dependencies);
    const dumpVersion = runCommand(execute, config.tools.pgDump, ['--version'],
      { encoding:'utf8', windowsHide:true, env:childEnv }).stdout;
    const restoreVersion = runCommand(execute, config.tools.pgRestore, ['--version'],
      { encoding:'utf8', windowsHide:true, env:childEnv }).stdout;
    const evidence = createBackupEvidence({
      config, snapshot:inspection,
      archiveSha256:hashFile(config.paths.archivePath, dependencies),
      tocSha256:hashFile(config.paths.tocPath, dependencies),
      archiveBytes:(dependencies.statSync || statSync)(config.paths.archivePath).size,
      pgDumpVersion:String(dumpVersion || '').trim(), pgRestoreVersion:String(restoreVersion || '').trim(),
    });
    assertNoSensitiveEvidence(evidence);
    writeExclusive(config.paths.evidencePath, JSON.stringify(evidence, null, 2), dependencies);
    return Object.freeze({ status:'PASS', archive_sha256:evidence.archive_sha256,
      evidence_path:config.paths.evidencePath, database_writes:'NONE', no_automatic_retry:true });
  } finally {
    if (inspection) await inspection.close();
    try { await client.end(); } catch { /* socket cleanup only */ }
  }
}

async function main() {
  try {
    const result = await executeStagingBackup();
    console.log('STAGING PRE-MIGRATION BACKUP: PASS');
    console.log(JSON.stringify({status:result.status,database_writes:'NONE',no_automatic_retry:true},null,2));
  } catch (error) {
    console.error('STAGING PRE-MIGRATION BACKUP: BLOCKED');
    console.error(`SAFE ERROR: ${safeCode(error)}`);
    console.error('NO AUTOMATIC RETRY');
    process.exitCode = 1;
  } finally {
    for (const name of ['DATABASE_URL','DIRECT_URL','STAGING_BACKUP_DATABASE_URL','STAGING_BACKUP_APPROVAL','PGPASSWORD']) {
      delete process.env[name];
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
