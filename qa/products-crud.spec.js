import { test, expect } from '@playwright/test';

const BASE_URL = 'http://localhost:5173';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

test.describe('ASLENIX Finance - Product CRUD', () => {
  test.beforeEach(async ({ page }) => {
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD before running this test.');
    }

    await page.goto(BASE_URL);
    await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
    await page.locator('input[type="password"]').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /sign in to dashboard/i }).click();
    await expect(page.locator('input[type="password"]')).not.toBeVisible({ timeout: 15_000 });
    await page.goto(`${BASE_URL}/products`);
    await expect(page.getByText('Products & Services Catalog')).toBeVisible();
  });

  test('Create and delete an offering', async ({ page }) => {
    const testProductName = `QA Product ${Date.now()}`;

    await page.getByRole('button', { name: /add offering/i }).click();
    await page.getByPlaceholder('e.g. Custom Web Application Development').fill(testProductName);
    await page.getByPlaceholder('e.g. 50000').fill('100');
    await page.getByRole('button', { name: 'Save Offering' }).click();

    await expect(page.getByText(testProductName)).toBeVisible();

    const row = page.locator('tr', { hasText: testProductName });
    const slider = row.getByRole('button', { name: 'Slide to delete' });
    await expect(slider).toBeVisible();

    // The same protected action is available to keyboard users. This is more
    // deterministic than a pixel drag while still testing the confirmation flow.
    await slider.press('Enter');

    await expect(page.getByRole('heading', { name: 'Delete Offering' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete Offering' }).click();
    await expect(page.getByText(testProductName)).toHaveCount(0);
  });
});
