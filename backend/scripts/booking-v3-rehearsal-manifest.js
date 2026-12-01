import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const manifestDirectory = resolve('.booking-v3-rehearsal');
const safeName = value => {
  const name = String(value || '');
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(name)) throw new Error('BOOKING_V3_MANIFEST_RUN_ID_INVALID');
  return name;
};
export const rehearsalManifestPath = runId => resolve(manifestDirectory, `${safeName(runId)}.json`);

export async function writeRehearsalManifest(path, manifest) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600).catch(() => {});
  await rename(temporary, path);
  await chmod(path, 0o600).catch(() => {});
}

export async function readRehearsalManifest(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

export async function updateRehearsalManifest(path, mutate) {
  const manifest = await readRehearsalManifest(path);
  const updated = mutate(structuredClone(manifest)) || manifest;
  updated.updated_at = new Date().toISOString();
  await writeRehearsalManifest(path, updated);
  return updated;
}

export async function beginFixtureInsert(path, table, label) {
  const operationId = `${table}:${label}`;
  await updateRehearsalManifest(path, manifest => {
    manifest.pending_operations.push({ operation_id: operationId, table, label, started_at: new Date().toISOString() });
    return manifest;
  });
  return operationId;
}

export async function recordFixtureInsert(path, operationId, table, id) {
  await updateRehearsalManifest(path, manifest => {
    manifest.records[table] ||= [];
    const value = String(id);
    if (!manifest.records[table].includes(value)) manifest.records[table].push(value);
    manifest.pending_operations = manifest.pending_operations.filter(row => row.operation_id !== operationId);
    return manifest;
  });
}

export async function abandonFixtureInsert(path, operationId) {
  await updateRehearsalManifest(path, manifest => {
    manifest.pending_operations = manifest.pending_operations.filter(row => row.operation_id !== operationId);
    return manifest;
  });
}

export async function removeRehearsalManifest(path) { await rm(path, { force: true }); }
