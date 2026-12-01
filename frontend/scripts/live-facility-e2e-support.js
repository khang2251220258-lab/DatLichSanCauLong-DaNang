export const FACILITY_DEMO_CONFIRMATION = 'CREATE_ONE_DEMO_FACILITY_VIA_UI';
export const FACILITY_DEMO_CONTINUATION_CONFIRMATION = 'CONTINUE_EXACT_DEMO_FACILITY_1_VIA_UI';

export const FACILITY_DEMO_DATA = Object.freeze({
  facility: Object.freeze({
    name: 'BOOKING_V3_DEMO_UI_FACILITY',
    address: '100 Đường Demo, Đà Nẵng (DỮ LIỆU MÔ PHỎNG)',
    district: 'Phường Hải Châu',
    phone: '0900000036',
    opening_time: '06:00',
    closing_time: '22:00',
    description: 'DỮ LIỆU MÔ PHỎNG phục vụ kiểm thử local. KHÔNG LIÊN HỆ hoặc chuyển tiền thật.',
  }),
  court: Object.freeze({ name: 'Sân Demo UI 01', description: 'DỮ LIỆU MÔ PHỎNG' }),
  contact: Object.freeze({ phone: '0900000036', zalo_contact: '0900000036' }),
  priceRule: Object.freeze({ start_time: '06:00', end_time: '22:00', hourly_rate: 80000 }),
  cancellationPolicy: Object.freeze({ cutoff_hours: 2 }),
});

const asId = value => String(value ?? '');

export function assertFacilityDemoConfirmation(value) {
  if (value !== FACILITY_DEMO_CONFIRMATION) throw new Error('FACILITY_DEMO_WRITE_CONFIRMATION_MISSING');
  return true;
}

export function assertFacilityDemoContinuationConfirmation(value) {
  if (value !== FACILITY_DEMO_CONTINUATION_CONFIRMATION) {
    throw new Error('FACILITY_DEMO_CONTINUATION_WRITE_CONFIRMATION_MISSING');
  }
  return true;
}

export function assertDemoFacilityData(data = FACILITY_DEMO_DATA) {
  const { facility, court, contact, priceRule, cancellationPolicy } = data;
  if (!facility?.name.startsWith('BOOKING_V3_DEMO_') || !facility.description.includes('DỮ LIỆU MÔ PHỎNG')
    || !facility.address.includes('DỮ LIỆU MÔ PHỎNG') || facility.phone !== contact?.phone
    || !/^\+?[0-9]{8,15}$/.test(contact?.phone || '') || !/^\+?[0-9]{8,15}$/.test(contact?.zalo_contact || '')
    || !court?.name || !Number.isSafeInteger(priceRule?.hourly_rate) || priceRule.hourly_rate <= 0
    || priceRule.start_time !== facility.opening_time || priceRule.end_time !== facility.closing_time
    || !Number.isInteger(cancellationPolicy?.cutoff_hours) || cancellationPolicy.cutoff_hours < 0
    || cancellationPolicy.cutoff_hours > 168) throw new Error('FACILITY_DEMO_DATA_INVALID');
  return true;
}

export function assertNoExistingDemoFacility(envelope, expectedOwnerId, name = FACILITY_DEMO_DATA.facility.name) {
  if (!Array.isArray(envelope?.data)) throw new Error('FACILITY_DEMO_OWNER_LIST_INVALID');
  const matches = envelope.data.filter(row => row?.name === name);
  if (matches.length) throw new Error('FACILITY_DEMO_MARKER_ALREADY_EXISTS');
  if (!asId(expectedOwnerId)) throw new Error('FACILITY_DEMO_OWNER_ID_INVALID');
  return true;
}

export function assertExactFacility(row, expected) {
  if (!row || asId(row.id) !== asId(expected.facilityId) || asId(row.owner_id) !== asId(expected.ownerId)
    || row.name !== FACILITY_DEMO_DATA.facility.name || row.status !== expected.status) {
    throw new Error('FACILITY_DEMO_EXACT_FACILITY_MISMATCH');
  }
  return true;
}

export function assertExactCourtList(envelope, expected) {
  if (!Array.isArray(envelope?.data)) throw new Error('FACILITY_DEMO_COURT_LIST_INVALID');
  const matches = envelope.data.filter(row => row?.name === FACILITY_DEMO_DATA.court.name);
  if (matches.length !== 1 || asId(matches[0].facility_id) !== asId(expected.facilityId)
    || matches[0].status !== 'ACTIVE') throw new Error('FACILITY_DEMO_EXACT_COURT_MISMATCH');
  return matches[0];
}

