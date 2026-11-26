import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR =
  '/Users/long/.gemini/antigravity/brain/56694f53-bacf-432e-94a0-e8965be0e751/scratch';

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test('Desktop customer flow: menu filters, configurator, web registration, cart & sandbox checkout', async ({
  browser
}) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light'
  });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.getByText('Open for Pickup')).toBeVisible();
  await expect(page.getByText(/BKK1 Flagship/).first()).toBeVisible();
  await expect(page.locator('a[href^="/drink/"]')).toHaveCount(9);
  await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toBeHidden();

  // Category & search filters
  await page.getByRole('tab', { name: 'Cold Craft' }).click();
  await expect(page.locator('a[href^="/drink/"]')).toHaveCount(2);
  await page.getByRole('tab', { name: 'All' }).click();
  await expect(page.locator('a[href^="/drink/"]')).toHaveCount(9);

  await page.getByRole('searchbox', { name: 'Search drinks' }).fill('Latte');
  await expect(page.locator('a[href^="/drink/"]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(page.locator('a[href^="/drink/"]')).toHaveCount(9);

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'desktop-menu-light.png'),
    fullPage: true
  });

  // Drink configurator
  await page.locator('a[href="/drink/caffe-latte"]').click();
  await expect(page.getByRole('heading', { name: 'Caffe Latte' })).toBeVisible();
  await expect(page.getByText('Ice Level')).toBeHidden();
  await expect(page.getByRole('button', { name: /Salted Cold Foam/i })).toBeHidden();

  await page.getByRole('button', { name: 'Iced' }).click();
  await expect(page.getByText('Ice Level')).toBeVisible();
  await expect(page.getByRole('button', { name: /Salted Cold Foam/i })).toBeVisible();

  await page.getByRole('button', { name: /Large 16 oz/i }).click();
  await page.getByRole('button', { name: /Oat Milk/i }).click();
  await page.getByRole('button', { name: /Extra Espresso Shot/i }).click();
  await page.getByRole('button', { name: /Salted Cold Foam/i }).click();
  await page.getByLabel('Special Instructions').fill('Light ice');

  const addBtn = page.getByRole('button', { name: /Add to Cart · \$8\.00/i });
  await expect(addBtn).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 1080 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'desktop-configurator.png'),
    fullPage: false
  });
  await page.setViewportSize({ width: 1280, height: 800 });

  // Delayed sign-in redirect when adding to cart unauthenticated
  await addBtn.click();
  await expect(page).toHaveURL(/\/auth\?redirect=%2Fdrink%2Fcaffe-latte/);

  await page.getByRole('tab', { name: 'Create Account' }).click();
  const uniqueEmail = `qa+${Date.now()}@example.com`;
  await page.getByLabel('Display Name').fill('Maya QA');
  await page.getByLabel('Phone Number').fill('+855 12 345 678');
  await page.getByLabel('Email').fill(uniqueEmail);
  await page.getByLabel('Password', { exact: true }).fill('KampotPass#2026');
  await page.getByLabel('Confirm Password').fill('KampotPass#2026');
  await page.getByRole('button', { name: 'Create Account' }).click();

  await expect(page).toHaveURL(/\/drink\/caffe-latte$/);

  // Re-configure & add to cart as signed-in customer
  await page.getByRole('button', { name: 'Iced' }).click();
  await page.getByRole('button', { name: /Large 16 oz/i }).click();
  await page.getByRole('button', { name: /Oat Milk/i }).click();
  await page.getByRole('button', { name: /Extra Espresso Shot/i }).click();
  await page.getByRole('button', { name: /Salted Cold Foam/i }).click();
  await page.getByRole('button', { name: /Add to Cart · \$8\.00/i }).click();

  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByRole('heading', { name: 'Your Cart' })).toBeVisible();
  const removeBtn = page.getByRole('button', { name: /Remove Caffe Latte/i });
  await expect(removeBtn).toBeVisible();
  const removeSvgBox = await removeBtn.locator('svg').boundingBox();
  const removeSpanBox = await removeBtn.locator('span').boundingBox();
  expect(removeSvgBox).not.toBeNull();
  expect(removeSpanBox).not.toBeNull();
  expect(Math.abs((removeSvgBox!.y + removeSvgBox!.height / 2) - (removeSpanBox!.y + removeSpanBox!.height / 2))).toBeLessThan(4);

  await page.getByRole('button', { name: 'Increase quantity' }).click();
  await expect(page.getByRole('button', { name: 'Continue to Checkout' })).toBeEnabled();
  await expect(page.getByText('$16.00').first()).toBeVisible();

  await page.getByRole('button', { name: 'Continue to Checkout' }).click();
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.getByText('Simulated Payment — Stripe Sandbox Only')).toBeVisible();

  await page.getByRole('button', { name: /Show Stripe Sandbox test cards/i }).click();
  await expect(page.getByText('4242 4242 4242 4242')).toBeVisible();

  await page.getByRole('button', { name: /Continue to Payment · \$16\.00/i }).click();
  await expect(page.getByRole('heading', { name: /Complete Payment · \$16\.00/i })).toBeVisible();

  await expect(page.getByRole('button', { name: 'Cancel Payment' })).toBeVisible({ timeout: 10000 });
  await page.getByRole('button', { name: 'Cancel Payment' }).click();
  await expect(page).toHaveURL(/\/cart$/);

  await page.goto('/orders');
  await expect(page.getByText(/No orders yet/i).first()).toBeVisible();
  expect(pageErrors).toEqual([]);
  await context.close();
});

