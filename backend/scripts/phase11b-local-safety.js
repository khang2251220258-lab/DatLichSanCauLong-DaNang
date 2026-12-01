
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const databaseName = 'phase11b_rehearsal';
export const role = 'phase11b_local';
export const applicationWorkspaceName = 'phase11b-app-11g2';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw new Error(code); };
const here = fileURLToPath(new URL('../../', import.meta.url));
const normalized = path => resolve(path).toLowerCase();

export function verifyCluster(root, runId, repository = here) {
  if (!isAbsolute(root) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(runId)
      || basename(resolve(root)) !== 'phase11b-' + runId) fail('PHASE11B_CLUSTER_PATH');
  root = resolve(root);
  const repo = normalized(repository);
  if (normalized(root) === repo || normalized(root).startsWith(repo + '\\') || normalized(root).startsWith(repo + '/'))
    fail('PHASE11B_CLUSTER_PATH');
  const data = join(root, 'data');
  for (let path = data; ; path = dirname(path)) {
    if (!lstatSync(path).isDirectory() || normalized(realpathSync(path)) !== normalized(path)) fail('PHASE11B_CLUSTER_REPARSE');
    if (dirname(path) === path) break;
  }
  for (const [path, expected] of [[join(root, 'phase11b.identity'), runId + '|' + data], [join(data, 'PG_VERSION'), '17']]) {
    if (!lstatSync(path).isFile() || normalized(realpathSync(path)) !== normalized(path)
        || readFileSync(path, 'utf8').trim() !== expected) fail('PHASE11B_CLUSTER_MARKER');
  }
  return data;
}

export function assertIdentity(row, data, database) {
  if (!row || !['postgres', databaseName].includes(database) || row.host !== '127.0.0.1' || row.port !== 55432
      || row.database !== database || row.role !== role || row.session_role !== role || row.version !== '170011'
      || row.listeners !== '127.0.0.1' || typeof row.data !== 'string' || normalized(row.data) !== normalized(data))
    fail('PHASE11B_IDENTITY_MISMATCH');
}

export const identitySql = "SELECT host(inet_server_addr()) host, inet_server_port() port, current_database() database, current_user role, session_user session_role, current_setting('server_version_num') version, current_setting('listen_addresses') listeners, current_setting('data_directory') data";

export function verifyPayload(bundle, evidenceHash, metadataHash, read = readFileSync) {
  const operatorPin = (hash, part) => {
    if (typeof hash !== 'string' || !/^[a-fA-F0-9]{64}$/.test(hash)) fail('PHASE11B_PAYLOAD_' + part + '_PIN_FORMAT');
    return hash.toLowerCase();
  };
  const verify = (name, hash, part) => {
    if (typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) fail('PHASE11B_PAYLOAD_' + part + '_FILENAME');
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) fail('PHASE11B_PAYLOAD_' + part + '_HASH_FORMAT');
    let bytes;
    try { bytes = read(join(bundle, name)); } catch { fail('PHASE11B_PAYLOAD_' + part + '_READ'); }
    if (!Buffer.isBuffer(bytes)) fail('PHASE11B_PAYLOAD_' + part + '_READ');
    if (sha256(bytes) !== hash) fail('PHASE11B_PAYLOAD_' + part + '_HASH_MISMATCH');
    return bytes;
  };
  const parse = (bytes, part) => {
    let value;
    try { value = JSON.parse(bytes.toString('utf8')); } catch { fail('PHASE11B_PAYLOAD_' + part + '_JSON'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('PHASE11B_PAYLOAD_' + part + '_STRUCTURE');
    return value;
  };
  const evidencePin = operatorPin(evidenceHash, 'EVIDENCE');
  const metadataPin = operatorPin(metadataHash, 'METADATA');
  const evidence = parse(verify('m3.evidence.json', evidencePin, 'EVIDENCE'), 'EVIDENCE');
  const archive = verify(evidence.archive_file, evidence.archive_sha256, 'ARCHIVE');
  const toc = verify(evidence.toc_file, evidence.toc_sha256, 'TOC');
  const metadata = parse(verify(evidence.metadata_file, metadataPin, 'METADATA'), 'METADATA');
  if (!Number.isSafeInteger(evidence.archive_bytes) || archive.length !== evidence.archive_bytes)
    fail('PHASE11B_PAYLOAD_ARCHIVE_SIZE');
  if (archive.subarray(0, 5).toString() !== 'PGDMP') fail('PHASE11B_PAYLOAD_ARCHIVE_HEADER');
  return { evidence, archive, metadata, toc, metadataSha256:metadataPin };
}

export function assertPortableArchiveSchema(toc) {
  const schemas=toc.toString('utf8').split(/\r?\n/u)
    .filter(line=>/^\d+;\s+\d+\s+\d+\s+SCHEMA(?:\s|$)/u.test(line));
  if (schemas.length!==1 || !/^\d+;\s+\d+\s+\d+\s+SCHEMA\s+-\s+public\s+\S.*$/u.test(schemas[0]))
    fail('PHASE11B_RESTORE_ARCHIVE_SCHEMA_UNEXPECTED');
}

export function verifyManifest(bytes, expectedHash, inventory, runId) {
  if (!/^[a-f0-9]{64}$/.test(expectedHash) || sha256(bytes) !== expectedHash) fail('PHASE11B_MANIFEST_HASH');
  const manifest = JSON.parse(bytes);
  if (manifest.approved !== true || manifest.purpose !== 'PHASE11B_ISOLATED_SUCCESSOR' || manifest.runId !== runId
      || !Array.isArray(manifest.stages) || manifest.stages.length !== inventory.stages.length
      || inventory.stages.some(({path,sha256},i) => manifest.stages[i]?.path !== path || manifest.stages[i]?.sha256 !== sha256
          || !/^[a-f0-9]{64}$/.test(manifest.stages[i]?.before ?? '') || !/^[a-f0-9]{64}$/.test(manifest.stages[i]?.after ?? '')
          || (i>0 && manifest.stages[i].before!==manifest.stages[i-1].after)))
    fail('PHASE11B_MANIFEST_CONTRACT');
  return manifest;
}
