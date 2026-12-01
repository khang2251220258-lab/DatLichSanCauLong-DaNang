const safeCode = value => String(value || 'UNKNOWN').replace(/[^A-Z0-9_]/gi, '_').slice(0, 80);

export const CUSTOMER3_AUTH_ONLY_CONFIRMATION = 'VERIFY_CUSTOMER_3_LOGIN_ONLY';

export function assertCustomer3AuthOnlyConfirmation(value) {
  if (value !== CUSTOMER3_AUTH_ONLY_CONFIRMATION) throw new Error('BOOKING_V3_DEMO_CUSTOMER3_AUTH_ONLY_CONFIRMATION_MISSING');
  return true;
}

export function assertHeadedLaunchOptions(options) {
  if (!options || options.headless !== false) throw new Error('CUSTOMER_LOGIN_HEADED_CHROMIUM_REQUIRED');
  return Object.freeze({ ...options });
}

export function sanitizeLoginOutcome({ status, code, submitted }) {
  return Object.freeze({ submitted:submitted === true, http_status:Number.isInteger(status) ? status : null,
    error_code:code ? safeCode(code) : null });
}

export async function resolveLoginControls(page) {
  const usernameMarker = page.locator('input[name="email"][autocomplete="username"]');
  const form = page.locator('form').filter({ has:usernameMarker });
  if (await form.count() !== 1) throw new Error('CUSTOMER_LOGIN_FORM_NOT_UNIQUE');
  const email = form.locator('input#email[name="email"][autocomplete="username"]');
  if (await email.count() !== 1) throw new Error('CUSTOMER_LOGIN_EMAIL_INPUT_NOT_UNIQUE');
  const password = form.locator('input#password[name="password"][autocomplete="current-password"]');
  if (await password.count() !== 1) throw new Error('CUSTOMER_LOGIN_PASSWORD_INPUT_NOT_UNIQUE');
  return { form, email, password };
}

export async function confirmInteractiveHandoff(page, { timeout = 90_000, onPhase = async () => {} } = {}) {
  if (page.isClosed()) throw new Error('CUSTOMER_LOGIN_PAGE_CLOSED_BEFORE_HANDOFF');
  await page.bringToFront();
  const display = await page.evaluate(() => {
    document.getElementById('codex-auth-handoff')?.remove();
    delete document.documentElement.dataset.codexAuthHandoffConfirmed;
    const panel = document.createElement('aside');
    panel.id = 'codex-auth-handoff';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Xác nhận cửa sổ kiểm thử');
    panel.style.cssText = 'position:fixed;inset:16px 16px auto auto;z-index:2147483647;max-width:360px;padding:18px;border:3px solid #155eef;border-radius:12px;background:#fff;color:#111;font:16px/1.45 system-ui;box-shadow:0 12px 40px #0005';
    const message = document.createElement('p');
    message.textContent = 'Cửa sổ kiểm thử Customer #3. Hãy xác nhận bạn nhìn thấy và có thể tương tác với Chromium trước khi nhập mật khẩu.';
    const button = document.createElement('button');
    button.id = 'codex-auth-handoff-confirm';
    button.type = 'button';
    button.textContent = 'Tôi nhìn thấy Chromium và có thể tương tác';
    button.style.cssText = 'padding:10px 14px;border:0;border-radius:8px;background:#155eef;color:#fff;font-weight:700;cursor:pointer';
    button.addEventListener('click', () => { document.documentElement.dataset.codexAuthHandoffConfirmed = 'true'; });
    panel.append(message, button); document.body.append(panel); button.focus();
    return { visibilityState:document.visibilityState, hasFocus:document.hasFocus() };
  });
  if (display?.visibilityState !== 'visible') throw new Error('CUSTOMER_LOGIN_PAGE_NOT_VISIBLE');
  const button = page.locator('#codex-auth-handoff-confirm');
  if (await button.count() !== 1) throw new Error('CUSTOMER_LOGIN_HANDOFF_CONTROL_INVALID');
  await button.waitFor({ state:'visible', timeout:15_000 });
  await onPhase('AUTH_HANDOFF_WAITING', { page_visible:true, window_focused:display.hasFocus === true });
  console.log('CUSTOMER_CHROMIUM_HANDOFF_REQUIRED: Click the blue confirmation button in Chromium.');
  try {
    await page.waitForFunction(() => document.documentElement.dataset.codexAuthHandoffConfirmed === 'true', null, { timeout });
  } catch {
    if (page.isClosed()) throw new Error('CUSTOMER_LOGIN_PAGE_CLOSED_DURING_HANDOFF');
    throw new Error('CUSTOMER_LOGIN_HANDOFF_NOT_CONFIRMED');
  }
  await page.evaluate(() => { document.getElementById('codex-auth-handoff')?.remove(); delete document.documentElement.dataset.codexAuthHandoffConfirmed; });
  await onPhase('AUTH_HANDOFF_CONFIRMED', { page_visible:true });
  return true;
}

