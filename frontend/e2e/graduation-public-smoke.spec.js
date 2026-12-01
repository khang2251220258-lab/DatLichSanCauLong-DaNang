import { expect, test } from '@playwright/test';

const apiBase = 'http://localhost:3000/api/v1';
const localDate = days => {
  const value = new Date(Date.now() + days * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
};

function observe(page) {
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('401')) consoleErrors.push(message.text());
  });
  page.on('requestfailed', request => {
    const reason = request.failure()?.errorText || 'UNKNOWN';
    if (reason !== 'net::ERR_ABORTED') failedRequests.push(`${request.method()} ${request.url()} ${reason}`);
  });
  return { pageErrors, consoleErrors, failedRequests };
}

test('graduation public desktop journey is read-only and functional', async ({ page, request }) => {
  const runtime = observe(page);

  for (const endpoint of ['/health', '/ready']) {
    const response = await request.get(`${apiBase}${endpoint}`);
    expect(response.status()).toBe(200);
  }
  const invalidList = await request.get(`${apiBase}/facilities?page=0`);
  expect(invalidList.status()).toBe(422);
  const unauthorized = await request.get(`${apiBase}/bookings`);
  expect(unauthorized.status()).toBe(401);

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Điều hướng chính' })).toBeVisible();

  await page.getByRole('link', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('input[name="email"]')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('input[name="password"]')).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('link', { name: 'Đăng ký ngay' }).click();
  await expect(page).toHaveURL(/\/register$/);
  await expect(page.getByRole('heading', { name: 'Tạo tài khoản' })).toBeVisible();

  await page.goto('/facilities');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Tìm sân cầu lông');
  const detail = page.getByRole('link', { name: 'Xem chi tiết' }).first();
  await expect(detail).toBeVisible();
  await detail.click();
  await expect(page).toHaveURL(/\/facilities\/\d+/);
  await expect(page.getByRole('heading', { name: 'Lịch trống' })).toBeVisible();
  await page.getByLabel('Chọn ngày').fill(localDate(1));
  await expect(page.getByRole('heading', { name: 'Bảng giá' })).toBeVisible();
  const availableSlot = page.locator('.fd-slot.AVAILABLE').first();
  await expect(availableSlot).toBeEnabled();
  await expect(availableSlot.locator('span')).toContainText('₫');
  await availableSlot.click();
  await expect(page.getByRole('button', { name: /Tiếp tục đặt sân/ })).toBeEnabled();

  await page.goto('/bookings');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();

  expect(runtime.pageErrors).toEqual([]);
  expect(runtime.consoleErrors).toEqual([]);
  expect(runtime.failedRequests).toEqual([]);
});

test('graduation public mobile pages have no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const runtime = observe(page);
  const pages = [
    ['/', /Tìm sân cầu lông/i],
    ['/login', 'Đăng nhập'],
    ['/register', 'Tạo tài khoản'],
    ['/facilities', 'Tìm sân cầu lông'],
  ];
  for (const [path, heading] of pages) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
  const detail = page.getByRole('link', { name: 'Xem chi tiết' }).first();
  await expect(detail).toBeVisible();
  await detail.click();
  await expect(page.getByRole('heading', { name: 'Lịch trống' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(runtime.pageErrors).toEqual([]);
  expect(runtime.consoleErrors).toEqual([]);
  expect(runtime.failedRequests).toEqual([]);
});