export function assertExactConfiguration({ contact, priceRules, policy }) {
  if (contact?.data?.phone !== FACILITY_DEMO_DATA.contact.phone
    || contact?.data?.zalo_contact !== FACILITY_DEMO_DATA.contact.zalo_contact) {
    throw new Error('FACILITY_DEMO_CONTACT_MISMATCH');
  }
  const rules = priceRules?.data;
  const expected = FACILITY_DEMO_DATA.priceRule;
  if (!Array.isArray(rules) || rules.length !== 1 || rules[0]?.start_time !== expected.start_time
    || rules[0]?.end_time !== expected.end_time || Number(rules[0]?.hourly_rate) !== expected.hourly_rate) {
    throw new Error('FACILITY_DEMO_PRICE_RULE_MISMATCH');
  }
  if (policy?.data?.cutoff_hours !== FACILITY_DEMO_DATA.cancellationPolicy.cutoff_hours) {
    throw new Error('FACILITY_DEMO_POLICY_MISMATCH');
  }
  return true;
}

export function assertPublicFacility(envelope, expected) {
  const row = envelope?.data;
  if (!row || asId(row.id) !== asId(expected.facilityId) || row.name !== FACILITY_DEMO_DATA.facility.name
    || !Array.isArray(row.courts) || !row.courts.some(court => asId(court.id) === asId(expected.courtId)
      && court.name === FACILITY_DEMO_DATA.court.name)
    || !Array.isArray(row.price_rules) || row.price_rules.length !== 1) {
    throw new Error('FACILITY_DEMO_PUBLIC_CONTRACT_MISMATCH');
  }
  return true;
}

export function assertFacilityMutationAllowed(checkpoint, operation) {
  const order = ['facility_create', 'court_create', 'contact_save', 'pricing_save', 'policy_save',
    'facility_submit', 'facility_approve'];
  const index = order.indexOf(operation);
  if (index < 0) throw new Error('FACILITY_DEMO_OPERATION_INVALID');
  for (const prerequisite of order.slice(0, index)) {
    if (checkpoint?.operations?.[prerequisite]?.status !== 'VERIFIED') {
      throw new Error('FACILITY_DEMO_PREREQUISITE_NOT_VERIFIED');
    }
  }
  const current = checkpoint?.operations?.[operation]?.status || 'NOT_STARTED';
  if (current !== 'NOT_STARTED') throw new Error('FACILITY_DEMO_MUTATION_RETRY_FORBIDDEN');
  return true;
}

const requestIdentity = request => ({
  method: request.method(),
  pathname: new URL(request.url()).pathname,
});

export async function observeMutation(page, { method, pathname, action, timeout = 30_000 }) {
  let request = null; let response = null; let failed = null; let resolveOutcome;
  const outcome = new Promise(resolve => { resolveOutcome = resolve; });
  const matches = candidate => candidate.method() === method && new URL(candidate.url()).pathname === pathname;
  const onRequest = candidate => { if (matches(candidate)) request = candidate; };
  const onResponse = candidate => {
    if (!matches(candidate.request())) return;
    response = candidate; resolveOutcome();
  };
  const onRequestFailed = candidate => {
    if (!matches(candidate)) return;
    request = candidate; failed = candidate.failure()?.errorText || 'REQUEST_FAILED'; resolveOutcome();
  };
  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfailed', onRequestFailed);
  let timer;
  try {
    await action();
    await Promise.race([outcome, new Promise(resolve => { timer = setTimeout(resolve, timeout); })]);
  } finally {
    clearTimeout(timer);
    page.off('request', onRequest);
    page.off('response', onResponse);
    page.off('requestfailed', onRequestFailed);
  }
  if (response) return { response, request: requestIdentity(response.request()) };
  if (failed) throw Object.assign(new Error('FACILITY_DEMO_MUTATION_REQUEST_FAILED'), {
    diagnostic: { request: requestIdentity(request), failure: String(failed).slice(0, 120) },
  });
  if (request) throw Object.assign(new Error('FACILITY_DEMO_MUTATION_RESPONSE_TIMEOUT'), {
    diagnostic: { request: requestIdentity(request) },
  });
  throw Object.assign(new Error('FACILITY_DEMO_MUTATION_REQUEST_NOT_SENT'), {
    diagnostic: { expected: { method, pathname } },
  });
}

export async function readMutationJson(response, code) {
  if (!response?.ok?.()) throw new Error(`${code}_HTTP_${response?.status?.() ?? 'UNKNOWN'}`);
  return response.json();
}

export async function safeFormDiagnostics(page) {
  const form = page.locator('form');
  if (await form.count() !== 1) return { form_count: await form.count(), invalid_fields: [], alerts: [] };
  const validity = await form.evaluate(element => ({
    valid: element.checkValidity(),
    invalid_fields: [...element.elements].filter(field => field.name && !field.validity?.valid).map(field => field.name),
  }));
  const alerts = await page.getByRole('alert').allTextContents().catch(() => []);
  return { form_count: 1, native_valid: validity.valid, invalid_fields: validity.invalid_fields,
    alerts: alerts.map(value => value.trim().slice(0, 160)).filter(Boolean) };
}

