import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { mutationState, readCheckpoint, writeCheckpointAtomic } from './live-owner-onboarding-support.js';
import { observeMutation, readMutationJson } from './live-facility-e2e-support.js';
import { assertBookingActor, assertDirectCreate, assertDirectDetail, assertMutationAllowed, assertOwnerConfirm,
  summarizeCreateEnvelope } from './live-booking-v3-e2e-support.js';
import { assertFacility6Approval, assertFacility6Delta, assertFacility6Manifest,
  assertFacility6Readiness, manifestDelta, selectFacility6Slots } from './live-booking-v3-facility6-support.js';

const baseURL = 'http://localhost:5173';
const api = 'http://localhost:3000/api/v1';
const manifestDir = resolve('../backend/.booking-v3-demo');
const readinessPath = resolve(manifestDir, 'booking_v3_facility6_e2e_readiness.json');
const ownerCheckpointPath = resolve('test-results', 'owner_capability_recovery_46d6c709-6298-42ba-a7b4-6320b38df7c7', 'checkpoint.json');
const runId = `booking_v3_facility6_${randomUUID()}`;
const evidenceDir = resolve('test-results', runId);
const checkpointPath = resolve(evidenceDir, 'checkpoint.json');
let checkpoint, currentOperation, browser;
const result = { run_id: runId, result: 'NOT_RUN', target: { facility_id: '6', court_id: '16', customer_id: '3' }, exact_ids: {}, screenshots: [] };

const save = async value => { checkpoint = { ...value, updated_at: new Date().toISOString() }; await writeCheckpointAtomic(checkpointPath, checkpoint); };
const shot = async (page, name) => { const path = resolve(evidenceDir, `${name}.png`); await page.screenshot({ path, fullPage: true }); result.screenshots.push(path); };
const get = async (context, path, code) => readMutationJson(await context.request.get(`${api}${path}`), code);
const localDate = instant => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
const localTime = instant => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(instant));

async function readReadiness() {
  const evidence = JSON.parse(await readFile(readinessPath, 'utf8'));
  assertFacility6Readiness(evidence);
  return evidence;
}
async function activeManifest() {
  const files = (await readdir(manifestDir)).filter(name => /^demo_manual_[\w-]+\.json$/.test(name));
  const rows = await Promise.all(files.map(async name => ({ name, stat: await stat(resolve(manifestDir, name)) })));
  rows.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  if (!rows.length) throw new Error('FACILITY6_ACTIVE_MANIFEST_MISSING');
  const manifest = JSON.parse(await readFile(resolve(manifestDir, rows[0].name), 'utf8'));
  assertFacility6Manifest(manifest);
  return manifest;
}
async function waitForDelta(baseline, bookingId, phase) {
  const deadline = Date.now() + 20_000;
  let lastError;
  while (Date.now() < deadline) {
    try { const manifest = await activeManifest(); assertFacility6Delta(baseline, manifest, bookingId, phase); return manifest; }
    catch (error) { lastError = error; await new Promise(resolveDelay => setTimeout(resolveDelay, 500)); }
  }
  throw lastError || new Error('FACILITY6_MANIFEST_DELTA_TIMEOUT');
}
async function servers() {
  for (const path of ['/health', '/ready']) {
    const response = await fetch(`${api}${path}`, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`FACILITY6_BACKEND_${path.slice(1).toUpperCase()}_FAILED`);
  }
  if (!(await fetch(baseURL, { signal: AbortSignal.timeout(5_000) })).ok) throw new Error('FACILITY6_FRONTEND_UNAVAILABLE');
}
async function login(page, email, label) {
  await page.goto(`${baseURL}/login`);
  await page.locator('form').locator('input[name="email"]').fill(email);
  await page.bringToFront();
  console.log(`${label}_PASSWORD_INPUT_REQUIRED: Enter the password directly in Chromium and submit within 180 seconds.`);
  await page.waitForURL(url => url.pathname !== '/login', { timeout: 180_000 });
}
async function begin(operation) {
  assertMutationAllowed(checkpoint, operation);
  currentOperation = operation;
  await save(mutationState(checkpoint, operation, 'INTENT_RECORDED'));
}
async function verified(operation, details = {}) {
  await save(mutationState(checkpoint, operation, 'VERIFIED', details));
  currentOperation = null;
}

