import { expect, test } from '@playwright/test';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@coffee.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'KampotAdmin#2026!';

test.use({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173' });

test.describe('Domain 7 — Reporting & Intelligence End-to-End Walkthrough', () => {
  test('Dashboard uses server-side overview (no orders?status=all) and /staff/reports renders all tabs, drilldowns, definitions, CSV export, and EN/KM', async ({
    browser
  }) => {
    test.setTimeout(60_000);
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'light'
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    const legacyOrdersAllCalls: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('request', (req) => {
      if (req.url().includes('/api/staff/orders') && req.url().includes('status=all')) {
        legacyOrdersAllCalls.push(req.url());
      }
    });

    await page.goto('/staff/login');
    await page.getByLabel('Staff Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Sign In to Staff Portal' }).click();
    await expect(page).toHaveURL(/\/staff\/orders$/);

    // Visit /staff/dashboard -> server-backed overview, zero staffOrders.list('all') calls
    await page.locator('aside').getByRole('link', { name: 'Dashboard' }).click();
    await expect(page).toHaveURL(/\/staff\/dashboard$/);
    await expect(page.getByText('Asia/Phnom_Penh (UTC+7)')).toBeVisible();
    await expect(page.getByText('Net Verified Sales')).toBeVisible();
    expect(legacyOrdersAllCalls).toEqual([]);

    // Open /staff/reports via Dashboard CTA
    await page.getByRole('link', { name: /Open Full Reports/i }).click();
    await expect(page).toHaveURL(/\/staff\/reports$/);
    await expect(page.getByRole('heading', { name: 'Reporting & Intelligence' })).toBeVisible();

    // Check Sales & Payments tab + Metric Definitions + Drilldown + CSV Export
    await expect(page.getByText('Payment Method Breakdown (Canonical Single-Counted)')).toBeVisible();
    await page.getByRole('button', { name: 'Metric Definitions' }).click();
    await expect(page.getByText('Verified Real Sales', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();

    await page.getByRole('button', { name: /Inspect Source Records/i }).click();
    await expect(page.getByText(/Customer\/staff PII redacted/i)).toBeVisible();
    await expect(page.getByText(/Page 1 of/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Previous Page' })).toBeDisabled();
    await page.getByRole('button', { name: 'Close dialog' }).click();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('kampot-report-sales-');

    // Switch through remaining 3 tabs
    await page.getByRole('tab', { name: 'Branch Operations' }).click();
    await expect(page.getByText('Order Volume by Hour (Asia/Phnom_Penh ICT)')).toBeVisible();

    await page.getByRole('tab', { name: 'Inventory, Margin & Loyalty' }).click();
    await expect(page.getByText('Loyalty Points & Prepaid Drink Pass Ledger')).toBeVisible();

    await page.getByRole('tab', { name: 'Demand Forecast' }).click();
    await expect(page.getByText('Advisory Estimate Only')).toBeVisible();

    // Toggle to Khmer (KM)
    await page.locator('aside').getByRole('button', { name: /ភាសាខ្មែរ/ }).click();
    await expect(page.getByRole('heading', { name: 'របាយការណ៍ និងការវិភាគប្រតិបត្តិការ' })).toBeVisible();

    const desktopNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(desktopNoOverflow).toBe(true);
    expect(pageErrors).toEqual([]);
    await context.close();
  });
});
