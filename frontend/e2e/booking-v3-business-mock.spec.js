import { expect, test } from '@playwright/test';

const serverTime = '2030-01-02T00:00:00.000Z';
const startAt = '2030-01-02T10:00:00.000Z';
const middleAt = '2030-01-02T10:30:00.000Z';
const endAt = '2030-01-02T11:00:00.000Z';
const requestId = '123e4567-e89b-42d3-a456-426614174047';
const csrf = 'c'.repeat(64);

const users = {
  customer: { id: '44', full_name: 'Demo Customer', email: 'customer@example.invalid', capabilities: ['CUSTOMER'] },
  owner: { id: '45', full_name: 'Demo Owner', email: 'owner@example.invalid', capabilities: ['CUSTOMER', 'OWNER'] },
  admin: { id: '46', full_name: 'Demo Admin', email: 'admin@example.invalid', capabilities: ['ADMIN'] },
};

const facility = {
  id: '8', name: 'BOOKING V3 DEMO FACILITY', district: 'Phường Hải Châu', address: 'Địa chỉ mô phỏng phục vụ kiểm thử',
  opening_time: '06:00', closing_time: '22:00', gallery: [], amenities: [{ id: '1', name: 'Bãi đỗ xe' }],
  courts: [{ id: '8', name: 'Sân 1' }], price_rules: [{ id: '1', start_time: '06:00', end_time: '22:00', hourly_rate: '80000' }],
  cancellation_policy: { cutoff_hours: 24 },
  external_key: null, data_classification: null, booking_eligibility: 'BOOKABLE', demo_disclosure: null,
};

const event = (action, nextStatus, actor = users.customer, reason = null) => ({
  id: action === 'CUSTOMER_DIRECT_BOOKING_CREATED' ? '1' : '2', action,
  previous_status: action === 'CUSTOMER_DIRECT_BOOKING_CREATED' ? 'PENDING_CONFIRMATION' : 'PENDING_CONFIRMATION',
  next_status: nextStatus, reason, created_at: serverTime, actor: { id: actor.id, full_name: actor.full_name },
});

function bookingDetail(state) {
  const confirmed = state.status === 'CONFIRMED';
  const cancelled = state.status === 'CANCELLED';
  return {
    id: '47', court_id: '8', status: state.status, booking_flow_version: 3, booking_flow_variant: 'DIRECT_OWNER_CONTACT',
    start_at: startAt, end_at: endAt, expires_at: null, confirmation_expires_at: null, created_at: serverTime,
    total_amount: '80000', deposit_amount: '24000', remaining_amount: '56000',
    facility_name_snapshot: facility.name, facility_address_snapshot: facility.address, court_name_snapshot: 'Sân 1',
    create_request_id: state.createRequestId || requestId, facility_contact: { phone: '0900000000', zalo: '0900000001' },
    cancellation_cutoff_hours_snapshot: 24, confirmed_at: confirmed ? serverTime : null,
    confirmed_by_user_id: confirmed ? users.owner.id : null, completed_at: null,
    cancelled_at: cancelled ? serverTime : null, cancelled_by: cancelled ? state.cancelledBy : null,
    cancellation_reason: cancelled ? state.cancellationReason : null, refund: null,
    slots: [
      { start_at: startAt, end_at: middleAt, hourly_rate_snapshot: '80000', slot_amount: '40000' },
      { start_at: middleAt, end_at: endAt, hourly_rate_snapshot: '80000', slot_amount: '40000' },
    ],
    reconciliation_history: [event('CUSTOMER_DIRECT_BOOKING_CREATED', 'PENDING_CONFIRMATION'),
      ...(confirmed ? [event('OWNER_DIRECT_DEPOSIT_CONFIRMED', 'CONFIRMED', users.owner)] : []),
      ...(cancelled ? [event(`${state.cancelledBy}_DIRECT_BOOKING_CANCELLED`, 'CANCELLED', state.cancelledBy === 'OWNER' ? users.owner : users.customer, state.cancellationReason)] : [])],
  };
}