assertFacility6Approval(process.env.BOOKING_V3_FACILITY6_LIVE_APPROVAL, process.env.BOOKING_V3_FACILITY6_WRITE_CONFIRMATION,
  process.env.BOOKING_V3_FACILITY6_SIMULATED_DEPOSIT_DECLARATION);
await mkdir(evidenceDir, { recursive: true });
try {
  const ownerCheckpoint = await readCheckpoint(ownerCheckpointPath);
  if (ownerCheckpoint?.phase !== 'COMPLETE' || ownerCheckpoint?.operations?.capability?.status !== 'VERIFIED'
    || ownerCheckpoint?.operations?.capability?.owner !== true || ownerCheckpoint?.operations?.capability?.admin !== false
    || !ownerCheckpoint?.email) throw new Error('FACILITY6_OWNER_SOURCE_INVALID');
  const readiness = await readReadiness();
  result.deposit = { mode: 'DEMO_ONLY', real_transfer: false };
  await servers();
  const baselineManifest = await activeManifest();
  await save({ run_id: runId, phase: 'PREFLIGHT_VERIFIED', database_identity: readiness.database_identity,
    backup_sha256: process.env.BOOKING_V3_FACILITY6_BACKUP_SHA256, operations: {
      booking_create: { status: 'NOT_STARTED' }, owner_confirm: { status: 'NOT_STARTED' },
    }, exact_ids: { facility_id: '6', court_id: '16' } });

  browser = await chromium.launch({ headless: false });
  const customerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const customer = await customerContext.newPage();
  await login(customer, ownerCheckpoint.email, 'CUSTOMER');
  assertBookingActor(await get(customerContext, '/auth/session', 'FACILITY6_CUSTOMER_SESSION_FAILED'),
    await get(customerContext, '/users/me', 'FACILITY6_CUSTOMER_PROFILE_FAILED'));
  const facility = await get(customerContext, '/facilities/6', 'FACILITY6_DETAIL_FAILED');
  const court = facility.data.courts.find(item => String(item.id) === '16');
  if (!court || facility.data.price_rules.length !== 1 || String(facility.data.price_rules[0].hourly_rate) !== '60000') {
    throw new Error('FACILITY6_BOOKING_CONFIGURATION_INVALID');
  }
  const now = Date.parse(facility.meta.server_time), availability = [];
  for (let offset = 1; offset <= 30; offset += 1) {
    const date = localDate(now + offset * 86_400_000);
    const response = await customerContext.request.get(`${api}/courts/16/availability?date=${date}`);
    if (response.ok()) availability.push({ date, envelope: await response.json() });
  }
  const selection = selectFacility6Slots(availability, now), createRequestId = randomUUID();
  await save({ ...checkpoint, phase: 'SLOT_VERIFIED', selection, create_request_id: createRequestId });

  await customer.goto(`${baseURL}/facilities/6`);
  const courtButton = customer.locator('.fd-courts button').filter({ hasText: court.name });
  await courtButton.click();
  await customer.getByLabel('Chọn ngày').fill(selection.date);
  for (const index of selection.indices) {
    const slot = customer.locator('.fd-slot').nth(index);
    await slot.waitFor();
    if (!(await slot.getAttribute('aria-label'))?.includes(localTime(selection.slots[index - selection.indices[0]].start_at))) {
      throw new Error('FACILITY6_UI_SLOT_MISMATCH');
    }
    await slot.click();
  }
  await customer.getByRole('button', { name: /Tiếp tục đặt sân/ }).click();
  await customer.getByRole('heading', { name: 'Xác nhận đặt sân' }).waitFor();
  for (const amount of ['60.000 ₫', '18.000 ₫', '42.000 ₫']) await customer.getByText(amount, { exact: true }).first().waitFor();
  await customer.evaluate(value => history.replaceState({ ...history.state, bookingV3DirectCreate: value }, ''), {
    create_request_id: createRequestId, outcome: 'pending', intent: { facility_id: '6', court_id: '16', start_at: selection.start_at, end_at: selection.end_at },
  });
  await readReadiness();
  await activeManifest();
  await begin('booking_create');
  const observed = await observeMutation(customer, { method: 'POST', pathname: '/api/v1/bookings',
    action: () => customer.getByRole('button', { name: 'Xác nhận đặt sân', exact: true }).click() });
  const createBody = await readMutationJson(observed.response, 'FACILITY6_BOOKING_CREATE_FAILED');
  let bookingId;
  try { bookingId = assertDirectCreate(createBody, { createRequestId, courtId: '16', selection }); }
  catch (error) { result.create_response = { http_status: observed.response.status(), shape: summarizeCreateEnvelope(createBody) }; throw error; }
  const exact = { bookingId, courtId: '16', selection };
  assertDirectDetail(await get(customerContext, `/bookings/${bookingId}`, 'FACILITY6_CUSTOMER_DETAIL_FAILED'), exact);
  const createdManifest = await waitForDelta(baselineManifest, bookingId, 'PENDING_CONFIRMATION');
  result.exact_ids = { booking_id: bookingId, booking_slot_ids: manifestDelta(baselineManifest, createdManifest, 'booking_slots'),
    court_slot_locks: manifestDelta(baselineManifest, createdManifest, 'court_slot_locks'),
    reconciliation_event_ids: manifestDelta(baselineManifest, createdManifest, 'booking_reconciliation_events'),
    notification_ids: manifestDelta(baselineManifest, createdManifest, 'notifications') };
  await verified('booking_create', { booking_id: bookingId });
  await shot(customer, '01-booking-pending');

  const ownerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const owner = await ownerContext.newPage();
  await login(owner, ownerCheckpoint.email, 'OWNER');
  assertBookingActor(await get(ownerContext, '/auth/session', 'FACILITY6_OWNER_SESSION_FAILED'),
    await get(ownerContext, '/users/me', 'FACILITY6_OWNER_PROFILE_FAILED'));
  assertDirectDetail(await get(ownerContext, `/owner/bookings/${bookingId}`, 'FACILITY6_OWNER_DETAIL_FAILED'), exact);
  await owner.goto(`${baseURL}/owner/bookings/${bookingId}`);
  await owner.getByRole('button', { name: 'Xác nhận đã nhận tiền cọc' }).click();
  await begin('owner_confirm');
  const confirmation = await observeMutation(owner, { method: 'POST', pathname: `/api/v1/owner/bookings/${bookingId}/confirm`,
    action: () => owner.getByRole('button', { name: 'Xác nhận đã nhận tiền', exact: true }).click() });
  assertOwnerConfirm(await readMutationJson(confirmation.response, 'FACILITY6_OWNER_CONFIRM_FAILED'), bookingId);
  assertDirectDetail(await get(ownerContext, `/owner/bookings/${bookingId}`, 'FACILITY6_OWNER_CONFIRMED_FAILED'), exact, 'CONFIRMED');
  assertDirectDetail(await get(customerContext, `/bookings/${bookingId}`, 'FACILITY6_CUSTOMER_CONFIRMED_FAILED'), exact, 'CONFIRMED');
  const confirmedManifest = await waitForDelta(baselineManifest, bookingId, 'CONFIRMED');
  result.exact_ids.reconciliation_event_ids = manifestDelta(baselineManifest, confirmedManifest, 'booking_reconciliation_events');
  result.exact_ids.notification_ids = manifestDelta(baselineManifest, confirmedManifest, 'notifications');
  await verified('owner_confirm');
  await customer.goto(`${baseURL}/bookings/${bookingId}`);
  await customer.getByText('Đã xác nhận', { exact: true }).first().waitFor();
  await shot(customer, '02-booking-confirmed');
  await save({ ...checkpoint, phase: 'COMPLETE' });
  result.result = 'PASS';
  console.log(`FACILITY #6 BOOKING V3 E2E: PASS\nBOOKING ID: ${bookingId}`);
} catch (error) {
  if (checkpoint && currentOperation) await save(mutationState(checkpoint, currentOperation, 'RESULT_UNKNOWN', { safe_error: String(error?.message || error).slice(0, 120) }));
  result.result = 'BLOCKED';
  result.error = String(error?.message || error).replace(/[^A-Z0-9_#/:. -]/gi, '_').slice(0, 220);
  process.exitCode = 1;
  console.error(`FACILITY #6 BOOKING V3 E2E: BLOCKED\nSAFE ERROR: ${result.error}\nCHECKPOINT: ${checkpointPath}`);
} finally {
  await writeFile(resolve(evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  await browser?.close().catch(() => {});
}
