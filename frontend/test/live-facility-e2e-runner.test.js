import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import reconciliationFixtures from './fixtures/facility-create-reconciliation.json';
import {
  FACILITY_DEMO_CONFIRMATION, FACILITY_DEMO_DATA, assertDemoFacilityData,
  assertFacilityFormSnapshot,
  assertExactConfiguration, assertExactCourtList, assertExactFacility,
  assertFacilityDemoConfirmation, assertFacilityMutationAllowed,
  assertNoExistingDemoFacility, assertPublicFacility, observeMutation, readMutationJson, safeFormDiagnostics,
} from '../scripts/live-facility-e2e-support.js';

class FakePage {
  constructor() { this.listeners = new Map(); this.formResult = { valid: true, invalid_fields: [] }; this.alerts = []; }
  on(name, handler) { this.listeners.set(name, handler); }
  off(name, handler) { if (this.listeners.get(name) === handler) this.listeners.delete(name); }
  emit(name, value) { this.listeners.get(name)?.(value); }
  locator() { return { count: async () => 1, evaluate: async () => this.formResult }; }
  getByRole() { return { allTextContents: async () => this.alerts }; }
}
const request = (method = 'POST', path = '/api/v1/owner/facilities', failure = null) => ({
  method: () => method, url: () => `http://localhost:3000${path}`, failure: () => failure,
});
const response = (req, status = 201, body = { data: { id: 1 } }) => ({
  request: () => req, status: () => status, ok: () => status < 400, json: async () => body,
});

