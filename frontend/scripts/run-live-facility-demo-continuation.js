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
  FACILITY_DEMO_DATA, assertExactConfiguration, assertExactContinuationState, assertExactFacility,
  assertFacilityContinuationArtifacts, assertFacilityContinuationManifest,
  assertFacilityDemoContinuationConfirmation, assertFacilityMutationAllowed, assertPublicFacility,
  fillAndVerifyContactForm, observeMutation, readMutationJson,
} from './live-facility-e2e-support.js';

const EXPECTED = Object.freeze({ database: 'booking_v3_demo', oid: '17552', fingerprint: '692edee3a38679452446790d',
  ownerId: '3', requestId: '1', adminId: '1', facilityId: '1', courtId: '1',
  sourceRunId: 'facility_demo_2ccc4d0e-f66b-40be-bcf4-0a671bd88d92' });
const OWNER_SOURCE_RUN = 'owner_onboarding_continue_0717335c-20f8-4169-869a-e957c4741554';
const sourceCheckpointPath = resolve('test-results', EXPECTED.sourceRunId, 'checkpoint.json');
const sourceReconciliationPath = resolve('test-results', EXPECTED.sourceRunId, 'reconciliation.json');
const ownerCheckpointPath = resolve('test-results', OWNER_SOURCE_RUN, 'checkpoint.json');
const backendManifestDir = resolve('../backend/.booking-v3-demo');
const baseURL = 'http://localhost:5173';
const apiBaseURL = 'http://localhost:3000/api/v1';
const runId = `facility_demo_continue_${randomUUID()}`;
const evidenceDir = resolve('test-results', runId);
const checkpointPath = resolve(evidenceDir, 'checkpoint.json');
const operationNames = ['facility_create','court_create','contact_save','pricing_save','policy_save','facility_submit','facility_approve'];
const evidence = { run_id: runId, source_run_id: EXPECTED.sourceRunId, result: 'NOT_RUN', exact_ids: {
  facility_id: EXPECTED.facilityId, court_id: EXPECTED.courtId }, screenshots: [], actions: [] };
let checkpoint; let currentOperation = null;

function record(action, expected, actual, status) {
  evidence.actions.push({ action, expected, actual, status, recorded_at: new Date().toISOString() });
}
async function save(next) { checkpoint = { ...next, updated_at: new Date().toISOString() }; await writeCheckpointAtomic(checkpointPath, checkpoint); }
async function shot(page, name) { const path = resolve(evidenceDir, `${name}.png`); await page.screenshot({ path, fullPage: true }); evidence.screenshots.push(path); }
async function begin(operation) { assertFacilityMutationAllowed(checkpoint, operation); currentOperation = operation; await save(mutationState(checkpoint, operation, 'INTENT_RECORDED')); }
async function verified(operation, details = {}) { await save(mutationState(checkpoint, operation, 'VERIFIED', details)); currentOperation = null; }
async function latestActiveManifest() {
  const names = (await readdir(backendManifestDir)).filter(name => /^demo_manual_[\w-]+\.json$/.test(name));
  const entries = await Promise.all(names.map(async name => ({ name, info: await stat(resolve(backendManifestDir, name)) })));
  entries.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
  if (!entries.length) throw new Error('DEMO_ACTIVE_MANIFEST_MISSING');
  const manifest = JSON.parse(await readFile(resolve(backendManifestDir, entries[0].name), 'utf8'));
  assertActiveContinuationManifest(manifest, EXPECTED); assertFacilityContinuationManifest(manifest, EXPECTED);
  return { name: entries[0].name, manifest };
}
async function assertServers() {
  const health = await fetch(`${apiBaseURL}/health`, { signal: AbortSignal.timeout(5000) });
  if (!health.ok || (await health.json())?.success !== true) throw new Error('DEMO_BACKEND_HEALTH_FAILED');
  if (!(await fetch(baseURL, { signal: AbortSignal.timeout(5000) })).ok) throw new Error('DEMO_FRONTEND_HEALTH_FAILED');
}
async function login(page, email, label) {
  await page.goto(`${baseURL}/login`); await page.getByLabel('Email').fill(email); await page.bringToFront();
  console.log(`${label}_PASSWORD_INPUT_REQUIRED: Enter the password directly in Chromium and submit.`);
  console.log(`${label}_PASSWORD_IS_NOT_READ_OR_LOGGED_BY_THE_RUNNER`);
  await page.waitForURL(url => url.pathname !== '/login', { timeout: 300_000 });
}
async function get(context, path, code) { return readMutationJson(await context.request.get(`${apiBaseURL}${path}`), code); }
async function identity(context, email) {
  assertPostApprovalOwnerSession(await get(context, '/auth/session', 'FACILITY_CONTINUE_OWNER_SESSION_FAILED'), { userId: EXPECTED.ownerId, email });
  assertPostApprovalOwnerProfile(await get(context, '/users/me', 'FACILITY_CONTINUE_OWNER_PROFILE_FAILED'), { userId: EXPECTED.ownerId, email });
  assertApprovedOwnerRequest(await get(context, '/users/me/owner-requests?page=1&page_size=100', 'FACILITY_CONTINUE_OWNER_REQUEST_FAILED'), { userId: EXPECTED.ownerId, requestId: EXPECTED.requestId });
}
async function mutate(page, operation, method, pathname, click, errorCode) {
  await begin(operation);
  const observed = await observeMutation(page, { method, pathname, action: click });
  const body = await readMutationJson(observed.response, errorCode);
  return body;
}

