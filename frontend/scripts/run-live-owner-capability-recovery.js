import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import {
  assertAccessDenied, assertActiveContinuationManifest, assertApprovedOwnerRequest,
  assertPostApprovalOwnerProfile, assertPostApprovalOwnerSession, assertPostApprovalProvenance,
  mutationState, readCheckpoint, writeCheckpointAtomic,
} from './live-owner-onboarding-support.js';

const EXPECTED = Object.freeze({ database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d' });
const SOURCE_RUN_ID = 'owner_onboarding_continue_0717335c-20f8-4169-869a-e957c4741554';
const EXPECTED_USER_ID = '3';
const EXPECTED_REQUEST_ID = '1';
const sourceCheckpointPath = resolve('test-results', SOURCE_RUN_ID, 'checkpoint.json');
const backendManifestDir = resolve('../backend/.booking-v3-demo');
const baseURL = 'http://localhost:5173';
const browserApiBaseURL = 'http://localhost:3000/api/v1';
const runId = `owner_capability_recovery_${randomUUID()}`;
const evidenceDir = resolve('test-results', runId);
const checkpointPath = resolve(evidenceDir, 'checkpoint.json');
const evidence = { run_id: runId, source_run_id: SOURCE_RUN_ID, request_id: EXPECTED_REQUEST_ID,
  actions: [], screenshots: [], exact_ids: {}, result: 'NOT_RUN' };
let checkpoint;

function record(action, expected, actual, status) {
  evidence.actions.push({ action, expected, actual, status, recorded_at: new Date().toISOString() });
}
async function save(next) {
  checkpoint = { ...next, updated_at: new Date().toISOString() };
  await writeCheckpointAtomic(checkpointPath, checkpoint);
}
async function screenshot(page, name) {
  const path = resolve(evidenceDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  evidence.screenshots.push(path);
}
async function activeManifest() {
  const names = (await readdir(backendManifestDir)).filter(name => /^demo_manual_[\w-]+\.json$/.test(name));
  const entries = await Promise.all(names.map(async name => ({ name, info: await stat(resolve(backendManifestDir, name)) })));
  entries.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
  if (!entries.length) throw new Error('DEMO_ACTIVE_MANIFEST_MISSING');
  const path = resolve(backendManifestDir, entries[0].name);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  assertActiveContinuationManifest(manifest, EXPECTED);
  return { name: entries[0].name, manifest };
}
async function assertServers() {
  const health = await fetch('http://127.0.0.1:3000/api/v1/health', { signal: AbortSignal.timeout(5000) });
  if (!health.ok || (await health.json())?.success !== true) throw new Error('DEMO_BACKEND_HEALTH_FAILED');
  if (!(await fetch(baseURL, { signal: AbortSignal.timeout(5000) })).ok) throw new Error('DEMO_FRONTEND_HEALTH_FAILED');
}
async function manualLogin(page, email) {
  await page.goto(`${baseURL}/login`);
  await page.getByLabel('Email').fill(email);
  await page.bringToFront();
  console.log('OWNER_PASSWORD_INPUT_REQUIRED: Enter the Customer #3 password in Chromium and submit.');
  console.log('OWNER_PASSWORD_IS_NOT_READ_OR_LOGGED_BY_THE_RUNNER');
  await page.waitForURL(url => url.pathname !== '/login', { timeout: 300_000 });
}

await mkdir(evidenceDir, { recursive: true });
let browser;
try {
  const source = await readCheckpoint(sourceCheckpointPath);
  const active = await activeManifest();
  const provenance = assertPostApprovalProvenance({
    checkpoint: source, activeManifest: active.manifest,
    expected: { ...EXPECTED, sourceRunId: SOURCE_RUN_ID, userId: EXPECTED_USER_ID, requestId: EXPECTED_REQUEST_ID },
  });
  await assertServers();
  checkpoint = { run_id: runId, source_run_id: SOURCE_RUN_ID, email: source.email, request_id: EXPECTED_REQUEST_ID,
    phase: 'POST_APPROVAL_PREFLIGHT_VERIFIED', launcher_manifest: active.name,
    operations: { approval: { status: 'VERIFIED', request_id: EXPECTED_REQUEST_ID }, capability: { status: 'NOT_STARTED' } },
    created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  await save(checkpoint);
  record('Post-approval preflight', 'Verified approval checkpoint, exact IDs and OwnerProfile',
    `${EXPECTED.database}/${EXPECTED.oid}; ${provenance.activeRecordScope}/${provenance.ownerProfileScope}`, 'PASS');

  browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await manualLogin(page, source.email);

  const sessionResponse = await context.request.get(`${browserApiBaseURL}/auth/session`);
  if (!sessionResponse.ok()) throw new Error('POST_APPROVAL_SESSION_UNAVAILABLE');
  assertPostApprovalOwnerSession(await sessionResponse.json(), { userId: EXPECTED_USER_ID, email: source.email });
  const profileResponse = await context.request.get(`${browserApiBaseURL}/users/me`);
  if (!profileResponse.ok()) throw new Error('POST_APPROVAL_PROFILE_UNAVAILABLE');
  assertPostApprovalOwnerProfile(await profileResponse.json(), { userId: EXPECTED_USER_ID, email: source.email });
  const requestResponse = await context.request.get(`${browserApiBaseURL}/users/me/owner-requests?page=1&page_size=100`);
  if (!requestResponse.ok()) throw new Error('POST_APPROVAL_REQUEST_UNAVAILABLE');
  assertApprovedOwnerRequest(await requestResponse.json(), { userId: EXPECTED_USER_ID, requestId: EXPECTED_REQUEST_ID });
  await save({ ...checkpoint, phase: 'POST_APPROVAL_API_VERIFIED' });
  record('Owner API identity', 'User #3 has CUSTOMER+OWNER, no ADMIN; Request #1 APPROVED', 'VERIFIED', 'PASS');

  await page.goto(`${baseURL}/owner/facilities`);
  await page.getByRole('heading', { name: 'Cơ sở của tôi' }).waitFor({ timeout: 15_000 });
  await screenshot(page, '01-owner-dashboard-access');
  await page.goto(`${baseURL}/admin/owner-requests`);
  await assertAccessDenied(page);
  await screenshot(page, '02-admin-access-denied');
  await save(mutationState({ ...checkpoint, phase: 'COMPLETE' }, 'capability', 'VERIFIED', { owner: true, admin: false }));
  record('Authorization UI', 'Owner dashboard allowed and Admin denied', 'OWNER=true, ADMIN=false', 'PASS');

  evidence.exact_ids = { user_id: EXPECTED_USER_ID, request_id: EXPECTED_REQUEST_ID, owner_profile_user_id: EXPECTED_USER_ID };
  evidence.result = 'PASS';
  console.log('OWNER_CAPABILITY_RECOVERY_E2E: PASS');
  console.log('USER ID: 3'); console.log('REQUEST ID: 1'); console.log('OWNER PROFILE USER ID: 3');
  console.log(`EVIDENCE DIRECTORY: ${evidenceDir}`);
} catch (error) {
  evidence.result = 'BLOCKED';
  evidence.error = String(error?.message || error).replace(/[^A-Z0-9_#/:. -]/gi, '_').slice(0, 220);
  console.error('OWNER_CAPABILITY_RECOVERY_E2E: BLOCKED');
  console.error(`SAFE ERROR: ${evidence.error}`);
  console.error(`CHECKPOINT: ${checkpointPath}`);
  process.exitCode = 1;
} finally {
  await writeFile(resolve(evidenceDir, 'result.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  await browser?.close().catch(() => {});
}
