import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const SECRET_KEY = /password|cookie|token|authorization|storage.?state|database.?url/i;
const SECRET_VALUE = /(?:postgres(?:ql)?:\/\/|bearer\s+|session=)/i;

export function assertSafeCheckpoint(value, path = 'checkpoint') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafeCheckpoint(item, `${path}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') {
    if (typeof value === 'string' && SECRET_VALUE.test(value)) throw new Error('E2E_CHECKPOINT_SECRET_VALUE_FORBIDDEN');
    return true;
  }
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) throw new Error('E2E_CHECKPOINT_SECRET_KEY_FORBIDDEN');
    assertSafeCheckpoint(item, `${path}.${key}`);
  }
  return true;
}

export async function writeCheckpointAtomic(path, checkpoint) {
  assertSafeCheckpoint(checkpoint);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(checkpoint, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
}

export async function readCheckpoint(path) {
  const checkpoint = JSON.parse(await readFile(path, 'utf8'));
  assertSafeCheckpoint(checkpoint);
  return checkpoint;
}

export async function assertAccessDenied(page) {
  await page.getByRole('heading', { name: 'Không có quyền truy cập' }).waitFor({ timeout: 15_000 });
  return true;
}

export function mutationState(checkpoint, operation, status, details = {}) {
  if (!['INTENT_RECORDED', 'VERIFIED', 'RESULT_UNKNOWN', 'NOT_STARTED'].includes(status)) {
    throw new Error('E2E_CHECKPOINT_STATUS_INVALID');
  }
  return {
    ...checkpoint,
    operations: { ...checkpoint.operations, [operation]: { status, ...details } },
    updated_at: new Date().toISOString(),
  };
}

function recordLocation(manifest, collection, id) {
  const expected = String(id);
  const created = manifest?.created_records?.[collection]?.map(String).includes(expected) === true;
  const baseline = manifest?.baseline_records?.[collection]?.map(String).includes(expected) === true;
  if (created && baseline) throw new Error('DEMO_CONTINUATION_RECORD_CLASSIFICATION_CONFLICT');
  if (created) return 'CREATED';
  if (baseline) return 'BASELINE';
  return 'MISSING';
}

function assertIdentity(manifest, expected) {
  const identity = manifest?.database_identity;
  if (identity?.database !== expected.database || String(identity?.oid) !== String(expected.oid)
    || identity?.fingerprint !== expected.fingerprint) {
    throw new Error('DEMO_CONTINUATION_DATABASE_IDENTITY_MISMATCH');
  }
}

export function assertActiveContinuationManifest(manifest, expected, now = Date.now()) {
  assertIdentity(manifest, expected);
  if (manifest?.status?.preflight !== 'PASS' || manifest?.status?.lock !== 'PASS'
    || manifest?.status?.runtime !== 'RUNNING' || manifest?.failures?.length) {
    throw new Error('DEMO_ACTIVE_MANIFEST_IDENTITY_INVALID');
  }
  const updatedAt = Date.parse(manifest.updated_at);
  if (!Number.isFinite(updatedAt) || now - updatedAt > 10_000 || updatedAt - now > 10_000) {
    throw new Error('DEMO_ACTIVE_MANIFEST_STALE');
  }
  return true;
}

export function assertContinuationProvenance({ source, sourceManifest, sourceManifestName, activeManifest, expected }) {
  if (!source || source.run_id !== expected.sourceRunId || source.request_id !== String(expected.requestId)
    || source.launcher_manifest !== sourceManifestName
    || source.operations?.registration?.status !== 'VERIFIED'
    || source.operations?.owner_request?.status !== 'VERIFIED'
    || source.operations?.owner_request?.request_id !== String(expected.requestId)
    || source.operations?.approval?.status !== 'NOT_STARTED') {
    throw new Error('SOURCE_CHECKPOINT_NOT_CONTINUABLE');
  }
  assertIdentity(sourceManifest, expected);
  assertIdentity(activeManifest, expected);

  const sourceUser = recordLocation(sourceManifest, 'users', expected.userId);
  const sourceRequest = recordLocation(sourceManifest, 'owner_requests', expected.requestId);
  if (sourceUser !== 'CREATED' || sourceRequest !== 'CREATED') {
    throw new Error('DEMO_CONTINUATION_SOURCE_PROVENANCE_MISSING');
  }

  const activeUser = recordLocation(activeManifest, 'users', expected.userId);
  const activeRequest = recordLocation(activeManifest, 'owner_requests', expected.requestId);
  if (activeUser === 'MISSING' || activeRequest === 'MISSING' || activeUser !== activeRequest) {
    throw new Error('DEMO_CONTINUATION_EXACT_IDS_MISSING');
  }
  if (recordLocation(activeManifest, 'owner_profiles', expected.userId) !== 'MISSING') {
    throw new Error('DEMO_CONTINUATION_ALREADY_APPROVED');
  }
  return { activeRecordScope: activeUser };
}

export function assertPostApprovalProvenance({ checkpoint, activeManifest, expected }) {
  if (!checkpoint || checkpoint.run_id !== expected.sourceRunId
    || checkpoint.request_id !== String(expected.requestId)
    || checkpoint.phase !== 'APPROVAL_VERIFIED'
    || checkpoint.operations?.approval?.status !== 'VERIFIED'
    || checkpoint.operations?.approval?.request_id !== String(expected.requestId)
    || checkpoint.operations?.capability?.status !== 'NOT_STARTED') {
    throw new Error('POST_APPROVAL_CHECKPOINT_NOT_RECOVERABLE');
  }
  assertIdentity(activeManifest, expected);
  const user = recordLocation(activeManifest, 'users', expected.userId);
  const request = recordLocation(activeManifest, 'owner_requests', expected.requestId);
  const profile = recordLocation(activeManifest, 'owner_profiles', expected.userId);
  if (user === 'MISSING' || request === 'MISSING' || user !== request) {
    throw new Error('POST_APPROVAL_EXACT_IDS_MISSING');
  }
  if (profile === 'MISSING') throw new Error('POST_APPROVAL_OWNER_PROFILE_MISSING');
  return { activeRecordScope: user, ownerProfileScope: profile };
}

export function assertContinuationCustomerSession(envelope, expected) {
  const user = envelope?.data?.user;
  if (!user || String(user.id) !== String(expected.userId) || user.email !== expected.email
    || user.role !== 'CUSTOMER' || !Array.isArray(user.capabilities)
    || !user.capabilities.includes('CUSTOMER') || user.capabilities.includes('OWNER')
    || user.capabilities.includes('ADMIN')) {
    throw new Error('DEMO_CONTINUATION_CUSTOMER_IDENTITY_MISMATCH');
  }
  return true;
}

function assertOwnerIdentity(user, expected) {
  if (!user || String(user.id) !== String(expected.userId) || user.email !== expected.email
    || !Array.isArray(user.capabilities) || !user.capabilities.includes('CUSTOMER')
    || !user.capabilities.includes('OWNER') || user.capabilities.includes('ADMIN')) {
    throw new Error('POST_APPROVAL_OWNER_IDENTITY_MISMATCH');
  }
  return true;
}

export function assertPostApprovalOwnerSession(envelope, expected) {
  return assertOwnerIdentity(envelope?.data?.user, expected);
}

export function assertPostApprovalOwnerProfile(envelope, expected) {
  return assertOwnerIdentity(envelope?.data, expected);
}

export function assertApprovedOwnerRequest(envelope, expected) {
  const rows = envelope?.data;
  if (!Array.isArray(rows)) throw new Error('POST_APPROVAL_REQUEST_RESPONSE_INVALID');
  const request = rows.find(item => String(item?.id) === String(expected.requestId));
  if (!request || String(request.user_id) !== String(expected.userId)) {
    throw new Error('POST_APPROVAL_REQUEST_OWNERSHIP_MISMATCH');
  }
  if (request.status !== 'APPROVED') throw new Error('POST_APPROVAL_REQUEST_NOT_APPROVED');
  return true;
}

export function assertPendingOwnerRequest(envelope, expected) {
  const rows = envelope?.data;
  if (!Array.isArray(rows)) throw new Error('DEMO_CONTINUATION_REQUEST_RESPONSE_INVALID');
  const request = rows.find(item => String(item?.id) === String(expected.requestId));
  if (!request || String(request.user_id) !== String(expected.userId)) {
    throw new Error('DEMO_CONTINUATION_REQUEST_OWNERSHIP_MISMATCH');
  }
  if (request.status !== 'PENDING') throw new Error('DEMO_CONTINUATION_REQUEST_NOT_PENDING');
  return true;
}

export function assertPendingBadgeSet({ total, pending, primary }) {
  if (!Number.isInteger(total) || !Number.isInteger(pending) || !Number.isInteger(primary)) {
    throw new Error('DEMO_CONTINUATION_REQUEST_UI_INVALID');
  }
  if (total < 1 || pending < 1 || primary !== 1) {
    throw new Error('DEMO_CONTINUATION_REQUEST_UI_PENDING_MISSING');
  }
  if (pending !== total) throw new Error('DEMO_CONTINUATION_REQUEST_UI_STATUS_CONFLICT');
  return true;
}

export async function assertPendingOwnerRequestUi(page, requestId, timeout = 15_000) {
  const exactId = String(requestId);
  if (!/^[1-9]\d*$/.test(exactId)) throw new Error('DEMO_CONTINUATION_REQUEST_ID_INVALID');
  const card = page.locator(`[data-owner-request-id="${exactId}"]`);
  await card.waitFor({ state: 'visible', timeout });
  await card.getByText(`#${exactId}`, { exact: true }).waitFor({ state: 'visible', timeout });
  const badges = card.locator('.or-badge');
  const pendingBadges = card.locator('.or-badge.PENDING');
  const primaryPendingBadge = card.locator('.or-card-head > .or-badge.PENDING');
  assertPendingBadgeSet({
    total: await badges.count(),
    pending: await pendingBadges.count(),
    primary: await primaryPendingBadge.count(),
  });
  await primaryPendingBadge.waitFor({ state: 'visible', timeout });
  return true;
}