assertFacilityDemoContinuationConfirmation(process.env.FACILITY_DEMO_CONTINUATION_WRITE_CONFIRMATION);
await mkdir(evidenceDir, { recursive: true });
let browser;
try {
  const source = await readCheckpoint(sourceCheckpointPath);
  const reconciliation = JSON.parse(await readFile(sourceReconciliationPath, 'utf8'));
  const ownerSource = await readCheckpoint(ownerCheckpointPath);
  assertFacilityContinuationArtifacts({ checkpoint: source, reconciliation }, EXPECTED);
  const active = await latestActiveManifest();
  assertPostApprovalProvenance({ checkpoint: ownerSource, activeManifest: active.manifest,
    expected: { ...EXPECTED, sourceRunId: OWNER_SOURCE_RUN, userId: EXPECTED.ownerId } });
  await assertServers();
  checkpoint = { run_id: runId, source_run_id: EXPECTED.sourceRunId, launcher_manifest: active.name,
    database_identity: { database: EXPECTED.database, oid: EXPECTED.oid, fingerprint: EXPECTED.fingerprint },
    owner_user_id: EXPECTED.ownerId, owner_request_id: EXPECTED.requestId, admin_user_id: EXPECTED.adminId,
    exact_ids: { facility_id: EXPECTED.facilityId, court_id: EXPECTED.courtId }, phase: 'CONTINUATION_PREFLIGHT_VERIFIED',
    operations: Object.fromEntries(operationNames.map(name => [name, { status: ['facility_create','court_create'].includes(name) ? 'VERIFIED' : 'NOT_STARTED' }])),
    created_at: new Date().toISOString() };
  await save(checkpoint);

  browser = await chromium.launch({ headless: false });
  const ownerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const owner = await ownerContext.newPage();
  await login(owner, ownerSource.email, 'OWNER'); await identity(ownerContext, ownerSource.email);
  const facility = await get(ownerContext, `/owner/facilities/${EXPECTED.facilityId}`, 'FACILITY_CONTINUE_DETAIL_FAILED');
  const courts = await get(ownerContext, `/owner/facilities/${EXPECTED.facilityId}/courts?page=1&page_size=100`, 'FACILITY_CONTINUE_COURTS_FAILED');
  assertExactContinuationState({ facility, courts }, EXPECTED);
  const currentContact = await get(ownerContext, `/owner/facilities/${EXPECTED.facilityId}/contact`, 'FACILITY_CONTINUE_CONTACT_READ_FAILED');
  if (currentContact?.data?.phone !== FACILITY_DEMO_DATA.contact.phone || currentContact?.data?.zalo_contact !== null) {
    throw new Error('FACILITY_CONTINUE_CONTACT_PRECONDITION_MISMATCH');
  }
  record('Exact continuation preflight', 'Facility #1 DRAFT, Court #1 ACTIVE, contact not configured', 'VERIFIED', 'PASS');

  await owner.goto(`${baseURL}/owner/facilities/${EXPECTED.facilityId}/contact`);
  await fillAndVerifyContactForm(owner, EXPECTED.facilityId);
  await mutate(owner, 'contact_save', 'PUT', `/api/v1/owner/facilities/${EXPECTED.facilityId}/contact`,
    () => owner.getByRole('button', { name: 'Lưu thông tin liên hệ', exact: true }).click(), 'FACILITY_CONTINUE_CONTACT_SAVE_FAILED');
  const savedContact = await get(ownerContext, `/owner/facilities/${EXPECTED.facilityId}/contact`, 'FACILITY_CONTINUE_CONTACT_VERIFY_FAILED');
  if (savedContact?.data?.phone !== FACILITY_DEMO_DATA.contact.phone || savedContact?.data?.zalo_contact !== FACILITY_DEMO_DATA.contact.zalo_contact) {
    throw new Error('FACILITY_CONTINUE_CONTACT_MISMATCH');
  }
  await verified('contact_save');

  await owner.goto(`${baseURL}/owner/facilities/${EXPECTED.facilityId}/pricing`);
  await owner.getByRole('button', { name: '+ Thêm khung giờ' }).click();
  await owner.getByLabel('Từ giờ 1').fill(FACILITY_DEMO_DATA.priceRule.start_time);
  await owner.getByLabel('Đến giờ 1').fill(FACILITY_DEMO_DATA.priceRule.end_time);
  await owner.getByLabel('Giá/giờ 1').fill(String(FACILITY_DEMO_DATA.priceRule.hourly_rate));
  await mutate(owner, 'pricing_save', 'PUT', `/api/v1/owner/facilities/${EXPECTED.facilityId}/price-rules`,
    () => owner.getByRole('button', { name: 'Lưu cấu hình' }).click(), 'FACILITY_CONTINUE_PRICE_SAVE_FAILED');
  await verified('pricing_save');

  await owner.goto(`${baseURL}/owner/facilities/${EXPECTED.facilityId}/cancellation-policy`);
  await owner.locator('#cutoff-hours').fill(String(FACILITY_DEMO_DATA.cancellationPolicy.cutoff_hours));
  await mutate(owner, 'policy_save', 'PUT', `/api/v1/owner/facilities/${EXPECTED.facilityId}/cancellation-policy`,
    () => owner.getByRole('button', { name: 'Lưu chính sách' }).click(), 'FACILITY_CONTINUE_POLICY_SAVE_FAILED');
  const configuration = { contact: savedContact,
    priceRules: await get(ownerContext, `/owner/facilities/${EXPECTED.facilityId}/price-rules`, 'FACILITY_CONTINUE_PRICE_READ_FAILED'),
    policy: await get(ownerContext, `/owner/facilities/${EXPECTED.facilityId}/cancellation-policy`, 'FACILITY_CONTINUE_POLICY_READ_FAILED') };
  assertExactConfiguration(configuration); await verified('policy_save'); await shot(owner, '01-configuration-verified');

  const guestContext = await browser.newContext();
  if ((await guestContext.request.get(`${apiBaseURL}/facilities/${EXPECTED.facilityId}`)).status() !== 404) throw new Error('FACILITY_CONTINUE_DRAFT_PUBLICLY_VISIBLE');
  await owner.goto(`${baseURL}/owner/facilities/${EXPECTED.facilityId}`);
  await owner.getByRole('button', { name: 'Gửi duyệt' }).click();
  await mutate(owner, 'facility_submit', 'POST', `/api/v1/owner/facilities/${EXPECTED.facilityId}/submit`,
    () => owner.getByRole('button', { name: 'Xác nhận gửi duyệt' }).click(), 'FACILITY_CONTINUE_SUBMIT_FAILED');
  const pending = await get(ownerContext, `/owner/facilities/${EXPECTED.facilityId}`, 'FACILITY_CONTINUE_PENDING_READ_FAILED');
  assertExactFacility(pending.data, { facilityId: EXPECTED.facilityId, ownerId: EXPECTED.ownerId, status: 'PENDING' });
  await verified('facility_submit'); await shot(owner, '02-facility-pending');

  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const admin = await adminContext.newPage(); await login(admin, 'booking-v3-demo-admin@example.invalid', 'ADMIN');
  const adminSession = await get(adminContext, '/auth/session', 'FACILITY_CONTINUE_ADMIN_SESSION_FAILED');
  if (String(adminSession?.data?.user?.id) !== EXPECTED.adminId || !adminSession?.data?.user?.capabilities?.includes('ADMIN')) {
    throw new Error('FACILITY_CONTINUE_ADMIN_IDENTITY_MISMATCH');
  }
  await admin.goto(`${baseURL}/admin/facilities/${EXPECTED.facilityId}`);
  await admin.getByText(`Mã cơ sở #${EXPECTED.facilityId}`, { exact: true }).waitFor();
  await admin.getByRole('button', { name: 'Phê duyệt', exact: true }).click();
  await mutate(admin, 'facility_approve', 'POST', `/api/v1/admin/facilities/${EXPECTED.facilityId}/approve`,
    () => admin.getByRole('button', { name: 'Xác nhận', exact: true }).click(), 'FACILITY_CONTINUE_APPROVAL_FAILED');
  const activeFacility = await get(ownerContext, `/owner/facilities/${EXPECTED.facilityId}`, 'FACILITY_CONTINUE_ACTIVE_READ_FAILED');
  assertExactFacility(activeFacility.data, { facilityId: EXPECTED.facilityId, ownerId: EXPECTED.ownerId, status: 'ACTIVE' });
  await verified('facility_approve'); await shot(admin, '03-facility-approved');

  const publicDetail = await readMutationJson(await guestContext.request.get(`${apiBaseURL}/facilities/${EXPECTED.facilityId}`), 'FACILITY_CONTINUE_PUBLIC_FAILED');
  assertPublicFacility(publicDetail, { facilityId: EXPECTED.facilityId, courtId: EXPECTED.courtId });
  const guest = await guestContext.newPage(); await guest.goto(`${baseURL}/facilities/${EXPECTED.facilityId}`);
  await guest.getByRole('heading', { name: FACILITY_DEMO_DATA.facility.name }).waitFor(); await shot(guest, '04-public-facility');
  await admin.goto(`${baseURL}/owner/facilities`); await assertAccessDenied(admin);
  await save({ ...checkpoint, phase: 'COMPLETE' }); evidence.result = 'PASS';
  console.log('BOOKING V3 FACILITY DEMO CONTINUATION: PASS'); console.log(`FACILITY ID: ${EXPECTED.facilityId}`); console.log(`COURT ID: ${EXPECTED.courtId}`);
} catch (error) {
  if (checkpoint && currentOperation) await save(mutationState(checkpoint, currentOperation, 'RESULT_UNKNOWN', { safe_error: String(error?.message || error).slice(0, 120) }));
  evidence.result = 'BLOCKED'; evidence.error = String(error?.message || error).replace(/[^A-Z0-9_#/:. -]/gi, '_').slice(0, 220);
  console.error('BOOKING V3 FACILITY DEMO CONTINUATION: BLOCKED'); console.error(`SAFE ERROR: ${evidence.error}`); console.error(`CHECKPOINT: ${checkpointPath}`); process.exitCode = 1;
} finally {
  await writeFile(resolve(evidenceDir, 'result.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  await browser?.close().catch(() => {});
}
