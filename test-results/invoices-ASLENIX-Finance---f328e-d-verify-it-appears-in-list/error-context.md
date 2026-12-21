# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: invoices.spec.js >> ASLENIX Finance - Invoice QA >> QA-INVOICE-003: Create invoice and verify it appears in list
- Location: qa\invoices.spec.js:73:3

# Error details

```
Error: Set QA_EMAIL and QA_PASSWORD environment variables before running invoice tests.
```

# Test source

```ts
  1   | 
  2   | import { test, expect } from '@playwright/test';
  3   | 
  4   | const BASE_URL = 'http://localhost:5173';
  5   | const QA_EMAIL = process.env.QA_EMAIL;
  6   | const QA_PASSWORD = process.env.QA_PASSWORD;
  7   | 
  8   | test.describe('ASLENIX Finance - Invoice QA', () => {
  9   | 
  10  |   test.beforeEach(async ({ page }) => {
  11  |     if (!QA_EMAIL || !QA_PASSWORD) {
> 12  |       throw new Error(
      |             ^ Error: Set QA_EMAIL and QA_PASSWORD environment variables before running invoice tests.
  13  |         'Set QA_EMAIL and QA_PASSWORD environment variables before running invoice tests.'
  14  |       );
  15  |     }
  16  | 
  17  |     await page.goto(BASE_URL);
  18  | 
  19  |     await page.locator('input[type="email"]').fill(QA_EMAIL);
  20  |     await page.locator('input[type="password"]').fill(QA_PASSWORD);
  21  | 
  22  |     await page.getByRole('button', {
  23  |       name: /sign in to dashboard/i
  24  |     }).click();
  25  | 
  26  |     await expect(page).not.toHaveURL(/login/i);
  27  |   });
  28  | 
  29  |   test('QA-INVOICE-001: Invoice page loads', async ({ page }) => {
  30  |     await page.goto(`${BASE_URL}/invoices`);
  31  | 
  32  |     await expect(
  33  |       page.getByText('Invoices & Nepal Tax Billing')
  34  |     ).toBeVisible();
  35  | 
  36  |     await expect(
  37  |       page.getByRole('button', { name: /new tax invoice/i })
  38  |     ).toBeVisible();
  39  | 
  40  |     await expect(
  41  |       page.getByText('No invoices match your search or filters.')
  42  |     ).toBeVisible().catch(() => {});
  43  |   });
  44  | 
  45  |   test('QA-INVOICE-002: New invoice form displays required fields', async ({ page }) => {
  46  |     await page.goto(`${BASE_URL}/invoices`);
  47  | 
  48  |     await page.getByRole('button', {
  49  |       name: /new tax invoice/i
  50  |     }).click();
  51  | 
  52  |     await expect(
  53  |       page.getByText('Tax Invoice Information')
  54  |     ).toBeVisible();
  55  | 
  56  |     await expect(
  57  |       page.getByText('13% VAT Tax Invoice (कर बीजक)')
  58  |     ).toBeVisible();
  59  | 
  60  |     await expect(
  61  |       page.getByPlaceholder('Search or enter customer name...')
  62  |     ).toBeVisible();
  63  | 
  64  |     await expect(
  65  |       page.getByPlaceholder('Item Name / Professional Service')
  66  |     ).toBeVisible();
  67  | 
  68  |     await expect(
  69  |       page.getByRole('button', { name: /save & issue tax invoice/i })
  70  |     ).toBeVisible();
  71  |   });
  72  | 
  73  |   test('QA-INVOICE-003: Create invoice and verify it appears in list', async ({ page }) => {
  74  |     await page.goto(`${BASE_URL}/invoices`);
  75  | 
  76  |     await page.getByRole('button', {
  77  |       name: /new tax invoice/i
  78  |     }).click();
  79  | 
  80  |     const customerName = `Playwright QA Customer ${Date.now()}`;
  81  | 
  82  |     await page.getByPlaceholder('Search or enter customer name...')
  83  |       .fill(customerName);
  84  | 
  85  |     await page.getByPlaceholder('609123456')
  86  |       .fill('609123456');
  87  | 
  88  |     await page.getByPlaceholder('Item Name / Professional Service')
  89  |       .fill('QA Testing Service');
  90  | 
  91  |     await page.getByPlaceholder('Optional deliverables & scope details')
  92  |       .fill('Invoice creation automated test');
  93  | 
  94  |     const numberInputs = page.locator('input[type="number"]');
  95  | 
  96  |     // First line item quantity and rate
  97  |     await numberInputs.nth(0).fill('2');
  98  |     await numberInputs.nth(1).fill('1000');
  99  | 
  100 |     await page.getByRole('button', {
  101 |       name: /save & issue tax invoice/i
  102 |     }).click();
  103 | 
  104 |     await expect(page.getByText(customerName))
  105 |       .toBeVisible({ timeout: 15000 });
  106 | 
  107 |     await expect(page.getByText('QA Testing Service'))
  108 |       .toBeVisible()
  109 |       .catch(() => {});
  110 |   });
  111 | 
  112 | });
```