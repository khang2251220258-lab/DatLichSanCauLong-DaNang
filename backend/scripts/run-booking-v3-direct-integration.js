import { pathToFileURL } from 'node:url';
import { assertDirectConcurrencyApproval, assertGeneratedClientDirect } from './booking-v3-rehearsal-safety.js';
import { coordinatorExitCode, runCoordinator } from './run-booking-v3-integration.js';

export const DIRECT_INTEGRATION_SUITE = Object.freeze({
  testFile: 'test/booking-v3-direct.integration.js',
  fixturePrefix: 'TEST_V3_DIRECT',
  assertApproval: assertDirectConcurrencyApproval,
  assertGeneratedClient: assertGeneratedClientDirect,
});

export async function runDirectCoordinator(env = process.env, deps = {}) {
  return runCoordinator(env, { ...deps, suite: DIRECT_INTEGRATION_SUITE });
}

async function main() {
  const result = await runDirectCoordinator();
  if (!result.ok) {
    for (const failure of result.failures) console.error(`${failure.category}: ${failure.code}`);
    console.error(`RECOVERY MANIFEST: ${result.path}`);
  }
  process.exitCode = coordinatorExitCode(result);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
