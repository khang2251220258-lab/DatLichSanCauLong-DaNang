import { chromium } from '@playwright/test';

const baseUrl = process.env.E2E_BASE_URL || 'http://localhost:5173';
const routes = ['/', '/login', '/register', '/forgot-password'];
const browser = await chromium.launch({ headless: true });

try {
  for (const width of [375, 768, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.route('**/api/v1/auth/session', route => route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'SESSION_EXPIRED' } }),
    }));
    for (const path of routes) {
      await page.goto(baseUrl + path, { waitUntil: 'networkidle' });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) throw new Error(`CUSTOMER_OVERFLOW_${width}_${path}_${overflow}`);
      if (path === '/') {
        if (await page.locator('.home-steps > li').count() !== 3) throw new Error(`HOME_GUIDE_${width}`);
        if (!await page.getByRole('navigation', { name: 'Điều hướng chính' }).isVisible()) throw new Error(`PUBLIC_NAV_${width}`);
      } else if (!await page.locator('.auth-card').isVisible()) throw new Error(`AUTH_CARD_${width}_${path}`);
    }
    const unexpectedErrors = errors.filter(message => !message.includes('status of 401'));
    if (unexpectedErrors.length) throw new Error(`CUSTOMER_CONSOLE_ERRORS_${width}_${JSON.stringify(unexpectedErrors)}`);
    console.log(JSON.stringify({ width, routes: routes.length, horizontal_overflow: 0, home_steps: 3, unexpected_console_errors: 0, expected_guest_session_401: errors.length }));
    await page.close();
  }
} finally {
  await browser.close();
}
