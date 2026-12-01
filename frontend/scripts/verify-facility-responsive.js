import { chromium } from '@playwright/test';

const baseUrl = process.env.E2E_BASE_URL || 'http://localhost:5173';
const viewports = [375, 768, 1280];
const browser = await chromium.launch({ headless: true });

try {
  for (const width of viewports) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const consoleErrors = [];
    const failedResponses = [];
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('response', response => {
      if (response.status() >= 400) failedResponses.push({ status: response.status(), path: new URL(response.url()).pathname });
    });

    await page.goto(`${baseUrl}/facilities`, { waitUntil: 'networkidle' });
    const list = await page.evaluate(() => {
      const grid = document.querySelector('.demo-grid');
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0,
        illustrations: document.querySelectorAll('.demo-card-media img').length,
      };
    });

    await page.goto(`${baseUrl}/facilities/6`, { waitUntil: 'networkidle' });
    const detail = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      demoBadge: Boolean(document.querySelector('.fd-demo-badge')),
      illustrationLabel: Boolean(document.querySelector('.fd-illustration-label')),
    }));

    if (list.overflow > 0 || detail.overflow > 0) throw new Error(`FACILITY_RESPONSIVE_OVERFLOW_${width}`);
    const expectedColumns = width >= 1000 ? 3 : width >= 521 ? 2 : 1;
    if (list.columns !== expectedColumns) throw new Error(`FACILITY_GRID_COLUMNS_${width}_${list.columns}`);
    const unexpectedResponses = failedResponses.filter(response => !(response.status === 401 && response.path === '/api/v1/auth/session'));
    if (unexpectedResponses.length || consoleErrors.length !== failedResponses.length) throw new Error(`FACILITY_BROWSER_ERRORS_${width}`);
    console.log(JSON.stringify({ width, list, detail, unexpected_responses: 0, expected_guest_session_401: failedResponses.length }));
    await page.close();
  }
} finally {
  await browser.close();
}
