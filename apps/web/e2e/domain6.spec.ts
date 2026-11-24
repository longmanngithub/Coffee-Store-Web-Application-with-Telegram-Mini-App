import { expect, test } from '@playwright/test';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@coffee.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'KampotAdmin#2026!';
const STAFF_EMAIL = process.env.SEED_STAFF_EMAIL ?? 'barista@coffee.local';
const STAFF_PASSWORD = process.env.SEED_STAFF_PASSWORD ?? 'KampotStaff#2026!';

test.use({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173' });

test.describe.serial('Domain 6 Staff & Daily Operations End-to-End Shift', () => {
  test('Manager publishes shift & SOP; Barista runs full shift + checklist; Manager approves/exports timesheet & toggles maintenance lockout across desktop and mobile light/dark', async ({
    browser
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'light'
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Manager signs in & sets up Branch A shift + SOP template + checklist run
    await page.goto('/staff/login');
    await page.getByLabel('Staff Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Sign In to Staff Portal' }).click();
    await expect(page).toHaveURL(/\/staff\/orders$/);

    await page.locator('aside').getByRole('link', { name: /Staff & Daily Ops|បុគ្គលិក/ }).click();
    await expect(page).toHaveURL(/\/staff\/operations$/);
    await expect(page.getByRole('note')).toBeVisible();

    const managerBranchSelect = page.getByLabel('Branch', { exact: true });
    await expect(managerBranchSelect.locator('option').first()).toBeAttached();
    const bkkBranchId = await managerBranchSelect.evaluate((el) => {
      const sel = el as HTMLSelectElement;
      return Array.from(sel.options).find((o) => o.text.includes('BKK1'))?.value ?? sel.options[0]?.value ?? '';
    });
    if (bkkBranchId) {
      await managerBranchSelect.selectOption(bkkBranchId);
    }

    // Ensure Barista is selected in Schedules tab & publish shift
    await page.getByRole('tab', { name: 'Schedules & Swaps' }).click();
    const staffSelect = page.getByLabel('Staff Member', { exact: true });
    await expect(staffSelect).toBeVisible();
    await expect(staffSelect.locator('option').first()).toBeAttached();
    const baristaOptVal = await staffSelect.evaluate((el) => {
      const sel = el as HTMLSelectElement;
      const opt = Array.from(sel.options).find((o) => /Barista/i.test(o.text));
      return opt?.value ?? sel.options[0]?.value ?? '';
    });
    if (baristaOptVal) {
      await staffSelect.selectOption(baristaOptVal);
    }
    await page.getByLabel('Shift Title', { exact: true }).fill('Opening Barista E2E');
    await page.getByRole('button', { name: 'Create Shift' }).click();
    await expect(page.getByText('Opening Barista E2E').first()).toBeVisible();

    // Create Opening SOP template & start checklist run
    await page.getByRole('tab', { name: 'SOPs & Checklists' }).click();
    await page.getByLabel('Template code', { exact: true }).fill(`e2e_open_${Date.now()}`);
    await page.getByLabel('Template title', { exact: true }).fill('E2E Opening Bar Check');
    await page.getByRole('button', { name: 'Create Versioned SOP Template' }).click();
    await expect(page.locator('strong', { hasText: 'E2E Opening Bar Check' }).first()).toBeVisible();

    const tplSelect = page.getByLabel('Checklist template to start', { exact: true });
    await expect(tplSelect.locator('option').filter({ hasText: 'E2E Opening Bar Check' })).toBeAttached();
    const latestTplVal = await tplSelect.evaluate((el) => {
      const sel = el as HTMLSelectElement;
      const opt = Array.from(sel.options).find((o) => o.text.includes('E2E Opening Bar Check'));
      return opt?.value ?? '';
    });
    if (latestTplVal) {
      await tplSelect.selectOption(latestTplVal);
    }
    await page.getByRole('button', { name: 'Start Checklist Run' }).click();
    await expect(page.getByRole('button', { name: 'Acknowledge SOP Instructions' }).first()).toBeVisible();

    // Sign out as manager
    await page.locator('aside').getByRole('button', { name: 'Sign Out' }).click();
    await expect(page).toHaveURL(/\/staff\/login$/);

    // 2. Barista signs in, sees only self + checklist tabs, clocks in, takes break, completes checklist, clocks out
    await page.getByLabel('Staff Email').fill(STAFF_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(STAFF_PASSWORD);
    await page.getByRole('button', { name: 'Sign In to Staff Portal' }).click();
    await expect(page).toHaveURL(/\/staff\/orders$/);

    await page.locator('aside').getByRole('link', { name: /Staff & Daily Ops|បុគ្គលិក/ }).click();
    await expect(page.getByRole('tab', { name: 'My Shift & Kiosk' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'SOPs & Checklists' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Timesheets & Tips' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Schedules & Swaps' })).toHaveCount(0);

    // Clock In -> Start Break -> End Break
    await page.getByRole('button', { name: 'Clock In' }).click();
    await expect(page.getByRole('button', { name: 'Start Break' })).toBeVisible();
    await page.getByRole('button', { name: 'Start Break' }).click();
    await expect(page.getByRole('button', { name: 'End Break' })).toBeVisible();
    await page.getByRole('button', { name: 'End Break' }).click();
    await expect(page.getByRole('button', { name: 'Clock Out' })).toBeEnabled();

    // Acknowledge & complete SOP checklist
    await page.getByRole('tab', { name: 'SOPs & Checklists' }).click();
    const runCard = page
      .locator('section.surface-card')
      .filter({ hasText: 'SOP v1' })
      .filter({ hasText: 'E2E Opening Bar Check' })
      .first();
    await runCard.getByRole('button', { name: 'Acknowledge SOP Instructions' }).click();
    await expect(runCard.getByRole('button', { name: 'Acknowledge SOP Instructions' })).toBeHidden();
    const itemCheckbox = runCard.locator('input[type="checkbox"]').first();
    await itemCheckbox.click();
    await expect(itemCheckbox).toBeChecked();
    await runCard.getByRole('button', { name: 'Complete Checklist' }).click();
    await expect(runCard.getByText('completed')).toBeVisible();

    // Clock Out
    await page.getByRole('tab', { name: 'My Shift & Kiosk' }).click();
    await page.getByRole('button', { name: 'Clock Out' }).click();
    await expect(page.getByText('Off Duty')).toBeVisible();

    // Sign out barista
    await page.locator('aside').getByRole('button', { name: 'Sign Out' }).click();
    await expect(page).toHaveURL(/\/staff\/login$/);

    // 3. Manager signs back in -> approves & exports timesheet -> tests maintenance lockout & regression tabs
    await page.getByLabel('Staff Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Sign In to Staff Portal' }).click();
    await expect(page).toHaveURL(/\/staff\/orders$/);

    await page.locator('aside').getByRole('link', { name: /Staff & Daily Ops|បុគ្គលិក/ }).click();
    if (bkkBranchId) {
      await page.getByLabel('Branch', { exact: true }).selectOption(bkkBranchId);
    }
    await page.getByRole('tab', { name: 'Timesheets & Tips' }).click();
    await page.getByRole('button', { name: 'Generate Timesheets' }).click();
    const approveTsBtn = page.getByRole('button', { name: 'Approve Timesheet' }).first();
    await expect(approveTsBtn).toBeVisible();
    await approveTsBtn.click();
    await expect(page.getByText(/approved · rev/i).first()).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Payroll CSV' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('kampot-timesheets-');

    // Approve completed E2E checklist run as manager
    await page.getByRole('tab', { name: 'SOPs & Checklists' }).click();
    const completedRunCard = page
      .locator('section.surface-card')
      .filter({ hasText: 'E2E Opening Bar Check' })
      .filter({ hasText: 'completed' })
      .first();
    await expect(completedRunCard).toBeVisible();
    await completedRunCard.getByRole('button', { name: 'Approve Run' }).click();
    await expect(completedRunCard.getByText('reviewed approved')).toBeVisible();

    // Open out-of-service maintenance ticket & confirm Availability page shows lockout badge
    await page.getByRole('tab', { name: 'Equipment Maintenance' }).click();
    await page.getByLabel('Repair issue summary', { exact: true }).fill('E2E boiler pressure sensor seal repair');
    await page.getByRole('button', { name: 'Open Repair Ticket' }).click();
    await expect(page.getByText('Out of Service (Maintenance)').first()).toBeVisible();

    await page.locator('aside').getByRole('link', { name: 'Availability' }).click();
    await expect(page.getByRole('heading', { name: 'Availability' })).toBeVisible();
    const branchScope = page.getByLabel('Branch scope', { exact: true });
    await expect(branchScope.locator('option').nth(1)).toBeAttached();
    const bkkVal = await branchScope.evaluate((el) => {
      const sel = el as HTMLSelectElement;
      const opt = Array.from(sel.options).find((o) => o.text.includes('BKK1'));
      return opt?.value ?? sel.options[1]?.value ?? '';
    });
    if (bkkVal) {
      await branchScope.selectOption(bkkVal);
      await expect(page.getByText('Out of Service (Maintenance)').first()).toBeVisible();
      await page.getByRole('link', { name: 'Manage repair ticket in Daily Ops' }).first().click();
      await expect(page).toHaveURL(/tab=maintenance/);
      await page.getByRole('button', { name: 'Close Ticket' }).first().click();
      await page.getByLabel('Technician Resolution Summary', { exact: true }).fill('Replaced gasket and calibrated to 9 bar');
      await page.getByRole('button', { name: 'Close & Re-Evaluate Readiness' }).click();
      await expect(page.getByText('Out of Service (Maintenance)')).toHaveCount(0);
    }

    // Core regression routes stay healthy
    for (const navName of ['Barista KDS', 'Counter POS', 'Loyalty & Passes']) {
      await page.locator('aside').getByRole('link', { name: navName }).click();
      await expect(page.locator('main')).toBeVisible();
    }

    // Desktop responsive overflow check on /staff/operations while manager is authenticated
    await page.goto('/staff/operations');
    await expect(page.getByRole('heading', { name: /Staff & Daily Operations|បុគ្គលិក/ })).toBeVisible();
    const desktopNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(desktopNoOverflow).toBe(true);

    // 4. Provision & pair Branch Tablet Kiosk, sign out, reload /staff/kiosk -> works punch-only while /staff/operations redirects to login
    await page.goto('/staff/operations?tab=schedules');
    await page.getByLabel('Staff member for kiosk PIN or QR').selectOption(baristaOptVal);
    await page.getByLabel('Staff Short Code').fill(`E2E${String(Date.now()).slice(-4)}`);
    await page.getByLabel('New 4 to 8 digit kiosk PIN').fill('2468');
    await page.getByRole('button', { name: /Save PIN \/ Short ID/i }).click();
    await expect(page.getByText('Issued Staff QR Token')).toBeVisible();

    await page.getByLabel('Kiosk Terminal Code').fill(`E2E-TAB-${String(Date.now()).slice(-4)}`);
    await page.getByLabel('Kiosk Terminal Name').fill('BKK1 E2E Tablet');
    await page.getByRole('button', { name: 'Provision Terminal Token' }).click();
    await expect(page.getByRole('button', { name: 'Pair Branch Tablet Once' })).toBeVisible();
    await page.getByRole('button', { name: 'Pair Branch Tablet Once' }).click();

    await page.locator('aside').getByRole('button', { name: 'Sign Out' }).click();
    await expect(page).toHaveURL(/\/staff\/login$/);

    // Protected /staff/operations rejects logged-out browser back to /staff/login
    await page.goto('/staff/operations');
    await expect(page).toHaveURL(/\/staff\/login$/);

    // Standalone /staff/kiosk works after logout AND after full page reload!
    await page.goto('/staff/kiosk');
    await expect(page.getByRole('heading', { name: 'Branch Attendance Kiosk' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Branch Attendance Kiosk' })).toBeVisible();
    await expect(page.getByText(/BKK1/i).first()).toBeVisible();
    await expect(page.getByLabel('Personal Kiosk PIN')).toBeVisible();
    await page.getByRole('button', { name: 'Unpair Tablet' }).click();
    await expect(page.getByLabel('Pair Branch Tablet Once')).toBeVisible();
    await context.close();

    const mobileDarkCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: 'dark'
    });
    const mobilePage = await mobileDarkCtx.newPage();
    mobilePage.on('pageerror', (err) => pageErrors.push(err.message));
    await mobilePage.goto('/staff/login');
    await mobilePage.getByLabel('Staff Email').fill(ADMIN_EMAIL);
    await mobilePage.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
    await mobilePage.getByRole('button', { name: 'Sign In to Staff Portal' }).click();
    await expect(mobilePage).toHaveURL(/\/staff\/orders$/);
    await mobilePage.goto('/staff/operations');
    await expect(mobilePage.getByRole('heading', { name: /Staff & Daily Operations|បុគ្គលិក/ })).toBeVisible();
    const mobileOverflow = await mobilePage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(mobileOverflow).toBe(true);
    await mobileDarkCtx.close();

    expect(pageErrors).toEqual([]);
  });
});
