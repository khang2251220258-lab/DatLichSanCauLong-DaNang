import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../node_modules/@playwright/test/cli.js', import.meta.url));
const result = spawnSync(
  process.execPath,
  [
    cli,
    'test',
    '--project=booking-v3-business-mock',
    '--reporter=list',
    '--output=test-results-booking-v3-mock',
  ],
  {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  env: {
    ...process.env,
    VITE_API_BASE_URL: 'http://127.0.0.1:41731/api/v1',
    VITE_BOOKING_V3_FLOW_VARIANT: 'DIRECT_OWNER_CONTACT',
    E2E_BASE_URL: 'http://127.0.0.1:41730',
    E2E_REUSE_EXISTING_SERVER: 'false',
  },
    stdio: 'inherit',
  },
);

if (result.error) {
  console.error('BOOKING_V3_MOCK_E2E_RUNNER_FAILED');
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
