import { pathToFileURL } from 'node:url';
import { manualFixtureSafeError, verifyManualFixture } from './booking-v3-manual-fixture.js';

export async function main(argv = process.argv.slice(2)) {
  const manifest = argv.find(value => value.startsWith('--manifest='))?.slice(11);
  try {
    const result = await verifyManualFixture(process.env, manifest);
    console.log('BOOKING V3 MANUAL FIXTURE READINESS: PASS');
    console.log(`CUSTOMER ID: ${result.customerId}`);
    console.log(`OWNER ID: ${result.ownerId}`);
    console.log(`ADMIN ID: ${result.adminId}`);
    console.log(`FACILITY ID: ${result.facilityId}`);
    console.log(`COURT ID: ${result.courtId}`);
    console.log('LOCAL PASSWORDS: CONFIGURED (VALUES NOT READ OR PRINTED)');
    console.log('FUTURE SLOT: AVAILABLE');
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('BOOKING V3 MANUAL FIXTURE READINESS: BLOCKED');
    console.error(`SAFE ERROR: ${manualFixtureSafeError(error)}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
