
import { test, expect } from '@playwright/test';

const BASE_URL = 'http://localhost:5173';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

test.describe('ASLENIX Finance - Customers QA', () => {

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

    await page.waitForURL(url => !url.pathname.includes('/login'));

    await page.goto(`${BASE_URL}/customers`);

    await expect(
      page.getByText('Client & Customer Directory')
    ).toBeVisible();
  });

  // QA-CUST-001: Customer directory loads
  test('Customer directory loads successfully', async ({ page }) => {
    await expect(
      page.getByRole('button', { name: /add customer/i })
    ).toBeVisible();

    await expect(
      page.getByPlaceholder(/search customers/i)
    ).toBeVisible();
  });

  // QA-CUST-002: Search input works
  test('Customer search filters records', async ({ page }) => {
    const search = page.getByPlaceholder(/search customers/i);

    await search.fill('QA_NON_EXISTENT_CUSTOMER_123');

    await expect(
      page.getByText(/no customers found/i)
    ).toBeVisible();

    await search.clear();
  });

  // QA-CUST-003: Add customer form opens
  test('Add Customer form opens', async ({ page }) => {
    await page.getByRole('button', {
      name: /add customer/i
    }).click();

    await expect(
      page.getByText(/client profile/i).first()
    ).toBeVisible();

    await expect(
      page.getByPlaceholder(/global tech nepal/i)
    ).toBeVisible();
  });

  // QA-CUST-004: PAN input boundary
  test('PAN input allows maximum 9 characters', async ({ page }) => {
    await page.getByRole('button', {
      name: /add customer/i
    }).click();

    const pan = page.getByPlaceholder(/9-digit pan/i);

    await pan.fill('123456789123');

    await expect(pan).toHaveValue('123456789');
  });

  // QA-CUST-005: Cancel add customer
  test('Cancel customer form without saving', async ({ page }) => {
    await page.getByRole('button', {
      name: /add customer/i
    }).click();

    await page.getByPlaceholder(/global tech nepal/i)
      .fill('QA Temporary Customer');

    await page.getByRole('button', {
      name: /cancel/i
    }).click();

    await expect(
      page.getByPlaceholder(/global tech nepal/i)
    ).not.toBeVisible();
  });

  // QA-CUST-006: Customer page JavaScript errors
  test('Customer page has no uncaught JavaScript errors', async ({ page }) => {
    const errors = [];

    page.on('pageerror', error => {
      errors.push(error.message);
    });

    await page.reload();

    await page.waitForLoadState('networkidle').catch(() => {});

    expect(errors).toEqual([]);
  });

});
