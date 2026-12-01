import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { supportedDistricts } from '../../backend/src/modules/facilities/districts.js';
const directory = new URL('../src/generated/', import.meta.url);
const output = new URL('districts.json', directory);
const contents = JSON.stringify(supportedDistricts, null, 2) + '\n';
await mkdir(directory, { recursive: true });
let current;
try {
  current = await readFile(output, 'utf8');
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}
if (current !== contents) await writeFile(output, contents);
