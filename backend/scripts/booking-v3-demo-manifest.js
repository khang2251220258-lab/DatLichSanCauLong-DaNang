import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const demoManifestDirectory = resolve('.booking-v3-demo');
const safeName = value => {
  const name = String(value || '');
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(name)) throw new Error('BOOKING_V3_DEMO_MANIFEST_NAME_INVALID');
  return name;
};
export const demoManifestPath = runId => resolve(demoManifestDirectory, `${safeName(runId)}.json`);
export async function writeDemoManifest(path, manifest) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600).catch(() => {});
  await rename(temporary, path);
  await chmod(path, 0o600).catch(() => {});
}
export async function readDemoManifest(path) { return JSON.parse(await readFile(path, 'utf8')); }
export async function updateDemoManifest(path, mutate) {
  const current = await readDemoManifest(path);
  const next = mutate(structuredClone(current)) || current;
  next.updated_at = new Date().toISOString();
  await writeDemoManifest(path, next);
  return next;
}
