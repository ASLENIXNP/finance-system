
import { test, expect } from '@playwright/test';

const BASE_URL = 'http://localhost:5173';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

test.describe('ASLENIX Finance - Dashboard QA', () => {

  test.beforeEach(async ({ page }) => {
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      throw new Error(
        'Set ADMIN_EMAIL and ADMIN_PASSWORD environment variables first.'
      );
    }

    await page.goto(BASE_URL);

    await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
    await page.locator('input[type="password"]').fill(ADMIN_PASSWORD);

    await page.getByRole('button', {
      name: /sign in to dashboard/i
    }).click();

    await expect(page.locator('input[type="password"]'))
      .not.toBeVisible({ timeout: 15000 });
  });

  // QA-DASH-001: Dashboard loads after authentication
  test('Dashboard loads after successful login', async ({ page }) => {
    await expect(page).not.toHaveURL(/login/i);

    await expect(page.locator('body')).not.toBeEmpty();

    await expect(page.locator('body')).toBeVisible();
  });

  // QA-DASH-002: Statistics and summary cards visible
  test('Dashboard statistics and summary sections are visible', async ({ page }) => {
    const cards = page.locator(
      'main [class*="card"], main [class*="Card"]'
    );

    await expect(cards.first()).toBeVisible({
      timeout: 15000
    });

    expect(await cards.count()).toBeGreaterThan(0);
  });

  // QA-DASH-003: JavaScript errors
  test('No uncaught JavaScript errors occur on dashboard', async ({ page }) => {
    const errors = [];

    page.on('pageerror', error => {
      errors.push(error.message);
    });

    await page.reload();
    await page.waitForLoadState('networkidle').catch(() => {});

    expect(errors, 'JavaScript errors detected').toEqual([]);
  });

  // QA-DASH-004: API requests
  test('Dashboard API requests do not return unexpected errors', async ({ page }) => {
    const failures = [];

    page.on('response', response => {
      const url = response.url();
      const status = response.status();

      if (
        url.includes('/api/') &&
        status >= 400 &&
        status !== 401 &&
        status !== 403
      ) {
        failures.push({
          url,
          status
        });
      }
    });

    await page.reload();
    await page.waitForLoadState('networkidle').catch(() => {});

    expect(failures, 'API failures detected').toEqual([]);
  });

  // QA-DASH-005: Navigation links
  test('Sidebar navigation links are visible and usable', async ({ page }) => {
    const links = page.locator('aside a:visible');

    const count = await links.count();

    expect(count).toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
      const link = links.nth(i);

      await expect(link).toBeVisible();

      const href = await link.getAttribute('href');

      expect(href).toBeTruthy();
    }
  });

});
