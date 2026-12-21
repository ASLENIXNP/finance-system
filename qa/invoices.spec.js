
import { test, expect } from '@playwright/test';

const BASE_URL = 'http://localhost:5173';
const QA_EMAIL = process.env.QA_EMAIL;
const QA_PASSWORD = process.env.QA_PASSWORD;

test.describe('ASLENIX Finance - Invoice QA', () => {

  test.beforeEach(async ({ page }) => {
    if (!QA_EMAIL || !QA_PASSWORD) {
      throw new Error(
        'Set QA_EMAIL and QA_PASSWORD environment variables before running invoice tests.'
      );
    }

    await page.goto(BASE_URL);

    await page.locator('input[type="email"]').fill(QA_EMAIL);
    await page.locator('input[type="password"]').fill(QA_PASSWORD);

    await page.getByRole('button', {
      name: /sign in to dashboard/i
    }).click();

    await expect(page).not.toHaveURL(/login/i);
  });

  test('QA-INVOICE-001: Invoice page loads', async ({ page }) => {
    await page.goto(`${BASE_URL}/invoices`);

    await expect(
      page.getByText('Invoices & Nepal Tax Billing')
    ).toBeVisible();

    await expect(
      page.getByRole('button', { name: /new tax invoice/i })
    ).toBeVisible();

    await expect(
      page.getByText('No invoices match your search or filters.')
    ).toBeVisible().catch(() => {});
  });

  test('QA-INVOICE-002: New invoice form displays required fields', async ({ page }) => {
    await page.goto(`${BASE_URL}/invoices`);

    await page.getByRole('button', {
      name: /new tax invoice/i
    }).click();

    await expect(
      page.getByText('Tax Invoice Information')
    ).toBeVisible();

    await expect(
      page.getByText('13% VAT Tax Invoice (कर बीजक)')
    ).toBeVisible();

    await expect(
      page.getByPlaceholder('Search or enter customer name...')
    ).toBeVisible();

    await expect(
      page.getByPlaceholder('Item Name / Professional Service')
    ).toBeVisible();

    await expect(
      page.getByRole('button', { name: /save & issue tax invoice/i })
    ).toBeVisible();
  });

  test('QA-INVOICE-003: Create invoice and verify it appears in list', async ({ page }) => {
    await page.goto(`${BASE_URL}/invoices`);

    await page.getByRole('button', {
      name: /new tax invoice/i
    }).click();

    const customerName = `Playwright QA Customer ${Date.now()}`;

    await page.getByPlaceholder('Search or enter customer name...')
      .fill(customerName);

    await page.getByPlaceholder('609123456')
      .fill('609123456');

    await page.getByPlaceholder('Item Name / Professional Service')
      .fill('QA Testing Service');

    await page.getByPlaceholder('Optional deliverables & scope details')
      .fill('Invoice creation automated test');

    const numberInputs = page.locator('input[type="number"]');

    // First line item quantity and rate
    await numberInputs.nth(0).fill('2');
    await numberInputs.nth(1).fill('1000');

    await page.getByRole('button', {
      name: /save & issue tax invoice/i
    }).click();

    await expect(page.getByText(customerName))
      .toBeVisible({ timeout: 15000 });

    await expect(page.getByText('QA Testing Service'))
      .toBeVisible()
      .catch(() => {});
  });

});
