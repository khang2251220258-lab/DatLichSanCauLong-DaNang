import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import {
  assertAccessDenied, assertActiveContinuationManifest, assertContinuationCustomerSession,
  assertContinuationProvenance, assertPendingOwnerRequest, assertPendingOwnerRequestUi, mutationState, readCheckpoint,
  writeCheckpointAtomic,
} from './live-owner-onboarding-support.js';

const EXPECTED = Object.freeze({ database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d' });
const SOURCE_RUN_ID = 'owner_onboarding_22137a50-06b5-4c6f-abc8-ac910c3afe6e';
const EXPECTED_USER_ID = '3';
const EXPECTED_REQUEST_ID = '1';
const sourceCheckpointPath = resolve('test-results', SOURCE_RUN_ID, 'checkpoint.json');
const backendManifestDir = resolve('../backend/.booking-v3-demo');
const baseURL = 'http://localhost:5173';
const browserApiBaseURL = 'http://localhost:3000/api/v1';
const runId = `owner_onboarding_continue_${randomUUID()}`;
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
  return { name: entries[0].name, path, manifest };
}
async function assertServers() {
  const health = await fetch('http://127.0.0.1:3000/api/v1/health', { signal: AbortSignal.timeout(5000) });
  if (!health.ok || (await health.json())?.success !== true) throw new Error('DEMO_BACKEND_HEALTH_FAILED');
  if (!(await fetch(baseURL, { signal: AbortSignal.timeout(5000) })).ok) throw new Error('DEMO_FRONTEND_HEALTH_FAILED');
}
async function manualLogin(page, email, label) {
  await page.goto(`${baseURL}/login`);
  await page.getByLabel('Email').fill(email);
  await page.bringToFront();
  console.log(`${label}_PASSWORD_INPUT_REQUIRED: Enter the password in Chromium and submit.`);
  console.log(`${label}_PASSWORD_IS_NOT_READ_OR_LOGGED_BY_THE_RUNNER`);
  await page.waitForURL(url => url.pathname !== '/login', { timeout: 300_000 });
}

await mkdir(evidenceDir, { recursive: true });
let browser;
try {
  const source = await readCheckpoint(sourceCheckpointPath);
  const active = await activeManifest();
  const sourceManifestPath = resolve(backendManifestDir, source.launcher_manifest || 'missing-source-manifest');
  const sourceManifest = JSON.parse(await readFile(sourceManifestPath, 'utf8'));
  const provenance = assertContinuationProvenance({
    source, sourceManifest, sourceManifestName: source.launcher_manifest, activeManifest: active.manifest,
    expected: { ...EXPECTED, sourceRunId: SOURCE_RUN_ID, userId: EXPECTED_USER_ID, requestId: EXPECTED_REQUEST_ID },
  });
  await assertServers();
  checkpoint = { run_id: runId, source_run_id: SOURCE_RUN_ID, email: source.email, request_id: EXPECTED_REQUEST_ID,
    phase: 'CONTINUATION_PREFLIGHT_VERIFIED', launcher_manifest: active.name,
    operations: { request_read: { status: 'NOT_STARTED' }, approval: { status: 'NOT_STARTED' }, capability: { status: 'NOT_STARTED' } },
    created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  await save(checkpoint);
  record('Continuation preflight', 'Exact source checkpoint and active demo target',
    `${EXPECTED.database}/${EXPECTED.oid}; user #3/request #1; ${provenance.activeRecordScope}`, 'PASS');

  browser = await chromium.launch({ headless: false });
  const customerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const customer = await customerContext.newPage();
  const admin = await adminContext.newPage();

  await manualLogin(customer, source.email, 'CUSTOMER');
  const sessionResponse = await customerContext.request.get(`${browserApiBaseURL}/auth/session`);
  if (!sessionResponse.ok()) throw new Error('DEMO_CONTINUATION_CUSTOMER_SESSION_UNAVAILABLE');
  assertContinuationCustomerSession(await sessionResponse.json(), { userId: EXPECTED_USER_ID, email: source.email });
  const requestResponse = await customerContext.request.get(`${browserApiBaseURL}/users/me/owner-requests?page=1&page_size=100`);
  if (!requestResponse.ok()) throw new Error('DEMO_CONTINUATION_REQUEST_READ_UNAVAILABLE');
  assertPendingOwnerRequest(await requestResponse.json(), { userId: EXPECTED_USER_ID, requestId: EXPECTED_REQUEST_ID });
  await save({ ...checkpoint, phase: 'API_REQUEST_VERIFIED', request_verification: { api: 'VERIFIED', ui: 'NOT_STARTED' } });
  await customer.goto(`${baseURL}/owner-request`);
  try {
    await assertPendingOwnerRequestUi(customer, EXPECTED_REQUEST_ID);
  } catch (error) {
    await screenshot(customer, '01-request-1-ui-verification-failed').catch(() => {});
    throw error;
  }
  await screenshot(customer, '01-request-1-pending');
  await save(mutationState({ ...checkpoint, phase: 'UI_REQUEST_VERIFIED', request_verification: { api: 'VERIFIED', ui: 'VERIFIED' } }, 'request_read', 'VERIFIED', { request_id: EXPECTED_REQUEST_ID, status: 'PENDING' }));
  record('Request read', 'Request #1 is PENDING', 'PENDING', 'PASS');

  await customer.goto(`${baseURL}/owner/facilities`);
  await assertAccessDenied(customer);
  record('Pre-approval Owner denial', 'Customer #3 has no Owner access', customer.url(), 'PASS');

  await manualLogin(admin, 'booking-v3-demo-admin@example.invalid', 'ADMIN');
  await admin.goto(`${baseURL}/admin/owner-requests?status=PENDING`);
  const requestLink = admin.getByRole('link', { name: `Xem chi tiết yêu cầu #${EXPECTED_REQUEST_ID}` });
  await requestLink.waitFor({ timeout: 15_000 });
  await requestLink.click();
  await admin.getByText(source.email, { exact: true }).waitFor({ timeout: 15_000 });
  await admin.locator('.or-badge.PENDING').first().waitFor({ timeout: 15_000 });
  await screenshot(admin, '02-admin-request-1-pending');

  await save(mutationState({ ...checkpoint, phase: 'APPROVAL_SUBMITTING' }, 'approval', 'INTENT_RECORDED', { request_id: EXPECTED_REQUEST_ID }));
  await admin.getByRole('button', { name: 'Phê duyệt', exact: true }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Phê duyệt', exact: true }).click();
  try { await admin.locator('.or-badge.APPROVED').first().waitFor({ timeout: 15_000 }); }
  catch (error) {
    await save(mutationState(checkpoint, 'approval', 'RESULT_UNKNOWN', { request_id: EXPECTED_REQUEST_ID, reason: 'approval_response_timeout' }));
    throw error;
  }
  await save(mutationState({ ...checkpoint, phase: 'APPROVAL_VERIFIED' }, 'approval', 'VERIFIED', { request_id: EXPECTED_REQUEST_ID }));
  await screenshot(admin, '03-request-1-approved');
  record('Admin approval', 'Exact Request #1 becomes APPROVED', 'APPROVED', 'PASS');

  await customer.goto(`${baseURL}/owner-request`);
  await customer.locator('.or-badge.APPROVED').first().waitFor({ timeout: 15_000 });
  await customer.getByRole('button', { name: 'Đăng nhập lại' }).click();
  await customer.waitForURL('**/login', { timeout: 15_000 });
  await manualLogin(customer, source.email, 'CUSTOMER_RELOGIN');
  await customer.goto(`${baseURL}/owner/facilities`);
  await customer.getByRole('heading', { name: 'Cơ sở của tôi' }).waitFor({ timeout: 15_000 });
  await screenshot(customer, '04-owner-capability-facilities');
  await customer.goto(`${baseURL}/admin/owner-requests`);
  await assertAccessDenied(customer);
  await save(mutationState({ ...checkpoint, phase: 'COMPLETE' }, 'capability', 'VERIFIED', { owner: true, admin: false }));
  record('Owner capability', 'Customer #3 can access Owner and cannot access Admin', 'OWNER=true, ADMIN=false', 'PASS');

  const deadline = Date.now() + 10_000;
  let finalManifest = active.manifest;
  while (Date.now() < deadline) {
    finalManifest = JSON.parse(await readFile(active.path, 'utf8'));
    if (finalManifest.created_records?.owner_profiles?.includes('3')) break;
    await new Promise(resolvePromise => setTimeout(resolvePromise, 500));
  }
  if (!finalManifest.created_records?.owner_profiles?.includes('3')) throw new Error('OWNER_PROFILE_EXACT_ID_NOT_TRACKED');
  evidence.exact_ids = { user_id: '3', request_id: '1', owner_profile_user_id: '3' };
  evidence.result = 'PASS';
  console.log('OWNER_ONBOARDING_CONTINUATION_E2E: PASS');
  console.log('USER ID: 3'); console.log('REQUEST ID: 1'); console.log('OWNER PROFILE USER ID: 3');
  console.log(`EVIDENCE DIRECTORY: ${evidenceDir}`);
} catch (error) {
  evidence.result = 'BLOCKED';
  evidence.error = String(error?.message || error).replace(/[^A-Z0-9_#/:. -]/gi, '_').slice(0, 220);
  console.error('OWNER_ONBOARDING_CONTINUATION_E2E: BLOCKED');
  console.error(`SAFE ERROR: ${evidence.error}`);
  console.error(`CHECKPOINT: ${checkpointPath}`);
  if (browser && process.env.E2E_PRESERVE_BROWSER_ON_FAILURE === '1') {
    console.error('BROWSER_PRESERVED_FOR_RECOVERY: Close Chromium to finish.');
    await new Promise(resolvePromise => {
      const timer = setTimeout(resolvePromise, 600_000);
      browser.once('disconnected', () => { clearTimeout(timer); resolvePromise(); });
    });
  }
  process.exitCode = 1;
} finally {
  await writeFile(resolve(evidenceDir, 'result.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  await browser?.close().catch(() => {});
}
