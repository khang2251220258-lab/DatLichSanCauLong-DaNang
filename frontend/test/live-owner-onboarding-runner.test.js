import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertAccessDenied, assertActiveContinuationManifest, assertContinuationCustomerSession,
  assertApprovedOwnerRequest, assertContinuationProvenance, assertPendingBadgeSet, assertPendingOwnerRequest,
  assertPendingOwnerRequestUi, assertPostApprovalOwnerProfile, assertPostApprovalOwnerSession,
  assertPostApprovalProvenance, assertSafeCheckpoint, mutationState,
  writeCheckpointAtomic,
} from '../scripts/live-owner-onboarding-support.js';

const expected = {
  database: 'booking_v3_demo', oid: '17552', fingerprint: 'fingerprint',
  sourceRunId: 'source-run', userId: '3', requestId: '1',
};
const identity = { database: expected.database, oid: expected.oid, fingerprint: expected.fingerprint };
const source = {
  run_id: expected.sourceRunId, request_id: expected.requestId, launcher_manifest: 'source.json',
  operations: {
    registration: { status: 'VERIFIED' },
    owner_request: { status: 'VERIFIED', request_id: expected.requestId },
    approval: { status: 'NOT_STARTED' },
  },
};
const manifest = (scope = 'created_records') => ({
  database_identity: identity,
  baseline_records: { users: [], owner_requests: [], owner_profiles: [] },
  created_records: { users: [], owner_requests: [], owner_profiles: [] },
  [scope]: { users: ['3'], owner_requests: ['1'], owner_profiles: [] },
});

