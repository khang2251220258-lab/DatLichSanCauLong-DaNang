import { expect, test } from '@playwright/test';

const apiBase = 'http://localhost:3000/api/v1';

const futureLocalDate = days => {
  const value = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(value);
};

test('Facility #6 and Court #16 support the read-only customer selection journey', async ({ page, request }) => {
  const pageErrors = [];
  const failedRequests = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('requestfailed', requestFailure => {
    const reason = requestFailure.failure()?.errorText || 'UNKNOWN';
    if (reason !== 'net::ERR_ABORTED') failedRequests.push(`${requestFailure.method()} ${requestFailure.url()} ${reason}`);
  });

  const date = futureLocalDate(2);
  const detailResponse = await request.get(`${apiBase}/facilities/6`);
  expect(detailResponse.status()).toBe(200);
  const detail = await detailResponse.json();
  expect(detail.data.id).toBe('6');
  const court = detail.data.courts.find(candidate => candidate.id === '16');
  expect(court).toBeTruthy();

  const availabilityResponse = await request.get(`${apiBase}/courts/16/availability?date=${date}`);
  expect(availabilityResponse.status()).toBe(200);
  const availability = await availabilityResponse.json();
  expect(availability.data.court_id).toBe('16');
  expect(availability.data.slot_minutes).toBe(30);
  expect(availability.data.slots.some(slot => slot.state === 'AVAILABLE')).toBe(true);

  await page.goto('/facilities?q=Demo%20Đà%20Nẵng%2005');
  await expect(page.getByRole('heading', { name: 'Sân cầu lông Demo Đà Nẵng 05' })).toBeVisible();
  await page.getByRole('link', { name: 'Xem chi tiết' }).click();
  await expect(page).toHaveURL(/\/facilities\/6(?:\?|$)/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sân cầu lông Demo Đà Nẵng 05' })).toBeVisible();
  await expect(page.getByText('Chưa có ảnh cơ sở')).toBeVisible();
  await expect(page.getByText('Chưa có tiện ích được công bố.')).toBeVisible();
  const selectedCourt = page.locator('.fd-courts button[aria-pressed="true"]');
  await expect(selectedCourt).toContainText(court.name);

  await page.getByLabel('Chọn ngày').fill(date);
  const availableSlots = page.locator('.fd-slot.AVAILABLE');
  await expect(availableSlots.first()).toBeEnabled();
  await expect(availableSlots.nth(1)).toBeEnabled();
  await availableSlots.first().click();
  await availableSlots.nth(1).click();
  await expect(page.getByText('2 slot · Chưa giữ chỗ')).toBeVisible();
  await expect(page.getByRole('button', { name: /Tiếp tục đặt sân/ })).toBeEnabled();

  expect(pageErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
});
