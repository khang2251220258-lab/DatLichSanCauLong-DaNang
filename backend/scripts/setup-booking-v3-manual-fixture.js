import { pathToFileURL } from 'node:url';
import { manualFixtureSafeError, setupManualFixture } from './booking-v3-manual-fixture.js';

export async function main() {
  try {
    const result = await setupManualFixture();
    console.log('BOOKING V3 MANUAL FIXTURE SETUP: PASS');
    console.log(`MANIFEST: ${result.manifestPath}`);
    console.log('PASSWORDS: NOT LOGGED');
  } catch (error) {
    console.error('BOOKING V3 MANUAL FIXTURE SETUP: BLOCKED');
    console.error(`SAFE ERROR: ${manualFixtureSafeError(error)}`);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