export async function manualCustomerLogin({ page, context, baseURL, apiBaseURL, email, assertActor,
  interactionTimeout = 600_000, handoffTimeout = 90_000, onPhase = async () => {} }) {
  await page.goto(`${baseURL}/login`);
  await page.getByRole('heading', { name:'Đăng nhập' }).waitFor({ timeout:15_000 });
  const controls = await resolveLoginControls(page);
  await confirmInteractiveHandoff(page, { timeout:handoffTimeout, onPhase });
  await controls.email.fill(email);
  await controls.password.waitFor({ state:'visible', timeout:15_000 });
  await page.bringToFront();
  await onPhase('AUTH_INPUT_WAITING', { submitted:false });
  console.log('CUSTOMER_PASSWORD_INPUT_REQUIRED: Enter the User #3 password directly in Chromium and submit.');
  console.log('PASSWORD_IS_NOT_READ_LOGGED_OR_STORED_BY_THE_RUNNER');

  let resolveObserved;
  const observed = new Promise(resolve => { resolveObserved = resolve; });
  let submitted = false;
  let submittedPhase = Promise.resolve();
  const matches = request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/auth/login';
  const onRequest = request => { if (matches(request)) { submitted = true; submittedPhase = onPhase('AUTH_SUBMITTED', { submitted:true }); } };
  const onResponse = response => { if (matches(response.request())) resolveObserved({ kind:'response', response }); };
  const onFailed = request => { if (matches(request)) resolveObserved({ kind:'failed', failure:request.failure()?.errorText || 'REQUEST_FAILED' }); };
  page.on('request', onRequest); page.on('response', onResponse); page.on('requestfailed', onFailed);
  let timer;
  try {
    const outcome = await Promise.race([observed, new Promise(resolve => { timer=setTimeout(()=>resolve({kind:'timeout'}),interactionTimeout); })]);
    if (outcome.kind === 'timeout') {
      const validationErrors = controls.form.locator('[role="alert"]');
      const validationBlocked = !submitted && await validationErrors.count() > 0;
      throw Object.assign(new Error(validationBlocked ? 'CUSTOMER_LOGIN_FORM_VALIDATION_ERROR' : submitted ? 'CUSTOMER_LOGIN_RESPONSE_TIMEOUT' : 'CUSTOMER_LOGIN_NOT_SUBMITTED'), { loginOutcome:sanitizeLoginOutcome({submitted}) });
    }
    await submittedPhase;
    if (outcome.kind === 'failed') throw Object.assign(new Error('CUSTOMER_LOGIN_REQUEST_FAILED'), { loginOutcome:sanitizeLoginOutcome({submitted:true,code:outcome.failure}) });
    let envelope=null; try { envelope=await outcome.response.json(); } catch {}
    const status=outcome.response.status(),code=envelope?.error?.code || null;
    await onPhase('AUTH_RESPONSE_OBSERVED', sanitizeLoginOutcome({submitted:true,status,code}));
    if (!outcome.response.ok()) throw Object.assign(new Error(`CUSTOMER_LOGIN_HTTP_${status}_${safeCode(code || 'API_ERROR')}`), { loginOutcome:sanitizeLoginOutcome({submitted:true,status,code}) });

    const sessionResponse=await context.request.get(`${apiBaseURL}/auth/session`);
    if (!sessionResponse.ok()) throw Object.assign(new Error(`CUSTOMER_LOGIN_SESSION_HTTP_${sessionResponse.status()}`), { loginOutcome:sanitizeLoginOutcome({submitted:true,status}) });
    const profileResponse=await context.request.get(`${apiBaseURL}/users/me`);
    if (!profileResponse.ok()) throw Object.assign(new Error(`CUSTOMER_LOGIN_PROFILE_HTTP_${profileResponse.status()}`), { loginOutcome:sanitizeLoginOutcome({submitted:true,status}) });
    const session=await sessionResponse.json(),profile=await profileResponse.json();
    assertActor(session,profile);
    await onPhase('AUTH_SESSION_VERIFIED', { submitted:true,http_status:status,user_id:String(session?.data?.user?.id || '') });
    return { session, profile, outcome:sanitizeLoginOutcome({submitted:true,status}) };
  } finally {
    clearTimeout(timer); page.off('request',onRequest); page.off('response',onResponse); page.off('requestfailed',onFailed);
  }
}