function customerSummary(state) {
  const row = bookingDetail(state);
  return Object.fromEntries(['id','court_id','status','booking_flow_version','booking_flow_variant','start_at','end_at','expires_at',
    'confirmation_expires_at','created_at','total_amount','deposit_amount','remaining_amount','facility_name_snapshot',
    'facility_address_snapshot','court_name_snapshot','create_request_id','facility_contact'].map(key => [key, row[key]]));
}

function ownerDetail(state) {
  const row = bookingDetail(state);
  return {
    id: row.id, status: row.status, booking_flow_version: 3, start_at: row.start_at, end_at: row.end_at,
    total_amount: row.total_amount, deposit_amount: row.deposit_amount, remaining_amount: row.remaining_amount, created_at: row.created_at,
    customer: { id: users.customer.id, full_name: users.customer.full_name, phone: '0911111111' },
    facility: { id: facility.id, name: facility.name }, court: { id: '8', name: 'Sân 1' }, refund: null,
    confirmation_expires_at: null, confirmed_at: row.confirmed_at, confirmed_by_user_id: row.confirmed_by_user_id,
    completed_at: null, rejected_at: null, rejection_reason: null, cancelled_at: row.cancelled_at,
    cancelled_by: row.cancelled_by, cancellation_reason: row.cancellation_reason, slots: row.slots,
    booking_flow_variant: row.booking_flow_variant, create_request_id: row.create_request_id,
    facility_contact: row.facility_contact, reconciliation_history: row.reconciliation_history,
  };
}

function ownerSummary(state) {
  const row = ownerDetail(state);
  return {
    id: row.id, status: row.status, booking_flow_version: 3, booking_flow_variant: row.booking_flow_variant,
    create_request_id: row.create_request_id, facility_contact: row.facility_contact, confirmation_expires_at: null,
    start_at: row.start_at, end_at: row.end_at, total_amount: row.total_amount, deposit_amount: row.deposit_amount,
    created_at: row.created_at, customer: row.customer, facility: row.facility, court: row.court,
  };
}

function adminBooking(state) {
  const row = bookingDetail(state);
  return {
    id: row.id, status: row.status, booking_flow_version: 3, booking_flow_variant: row.booking_flow_variant,
    start_at: row.start_at, end_at: row.end_at, total_amount: row.total_amount, deposit_amount: row.deposit_amount,
    remaining_amount: row.remaining_amount, facility_name_snapshot: row.facility_name_snapshot,
    facility_address_snapshot: row.facility_address_snapshot, court_name_snapshot: row.court_name_snapshot,
    customer: { id: users.customer.id, full_name: users.customer.full_name }, facility: { id: facility.id }, court: { id: '8' },
    create_request_id: row.create_request_id, facility_contact: row.facility_contact,
  };
}

const envelope = (data, meta = {}) => ({ data, meta: { server_time: serverTime, ...meta } });

