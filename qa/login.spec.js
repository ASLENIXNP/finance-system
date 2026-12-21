
import { test, expect } from '@playwright/test';

const BASE_URL = 'http://localhost:5173';

test.describe('ASLENIX Finance - Login QA', () => {

  test.beforeEach(async ({ page }) => {
    await page.goto(BASE_URL);
  });

  test('QA-LOGIN-001: Login page loads', async ({ page }) => {
    await expect(page.getByText('Welcome back')).toBeVisible();

    await expect(page.locator('input[type="email"]'))
      .toBeVisible();

    await expect(page.locator('input[type="password"]'))
      .toBeVisible();
  });

  test('QA-LOGIN-002: Empty login validation', async ({ page }) => {
    await page.getByRole('button', {
      name: /sign in to dashboard/i
    }).click();

    await expect(page.locator('input[type="email"]'))
      .toBeVisible();

    await expect(page.locator('input[type="password"]'))
      .toBeVisible();
  });

  test('QA-LOGIN-003: Invalid credentials rejected', async ({ page }) => {
    await page.locator('input[type="email"]')
      .fill('invalid@example.com');

    await page.locator('input[type="password"]')
      .fill('WrongPassword123');

    await page.getByRole('button', {
      name: /sign in to dashboard/i
    }).click();

    await page.waitForTimeout(1500);

    await expect(page.locator('input[type="email"]'))
      .toBeVisible();

    await expect(page.locator('input[type="password"]'))
      .toBeVisible();
  });

  test('QA-LOGIN-004: Password field is masked', async ({ page }) => {
    await expect(page.locator('input[type="password"]'))
      .toHaveAttribute('type', 'password');
  });

});
