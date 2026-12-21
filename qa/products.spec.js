
import { test, expect } from '@playwright/test';

const BASE_URL = 'http://localhost:5173';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

test.describe('ASLENIX Finance - Products QA', () => {

  test.beforeEach(async ({ page }) => {
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      throw new Error('Admin credentials are not set.');
    }

    await page.goto(BASE_URL);

    await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
    await page.locator('input[type="password"]').fill(ADMIN_PASSWORD);

    await page.getByRole('button', {
      name: /sign in to dashboard/i
    }).click();

    await expect(page.locator('input[type="password"]'))
      .not.toBeVisible({ timeout: 15000 });

    await page.goto(`${BASE_URL}/products`);

    await expect(
      page.getByText('Products & Services Catalog')
    ).toBeVisible();
  });

  test('Products catalog loads successfully', async ({ page }) => {
    await expect(
      page.getByText('Products & Services Catalog')
    ).toBeVisible();

    await expect(
      page.getByPlaceholder(/search offerings by name/i)
    ).toBeVisible();
  });

  test('Product search filters records', async ({ page }) => {
    const search = page.getByPlaceholder(/search offerings by name/i);

    await expect(search).toBeVisible();

    await search.fill('QA_NON_EXISTENT_ITEM_123');

    await expect(search).toHaveValue('QA_NON_EXISTENT_ITEM_123');
    await expect(page.getByRole('heading', { name: 'No Catalog Items Found' })).toBeVisible();

    await search.clear();
  });

  test('Add offering form opens', async ({ page }) => {
    await page.getByRole('button', {
      name: /add offering/i
    }).click();

    await expect(
      page.getByText('Add New Offering')
    ).toBeVisible();
  });

  test('Products page has no uncaught JavaScript errors', async ({ page }) => {
    const errors = [];

    page.on('pageerror', error => {
      errors.push(error.message);
    });

    await page.reload();

    await page.waitForLoadState('networkidle').catch(() => {});

    expect(errors).toEqual([]);
  });

});
