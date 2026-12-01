import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { applyRealFacilityBundle, assertApplyAuthorization, buildDryRunReport, createImportDatabase, parseImportArgs } from './real-facility-importer.js';

async function json(path) { return JSON.parse(await readFile(path, 'utf8')); }

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseImportArgs(argv);
  const rawBundle = await readFile(args.input, 'utf8'), bundle = JSON.parse(rawBundle), manifest = await json(args.manifest);
  const inventory = args.inventory ? await json(args.inventory) : [];
  const inventoryRows = Array.isArray(inventory) ? inventory : inventory.facilities ?? [];
  if (!args.apply) {
    const report = buildDryRunReport({ bundle, rawBundle, manifest, inventory: inventoryRows, inventoryProvided: Boolean(args.inventory) });
    console.log(JSON.stringify(report, null, 2));
    if (!report.valid) process.exitCode = 1;
    return report;
  }
  assertApplyAuthorization(args, env);
  if (!args.resultManifest) throw Object.assign(new Error('IMPORT_RESULT_MANIFEST_REQUIRED'), { code: 'IMPORT_RESULT_MANIFEST_REQUIRED' });
  const { db, config } = await createImportDatabase(env);
  try {
    const report = await applyRealFacilityBundle({ db, config, bundle, rawBundle, manifest });
    await writeFile(args.resultManifest, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    console.log(JSON.stringify({ mode: report.mode, status: report.status, totals: report.totals, result_manifest: args.resultManifest }, null, 2));
    return report;
  } finally { await db.$disconnect(); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => {
  console.error(error?.code || 'REAL_FACILITY_IMPORT_FAILED');
  process.exitCode = 1;
});