async function installApi(page, role, state) {
  const calls = [];
  await page.clock.setFixedTime(new Date(serverTime));
  await page.route('http://127.0.0.1:41731/api/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    calls.push({ method, path: url.pathname, query: url.search });
    const send = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });

    if (url.pathname === '/api/v1/auth/session' && method === 'GET') return send(envelope({ user: users[role], csrf_token: csrf }));
    if (url.pathname === '/api/v1/facilities/8' && method === 'GET') return send(envelope(facility));
    if (url.pathname === '/api/v1/courts/8/availability' && method === 'GET') {
      const slotState = state.status === 'PENDING_CONFIRMATION' || state.status === 'CONFIRMED' ? 'HELD' : 'AVAILABLE';
      return send(envelope({ court_id: '8', date: '2030-01-02', timezone: 'Asia/Ho_Chi_Minh', slot_minutes: 30, slots: [
        { start_at: startAt, end_at: middleAt, state: slotState, slot_amount: '40000' },
        { start_at: middleAt, end_at: endAt, state: slotState, slot_amount: '40000' },
      ] }));
    }
    if (url.pathname === '/api/v1/bookings' && method === 'POST') {
      const body = request.postDataJSON();
      state.createBodies.push(body); state.createRequestId = body.create_request_id;
      state.status = 'PENDING_CONFIRMATION'; state.cancelledBy = null; state.cancellationReason = null;
      return send(envelope(bookingDetail(state)), 201);
    }
    if (url.pathname.startsWith('/api/v1/bookings/by-create-request/') && method === 'GET') {
      const requestedId = decodeURIComponent(url.pathname.split('/').at(-1));
      return requestedId === state.createRequestId
        ? send(envelope(bookingDetail(state)))
        : send({ error: { code: 'BOOKING_NOT_FOUND', message: 'Không tìm thấy booking.' } }, 404);
    }
    if (url.pathname === '/api/v1/bookings' && method === 'GET') return send(envelope([customerSummary(state)], { page: 1, page_size: 20, total: 1 }));
    if (url.pathname === '/api/v1/bookings/47' && method === 'GET') return send(envelope(bookingDetail(state)));
    if (url.pathname === '/api/v1/bookings/47/cancel' && method === 'POST') {
      state.cancelBodies.push(request.postDataJSON()); state.status = 'CANCELLED'; state.cancelledBy = 'CUSTOMER'; state.cancellationReason = state.cancelBodies.at(-1).reason;
      return send(envelope({ booking: { id: '47', status: 'CANCELLED', cancelled_by: 'CUSTOMER', cancellation_reason: state.cancellationReason, cancelled_at: serverTime }, refund: null }));
    }
    if (url.pathname === '/api/v1/owner/bookings' && method === 'GET') return send(envelope([ownerSummary(state)], { page: 1, page_size: 20, total: 1 }));
    if (url.pathname === '/api/v1/owner/bookings/47' && method === 'GET') return send(envelope(ownerDetail(state)));
    if (url.pathname === '/api/v1/owner/bookings/47/confirm' && method === 'POST') {
      state.ownerConfirmCount += 1; state.status = 'CONFIRMED';
      return send(envelope({ booking: { id: '47', status: 'CONFIRMED', confirmed_at: serverTime, confirmed_by_user_id: users.owner.id, rejected_at: null, rejection_reason: null } }));
    }
    if (url.pathname === '/api/v1/owner/bookings/47/cancel' && method === 'POST') {
      const body = request.postDataJSON();
      state.ownerCancelBodies.push(body); state.status = 'CANCELLED'; state.cancelledBy = 'OWNER'; state.cancellationReason = body.reason;
      return send(envelope({ booking: { id: '47', status: 'CANCELLED', cancelled_by: 'OWNER', cancellation_reason: body.reason, cancelled_at: serverTime }, refund: null }));
    }
    if (url.pathname === '/api/v1/admin/bookings' && method === 'GET') return send(envelope([adminBooking(state)], { page: 1, page_size: 20, total: 1 }));
    if (url.pathname === '/api/v1/admin/bookings/47' && method === 'GET') {
      const base = adminBooking(state);
      const history = bookingDetail(state).reconciliation_history.map(item => ({
        id: item.id, actor_user_id: item.actor.id, action: item.action, actor: item.actor,
        previous_status: item.previous_status, next_status: item.next_status, reason: item.reason,
        resolution_outcome: null, created_at: item.created_at,
      }));
      return send(envelope({ ...base, reconciliation_history: history }));
    }
    if (url.pathname === '/api/v1/notifications' && method === 'GET') return send(envelope(state.notifications, { page: 1, page_size: 50, total: state.notifications.length }));
    if (/^\/api\/v1\/notifications\/\d+\/read$/.test(url.pathname) && method === 'PATCH') {
      const id = url.pathname.split('/')[4]; const row = state.notifications.find(item => item.id === id); if (row) row.read_at = serverTime;
      return send(envelope(row));
    }
    state.unexpected.push(`${method} ${url.pathname}${url.search}`);
    return send({ error: { code: 'UNMOCKED_REQUEST' } }, 500);
  });
  return calls;
}

const freshState = status => ({ status, cancelledBy: null, cancellationReason: null, createBodies: [], cancelBodies: [], ownerCancelBodies: [], ownerConfirmCount: 0, unexpected: [], notifications: [
  { id: '1', event_type: 'OWNER_DIRECT_DEPOSIT_CONFIRMED', title: 'Booking đã được xác nhận', message: 'Chủ sân đã xác nhận tiền cọc mô phỏng.', read_at: null, created_at: serverTime, link: '/bookings/47' },
] });

async function noOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
}