const facilityFormFields = ['name', 'address', 'district', 'phone', 'opening_time', 'closing_time', 'description'];

export function assertFacilityFormSnapshot(snapshot, data = FACILITY_DEMO_DATA.facility) {
  if (snapshot?.pathname !== '/owner/facilities/new') throw new Error('FACILITY_DEMO_CREATE_ROUTE_NOT_READY');
  if (snapshot?.heading_count !== 1 || snapshot?.form_count !== 1) throw new Error('FACILITY_DEMO_CREATE_FORM_NOT_READY');
  for (const field of facilityFormFields) {
    if (snapshot.values?.[field] !== data[field]) throw new Error(`FACILITY_DEMO_FORM_VALUE_MISMATCH_${field.toUpperCase()}`);
  }
  if (!snapshot.native_valid || snapshot.invalid_fields?.length) throw new Error('FACILITY_DEMO_CREATE_FORM_INVALID');
  if (!snapshot.save_enabled) throw new Error('FACILITY_DEMO_CREATE_SAVE_NOT_READY');
  return true;
}

export async function readFacilityFormSnapshot(page) {
  const form = page.locator('form');
  const values = {};
  for (const field of facilityFormFields) values[field] = await page.locator(`[name="${field}"]`).inputValue();
  const validity = await form.evaluate(element => ({
    valid: element.checkValidity(),
    invalid_fields: [...element.elements].filter(field => field.name && !field.validity?.valid).map(field => field.name),
  }));
  return {
    pathname: new URL(page.url()).pathname,
    heading_count: await page.getByRole('heading', { name: 'Thêm cơ sở', exact: true }).count(),
    form_count: await form.count(),
    values,
    native_valid: validity.valid,
    invalid_fields: validity.invalid_fields,
    save_enabled: await page.getByRole('button', { name: 'Lưu', exact: true }).isEnabled(),
  };
}

async function survivesRenderFrames(form) {
  return form.evaluate(async element => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    await frame(); await frame();
    return element.isConnected && document.contains(element);
  });
}

export async function waitForFacilityFormReady(page) {
  await page.waitForURL(url => url.pathname === '/owner/facilities/new');
  await page.getByRole('heading', { name: 'Thêm cơ sở', exact: true }).waitFor();
  for (const field of facilityFormFields) await page.locator(`[name="${field}"]`).waitFor();
  const form = page.locator('form');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { if (await survivesRenderFrames(form)) return form; } catch { /* transient development remount */ }
  }
  throw new Error('FACILITY_DEMO_CREATE_FORM_UNSTABLE');
}

export async function fillAndVerifyFacilityForm(page, data = FACILITY_DEMO_DATA.facility) {
  const form = await waitForFacilityFormReady(page);
  for (const field of facilityFormFields) {
    const locator = page.locator(`[name="${field}"]`);
    if (field === 'district') await locator.selectOption({ label: data[field] });
    else await locator.fill(data[field]);
  }
  assertFacilityFormSnapshot(await readFacilityFormSnapshot(page), data);
  if (!(await survivesRenderFrames(form))) throw new Error('FACILITY_DEMO_CREATE_FORM_REMOUNTED');
  const finalSnapshot = await readFacilityFormSnapshot(page);
  assertFacilityFormSnapshot(finalSnapshot, data);
  return finalSnapshot;
}

export function assertFacilityContinuationArtifacts({ checkpoint, reconciliation }, expected) {
  if (checkpoint?.run_id !== expected.sourceRunId
    || checkpoint?.database_identity?.database !== expected.database
    || String(checkpoint?.database_identity?.oid) !== String(expected.oid)
    || checkpoint?.database_identity?.fingerprint !== expected.fingerprint
    || String(checkpoint?.owner_user_id) !== String(expected.ownerId)
    || String(checkpoint?.owner_request_id) !== String(expected.requestId)
    || String(checkpoint?.exact_ids?.facility_id) !== String(expected.facilityId)
    || String(checkpoint?.exact_ids?.court_id) !== String(expected.courtId)
    || checkpoint?.operations?.facility_create?.status !== 'VERIFIED'
    || checkpoint?.operations?.court_create?.status !== 'VERIFIED'
    || checkpoint?.operations?.contact_save?.status !== 'RESULT_UNKNOWN'
    || ['pricing_save','policy_save','facility_submit','facility_approve']
      .some(operation => checkpoint?.operations?.[operation]?.status !== 'NOT_STARTED')) {
    throw new Error('FACILITY_DEMO_CONTINUATION_CHECKPOINT_INVALID');
  }
  if (reconciliation?.run_id !== expected.sourceRunId
    || reconciliation?.reconciliation_status !== 'NOT_APPLIED_VERIFIED'
    || reconciliation?.original_checkpoint_status !== 'RESULT_UNKNOWN'
    || reconciliation?.original_checkpoint_preserved !== true
    || reconciliation?.authoritative_evidence?.browser_observer !== 'CONTACT_LOCATOR_FAILED_BEFORE_SAVE'
    || reconciliation?.authoritative_evidence?.facility_count !== 1
    || reconciliation?.authoritative_evidence?.court_count !== 1
    || reconciliation?.authoritative_evidence?.contact_put_sent !== false) {
    throw new Error('FACILITY_DEMO_CONTINUATION_RECONCILIATION_INVALID');
  }
  return true;
}

