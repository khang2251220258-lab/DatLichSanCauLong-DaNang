import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { mutationState, readCheckpoint, writeCheckpointAtomic } from './live-owner-onboarding-support.js';
import { observeMutation, readMutationJson } from './live-facility-e2e-support.js';
import { BOOKING_V3_DEMO_TARGET as TARGET, assertBookingActor, assertBookingDemoConfirmation,
  assertBookingDemoApproval, assertBookingDemoManifest, assertBookingGraph, assertDirectCreate, assertDirectDetail,
  assertFacilitySource, assertMutationAllowed, assertOwnerConfirm, directCreateRecoveryState,
  bookingManifestDelta, selectFutureContiguousSlots, summarizeCreateEnvelope } from './live-booking-v3-e2e-support.js';

const baseURL = 'http://localhost:5173'; const api = 'http://localhost:3000/api/v1';
const sourceDir = resolve('test-results', TARGET.facilityRunId); const manifestDir = resolve('../backend/.booking-v3-demo');
const readinessEvidencePath = resolve('../backend/.booking-v3-demo/booking_v3_booking_readiness.json');
const ownerCheckpointPath = resolve('test-results', 'owner_capability_recovery_46d6c709-6298-42ba-a7b4-6320b38df7c7', 'checkpoint.json');
const runId = `booking_v3_demo_${randomUUID()}`; const evidenceDir = resolve('test-results', runId);
const checkpointPath = resolve(evidenceDir, 'checkpoint.json'); let checkpoint; let currentOperation; let browser;
const result = { run_id: runId, source_run_id: TARGET.facilityRunId, result: 'NOT_RUN', exact_ids: {}, screenshots: [] };
const save = async value => { checkpoint = { ...value, updated_at: new Date().toISOString() }; await writeCheckpointAtomic(checkpointPath, checkpoint); };
const shot = async (page, name) => { const path = resolve(evidenceDir, `${name}.png`); await page.screenshot({ path, fullPage: true }); result.screenshots.push(path); };
const get = async (context, path, code) => readMutationJson(await context.request.get(`${api}${path}`), code);
let provenance;
async function refreshReadiness() {
  const readinessEvidence = JSON.parse(await readFile(readinessEvidencePath, 'utf8'));
  provenance = { ...provenance, readinessEvidence, readinessNow: Date.now() };
  return readinessEvidence;
}
async function activeManifest(clean = false) {
  const files = (await readdir(manifestDir)).filter(name => /^demo_manual_[\w-]+\.json$/.test(name));
  const rows = await Promise.all(files.map(async name => ({ name, stat: await stat(resolve(manifestDir, name)) })));
  rows.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs); if (!rows.length) throw new Error('DEMO_ACTIVE_MANIFEST_MISSING');
  const manifest = JSON.parse(await readFile(resolve(manifestDir, rows[0].name), 'utf8'));
  assertBookingDemoManifest(manifest, TARGET, { requireClean: clean, ...provenance }); return { name: rows[0].name, manifest };
}
async function servers() {
  const health = await fetch(`${api}/health`, { signal: AbortSignal.timeout(5000) });
  if (!health.ok || (await health.json())?.success !== true) throw new Error('BOOKING_V3_DEMO_BACKEND_UNAVAILABLE');
  if (!(await fetch(baseURL, { signal: AbortSignal.timeout(5000) })).ok) throw new Error('BOOKING_V3_DEMO_FRONTEND_UNAVAILABLE');
}
async function login(page, email, label) {
  await page.goto(`${baseURL}/login`); await page.getByLabel('Email').fill(email); await page.bringToFront();
  console.log(`${label}_PASSWORD_INPUT_REQUIRED: Enter the password directly in Chromium and submit.`);
  await page.waitForURL(url => url.pathname !== '/login', { timeout: 300_000 });
}
async function begin(operation) { assertMutationAllowed(checkpoint, operation); currentOperation = operation; await save(mutationState(checkpoint, operation, 'INTENT_RECORDED')); }
async function verified(operation, details = {}) { await save(mutationState(checkpoint, operation, 'VERIFIED', details)); currentOperation = null; }
const localTime = iso => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const localDate = instant => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));