test('Customer uses real pages to select, create, inspect and cancel a Direct Contact booking', async ({ page }) => {
  const state = freshState('AVAILABLE');
  const calls = await installApi(page, 'customer', state);
  await page.goto('/facilities/8');
  await expect(page.getByRole('heading', { name: facility.name })).toBeVisible();
  const slots = page.locator('.fd-slot');
  await expect(slots).toHaveCount(2);
  await slots.nth(0).click();
  await expect(slots.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await slots.nth(1).click();
  await expect(slots.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /Tiếp tục đặt sân/ }).click();
  await expect(page.getByRole('heading', { name: 'Xác nhận đặt sân' })).toBeVisible();
  await page.getByRole('button', { name: 'Xác nhận đặt sân', exact: true }).click();
  await expect(page).toHaveURL(/\/bookings\/47$/);
  await expect(page.getByRole('heading', { name: 'Trao đổi tiền cọc trực tiếp' })).toBeVisible();
  await expect(page.getByText('0900000000', { exact: true })).toBeVisible();
  await expect(page.getByText('24.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText(/VietQR|minh chứng thanh toán/i)).toHaveCount(0);
  expect(state.createBodies).toHaveLength(1);
  expect(state.createBodies[0]).toEqual(expect.objectContaining({ court_id: '8', create_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/i) }));

  await page.goto('/bookings?utm_source=mock-e2e');
  await expect(page.getByText('BOOKING #47')).toBeVisible();
  expect(calls.find(call => call.method === 'GET' && call.path === '/api/v1/bookings').query).toBe('');
  await page.getByRole('link', { name: /Xem chi tiết/ }).click();
  await page.getByRole('button', { name: 'Hủy đặt sân' }).click();
  await page.getByLabel('Lý do (bắt buộc)').fill('Khách thay đổi kế hoạch');
  await page.getByRole('radio',{name:'Chưa chuyển tiền cọc',exact:true}).check();
  await page.getByRole('button', { name: 'Xác nhận hủy' }).click();
  await expect(page.getByText('Đã hủy', { exact: true }).first()).toBeVisible();
  expect(state.cancelBodies).toEqual([{ reason: 'Khách thay đổi kế hoạch', deposit_transfer_status: 'NOT_TRANSFERRED' }]);
  await page.goto('/facilities/8');
  await expect(page.locator('.fd-slot').first()).toBeEnabled();
  expect(state.unexpected).toEqual([]);
  await noOverflow(page);
});

test('Owner confirms once, Admin observes the audit trail, and Customer reads the notification', async ({ browser, baseURL }) => {
  const state = freshState('PENDING_CONFIRMATION');
  const ownerContext = await browser.newContext({ baseURL });
  const ownerPage = await ownerContext.newPage(); await installApi(ownerPage, 'owner', state);
  await ownerPage.goto('/owner/bookings');
  await expect(ownerPage.getByText('BOOKING #47')).toBeVisible();
  await ownerPage.getByRole('link', { name: 'Xem chi tiết booking 47' }).click();
  await ownerPage.getByRole('button', { name: 'Xác nhận đã nhận tiền cọc' }).click();
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Xác nhận đã nhận tiền' }).click();
  await expect(ownerPage.getByText('Đã xác nhận', { exact: true }).first()).toBeVisible();
  expect(state.ownerConfirmCount).toBe(1);
  await expect(ownerPage.getByRole('button', { name: 'Xác nhận đã nhận tiền cọc' })).toHaveCount(0);
  await ownerContext.close();

  const adminContext = await browser.newContext({ baseURL });
  const adminPage = await adminContext.newPage(); await installApi(adminPage, 'admin', state);
  await adminPage.goto('/admin/bookings?page=1');
  await expect(adminPage.getByRole('heading', {name:'#47',exact:true})).toBeVisible();
  await adminPage.getByRole('link', { name: /Xem chi tiết/ }).click();
  await expect(adminPage.getByRole('heading',{name:'Booking #47'})).toBeVisible();
  await expect(adminPage.getByText('Đã xác nhận',{exact:true})).toBeVisible();
  await expect(adminPage.getByText('Chủ sân xác nhận tiền cọc',{exact:true})).toBeVisible();
  await expect(adminPage.getByText(/không xác nhận tiền cọc thay Owner/)).toBeVisible();
  await adminContext.close();

  const customerContext = await browser.newContext({ baseURL });
  const customerPage = await customerContext.newPage(); await installApi(customerPage, 'customer', state);
  await customerPage.goto('/notifications');
  await expect(customerPage.getByRole('heading', { name: 'Thông báo của bạn' })).toBeVisible();
  await customerPage.getByRole('button', { name: 'Đánh dấu đã đọc' }).click();
  await expect(customerPage.getByRole('button', { name: 'Đánh dấu đã đọc' })).toHaveCount(0);
  await customerContext.close();
  expect(state.unexpected).toEqual([]);
});

test('Owner cancels one unpaid Direct booking with a reason and the slot becomes available again', async ({ browser, baseURL }) => {
  const state = freshState('PENDING_CONFIRMATION');
  const ownerContext = await browser.newContext({ baseURL });
  const ownerPage = await ownerContext.newPage(); await installApi(ownerPage, 'owner', state);
  await ownerPage.goto('/owner/bookings/47');
  await ownerPage.getByRole('button', { name: 'Hủy booking chưa thanh toán' }).click();
  await ownerPage.getByLabel('Lý do *').fill('Không thể phục vụ khung giờ đã chọn');
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Xác nhận hủy' }).click();
  await expect(ownerPage.getByText('Đã hủy', { exact: true }).first()).toBeVisible();
  await expect(ownerPage.getByRole('button', { name: 'Xác nhận đã nhận tiền cọc' })).toHaveCount(0);
  expect(state.ownerCancelBodies).toEqual([{ reason: 'Không thể phục vụ khung giờ đã chọn', deposit_received: false }]);
  await ownerContext.close();

  const customerContext = await browser.newContext({ baseURL });
  const customerPage = await customerContext.newPage(); await installApi(customerPage, 'customer', state);
  await customerPage.goto('/facilities/8');
  await expect(customerPage.locator('.fd-slot').first()).toBeEnabled();
  await customerContext.close();
  expect(state.unexpected).toEqual([]);
});

test('Role guards deny cross-role pages and core screens remain bounded on mobile', async ({ page }) => {
  const state = freshState('PENDING_CONFIRMATION');
  const calls = await installApi(page, 'customer', state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/owner/bookings');
  await expect(page.getByRole('heading', { name: 'Không có quyền truy cập' })).toBeVisible();
  await page.goto('/admin/bookings');
  await expect(page.getByRole('heading', { name: 'Không có quyền truy cập' })).toBeVisible();
  expect(calls.some(call => call.path.startsWith('/api/v1/owner/') || call.path.startsWith('/api/v1/admin/'))).toBe(false);
  await page.goto('/bookings/47');
  await expect(page.getByRole('heading', { name: 'Chi tiết đặt sân' })).toBeVisible();
  await noOverflow(page);
  expect(state.unexpected).toEqual([]);
});

for (const available of [true,false]) test('Owner Terms direct URL follows server availability: '+available, async ({page})=>{
  let writes=0;
  await page.route('http://127.0.0.1:41731/api/v1/**',async route=>{
    const request=route.request(), path=new URL(request.url()).pathname;
    const headers={'Access-Control-Allow-Origin':'http://127.0.0.1:41736','Access-Control-Allow-Credentials':'true'};
    if(path==='/api/v1/auth/session') return route.fulfill({headers,json:{data:{user:{...users.owner,role:'OWNER',capabilities:['OWNER']},csrf_token:csrf}}});
    if(path==='/api/v1/owner/facilities/8/terms'){
      if(request.method()!=='GET') writes++;
      return route.fulfill(available ? {headers,json:{data:null,meta:{server_time:serverTime}}} : {headers,status:404,json:{error:{code:'RESOURCE_NOT_FOUND'}}});
    }
    return route.fulfill({headers,status:404});
  });
  await page.goto('/owner/facilities/8/terms');
  const publish=page.getByRole('button',{name:'Công bố điều khoản'});
  if(available) await expect(publish).toBeVisible();
  else{
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(publish).toHaveCount(0);
  }
  expect(writes).toBe(0);
});
