import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import {
  assertAccessDenied, assertActiveContinuationManifest, assertApprovedOwnerRequest,
  assertPostApprovalOwnerProfile, assertPostApprovalOwnerSession, assertPostApprovalProvenance,
  mutationState, readCheckpoint, writeCheckpointAtomic,
} from './live-owner-onboarding-support.js';
import {
  FACILITY_DEMO_DATA, assertDemoFacilityData, assertExactConfiguration, assertExactCourtList,
  assertExactFacility, assertFacilityDemoConfirmation, assertFacilityMutationAllowed,
  assertNoExistingDemoFacility, assertPublicFacility, fillAndVerifyFacilityForm, observeMutation,
  readMutationJson, safeFormDiagnostics,
} from './live-facility-e2e-support.js';

const EXPECTED = Object.freeze({ database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d' });
const OWNER_ID = '3';
const REQUEST_ID = '1';
const ADMIN_ID = '1';
const SOURCE_RUN_ID = 'owner_onboarding_continue_0717335c-20f8-4169-869a-e957c4741554';
const sourceCheckpointPath = resolve('test-results', SOURCE_RUN_ID, 'checkpoint.json');
const backendManifestDir = resolve('../backend/.booking-v3-demo');
const baseURL = 'http://localhost:5173';
const apiBaseURL = 'http://localhost:3000/api/v1';
const runId = `facility_demo_${randomUUID()}`;
const evidenceDir = resolve('test-results', runId);
const checkpointPath = resolve(evidenceDir, 'checkpoint.json');
const operationNames = ['facility_create', 'court_create', 'contact_save', 'pricing_save', 'policy_save',
  'facility_submit', 'facility_approve'];
const evidence = { run_id: runId, source_run_id: SOURCE_RUN_ID, result: 'NOT_RUN', exact_ids: {},
  screenshots: [], actions: [] };
let checkpoint;
let currentOperation = null;

function record(action, expected, actual, status) {
  evidence.actions.push({ action, expected, actual, status, recorded_at: new Date().toISOString() });
}
async function save(next) {
  checkpoint = { ...next, updated_at: new Date().toISOString() };
  await writeCheckpointAtomic(checkpointPath, checkpoint);
}
async function shot(page, name) {
  const path = resolve(evidenceDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  evidence.screenshots.push(path);
}
async function begin(operation) {
  assertFacilityMutationAllowed(checkpoint, operation);
  currentOperation = operation;
  await save(mutationState(checkpoint, operation, 'INTENT_RECORDED'));
}
async function verified(operation, details = {}) {
  await save(mutationState(checkpoint, operation, 'VERIFIED', details));
  currentOperation = null;
}
async function latestActiveManifest() {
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
  const health = await fetch(`${apiBaseURL}/health`, { signal: AbortSignal.timeout(5000) });
  if (!health.ok || (await health.json())?.success !== true) throw new Error('DEMO_BACKEND_HEALTH_FAILED');
  if (!(await fetch(baseURL, { signal: AbortSignal.timeout(5000) })).ok) throw new Error('DEMO_FRONTEND_HEALTH_FAILED');
}
async function login(page, email, label) {
  await page.goto(`${baseURL}/login`);
  await page.getByLabel('Email').fill(email);
  await page.bringToFront();
  console.log(`${label}_PASSWORD_INPUT_REQUIRED: Enter the password directly in Chromium and submit.`);
  console.log(`${label}_PASSWORD_IS_NOT_READ_OR_LOGGED_BY_THE_RUNNER`);
  await page.waitForURL(url => url.pathname !== '/login', { timeout: 300_000 });
}
async function ownerGet(context, path, code) {
  return readMutationJson(await context.request.get(`${apiBaseURL}${path}`), code);
}
async function assertOwnerIdentity(context, email) {
  assertPostApprovalOwnerSession(await ownerGet(context, '/auth/session', 'FACILITY_DEMO_OWNER_SESSION_FAILED'),
    { userId: OWNER_ID, email });
  assertPostApprovalOwnerProfile(await ownerGet(context, '/users/me', 'FACILITY_DEMO_OWNER_PROFILE_FAILED'),
    { userId: OWNER_ID, email });
  assertApprovedOwnerRequest(await ownerGet(context, '/users/me/owner-requests?page=1&page_size=100',
    'FACILITY_DEMO_OWNER_REQUEST_FAILED'), { userId: OWNER_ID, requestId: REQUEST_ID });
}

assertFacilityDemoConfirmation(process.env.FACILITY_DEMO_WRITE_CONFIRMATION);
assertDemoFacilityData();
await mkdir(evidenceDir, { recursive: true });
let browser;
try {
  const source = await readCheckpoint(sourceCheckpointPath);
  const active = await latestActiveManifest();
  assertPostApprovalProvenance({ checkpoint: source, activeManifest: active.manifest,
    expected: { ...EXPECTED, sourceRunId: SOURCE_RUN_ID, userId: OWNER_ID, requestId: REQUEST_ID } });
  await assertServers();
  checkpoint = { run_id: runId, source_run_id: SOURCE_RUN_ID, launcher_manifest: active.name,
    database_identity: EXPECTED, owner_user_id: OWNER_ID, owner_request_id: REQUEST_ID, admin_user_id: ADMIN_ID,
    demo_marker: FACILITY_DEMO_DATA.facility.name, phase: 'PREFLIGHT_VERIFIED', exact_ids: {},
    operations: Object.fromEntries(operationNames.map(name => [name, { status: 'NOT_STARTED' }])),
    created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  await save(checkpoint);

  browser = await chromium.launch({ headless: false });
  const ownerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const owner = await ownerContext.newPage();
  await login(owner, source.email, 'OWNER');
  await assertOwnerIdentity(ownerContext, source.email);
  const before = await ownerGet(ownerContext, '/owner/facilities?page=1&page_size=100', 'FACILITY_DEMO_OWNER_LIST_FAILED');
  assertNoExistingDemoFacility(before, OWNER_ID);
  record('Owner and marker preflight', 'User #3 OWNER; exact marker absent', 'VERIFIED', 'PASS');

  await owner.goto(`${baseURL}/owner/facilities/new`);
  try {
    await fillAndVerifyFacilityForm(owner);
    record('Facility form readiness', 'Stable exact create form with verified values and native validity', 'VERIFIED', 'PASS');
  } catch (error) {
    const diagnostics = { safe_error: String(error?.message || error), form: await safeFormDiagnostics(owner) };
    record('Facility form readiness', 'Stable exact create form with verified values and native validity', diagnostics, 'FAIL');
    await shot(owner, '01-facility-form-not-ready');
    throw error;
  }
  await begin('facility_create');
  let createObservation;
  try {
    createObservation = await observeMutation(owner, {
      method: 'POST', pathname: '/api/v1/owner/facilities',
      action: () => owner.getByRole('button', { name: 'Lưu', exact: true }).click(),
    });
  } catch (error) {
    const diagnostics = { ...(error.diagnostic || {}), form: await safeFormDiagnostics(owner) };
    record('Facility create diagnostics', 'POST /api/v1/owner/facilities', diagnostics, 'FAIL');
    await shot(owner, '01-facility-create-failed');
    throw error;
  }
  const created = await readMutationJson(createObservation.response, 'FACILITY_DEMO_CREATE_FAILED');
  const facilityId = String(created?.data?.id || '');
  if (!/^[1-9]\d*$/.test(facilityId)) throw new Error('FACILITY_DEMO_CREATE_ID_INVALID');
  const facility = await ownerGet(ownerContext, `/owner/facilities/${facilityId}`, 'FACILITY_DEMO_DETAIL_FAILED');
  assertExactFacility(facility.data, { facilityId, ownerId: OWNER_ID, status: 'DRAFT' });
  await save({ ...checkpoint, exact_ids: { facility_id: facilityId } });
  await verified('facility_create', { facility_id: facilityId });
  await shot(owner, '01-facility-draft');

  const guestContext = await browser.newContext();
  const hidden = await guestContext.request.get(`${apiBaseURL}/facilities/${facilityId}`);
  if (hidden.status() !== 404) throw new Error('FACILITY_DEMO_DRAFT_PUBLICLY_VISIBLE');

  await begin('court_create');
  await owner.goto(`${baseURL}/owner/facilities/${facilityId}/courts/new`);
  await owner.getByLabel('Tên sân').fill(FACILITY_DEMO_DATA.court.name);
  await owner.getByLabel('Mô tả (tùy chọn)').fill(FACILITY_DEMO_DATA.court.description);
  const courtResponsePromise = owner.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/v1/owner/facilities/${facilityId}/courts`);
  await owner.getByRole('button', { name: 'Lưu', exact: true }).click();
  await readMutationJson(await courtResponsePromise, 'FACILITY_DEMO_COURT_CREATE_FAILED');
  const courts = await ownerGet(ownerContext, `/owner/facilities/${facilityId}/courts?page=1&page_size=100`,
    'FACILITY_DEMO_COURT_LIST_FAILED');
  const court = assertExactCourtList(courts, { facilityId });
  await save({ ...checkpoint, exact_ids: { ...checkpoint.exact_ids, facility_id: facilityId, court_id: String(court.id) } });
  await verified('court_create', { court_id: String(court.id) });

  await begin('contact_save');
  await owner.goto(`${baseURL}/owner/facilities/${facilityId}/contact`);
  await owner.getByLabel('Số điện thoại Facility').fill(FACILITY_DEMO_DATA.contact.phone);
  await owner.getByLabel('Số Zalo Facility').fill(FACILITY_DEMO_DATA.contact.zalo_contact);
  const contactResponsePromise = owner.waitForResponse(response => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === `/api/v1/owner/facilities/${facilityId}/contact`);
  await owner.getByRole('button', { name: 'Lưu thông tin liên hệ' }).click();
  await readMutationJson(await contactResponsePromise, 'FACILITY_DEMO_CONTACT_SAVE_FAILED');
  await verified('contact_save');

  await begin('pricing_save');
  await owner.goto(`${baseURL}/owner/facilities/${facilityId}/pricing`);
  await owner.getByRole('button', { name: '+ Thêm khung giờ' }).click();
  await owner.getByLabel('Từ giờ 1').fill(FACILITY_DEMO_DATA.priceRule.start_time);
  await owner.getByLabel('Đến giờ 1').fill(FACILITY_DEMO_DATA.priceRule.end_time);
  await owner.getByLabel('Giá/giờ 1').fill(String(FACILITY_DEMO_DATA.priceRule.hourly_rate));
  const priceResponsePromise = owner.waitForResponse(response => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === `/api/v1/owner/facilities/${facilityId}/price-rules`);
  await owner.getByRole('button', { name: 'Lưu cấu hình' }).click();
  await readMutationJson(await priceResponsePromise, 'FACILITY_DEMO_PRICE_SAVE_FAILED');
  await verified('pricing_save');

  await begin('policy_save');
  await owner.goto(`${baseURL}/owner/facilities/${facilityId}/cancellation-policy`);
  await owner.locator('#cutoff-hours').fill(String(FACILITY_DEMO_DATA.cancellationPolicy.cutoff_hours));
  const policyResponsePromise = owner.waitForResponse(response => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === `/api/v1/owner/facilities/${facilityId}/cancellation-policy`);
  await owner.getByRole('button', { name: 'Lưu chính sách' }).click();
  await readMutationJson(await policyResponsePromise, 'FACILITY_DEMO_POLICY_SAVE_FAILED');
  const configuration = {
    contact: await ownerGet(ownerContext, `/owner/facilities/${facilityId}/contact`, 'FACILITY_DEMO_CONTACT_READ_FAILED'),
    priceRules: await ownerGet(ownerContext, `/owner/facilities/${facilityId}/price-rules`, 'FACILITY_DEMO_PRICE_READ_FAILED'),
    policy: await ownerGet(ownerContext, `/owner/facilities/${facilityId}/cancellation-policy`, 'FACILITY_DEMO_POLICY_READ_FAILED'),
  };
  assertExactConfiguration(configuration);
  await verified('policy_save');
  await shot(owner, '02-draft-booking-configuration');

  await begin('facility_submit');
  await owner.goto(`${baseURL}/owner/facilities/${facilityId}`);
  await owner.getByRole('button', { name: 'Gửi duyệt' }).click();
  const submitResponsePromise = owner.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/v1/owner/facilities/${facilityId}/submit`);
  await owner.getByRole('button', { name: 'Xác nhận gửi duyệt' }).click();
  await readMutationJson(await submitResponsePromise, 'FACILITY_DEMO_SUBMIT_FAILED');
  const pending = await ownerGet(ownerContext, `/owner/facilities/${facilityId}`, 'FACILITY_DEMO_PENDING_READ_FAILED');
  assertExactFacility(pending.data, { facilityId, ownerId: OWNER_ID, status: 'PENDING' });
  await verified('facility_submit');
  await shot(owner, '03-facility-pending');

  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const admin = await adminContext.newPage();
  await login(admin, 'booking-v3-demo-admin@example.invalid', 'ADMIN');
  const adminSession = await ownerGet(adminContext, '/auth/session', 'FACILITY_DEMO_ADMIN_SESSION_FAILED');
  const adminUser = adminSession?.data?.user;
  if (String(adminUser?.id) !== ADMIN_ID || !adminUser?.capabilities?.includes('ADMIN')) {
    throw new Error('FACILITY_DEMO_ADMIN_IDENTITY_MISMATCH');
  }
  await begin('facility_approve');
  await admin.goto(`${baseURL}/admin/facilities/${facilityId}`);
  await admin.getByText(`Mã cơ sở #${facilityId}`, { exact: true }).waitFor({ timeout: 15_000 });
  await admin.getByRole('button', { name: 'Phê duyệt', exact: true }).click();
  const approveResponsePromise = admin.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/v1/admin/facilities/${facilityId}/approve`);
  await admin.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await readMutationJson(await approveResponsePromise, 'FACILITY_DEMO_APPROVAL_FAILED');
  const activeFacility = await ownerGet(ownerContext, `/owner/facilities/${facilityId}`, 'FACILITY_DEMO_ACTIVE_READ_FAILED');
  assertExactFacility(activeFacility.data, { facilityId, ownerId: OWNER_ID, status: 'ACTIVE' });
  await verified('facility_approve');
  await shot(admin, '04-facility-approved');

  const publicDetail = await readMutationJson(await guestContext.request.get(`${apiBaseURL}/facilities/${facilityId}`),
    'FACILITY_DEMO_PUBLIC_DETAIL_FAILED');
  assertPublicFacility(publicDetail, { facilityId, courtId: String(court.id) });
  const guest = await guestContext.newPage();
  await guest.goto(`${baseURL}/facilities?q=${encodeURIComponent(FACILITY_DEMO_DATA.facility.name)}`);
  await guest.getByText(FACILITY_DEMO_DATA.facility.name, { exact: true }).waitFor({ timeout: 15_000 });
  await guest.goto(`${baseURL}/facilities/${facilityId}`);
  await guest.getByRole('heading', { name: FACILITY_DEMO_DATA.facility.name }).waitFor({ timeout: 15_000 });
  await shot(guest, '05-public-facility-detail');
  await admin.goto(`${baseURL}/owner/facilities`);
  await assertAccessDenied(admin);

  checkpoint = { ...checkpoint, phase: 'COMPLETE' };
  await save(checkpoint);
  evidence.exact_ids = { facility_id: facilityId, court_id: String(court.id), owner_user_id: OWNER_ID, admin_user_id: ADMIN_ID };
  evidence.result = 'PASS';
  console.log('BOOKING V3 FACILITY DEMO E2E: PASS');
  console.log(`FACILITY ID: ${facilityId}`);
  console.log(`COURT ID: ${court.id}`);
  console.log(`EVIDENCE DIRECTORY: ${evidenceDir}`);
} catch (error) {
  if (checkpoint && currentOperation) {
    await save(mutationState(checkpoint, currentOperation, 'RESULT_UNKNOWN', { safe_error: String(error?.message || error).slice(0, 120) }));
  }
  evidence.result = 'BLOCKED';
  evidence.error = String(error?.message || error).replace(/[^A-Z0-9_#/:. -]/gi, '_').slice(0, 220);
  console.error('BOOKING V3 FACILITY DEMO E2E: BLOCKED');
  console.error(`SAFE ERROR: ${evidence.error}`);
  console.error(`CHECKPOINT: ${checkpointPath}`);
  process.exitCode = 1;
} finally {
  await writeFile(resolve(evidenceDir, 'result.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  await browser?.close().catch(() => {});
}