assertBookingDemoConfirmation(process.env.BOOKING_V3_DEMO_WRITE_CONFIRMATION);
assertBookingDemoApproval(process.env.BOOKING_V3_DEMO_LIVE_APPROVAL);
await mkdir(evidenceDir, { recursive: true });
try {
  const sourceCheckpoint = await readCheckpoint(resolve(sourceDir, 'checkpoint.json'));
  const sourceResult = JSON.parse(await readFile(resolve(sourceDir, 'result.json'), 'utf8'));
  const ownerCheckpoint = await readCheckpoint(ownerCheckpointPath);
  if (ownerCheckpoint?.phase !== 'COMPLETE' || String(ownerCheckpoint?.request_id) !== TARGET.ownerRequestId
    || ownerCheckpoint?.operations?.capability?.status !== 'VERIFIED' || ownerCheckpoint?.operations?.capability?.owner !== true
    || ownerCheckpoint?.operations?.capability?.admin !== false || !ownerCheckpoint?.email) {
    throw new Error('BOOKING_V3_DEMO_OWNER_SOURCE_INVALID');
  }
  provenance = { sourceCheckpoint, sourceResult };
  await refreshReadiness();
  assertFacilitySource(sourceCheckpoint, sourceResult); await servers(); const active = await activeManifest(true);
  const baselineManifest = active.manifest;
  checkpoint = { run_id: runId, source_run_id: TARGET.facilityRunId, launcher_manifest: active.name,
    database_identity: { database: TARGET.database, oid: TARGET.oid, fingerprint: TARGET.fingerprint },
    actor_user_id: TARGET.userId, exact_ids: { facility_id: TARGET.facilityId, court_id: TARGET.courtId },
    phase: 'PREFLIGHT_VERIFIED', operations: { booking_create: { status: 'NOT_STARTED' }, owner_confirm: { status: 'NOT_STARTED' } },
    created_at: new Date().toISOString() }; await save(checkpoint);

  browser = await chromium.launch({ headless: false });
  const customerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } }); const customer = await customerContext.newPage();
  await login(customer, ownerCheckpoint.email, 'CUSTOMER');
  assertBookingActor(await get(customerContext, '/auth/session', 'BOOKING_DEMO_SESSION_FAILED'), await get(customerContext, '/users/me', 'BOOKING_DEMO_PROFILE_FAILED'));
  const facility = await readMutationJson(await customerContext.request.get(`${api}/facilities/${TARGET.facilityId}`), 'BOOKING_DEMO_FACILITY_FAILED');
  const now = Date.parse(facility?.meta?.server_time); const availability = [];
  for (let offset = 1; offset <= 30; offset += 1) {
    const date = localDate(now + offset * 86400000);
    const response = await customerContext.request.get(`${api}/courts/${TARGET.courtId}/availability?date=${date}`);
    if (response.ok()) availability.push({ date, envelope: await response.json() });
  }
  const selection = selectFutureContiguousSlots(availability, now); const createRequestId = randomUUID();
  await save({ ...checkpoint, selection, create_request_id: createRequestId, phase: 'SLOT_VERIFIED' });
  await customer.goto(`${baseURL}/facilities/${TARGET.facilityId}`); const dateInput = customer.locator('input[type=date]'); await dateInput.fill(selection.date);
  await customer.locator('.fd-slot').nth(selection.indices[0]).waitFor();
  for (let i = 0; i < 2; i += 1) {
    const slot = customer.locator('.fd-slot').nth(selection.indices[i]);
    const label = await slot.getAttribute('aria-label'); if (!label?.includes(localTime(selection.slots[i].start_at))) throw new Error('BOOKING_V3_DEMO_UI_SLOT_MISMATCH');
    await slot.click();
  }
  await customer.getByRole('button', { name: /Tiếp tục đặt sân/ }).click(); await customer.getByRole('heading', { name: 'Xác nhận đặt sân' }).waitFor();
  const directIntent = directCreateRecoveryState(createRequestId, selection);
  await customer.evaluate(value => history.replaceState({ ...history.state, bookingV3DirectCreate: value }, ''), directIntent);
  await refreshReadiness();
  await activeManifest(true);
  await begin('booking_create');
  const observed = await observeMutation(customer, { method: 'POST', pathname: '/api/v1/bookings', action: () => customer.getByRole('button', { name: 'Xác nhận đặt sân', exact: true }).click() });
  const createBody = await readMutationJson(observed.response, 'BOOKING_V3_DEMO_CREATE_FAILED');
  let bookingId;
  try { bookingId = assertDirectCreate(createBody, { createRequestId, courtId: TARGET.courtId, selection }); }
  catch (error) { result.create_response = { http_status: observed.response.status(), shape: summarizeCreateEnvelope(createBody) }; throw error; }
  const exact = { bookingId, courtId: TARGET.courtId, selection };
  assertDirectDetail(await get(customerContext, `/bookings/${bookingId}`, 'BOOKING_V3_DEMO_CUSTOMER_DETAIL_FAILED'), exact);
  const createdManifest = (await activeManifest()).manifest; assertBookingGraph(createdManifest, exact, 'PENDING_CONFIRMATION');
  const graph = Object.fromEntries(['booking_slots','court_slot_locks','booking_reconciliation_events','notifications']
    .map(collection => [collection, bookingManifestDelta(baselineManifest, createdManifest, collection)]));
  result.exact_ids.booking_id = bookingId; result.exact_ids.booking_slot_ids = graph.booking_slots;
  result.exact_ids.court_slot_locks = graph.court_slot_locks;
  await save({ ...checkpoint, exact_ids: { ...checkpoint.exact_ids, booking_id: bookingId,
    booking_slot_ids: graph.booking_slots, court_slot_locks: graph.court_slot_locks,
    reconciliation_event_ids: graph.booking_reconciliation_events, notification_ids: graph.notifications } });
  await verified('booking_create', { booking_id: bookingId }); await shot(customer, '01-booking-pending');

  const ownerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } }); const owner = await ownerContext.newPage();
  await login(owner, ownerCheckpoint.email, 'OWNER'); assertBookingActor(await get(ownerContext, '/auth/session', 'BOOKING_DEMO_OWNER_SESSION_FAILED'), await get(ownerContext, '/users/me', 'BOOKING_DEMO_OWNER_PROFILE_FAILED'));
  assertDirectDetail(await get(ownerContext, `/owner/bookings/${bookingId}`, 'BOOKING_DEMO_OWNER_DETAIL_FAILED'), exact);
  await owner.goto(`${baseURL}/owner/bookings/${bookingId}`); await owner.getByRole('button', { name: 'Xác nhận đã nhận tiền cọc' }).click();
  await begin('owner_confirm');
  const confirmation = await observeMutation(owner, { method: 'POST', pathname: `/api/v1/owner/bookings/${bookingId}/confirm`, action: () => owner.getByRole('button', { name: 'Xác nhận đã nhận tiền', exact: true }).click() });
  assertOwnerConfirm(await readMutationJson(confirmation.response, 'BOOKING_V3_DEMO_CONFIRM_FAILED'), bookingId);
  assertDirectDetail(await get(ownerContext, `/owner/bookings/${bookingId}`, 'BOOKING_DEMO_OWNER_CONFIRMED_FAILED'), exact, 'CONFIRMED');
  assertDirectDetail(await get(customerContext, `/bookings/${bookingId}`, 'BOOKING_DEMO_CUSTOMER_CONFIRMED_FAILED'), exact, 'CONFIRMED');
  const confirmedManifest = (await activeManifest()).manifest; assertBookingGraph(confirmedManifest, exact, 'CONFIRMED');
  await save({ ...checkpoint, exact_ids: { ...checkpoint.exact_ids,
    reconciliation_event_ids: bookingManifestDelta(baselineManifest, confirmedManifest, 'booking_reconciliation_events'),
    notification_ids: bookingManifestDelta(baselineManifest, confirmedManifest, 'notifications') } });
  await verified('owner_confirm');
  await customer.reload(); await customer.getByText('Đã xác nhận', { exact: true }).first().waitFor(); await shot(customer, '02-booking-confirmed');
  await save({ ...checkpoint, phase: 'COMPLETE' }); result.result = 'PASS'; console.log(`BOOKING V3 DIRECT DEMO: PASS\nBOOKING ID: ${bookingId}`);
} catch (error) {
  if (checkpoint && currentOperation) await save(mutationState(checkpoint, currentOperation, 'RESULT_UNKNOWN', { safe_error: String(error?.message || error).slice(0, 120) }));
  result.result = 'BLOCKED'; result.error = String(error?.message || error).replace(/[^A-Z0-9_#/:. -]/gi, '_').slice(0, 220); process.exitCode = 1;
  console.error(`BOOKING V3 DIRECT DEMO: BLOCKED\nSAFE ERROR: ${result.error}\nCHECKPOINT: ${checkpointPath}`);
} finally {
  await writeFile(resolve(evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 }); await browser?.close().catch(() => {});
}