export function assertFacilityContinuationManifest(manifest, expected) {
  const created = manifest?.created_records;
  if (!created?.facilities?.map(String).includes(String(expected.facilityId))
    || !created?.courts?.map(String).includes(String(expected.courtId))) {
    throw new Error('FACILITY_DEMO_CONTINUATION_EXACT_IDS_MISSING');
  }
  return true;
}

export function assertExactContinuationState({ facility, courts }, expected) {
  assertExactFacility(facility?.data, { facilityId: expected.facilityId, ownerId: expected.ownerId, status: 'DRAFT' });
  const court = assertExactCourtList(courts, { facilityId: expected.facilityId });
  if (String(court.id) !== String(expected.courtId)) throw new Error('FACILITY_DEMO_CONTINUATION_COURT_ID_MISMATCH');
  return true;
}

const contactLabels = Object.freeze({ phone: 'Số điện thoại Facility', zalo_contact: 'Số Zalo Facility' });

export function assertContactFormSnapshot(snapshot, data = FACILITY_DEMO_DATA.contact) {
  if (snapshot?.pathname !== `/owner/facilities/${snapshot?.facility_id}/contact`) {
    throw new Error('FACILITY_DEMO_CONTACT_ROUTE_NOT_READY');
  }
  if (snapshot?.heading_count !== 1 || snapshot?.form_count !== 1) throw new Error('FACILITY_DEMO_CONTACT_FORM_NOT_READY');
  if (snapshot?.phone !== data.phone || snapshot?.zalo_contact !== data.zalo_contact) {
    throw new Error('FACILITY_DEMO_CONTACT_VALUE_MISMATCH');
  }
  if (!snapshot.native_valid || !snapshot.save_enabled) throw new Error('FACILITY_DEMO_CONTACT_FORM_INVALID');
  return true;
}

async function contactSnapshot(page, facilityId) {
  const form = page.locator('form');
  const phone = page.getByRole('textbox', { name: contactLabels.phone, exact: true });
  const zalo = page.getByRole('textbox', { name: contactLabels.zalo_contact, exact: true });
  return { facility_id: String(facilityId), pathname: new URL(page.url()).pathname,
    heading_count: await page.getByRole('heading', { name: 'Liên hệ nhận booking trực tiếp', exact: true }).count(),
    form_count: await form.count(), phone: await phone.inputValue(), zalo_contact: await zalo.inputValue(),
    native_valid: await form.evaluate(element => element.checkValidity()),
    save_enabled: await page.getByRole('button', { name: 'Lưu thông tin liên hệ', exact: true }).isEnabled() };
}

export async function fillAndVerifyContactForm(page, facilityId, data = FACILITY_DEMO_DATA.contact) {
  const path = `/owner/facilities/${facilityId}/contact`;
  await page.waitForURL(url => url.pathname === path);
  await page.getByRole('heading', { name: 'Liên hệ nhận booking trực tiếp', exact: true }).waitFor();
  const form = page.locator('form');
  const phone = page.getByRole('textbox', { name: contactLabels.phone, exact: true });
  const zalo = page.getByRole('textbox', { name: contactLabels.zalo_contact, exact: true });
  await phone.waitFor(); await zalo.waitFor();
  if (!(await survivesRenderFrames(form))) throw new Error('FACILITY_DEMO_CONTACT_FORM_UNSTABLE');
  await phone.fill(data.phone); await zalo.fill(data.zalo_contact);
  assertContactFormSnapshot(await contactSnapshot(page, facilityId), data);
  if (!(await survivesRenderFrames(form))) throw new Error('FACILITY_DEMO_CONTACT_FORM_REMOUNTED');
  const finalSnapshot = await contactSnapshot(page, facilityId);
  assertContactFormSnapshot(finalSnapshot, data);
  return finalSnapshot;
}
