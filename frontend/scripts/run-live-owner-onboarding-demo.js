import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { assertAccessDenied, mutationState, writeCheckpointAtomic } from './live-owner-onboarding-support.js';

const EXPECTED = Object.freeze({
  database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d',
});
const baseURL = 'http://localhost:5173';
const healthURL = 'http://127.0.0.1:3000/api/v1/health';
const backendManifestDir = resolve('../backend/.booking-v3-demo');
const runId = `owner_onboarding_${randomUUID()}`;
const evidenceDir = resolve('test-results', runId);
const email = `${runId}@example.invalid`;
const fullName = 'Owner Onboarding Demo';
const evidence = { run_id: runId, email, request_id: null, actions: [], screenshots: [], result: 'NOT_RUN' };
const checkpointPath = resolve(evidenceDir, 'checkpoint.json');
let checkpoint = { run_id: runId, email, request_id: null, phase: 'STARTING', operations: {
  registration: { status: 'NOT_STARTED' }, owner_request: { status: 'NOT_STARTED' }, approval: { status: 'NOT_STARTED' },
}, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };

function record(action, expected, actual, status) {
  evidence.actions.push({ action, expected, actual, status, recorded_at: new Date().toISOString() });
}
async function screenshot(page, name) {
  const path = resolve(evidenceDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  evidence.screenshots.push(path);
}
async function latestActiveManifest() {
  const names = (await readdir(backendManifestDir)).filter(name => /^demo_manual_[\w-]+\.json$/.test(name));
  const entries = await Promise.all(names.map(async name => ({ name, info: await stat(resolve(backendManifestDir, name)) })));
  entries.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
  if (!entries.length) throw new Error('DEMO_ACTIVE_MANIFEST_MISSING');
  const manifest = JSON.parse(await readFile(resolve(backendManifestDir, entries[0].name), 'utf8'));
  if (manifest.database_identity?.database !== EXPECTED.database
    || String(manifest.database_identity?.oid) !== EXPECTED.oid
    || manifest.database_identity?.fingerprint !== EXPECTED.fingerprint
    || manifest.status?.preflight !== 'PASS' || manifest.status?.lock !== 'PASS'
    || manifest.status?.runtime !== 'RUNNING' || manifest.failures?.length) {
    throw new Error('DEMO_ACTIVE_MANIFEST_IDENTITY_INVALID');
  }
  const updated = Date.parse(manifest.updated_at);
  if (!Number.isFinite(updated) || Date.now() - updated > 10_000) throw new Error('DEMO_ACTIVE_MANIFEST_STALE');
  return { file: entries[0].name, updated_at: manifest.updated_at };
}
async function assertServers() {
  const health = await fetch(healthURL, { signal: AbortSignal.timeout(5000) });
  if (!health.ok) throw new Error('DEMO_BACKEND_HEALTH_FAILED');
  const body = await health.json();
  if (body?.success !== true || body?.message !== 'API is running') throw new Error('DEMO_BACKEND_HEALTH_CONTRACT_INVALID');
  const frontend = await fetch(baseURL, { signal: AbortSignal.timeout(5000) });
  if (!frontend.ok) throw new Error('DEMO_FRONTEND_HEALTH_FAILED');
}
async function saveCheckpoint(next) {
  checkpoint = { ...next, updated_at: new Date().toISOString() };
  await writeCheckpointAtomic(checkpointPath, checkpoint);
}
async function manualLogin(page, loginEmail, label) {
  await page.goto(`${baseURL}/login`);
  await page.getByLabel('Email').fill(loginEmail);
  await page.bringToFront();
  console.log(`${label}_PASSWORD_INPUT_REQUIRED: Enter the password in the visible Chromium window and submit.`);
  console.log(`${label}_PASSWORD_IS_NOT_READ_OR_LOGGED_BY_THE_RUNNER`);
  await page.waitForURL(url => url.pathname !== '/login', { timeout: 300_000 });
}

await mkdir(evidenceDir, { recursive: true });
let browser;
try {
  const manifest = await latestActiveManifest();
  await assertServers();
  await saveCheckpoint({ ...checkpoint, phase: 'PREFLIGHT_VERIFIED', launcher_manifest: manifest.file });
  record('Preflight', 'Active guarded demo target', `${EXPECTED.database}/${EXPECTED.oid}; ${manifest.file}`, 'PASS');

  browser = await chromium.launch({ headless: false });
  const customerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const customer = await customerContext.newPage();
  const admin = await adminContext.newPage();

  await customer.goto(`${baseURL}/register`);
  await customer.getByLabel('Họ và tên').fill(fullName);
  await customer.getByLabel('Email').fill(email);
  await customer.bringToFront();
  await saveCheckpoint(mutationState({ ...checkpoint, phase: 'REGISTRATION_AWAITING_USER' }, 'registration', 'INTENT_RECORDED'));
  console.log('CUSTOMER_PASSWORD_INPUT_REQUIRED: Enter a new Customer password, submit registration, and remember it for login.');
  console.log('CUSTOMER_PASSWORD_IS_NOT_READ_OR_LOGGED_BY_THE_RUNNER');
  try { await customer.waitForURL('**/login', { timeout: 300_000 }); }
  catch (error) {
    await saveCheckpoint(mutationState(checkpoint, 'registration', 'RESULT_UNKNOWN', { reason: 'registration_navigation_timeout' }));
    throw error;
  }
  await saveCheckpoint(mutationState({ ...checkpoint, phase: 'REGISTERED' }, 'registration', 'VERIFIED'));
  record('Customer registration', 'Redirect to login', customer.url(), 'PASS');

  await manualLogin(customer, email, 'CUSTOMER');
  await saveCheckpoint({ ...checkpoint, phase: 'CUSTOMER_AUTHENTICATED' });
  record('Customer login', 'Authenticated Customer session', customer.url(), 'PASS');

  await customer.goto(`${baseURL}/owner/facilities`);
  await assertAccessDenied(customer);
  record('Pre-approval Owner denial', 'Customer sees the access-denied boundary', customer.url(), 'PASS');

  await customer.goto(`${baseURL}/owner-request`);
  await saveCheckpoint(mutationState({ ...checkpoint, phase: 'OWNER_REQUEST_SUBMITTING' }, 'owner_request', 'INTENT_RECORDED'));
  await customer.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  try { await customer.getByText('Yêu cầu đã được gửi thành công.').waitFor({ timeout: 15_000 }); }
  catch (error) {
    await saveCheckpoint(mutationState(checkpoint, 'owner_request', 'RESULT_UNKNOWN', { reason: 'owner_request_response_timeout' }));
    throw error;
  }
  const requestText = await customer.getByText(/Mã yêu cầu/).locator('..').textContent().catch(() => '');
  const requestMatch = String(requestText).match(/#(\d+)/);
  if (!requestMatch) throw new Error('OWNER_REQUEST_ID_NOT_VISIBLE');
  evidence.request_id = requestMatch[1];
  await saveCheckpoint(mutationState({ ...checkpoint, phase: 'OWNER_REQUEST_VERIFIED', request_id: evidence.request_id }, 'owner_request', 'VERIFIED', { request_id: evidence.request_id }));
  await customer.getByText('Chờ duyệt').waitFor();
  await screenshot(customer, '01-customer-owner-request-pending');
  record('Owner Request', 'One PENDING request', `request #${evidence.request_id}`, 'PASS');

  await manualLogin(admin, 'booking-v3-demo-admin@example.invalid', 'ADMIN');
  record('Admin login', 'Separate authenticated Admin context', admin.url(), 'PASS');

  await admin.goto(`${baseURL}/admin/owner-requests?status=PENDING`);
  const requestLink = admin.getByRole('link', { name: `Xem chi tiết yêu cầu #${evidence.request_id}` });
  await requestLink.waitFor({ timeout: 15_000 });
  await requestLink.click();
  await admin.getByText(email, { exact: true }).waitFor();
  await screenshot(admin, '02-admin-owner-request-detail');
  await saveCheckpoint(mutationState({ ...checkpoint, phase: 'APPROVAL_SUBMITTING' }, 'approval', 'INTENT_RECORDED', { request_id: evidence.request_id }));
  await admin.getByRole('button', { name: 'Phê duyệt' }).click();
  const modal = admin.getByRole('dialog');
  await modal.getByRole('button', { name: /Phê duyệt|Xác nhận/ }).click();
  try { await admin.getByText('Đã duyệt').waitFor({ timeout: 15_000 }); }
  catch (error) {
    await saveCheckpoint(mutationState(checkpoint, 'approval', 'RESULT_UNKNOWN', { reason: 'approval_response_timeout', request_id: evidence.request_id }));
    throw error;
  }
  await saveCheckpoint(mutationState({ ...checkpoint, phase: 'APPROVAL_VERIFIED' }, 'approval', 'VERIFIED', { request_id: evidence.request_id }));
  await screenshot(admin, '03-admin-owner-request-approved');
  record('Admin approval', 'Exact request becomes APPROVED', `request #${evidence.request_id}`, 'PASS');

  await customer.goto(`${baseURL}/owner-request`);
  await customer.getByText('Đã được duyệt').waitFor({ timeout: 15_000 });
  await customer.getByRole('button', { name: 'Đăng nhập lại' }).click();
  await customer.waitForURL('**/login');
  await manualLogin(customer, email, 'CUSTOMER_RELOGIN');
  await customer.goto(`${baseURL}/owner/facilities`);
  await customer.getByRole('heading', { name: /Cơ sở/ }).first().waitFor({ timeout: 15_000 });
  await screenshot(customer, '04-owner-facilities-access');
  record('Owner capability', 'Approved user accesses Owner facilities', customer.url(), 'PASS');

  await customer.goto(`${baseURL}/admin/owner-requests`);
  await assertAccessDenied(customer);
  record('Admin denial', 'Owner is not Admin', customer.url(), 'PASS');

  evidence.result = 'PASS';
  await saveCheckpoint({ ...checkpoint, phase: 'COMPLETE' });
  console.log(`OWNER_ONBOARDING_LIVE_E2E: PASS`);
  console.log(`DEMO EMAIL: ${email}`);
  console.log(`REQUEST ID: ${evidence.request_id}`);
  console.log(`EVIDENCE DIRECTORY: ${evidenceDir}`);
} catch (error) {
  evidence.result = 'BLOCKED';
  evidence.error = String(error?.message || error).replace(/[^A-Z0-9_#/:. -]/gi, '_').slice(0, 200);
  console.error('OWNER_ONBOARDING_LIVE_E2E: BLOCKED');
  console.error(`SAFE ERROR: ${evidence.error}`);
  console.error(`CHECKPOINT: ${checkpointPath}`);
  if (browser && process.env.E2E_PRESERVE_BROWSER_ON_FAILURE === '1') {
    console.error('BROWSER_PRESERVED_FOR_RECOVERY: Close Chromium to finish the runner.');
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