describe('live Owner onboarding runner safety', () => {
  it('accepts the in-place access denied boundary without requiring URL navigation', async () => {
    let requested;
    const page = { getByRole(role, options) {
      requested = { role, options };
      return { waitFor: async () => {} };
    } };
    await expect(assertAccessDenied(page)).resolves.toBe(true);
    expect(requested).toEqual({ role: 'heading', options: { name: 'Không có quyền truy cập' } });
  });

  it('records mutation intent and unknown result without retry semantics', () => {
    const base = { operations: {}, updated_at: 'earlier' };
    const intended = mutationState(base, 'owner_request', 'INTENT_RECORDED');
    const unknown = mutationState(intended, 'owner_request', 'RESULT_UNKNOWN', { reason: 'navigation_timeout' });
    expect(unknown.operations.owner_request).toEqual({ status: 'RESULT_UNKNOWN', reason: 'navigation_timeout' });
  });

  it('rejects passwords, cookies, tokens and database URLs from checkpoints', () => {
    expect(() => assertSafeCheckpoint({ password: 'hidden' })).toThrow(/SECRET_KEY/);
    expect(() => assertSafeCheckpoint({ cookie: 'hidden' })).toThrow(/SECRET_KEY/);
    expect(() => assertSafeCheckpoint({ nested: { access_token: 'hidden' } })).toThrow(/SECRET_KEY/);
    expect(() => assertSafeCheckpoint({ note: 'postgresql://user:secret@localhost/db' })).toThrow(/SECRET_VALUE/);
  });

  it('writes a safe checkpoint atomically without secret material', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'owner-onboarding-'));
    const path = join(directory, 'checkpoint.json');
    try {
      await writeCheckpointAtomic(path, { run_id: 'run-1', email: 'demo@example.invalid', operations: {} });
      const saved = await readFile(path, 'utf8');
      expect(saved).toContain('demo@example.invalid');
      expect(saved).not.toMatch(/password|cookie|token|postgresql:\/\//i);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('continuation runner cannot register a user or create an Owner Request', async () => {
    const source = await readFile(resolve('scripts/run-live-owner-onboarding-continuation.js'), 'utf8');
    expect(source).not.toContain('/register');
    expect(source).not.toMatch(/request\(['"]\/users\/me\/owner-requests['"],\s*\{\s*method:\s*['"]POST/);
    expect(source).toContain("EXPECTED_REQUEST_ID = '1'");
    expect(source).toContain("EXPECTED_USER_ID = '3'");
  });

  it('accepts exact IDs created by the active launcher with verified source provenance', () => {
    expect(assertContinuationProvenance({ source, sourceManifest: manifest(), sourceManifestName: 'source.json',
      activeManifest: manifest(), expected })).toEqual({ activeRecordScope: 'CREATED' });
  });

  it('accepts restarted-launcher baseline IDs only with a verified source checkpoint and source manifest', () => {
    expect(assertContinuationProvenance({ source, sourceManifest: manifest(), sourceManifestName: 'source.json',
      activeManifest: manifest('baseline_records'), expected })).toEqual({ activeRecordScope: 'BASELINE' });
  });

  it('fails closed when baseline IDs lack the source checkpoint or exact source manifest provenance', () => {
    expect(() => assertContinuationProvenance({ source: null, sourceManifest: manifest(), sourceManifestName: 'source.json',
      activeManifest: manifest('baseline_records'), expected })).toThrow('SOURCE_CHECKPOINT_NOT_CONTINUABLE');
    expect(() => assertContinuationProvenance({ source, sourceManifest: manifest('baseline_records'), sourceManifestName: 'source.json',
      activeManifest: manifest('baseline_records'), expected })).toThrow('DEMO_CONTINUATION_SOURCE_PROVENANCE_MISSING');
  });

  it('rejects mismatched checkpoint user provenance and request IDs', () => {
    const wrongUserSourceManifest = manifest();
    wrongUserSourceManifest.created_records.users = ['4'];
    expect(() => assertContinuationProvenance({ source, sourceManifest: wrongUserSourceManifest,
      sourceManifestName: 'source.json', activeManifest: manifest('baseline_records'), expected }))
      .toThrow('DEMO_CONTINUATION_SOURCE_PROVENANCE_MISSING');
    expect(() => assertContinuationProvenance({ source: { ...source, request_id: '2' }, sourceManifest: manifest(),
      sourceManifestName: 'source.json', activeManifest: manifest('baseline_records'), expected }))
      .toThrow('SOURCE_CHECKPOINT_NOT_CONTINUABLE');
  });

  it('rejects wrong database identity and contradictory record classification', () => {
    expect(() => assertContinuationProvenance({ source, sourceManifest: manifest(), sourceManifestName: 'source.json',
      activeManifest: { ...manifest('baseline_records'), database_identity: { ...identity, oid: '999' } }, expected }))
      .toThrow('DEMO_CONTINUATION_DATABASE_IDENTITY_MISMATCH');
    const conflicting = manifest('baseline_records');
    conflicting.created_records.users = ['3'];
    expect(() => assertContinuationProvenance({ source, sourceManifest: manifest(), sourceManifestName: 'source.json',
      activeManifest: conflicting, expected })).toThrow('DEMO_CONTINUATION_RECORD_CLASSIFICATION_CONFLICT');
  });

  it('blocks an already approved request before any approval mutation', () => {
    const active = manifest('baseline_records');
    active.baseline_records.owner_profiles = ['3'];
    expect(() => assertContinuationProvenance({ source, sourceManifest: manifest(), sourceManifestName: 'source.json',
      activeManifest: active, expected })).toThrow('DEMO_CONTINUATION_ALREADY_APPROVED');
  });

  it('requires the authenticated pre-approval Customer to be exact User #3', () => {
    const envelope = { data: { user: { id: '3', email: 'customer@example.invalid', role: 'CUSTOMER', capabilities: ['CUSTOMER'] } } };
    expect(assertContinuationCustomerSession(envelope, { userId: '3', email: 'customer@example.invalid' })).toBe(true);
    expect(() => assertContinuationCustomerSession({ data: { user: { ...envelope.data.user, id: '4' } } },
      { userId: '3', email: 'customer@example.invalid' })).toThrow('DEMO_CONTINUATION_CUSTOMER_IDENTITY_MISMATCH');
    expect(() => assertContinuationCustomerSession({ data: { user: { ...envelope.data.user, capabilities: ['CUSTOMER', 'OWNER'] } } },
      { userId: '3', email: 'customer@example.invalid' })).toThrow('DEMO_CONTINUATION_CUSTOMER_IDENTITY_MISMATCH');
  });

  it('requires exact Request #1 ownership and PENDING state', () => {
    const pending = { data: [{ id: '1', user_id: '3', status: 'PENDING' }] };
    expect(assertPendingOwnerRequest(pending, { userId: '3', requestId: '1' })).toBe(true);
    expect(() => assertPendingOwnerRequest({ data: [{ id: '1', user_id: '3', status: 'APPROVED' }] },
      { userId: '3', requestId: '1' })).toThrow('DEMO_CONTINUATION_REQUEST_NOT_PENDING');
    expect(() => assertPendingOwnerRequest({ data: [{ id: '1', user_id: '3', status: 'REJECTED' }] },
      { userId: '3', requestId: '1' })).toThrow('DEMO_CONTINUATION_REQUEST_NOT_PENDING');
    expect(() => assertPendingOwnerRequest({ data: [{ id: '1', user_id: '4', status: 'PENDING' }] },
      { userId: '3', requestId: '1' })).toThrow('DEMO_CONTINUATION_REQUEST_OWNERSHIP_MISMATCH');
  });

  it('verifies one or two consistent PENDING badges in the exact request card', async () => {
    const calls = [];
    const badgeLocator = count => ({ count: async () => count, waitFor: async options => calls.push(['wait', options]) });
    const id = { waitFor: async options => calls.push(['id', options]) };
    const card = {
      waitFor: async options => calls.push(['card', options]),
      getByText: (text, options) => { calls.push(['text', text, options]); return id; },
      locator: selector => {
        calls.push(['locator', selector]);
        if (selector === '.or-badge') return badgeLocator(2);
        if (selector === '.or-badge.PENDING') return badgeLocator(2);
        if (selector === '.or-card-head > .or-badge.PENDING') return badgeLocator(1);
        throw new Error(`Unexpected selector ${selector}`);
      },
    };
    const page = { locator: selector => { calls.push(['page', selector]); return card; } };
    await expect(assertPendingOwnerRequestUi(page, '1', 1234)).resolves.toBe(true);
    expect(calls).toContainEqual(['page', '[data-owner-request-id="1"]']);
    expect(calls).toContainEqual(['text', '#1', { exact: true }]);
    expect(calls).toContainEqual(['locator', '.or-badge']);
    expect(calls).toContainEqual(['locator', '.or-badge.PENDING']);
    expect(calls).toContainEqual(['locator', '.or-card-head > .or-badge.PENDING']);
    await expect(assertPendingOwnerRequestUi(page, '1 or *')).rejects.toThrow('DEMO_CONTINUATION_REQUEST_ID_INVALID');
    expect(assertPendingBadgeSet({ total: 1, pending: 1, primary: 1 })).toBe(true);
    expect(assertPendingBadgeSet({ total: 2, pending: 2, primary: 1 })).toBe(true);
  });

  it('fails closed for absent, contradictory or structurally invalid request badges', () => {
    expect(() => assertPendingBadgeSet({ total: 0, pending: 0, primary: 0 }))
      .toThrow('DEMO_CONTINUATION_REQUEST_UI_PENDING_MISSING');
    expect(() => assertPendingBadgeSet({ total: 2, pending: 1, primary: 1 }))
      .toThrow('DEMO_CONTINUATION_REQUEST_UI_STATUS_CONFLICT');
    expect(() => assertPendingBadgeSet({ total: 2, pending: 2, primary: 0 }))
      .toThrow('DEMO_CONTINUATION_REQUEST_UI_PENDING_MISSING');
    expect(() => assertPendingBadgeSet({ total: '2', pending: 2, primary: 1 }))
      .toThrow('DEMO_CONTINUATION_REQUEST_UI_INVALID');
  });

  it('rejects stale or inactive launcher manifests before Chromium or mutations', () => {
    const active = { ...manifest(), status: { preflight: 'PASS', lock: 'PASS', runtime: 'RUNNING' },
      failures: [], updated_at: new Date(100_000).toISOString() };
    expect(assertActiveContinuationManifest(active, expected, 105_000)).toBe(true);
    expect(() => assertActiveContinuationManifest(active, expected, 120_001)).toThrow('DEMO_ACTIVE_MANIFEST_STALE');
    expect(() => assertActiveContinuationManifest({ ...active, status: { ...active.status, runtime: 'STOPPED' } },
      expected, 105_000)).toThrow('DEMO_ACTIVE_MANIFEST_IDENTITY_INVALID');
  });

  it('places every approval click after verified identity and PENDING request reads', async () => {
    const runner = await readFile(resolve('scripts/run-live-owner-onboarding-continuation.js'), 'utf8');
    const identityCheck = runner.indexOf('assertContinuationCustomerSession(await sessionResponse.json()');
    const pendingCheck = runner.indexOf('assertPendingOwnerRequest(await requestResponse.json()');
    const apiCheckpoint = runner.indexOf("phase: 'API_REQUEST_VERIFIED'");
    const uiCheck = runner.indexOf('assertPendingOwnerRequestUi(customer, EXPECTED_REQUEST_ID)');
    const uiCheckpoint = runner.indexOf("phase: 'UI_REQUEST_VERIFIED'");
    const intent = runner.indexOf("'APPROVAL_SUBMITTING'");
    const approvalClick = runner.indexOf("getByRole('button', { name: 'Phê duyệt', exact: true }).click()");
    expect(identityCheck).toBeGreaterThan(-1);
    expect(pendingCheck).toBeGreaterThan(identityCheck);
    expect(apiCheckpoint).toBeGreaterThan(pendingCheck);
    expect(uiCheck).toBeGreaterThan(apiCheckpoint);
    expect(uiCheckpoint).toBeGreaterThan(uiCheck);
    expect(intent).toBeGreaterThan(uiCheckpoint);
    expect(approvalClick).toBeGreaterThan(intent);
    expect(runner.match(/APPROVAL_SUBMITTING/g)).toHaveLength(1);
  });

  it('captures UI verification failure evidence and never substitutes the first pending badge', async () => {
    const runner = await readFile(resolve('scripts/run-live-owner-onboarding-continuation.js'), 'utf8');
    expect(runner).toContain("screenshot(customer, '01-request-1-ui-verification-failed')");
    expect(runner).not.toContain("getByText(`Yêu cầu #${EXPECTED_REQUEST_ID}`");
    expect(runner).toContain('assertPendingOwnerRequestUi(customer, EXPECTED_REQUEST_ID)');
  });

  it('keeps the browser app and authenticated API on the same localhost site', async () => {
    const runner = await readFile(resolve('scripts/run-live-owner-onboarding-continuation.js'), 'utf8');
    const runbook = await readFile(resolve('../backend/docs/BOOKING_V3_DEMO_ENVIRONMENT.md'), 'utf8');
    expect(runner).toContain("const baseURL = 'http://localhost:5173'");
    expect(runner).toContain("const browserApiBaseURL = 'http://localhost:3000/api/v1'");
    expect(runner).not.toContain("customerContext.request.get('http://127.0.0.1:3000");
    expect(runbook).toContain("$env:VITE_API_BASE_URL = 'http://localhost:3000/api/v1'");
    expect(runbook).toContain('npm.cmd run dev -- --host localhost --port 5173 --strictPort');
  });

  it('accepts only the exact verified approval checkpoint with a tracked OwnerProfile', () => {
    const checkpoint = {
      run_id: 'approved-run', request_id: '1', phase: 'APPROVAL_VERIFIED',
      operations: { approval: { status: 'VERIFIED', request_id: '1' }, capability: { status: 'NOT_STARTED' } },
    };
    const active = manifest('baseline_records');
    active.created_records.owner_profiles = ['3'];
    expect(assertPostApprovalProvenance({ checkpoint, activeManifest: active,
      expected: { ...expected, sourceRunId: 'approved-run' } }))
      .toEqual({ activeRecordScope: 'BASELINE', ownerProfileScope: 'CREATED' });
    expect(() => assertPostApprovalProvenance({ checkpoint: { ...checkpoint, phase: 'API_REQUEST_VERIFIED' },
      activeManifest: active, expected: { ...expected, sourceRunId: 'approved-run' } }))
      .toThrow('POST_APPROVAL_CHECKPOINT_NOT_RECOVERABLE');
    const missingProfile = manifest('baseline_records');
    expect(() => assertPostApprovalProvenance({ checkpoint, activeManifest: missingProfile,
      expected: { ...expected, sourceRunId: 'approved-run' } }))
      .toThrow('POST_APPROVAL_OWNER_PROFILE_MISSING');
    expect(() => assertPostApprovalProvenance({ checkpoint, activeManifest: { ...active,
      database_identity: { ...identity, oid: '999' } }, expected: { ...expected, sourceRunId: 'approved-run' } }))
      .toThrow('DEMO_CONTINUATION_DATABASE_IDENTITY_MISMATCH');
  });

  it('requires a new exact Owner session/profile and an APPROVED owned request', () => {
    const owner = { id: '3', email: 'customer@example.invalid', capabilities: ['CUSTOMER', 'OWNER'] };
    expect(assertPostApprovalOwnerSession({ data: { user: owner } },
      { userId: '3', email: owner.email })).toBe(true);
    expect(assertPostApprovalOwnerProfile({ data: owner }, { userId: '3', email: owner.email })).toBe(true);
    for (const capabilities of [['CUSTOMER'], ['CUSTOMER', 'OWNER', 'ADMIN']]) {
      expect(() => assertPostApprovalOwnerSession({ data: { user: { ...owner, capabilities } } },
        { userId: '3', email: owner.email })).toThrow('POST_APPROVAL_OWNER_IDENTITY_MISMATCH');
    }
    const approved = { data: [{ id: '1', user_id: '3', status: 'APPROVED' }] };
    expect(assertApprovedOwnerRequest(approved, { userId: '3', requestId: '1' })).toBe(true);
    for (const status of ['PENDING', 'REJECTED']) {
      expect(() => assertApprovedOwnerRequest({ data: [{ ...approved.data[0], status }] },
        { userId: '3', requestId: '1' })).toThrow('POST_APPROVAL_REQUEST_NOT_APPROVED');
    }
    expect(() => assertApprovedOwnerRequest({ data: [{ ...approved.data[0], user_id: '4' }] },
      { userId: '3', requestId: '1' })).toThrow('POST_APPROVAL_REQUEST_OWNERSHIP_MISMATCH');
  });

  it('post-approval recovery cannot create or approve and verifies API before Owner UI access', async () => {
    const runner = await readFile(resolve('scripts/run-live-owner-capability-recovery.js'), 'utf8');
    expect(runner).not.toContain('/register');
    expect(runner).not.toContain('/approve');
    expect(runner).not.toMatch(/owner-requests[^'`]*['`],\s*\{\s*method:\s*['"]POST/);
    expect(runner).not.toContain('assertPendingOwnerRequest');
    const session = runner.indexOf('assertPostApprovalOwnerSession(');
    const profile = runner.indexOf('assertPostApprovalOwnerProfile(');
    const request = runner.indexOf('assertApprovedOwnerRequest(');
    const ownerPage = runner.indexOf("page.goto(`${baseURL}/owner/facilities`)");
    const adminPage = runner.indexOf("page.goto(`${baseURL}/admin/owner-requests`)");
    expect(session).toBeGreaterThan(-1);
    expect(profile).toBeGreaterThan(session);
    expect(request).toBeGreaterThan(profile);
    expect(ownerPage).toBeGreaterThan(request);
    expect(adminPage).toBeGreaterThan(ownerPage);
  });
});