describe('live Facility E2E safety contract', () => {
  it('uses explicitly labelled simulated data that is booking-ready for Direct Contact', () => {
    expect(assertDemoFacilityData()).toBe(true);
    expect(FACILITY_DEMO_DATA.facility.description).toContain('KHÔNG LIÊN HỆ');
    expect(FACILITY_DEMO_DATA.contact.phone).toBe(FACILITY_DEMO_DATA.facility.phone);
  });

  it('requires the exact independent write confirmation', () => {
    expect(assertFacilityDemoConfirmation(FACILITY_DEMO_CONFIRMATION)).toBe(true);
    expect(() => assertFacilityDemoConfirmation()).toThrow('FACILITY_DEMO_WRITE_CONFIRMATION_MISSING');
    expect(() => assertFacilityDemoConfirmation('YES')).toThrow('FACILITY_DEMO_WRITE_CONFIRMATION_MISSING');
  });

  it('fails closed if the exact marker already exists', () => {
    expect(assertNoExistingDemoFacility({ data: [] }, '3')).toBe(true);
    expect(() => assertNoExistingDemoFacility({ data: [{ id: 4, name: FACILITY_DEMO_DATA.facility.name }] }, '3'))
      .toThrow('FACILITY_DEMO_MARKER_ALREADY_EXISTS');
  });

  it('requires exact owner, facility, court and DRAFT/PENDING/ACTIVE states', () => {
    const row = { id: 4, owner_id: 3, name: FACILITY_DEMO_DATA.facility.name, status: 'DRAFT' };
    expect(assertExactFacility(row, { facilityId: 4, ownerId: 3, status: 'DRAFT' })).toBe(true);
    expect(() => assertExactFacility({ ...row, owner_id: 2 }, { facilityId: 4, ownerId: 3, status: 'DRAFT' }))
      .toThrow('FACILITY_DEMO_EXACT_FACILITY_MISMATCH');
    const court = { id: 7, facility_id: 4, name: FACILITY_DEMO_DATA.court.name, status: 'ACTIVE' };
    expect(assertExactCourtList({ data: [court] }, { facilityId: 4 })).toEqual(court);
    expect(() => assertExactCourtList({ data: [court, { ...court, id: 8 }] }, { facilityId: 4 }))
      .toThrow('FACILITY_DEMO_EXACT_COURT_MISMATCH');
  });

  it('requires exact contact, one full-hours price rule and cancellation policy', () => {
    const input = {
      contact: { data: FACILITY_DEMO_DATA.contact },
      priceRules: { data: [{ id: 1, ...FACILITY_DEMO_DATA.priceRule }] },
      policy: { data: { id: 1, ...FACILITY_DEMO_DATA.cancellationPolicy } },
    };
    expect(assertExactConfiguration(input)).toBe(true);
    expect(() => assertExactConfiguration({ ...input, contact: { data: { ...FACILITY_DEMO_DATA.contact, zalo_contact: null } } }))
      .toThrow('FACILITY_DEMO_CONTACT_MISMATCH');
  });

  it('requires exact public Facility, Court and pricing after approval', () => {
    const envelope = { data: { id: 4, name: FACILITY_DEMO_DATA.facility.name,
      courts: [{ id: 7, name: FACILITY_DEMO_DATA.court.name }],
      price_rules: [{ id: 1, ...FACILITY_DEMO_DATA.priceRule }] } };
    expect(assertPublicFacility(envelope, { facilityId: 4, courtId: 7 })).toBe(true);
    expect(() => assertPublicFacility({ data: { ...envelope.data, courts: [] } }, { facilityId: 4, courtId: 7 }))
      .toThrow('FACILITY_DEMO_PUBLIC_CONTRACT_MISMATCH');
  });

  it('enforces mutation order and forbids automatic retry after intent or unknown result', () => {
    const operations = Object.fromEntries(['facility_create', 'court_create', 'contact_save', 'pricing_save',
      'policy_save', 'facility_submit', 'facility_approve'].map(key => [key, { status: 'NOT_STARTED' }]));
    expect(assertFacilityMutationAllowed({ operations }, 'facility_create')).toBe(true);
    expect(() => assertFacilityMutationAllowed({ operations }, 'court_create'))
      .toThrow('FACILITY_DEMO_PREREQUISITE_NOT_VERIFIED');
    operations.facility_create.status = 'RESULT_UNKNOWN';
    expect(() => assertFacilityMutationAllowed({ operations }, 'facility_create'))
      .toThrow('FACILITY_DEMO_MUTATION_RETRY_FORBIDDEN');
  });

  it('live runner has no registration, Owner Request, Booking, SQL or cleanup path', async () => {
    const runner = await readFile(resolve('scripts/run-live-facility-demo.js'), 'utf8');
    expect(runner).not.toContain('/register');
    expect(runner).not.toMatch(/owner-requests[^\n]*method:\s*['"]POST/);
    expect(runner).not.toMatch(/\/bookings(?:\/|['"`])/);
    expect(runner).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/i);
    expect(runner).not.toMatch(/cleanup|migrate|seed|reset/i);
    expect(runner).toContain('FACILITY_DEMO_WRITE_CONFIRMATION');
    expect(runner).toContain('assertFacilityMutationAllowed');
  });

  it('observes an exact successful POST without a listener race', async () => {
    const page = new FakePage(), req = request(), res = response(req);
    const result = await observeMutation(page, { method: 'POST', pathname: '/api/v1/owner/facilities', timeout: 10,
      action: async () => { page.emit('request', req); page.emit('response', res); } });
    expect(result.response).toBe(res);
    expect(result.request).toEqual({ method: 'POST', pathname: '/api/v1/owner/facilities' });
  });

  it('distinguishes no request, request failure, response timeout and wrong URL', async () => {
    const none = new FakePage();
    await expect(observeMutation(none, { method: 'POST', pathname: '/api/v1/owner/facilities', timeout: 1,
      action: async () => {} })).rejects.toThrow('FACILITY_DEMO_MUTATION_REQUEST_NOT_SENT');
    const failed = new FakePage(), failedRequest = request('POST', '/api/v1/owner/facilities', { errorText: 'net::ERR_FAILED' });
    await expect(observeMutation(failed, { method: 'POST', pathname: '/api/v1/owner/facilities', timeout: 5,
      action: async () => { failed.emit('request', failedRequest); failed.emit('requestfailed', failedRequest); } }))
      .rejects.toMatchObject({ message: 'FACILITY_DEMO_MUTATION_REQUEST_FAILED' });
    const timeout = new FakePage(), sent = request();
    await expect(observeMutation(timeout, { method: 'POST', pathname: '/api/v1/owner/facilities', timeout: 1,
      action: async () => timeout.emit('request', sent) })).rejects.toThrow('FACILITY_DEMO_MUTATION_RESPONSE_TIMEOUT');
    const wrong = new FakePage(), wrongRequest = request('POST', '/api/v1/owner/facilities/other');
    await expect(observeMutation(wrong, { method: 'POST', pathname: '/api/v1/owner/facilities', timeout: 1,
      action: async () => { wrong.emit('request', wrongRequest); wrong.emit('response', response(wrongRequest)); } }))
      .rejects.toThrow('FACILITY_DEMO_MUTATION_REQUEST_NOT_SENT');
  });

  it.each([400, 401, 403, 409, 500])('fails explicitly for HTTP %s instead of timing out', async status => {
    await expect(readMutationJson(response(request(), status), 'FACILITY_DEMO_CREATE_FAILED'))
      .rejects.toThrow(`FACILITY_DEMO_CREATE_FAILED_HTTP_${status}`);
  });

  it('accepts the exact successful mutation response without waiting for UI navigation', async () => {
    const body = { data: { id: 17 } };
    await expect(readMutationJson(response(request(), 201, body), 'FACILITY_DEMO_CREATE_FAILED')).resolves.toEqual(body);
  });

  it('collects only safe form validation diagnostics, never field values', async () => {
    const page = new FakePage();
    page.formResult = { valid: false, invalid_fields: ['district'] };
    page.alerts = ['Vui lòng chọn khu vực hợp lệ.'];
    expect(await safeFormDiagnostics(page)).toEqual({ form_count: 1, native_valid: false,
      invalid_fields: ['district'], alerts: ['Vui lòng chọn khu vực hợp lệ.'] });
  });

  it('runner records failure diagnostics before preserving unknown mutation state', async () => {
    const runner = await readFile(resolve('scripts/run-live-facility-demo.js'), 'utf8');
    const observe = runner.indexOf('observeMutation(owner');
    const diagnostics = runner.indexOf("record('Facility create diagnostics'");
    const screenshot = runner.indexOf("shot(owner, '01-facility-create-failed')");
    const unknown = runner.indexOf("mutationState(checkpoint, currentOperation, 'RESULT_UNKNOWN'");
    expect(observe).toBeGreaterThan(-1);
    expect(diagnostics).toBeGreaterThan(observe);
    expect(screenshot).toBeGreaterThan(diagnostics);
    expect(unknown).toBeGreaterThan(screenshot);
  });

  it('accepts only a stable, exact and natively valid Facility form snapshot', () => {
    const valid = { pathname: '/owner/facilities/new', heading_count: 1, form_count: 1,
      values: { ...FACILITY_DEMO_DATA.facility }, native_valid: true, invalid_fields: [], save_enabled: true };
    expect(assertFacilityFormSnapshot(valid)).toBe(true);
    expect(() => assertFacilityFormSnapshot({ ...valid, pathname: '/owner/facilities' }))
      .toThrow('FACILITY_DEMO_CREATE_ROUTE_NOT_READY');
    expect(() => assertFacilityFormSnapshot({ ...valid, heading_count: 0 }))
      .toThrow('FACILITY_DEMO_CREATE_FORM_NOT_READY');
    expect(() => assertFacilityFormSnapshot({ ...valid, values: { ...valid.values, name: '' } }))
      .toThrow('FACILITY_DEMO_FORM_VALUE_MISMATCH_NAME');
    expect(() => assertFacilityFormSnapshot({ ...valid, values: { ...valid.values, address: '' } }))
      .toThrow('FACILITY_DEMO_FORM_VALUE_MISMATCH_ADDRESS');
    expect(() => assertFacilityFormSnapshot({ ...valid, values: { ...valid.values, phone: '' } }))
      .toThrow('FACILITY_DEMO_FORM_VALUE_MISMATCH_PHONE');
    expect(() => assertFacilityFormSnapshot({ ...valid, native_valid: false, invalid_fields: ['name'] }))
      .toThrow('FACILITY_DEMO_CREATE_FORM_INVALID');
    expect(() => assertFacilityFormSnapshot({ ...valid, save_enabled: false }))
      .toThrow('FACILITY_DEMO_CREATE_SAVE_NOT_READY');
  });

  it('fails closed while auth/route loading has not rendered the exact create form', () => {
    const loading = { pathname: '/owner/facilities/new', heading_count: 0, form_count: 0,
      values: {}, native_valid: false, invalid_fields: [], save_enabled: false };
    expect(() => assertFacilityFormSnapshot(loading)).toThrow('FACILITY_DEMO_CREATE_FORM_NOT_READY');
  });

  it('detects the observed remount/reset shape and any value change before click', () => {
    const base = { pathname: '/owner/facilities/new', heading_count: 1, form_count: 1,
      values: { ...FACILITY_DEMO_DATA.facility }, native_valid: true, invalid_fields: [], save_enabled: true };
    const reset = { ...base, values: { ...base.values, name: '', address: '', phone: '', description: '' },
      native_valid: false, invalid_fields: ['name', 'address', 'phone'] };
    expect(() => assertFacilityFormSnapshot(reset)).toThrow('FACILITY_DEMO_FORM_VALUE_MISMATCH_NAME');
    expect(() => assertFacilityFormSnapshot({ ...base, values: { ...base.values, phone: '0900000099' } }))
      .toThrow('FACILITY_DEMO_FORM_VALUE_MISMATCH_PHONE');
  });

  it('verifies form values before recording mutation intent and observing the POST', async () => {
    const runner = await readFile(resolve('scripts/run-live-facility-demo.js'), 'utf8');
    const ready = runner.indexOf('fillAndVerifyFacilityForm(owner)');
    const intent = runner.indexOf("begin('facility_create')");
    const observer = runner.indexOf('observeMutation(owner');
    expect(ready).toBeGreaterThan(-1);
    expect(intent).toBeGreaterThan(ready);
    expect(observer).toBeGreaterThan(intent);
  });

  it('reconciles the historical unknown result separately without rewriting its checkpoint', async () => {
    const { checkpoint, reconciliation } = reconciliationFixtures[0];
    expect(checkpoint.operations.facility_create.status).toBe('RESULT_UNKNOWN');
    expect(reconciliation).toMatchObject({ reconciliation_status: 'NOT_APPLIED_VERIFIED',
      original_checkpoint_status: 'RESULT_UNKNOWN', original_checkpoint_preserved: true,
      authoritative_evidence: { facility_count: 0, court_count: 0, facility_marker_count: 0 },
      database_writes_performed_by_reconciliation: false });
  });

  it('reconciles E48 as not applied while preserving its RESULT_UNKNOWN checkpoint', async () => {
    const { checkpoint, reconciliation } = reconciliationFixtures[1];
    expect(checkpoint.operations.facility_create.status).toBe('RESULT_UNKNOWN');
    expect(reconciliation).toMatchObject({ reconciliation_status: 'NOT_APPLIED_VERIFIED',
      original_checkpoint_preserved: true,
      authoritative_evidence: { browser_observer: 'FACILITY_DEMO_MUTATION_REQUEST_NOT_SENT',
        facility_count: 0, court_count: 0, facility_marker_count: 0 },
      database_writes_performed_by_reconciliation: false });
  });
});
