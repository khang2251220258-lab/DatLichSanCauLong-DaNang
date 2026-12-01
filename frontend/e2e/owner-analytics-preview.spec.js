import { expect, test } from '@playwright/test';

const serverTime = '2026-10-26T01:00:00.000Z';
const meta = { server_time: serverTime };
const response = (data, responseMeta = meta) => ({ data, meta: responseMeta });
const weekdays = Array.from({ length: 7 }, (_, index) => ({
  weekday: index + 1,
  confirmed_count: 12 - index,
  occupied_slots: 18 - index * 2,
  capacity_slots: 120,
  utilization_rate: String(15 - index * 1.67),
}));
const heatmap = weekdays.flatMap(day => ['06:00', '08:00', '10:00', '16:00', '18:00', '20:00'].map((startTime, index) => {
  const occupied = (day.weekday * 3 + index * 4) % 18;
  return { weekday: day.weekday, start_time: startTime, occupied_slots: occupied, capacity_slots: 20, blocked_slots: 1, available_slots: 19 - occupied, utilization_rate: String(occupied * 5) };
}));
const overview = {
  range: { from: '2026-09-27', to: '2026-10-26', timezone: 'Asia/Ho_Chi_Minh', facility_id: null },
  summary: { confirmed_booking_count: 58, completed_booking_count: 31, cancelled_booking_count: 7, confirmed_hours: '76.5', confirmed_booking_value: '12240000', confirmed_deposit_amount: '3672000', refunded_deposit_amount: '3820000', net_known_deposit_amount: '-148000', operational_capacity_slots: 2640, confirmed_occupied_slots: 153, utilization_rate: '5.8' },
  monthly_trend: [
    { month: '2026-09', confirmed_count: 21, cancelled_count: 3, confirmed_booking_value: '4320000' },
    { month: '2026-10', confirmed_count: 37, cancelled_count: 4, confirmed_booking_value: '7920000' },
  ],
  weekday_usage: weekdays,
  hourly_heatmap: heatmap,
  daily_capacity: Array.from({ length: 14 }, (_, index) => ({ date: `2026-10-${String(index + 13).padStart(2, '0')}`, capacity_slots: 96, occupied_slots: 8 + index, blocked_slots: index % 3, available_slots: 88 - index - index % 3 })),
};
const courts = Array.from({ length: 10 }, (_, index) => ({ court_id: String(301 + index), court_name: `Sân ${index + 1}`, facility_id: '21', facility_name: index < 5 ? 'Cầu Lông Hải Châu' : 'Cầu Lông Sơn Trà', confirmed_booking_count: 12 - index, confirmed_hours: String(15 - index / 2), confirmed_booking_value: String(2400000 - index * 120000), capacity_slots: 480, occupied_slots: 30 - index, blocked_slots: index % 4, available_slots: 450 + index - index % 4, utilization_rate: String(6.25 - index * .2) }));

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url());
    let payload;
    if (url.pathname.endsWith('/auth/session')) payload = response({ user: { id: '10', full_name: 'Owner Preview', capabilities: ['CUSTOMER', 'OWNER'] }, csrf_token: 'c'.repeat(64) });
    else if (url.pathname === '/api/v1/owner/facilities') payload = response([{ id: '21', name: 'Cầu Lông Hải Châu' }, { id: '22', name: 'Cầu Lông Sơn Trà' }], { ...meta, page: 1, page_size: 100, total: 2 });
    else if (url.pathname === '/api/v1/owner/analytics/overview') payload = response({ ...overview, range: { ...overview.range, from: url.searchParams.get('from'), to: url.searchParams.get('to'), facility_id: url.searchParams.get('facility_id') } });
    else if (url.pathname === '/api/v1/owner/analytics/courts') payload = response(courts, { ...meta, page: Number(url.searchParams.get('page') || 1), page_size: 10, total: 18 });
    else return route.abort();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
  });
});

test('renders fixture dashboard without page overflow', async ({ page }, testInfo) => {
  await page.goto('/owner/analytics?from=2026-09-27&to=2026-10-26');
  await expect(page.getByRole('heading', { name: 'Thống kê hoạt động' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Sân 1 Cầu Lông Hải Châu/ })).toBeVisible();
  const layout = await page.evaluate(() => {
    const doc = document.documentElement;
    const main = document.querySelector('.ow-main').getBoundingClientRect();
    const card = document.querySelector('.oa-kpis article').getBoundingClientRect();
    const label = document.querySelector('.oa-kpis article span').getBoundingClientRect();
    const table = document.querySelector('.oa-table');
    const overflowing = [...document.querySelectorAll('body *')].filter(node => node.getBoundingClientRect().right > innerWidth + 1 && !node.closest('.oa-heat-scroll,.oa-table')).slice(0, 8).map(node => ({ tag: node.tagName, className: node.className, right: Math.round(node.getBoundingClientRect().right), width: Math.round(node.getBoundingClientRect().width) }));
    return { viewport: innerWidth, pageWidth: doc.scrollWidth, mainWidth: main.width, kpiLeftPadding: label.left - card.left, tableContained: table.scrollWidth >= table.clientWidth && table.getBoundingClientRect().right <= innerWidth + 1, overflowing };
  });
  expect(layout.overflowing).toEqual([]);
  expect(layout.pageWidth).toBeLessThanOrEqual(layout.viewport);
  expect(layout.kpiLeftPadding).toBeGreaterThanOrEqual(18);
  expect(layout.tableContained).toBe(true);
  if (testInfo.project.name.includes('desktop')) expect(layout.mainWidth).toBeGreaterThan(900);
  await page.screenshot({ path: testInfo.outputPath(`owner-analytics-${testInfo.project.name.replace('owner-analytics-preview-', '')}.png`), fullPage: true });
});
