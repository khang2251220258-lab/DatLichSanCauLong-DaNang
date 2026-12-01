import { defineConfig, devices } from '@playwright/test';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';

const baseURL='http://127.0.0.1:41736';

export default defineConfig({
  testDir:'./e2e',
  testMatch:/booking-v3-business-mock\.spec\.js$/,
  workers:1,
  reporter:'list',
  outputDir:mkdtempSync(join(tmpdir(),'phase10-mock-')),
  use:{...devices['Desktop Chrome'],baseURL},
});
