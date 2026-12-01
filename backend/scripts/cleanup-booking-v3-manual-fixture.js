import { pathToFileURL } from 'node:url';
import { cleanupManualFixture, manualFixtureSafeError } from './booking-v3-manual-fixture.js';

export async function main(argv = process.argv.slice(2)) {
  const manifest = argv.find(value => value.startsWith('--manifest='))?.slice(11);
  try {
    const result = await cleanupManualFixture(process.env, manifest);
    console.log('BOOKING V3 MANUAL FIXTURE CLEANUP: PASS');
    console.log(`EVIDENCE MANIFEST RETAINED: ${result.manifestPath}`);
  } catch (error) {
    console.error('BOOKING V3 MANUAL FIXTURE CLEANUP: BLOCKED');
    console.error(`SAFE ERROR: ${manualFixtureSafeError(error)}`);
    console.error('MANIFEST RETAINED: YES');
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