test('Staff & Admin portal flows: login, queue, availability toggle + restore, menu & settings', async ({
  browser
}) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light'
  });
  const page = await context.newPage();

  await page.goto('/staff/login');
  await page.getByLabel('Staff Email').fill(process.env.SEED_ADMIN_EMAIL ?? 'admin@coffee.local');
  await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD ?? 'password');
  await page.getByRole('button', { name: 'Sign In to Staff Portal' }).click();

  await expect(page).toHaveURL(/\/staff\/orders$/);
  await expect(page.getByRole('heading', { name: 'Live Pickup Queue' })).toBeVisible();
  await expect(page.getByText('Admin', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Live Orders' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Availability' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Menu & Pricing' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Store Settings' })).toBeVisible();

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'staff-orders.png'),
    fullPage: true
  });

  // Availability toggle & clean restore
  await page.getByRole('link', { name: 'Availability' }).click();
  await expect(page.getByRole('heading', { name: 'Quick Sold-Out Toggles' })).toBeVisible();
  const espressoRow = page
    .locator('.surface-card')
    .filter({ hasText: 'Espresso' })
    .filter({ hasText: '$3.00' })
    .first();
  await espressoRow.getByRole('button', { name: 'Mark Sold Out' }).click();
  await expect(espressoRow.getByText('Sold Out')).toBeVisible();
  await espressoRow.getByRole('button', { name: 'Restock' }).click();
  await expect(espressoRow.getByRole('button', { name: 'Mark Sold Out' })).toBeVisible();

  // Menu & Pricing
  await page.getByRole('link', { name: 'Menu & Pricing' }).click();
  await expect(page.getByRole('heading', { name: 'Menu & Pricing Editor' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(9);
  const addDrinkBtn = page.getByRole('button', { name: 'Add Drink' });
  const addSvgBox = await addDrinkBtn.locator('svg').boundingBox();
  const addSpanBox = await addDrinkBtn.locator('span').boundingBox();
  expect(addSvgBox).not.toBeNull();
  expect(addSpanBox).not.toBeNull();
  expect(Math.abs((addSvgBox!.y + addSvgBox!.height / 2) - (addSpanBox!.y + addSpanBox!.height / 2))).toBeLessThan(4);

  // Store Settings & Team
  await page.getByRole('link', { name: 'Store Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Store Settings & Team' })).toBeVisible();
  await expect(page.getByRole('main').getByText('admin@coffee.local')).toBeVisible();
  await expect(page.getByRole('main').getByText('barista@coffee.local')).toBeVisible();
  const addStaffBtn = page.getByRole('button', { name: 'Add Staff Member' });
  const staffSvgBox = await addStaffBtn.locator('svg').boundingBox();
  const staffSpanBox = await addStaffBtn.locator('span').boundingBox();
  expect(staffSvgBox).not.toBeNull();
  expect(staffSpanBox).not.toBeNull();
  expect(Math.abs((staffSvgBox!.y + staffSvgBox!.height / 2) - (staffSpanBox!.y + staffSpanBox!.height / 2))).toBeLessThan(4);

  await context.close();
});

test('Mobile compact layout (390x844) Light & Dark modes: zero overflow and no bottom-bar overlap', async ({
  browser
}) => {
  const lightCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: 'light'
  });
  const lightPage = await lightCtx.newPage();

  await lightPage.goto('/');
  const mobileNav = lightPage.getByRole('navigation', { name: 'Mobile navigation' });
  await expect(mobileNav).toBeVisible();
  await expect(mobileNav.getByText('Menu')).toBeVisible();
  await expect(mobileNav.getByText('Cart')).toBeVisible();
  await expect(mobileNav.getByText('Orders')).toBeVisible();
  await expect(mobileNav.getByText('Sign In')).toBeVisible();

  const homeOverflow = await lightPage.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth
  );
  expect(homeOverflow).toBe(true);
  await lightPage.screenshot({
    path: path.join(SCREENSHOT_DIR, 'mobile-menu-light.png'),
    fullPage: false
  });

  await lightPage.goto('/drink/caffe-latte');
  await expect(lightPage.getByRole('heading', { name: 'Caffe Latte' })).toBeVisible();
  const detailOverflow = await lightPage.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth
  );
  expect(detailOverflow).toBe(true);

  const addBtn = lightPage.getByRole('button', { name: /Add to Cart/i });
  const addBox = await addBtn.boundingBox();
  const navBox = await mobileNav.boundingBox();
  expect(addBox).not.toBeNull();
  expect(navBox).not.toBeNull();
  expect(addBox!.height).toBeGreaterThanOrEqual(44);
  expect(addBox!.y + addBox!.height).toBeLessThanOrEqual(navBox!.y + 1);

  await lightPage.screenshot({
    path: path.join(SCREENSHOT_DIR, 'mobile-configurator-light.png'),
    fullPage: false
  });
  await lightCtx.close();

  // Dark Mode check
  const darkCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark'
  });
  const darkPage = await darkCtx.newPage();
  await darkPage.goto('/');
  await expect(darkPage.getByText('Open for Pickup')).toBeVisible();

  const themeMetrics = await darkPage.evaluate(() => {
    const cs = getComputedStyle(document.body);
    return {
      theme: document.documentElement.dataset.theme,
      bg: cs.backgroundColor,
      color: cs.color
    };
  });
  expect(themeMetrics.theme).toBe('dark');
  expect(themeMetrics.bg).toBe('rgb(20, 18, 16)');
  expect(themeMetrics.color).toBe('rgb(242, 237, 228)');

  await darkPage.screenshot({
    path: path.join(SCREENSHOT_DIR, 'mobile-menu-dark.png'),
    fullPage: false
  });
  await darkCtx.close();
});
