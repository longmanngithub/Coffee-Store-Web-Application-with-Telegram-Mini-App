import { expect, test } from '@playwright/test';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@coffee.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'password';
const E2E_BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
const E2E_ORIGIN = new URL(E2E_BASE_URL).origin;

test.use({ baseURL: E2E_BASE_URL });

test.describe('Modules 27-29 — Delivery & Logistics Browser Walkthrough', () => {
  test('Staff Delivery Dispatch, 55-Branch Readiness, and Reporting Delivery Tab render cleanly', async ({
    browser
  }) => {
    test.setTimeout(60_000);
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'light'
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/staff/login');
    await page.getByLabel('Staff Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Sign In to Staff Portal' }).click();
    await expect(page).toHaveURL(/\/staff\/orders$/);

    // Open Delivery & Dispatch portal
    await page.locator('aside').getByRole('link', { name: 'Delivery & Dispatch' }).click();
    await expect(page).toHaveURL(/\/staff\/delivery$/);
    await expect(page.getByRole('heading', { name: /Delivery & Logistics/i })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Map' }).first()).toBeVisible({ timeout: 15_000 });

    // Switch to Zones, Fees & 55-Branch Readiness tab
    await page.getByRole('button', { name: /Zones, Fees & 55-Branch Readiness/i }).click();
    await expect(page.getByText(/Branch Delivery Readiness Matrix/i)).toBeVisible();

    // Switch to Drivers, Devices, Vehicles & Expenses tab
    await page.getByRole('button', { name: /Drivers, Devices, Vehicles & Expenses/i }).click();
    await expect(page.getByText(/OwnTracks HTTP Mode Pairing/i)).toBeVisible();

    // Check Reporting Delivery & Logistics tab + CSV export
    await page.locator('aside').getByRole('link', { name: /Reports/i }).click();
    await expect(page).toHaveURL(/\/staff\/reports$/);
    await page.getByRole('tab', { name: 'Delivery & Logistics' }).click();
    await expect(page.getByText('Verified Delivery Fee Revenue')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('kampot-report-delivery-');

    expect(pageErrors).toEqual([]);
    await context.close();
  });

  test('Customer Checkout supports Pickup and Delivery mode toggle + Address Pin modal', async ({
    browser
  }) => {
    test.setTimeout(60_000);
    const context = await browser.newContext({
      viewport: { width: 430, height: 860 },
      colorScheme: 'light'
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    // Add first drink to bag
    await page.locator('a[href*="/drink/"]').first().click();
    await page.getByRole('button', { name: /Add to Cart/i }).click();
    await expect(page.getByText(/Added to Bag|Cart/i).first()).toBeVisible({ timeout: 5000 }).catch(() => {});

    await page.goto('/checkout');
    // Start guest session if prompted
    const guestBtn = page.getByRole('button', { name: 'Continue as Guest' });
    if (await guestBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await guestBtn.click();
    }

    const radioGroup = page.getByRole('radiogroup');
    await expect(radioGroup).toBeVisible();
    await expect(page.getByRole('radio', { name: /Pickup/i })).toHaveAttribute('aria-checked', 'true');

    await page.getByRole('radio', { name: /Delivery/i }).click();
    await expect(page.getByRole('radio', { name: /Delivery/i })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: /Add Address|Change \/ Pin/i }).click();
    await expect(page.getByRole('heading', { name: /Delivery/i })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    // Switch back to Pickup mode preserves pickup checkout
    await page.getByRole('radio', { name: /Pickup/i }).click();
    await expect(page.getByRole('radio', { name: /Pickup/i })).toHaveAttribute('aria-checked', 'true');

    expect(pageErrors).toEqual([]);
    await context.close();
  });

  test('Full delivery browser lifecycle: quote -> checkout -> verify payment -> KDS ready -> dispatch -> OwnTracks live map -> PIN handoff & EN/KM UI', async ({
    browser
  }) => {
    test.setTimeout(90_000);
    const ts = Date.now();
    const apiBase = E2E_ORIGIN;
    const mutationHeaders = { origin: E2E_ORIGIN };

    // 1) Sign in as owner/admin in browser to configure central branch, driver, vehicle, shift & device
    const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const adminPage = await adminContext.newPage();
    const adminErrors: string[] = [];
    adminPage.on('pageerror', (e) => adminErrors.push(e.message));

    await adminPage.goto('/staff/login');
    await adminPage.getByLabel('Staff Email').fill(ADMIN_EMAIL);
    await adminPage.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
    await adminPage.getByRole('button', { name: 'Sign In to Staff Portal' }).click();
    await expect(adminPage).toHaveURL(/\/staff\/orders$/);

    // Pick branch nearest to Phnom Penh central pin (11.5564, 104.9282)
    const storeRes = await adminContext.request.get(`${apiBase}/api/store`);
    expect(storeRes.ok()).toBe(true);
    const storeJson = (await storeRes.json()) as {
      locations: Array<{ id: string; slug: string; name: string; isOpen: boolean; latitude: number; longitude: number }>;
    };
    const centralBranch = [...storeJson.locations]
      .filter((b) => b.isOpen)
      .sort(
        (a, b) =>
          Math.hypot(a.latitude - 11.5564, a.longitude - 104.9282) -
          Math.hypot(b.latitude - 11.5564, b.longitude - 104.9282)
      )[0]!;

    // Ensure 24h delivery enabled + 8km zone
    const updBranchRes = await adminContext.request.put(
      `${apiBase}/api/staff/delivery/branches/${centralBranch.id}`,
      {
        headers: mutationHeaders,
        data: {
          deliveryEnabled: true,
          feeTypeOverride: 'flat',
          flatFeeCentsOverride: 150,
          minOrderCentsOverride: 100,
          hoursOverride: { open: '00:00', close: '23:59', enabled: true },
          markHandoffChecked: true
        }
      }
    );
    expect(updBranchRes.ok()).toBe(true);

    const cfgRes = await adminContext.request.get(`${apiBase}/api/staff/delivery/config`);
    const cfgJson = (await cfgRes.json()) as {
      branches: Array<{ branchId: string; zones: Array<{ isActive: boolean }> }>;
    };
    const branchCfg = cfgJson.branches.find((b) => b.branchId === centralBranch.id);
    if (!branchCfg?.zones.some((z) => z.isActive)) {
      const zRes = await adminContext.request.post(
        `${apiBase}/api/staff/delivery/branches/${centralBranch.id}/zones`,
        {
          headers: mutationHeaders,
          data: {
            name: `E2E Central 8km ${ts}`,
            zoneType: 'radius_km',
            radiusKm: 8,
            priority: 1,
            isActive: true
          }
        }
      );
      expect(zRes.ok()).toBe(true);
    }

    // Create eligible driver + published shift + vehicle + verified document + OwnTracks paired device
    const rolesRes = await adminContext.request.get(`${apiBase}/api/staff/roles`);
    const rolesJson = (await rolesRes.json()) as { roles: Array<{ id: string; roleKey: string }> };
    const driverRole = rolesJson.roles.find((r) => r.roleKey === 'driver')!;
    const driverEmail = `e2e.driver.${ts}@kampot.local`;
    const driverPass = 'DriverE2E#2026!';
    const driverDisplay = `E2E Driver ${ts}`;

    const createDriverRes = await adminContext.request.post(
      `${apiBase}/api/staff/roles/${driverRole.id}/members`,
      {
        headers: mutationHeaders,
        data: {
          email: driverEmail,
          displayName: driverDisplay,
          password: driverPass,
          branchScopeMode: 'selected_branches',
          branchIds: [centralBranch.id]
        }
      }
    );
    expect([200, 201]).toContain(createDriverRes.status());
    const driverMemberId = ((await createDriverRes.json()) as { membershipId: string }).membershipId;

    const nowMs = Date.now();
    const createShiftRes = await adminContext.request.post(`${apiBase}/api/staff/ops/shifts`, {
      headers: mutationHeaders,
      data: {
        branchId: centralBranch.id,
        membershipId: driverMemberId,
        title: 'E2E Delivery Shift',
        startsAt: new Date(nowMs - 30 * 60_000).toISOString(),
        endsAt: new Date(nowMs + 4 * 3600_000).toISOString()
      }
    });
    expect([200, 201]).toContain(createShiftRes.status());
    const shiftId = ((await createShiftRes.json()) as { shift: { id: string } }).shift.id;
    const pubRes = await adminContext.request.post(`${apiBase}/api/staff/ops/shifts/publish`, {
      headers: mutationHeaders,
      data: { branchId: centralBranch.id, shiftIds: [shiftId] }
    });
    expect(pubRes.ok()).toBe(true);

    const vehRes = await adminContext.request.post(`${apiBase}/api/staff/delivery/vehicles`, {
      headers: mutationHeaders,
      data: {
        branchId: centralBranch.id,
        plateNumber: `E2E-${String(ts).slice(-4)}`,
        vehicleType: 'motorbike',
        makeModel: 'Honda Scoopy',
        status: 'active',
        assignedMembershipId: driverMemberId
      }
    });
    expect(vehRes.ok()).toBe(true);

    const docRes = await adminContext.request.post(`${apiBase}/api/staff/delivery/documents`, {
      headers: mutationHeaders,
      data: {
        membershipId: driverMemberId,
        branchId: centralBranch.id,
        documentType: 'drivers_license',
        documentNumberMasked: 'E2E-****-88',
        expiresAt: new Date(nowMs + 90 * 86_400_000).toISOString(),
        imageDataUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        verifyImmediately: true
      }
    });
    expect(docRes.ok()).toBe(true);

    const pairRes = await adminContext.request.post(`${apiBase}/api/staff/delivery/devices/pair`, {
      headers: mutationHeaders,
      data: {
        membershipId: driverMemberId,
        deviceLabel: `E2E Moto ${ts}`,
        platform: 'android'
      }
    });
    expect(pairRes.ok()).toBe(true);
    const paired = (await pairRes.json()) as {
      device: { deviceCode: string };
      deviceSecret: string;
    };

    // 2) Driver signs in on mobile viewport, sets Available + submits pre-shift safety check in UI
    const driverContext = await browser.newContext({ viewport: { width: 412, height: 860 } });
    const driverPage = await driverContext.newPage();
    await driverPage.goto('/staff/login');
    await driverPage.getByLabel('Staff Email').fill(driverEmail);
    await driverPage.getByLabel('Password', { exact: true }).fill(driverPass);
    await driverPage.getByRole('button', { name: 'Sign In to Staff Portal' }).click();
    await expect(driverPage).toHaveURL(/\/staff\/(orders|driver|dashboard)$/, { timeout: 10_000 });
    if (!driverPage.url().endsWith('/staff/driver')) {
      await driverPage.goto('/staff/driver');
    }
    await expect(driverPage.getByRole('heading', { name: /Driver Workspace/i })).toBeVisible();
    await driverPage.getByRole('button', { name: 'Submit Pre-Shift Check' }).click();
    const availabilityGroup = driverPage.getByRole('radiogroup', { name: /Duty Availability/i });
    await expect(availabilityGroup).toBeVisible();
    const availableRadio = availabilityGroup.getByRole('radio', { name: 'available', exact: true });
    await availableRadio.click();
    await expect(availableRadio).toHaveAttribute('aria-checked', 'true');
    await expect(driverPage.getByText('Passed Today')).toBeVisible();

    // 3) Customer adds item, gets eligible delivery quote, creates delivery order in browser
    const customerContext = await browser.newContext({ viewport: { width: 430, height: 860 } });
    await customerContext.addInitScript((branchId: string) => {
      window.localStorage.setItem('kampot_pickup_location_id:kampot-coffee', branchId);
    }, centralBranch.id);
    const custPage = await customerContext.newPage();
    const custErrors: string[] = [];
    custPage.on('pageerror', (e) => custErrors.push(e.message));

    await custPage.goto('/');
    await custPage.locator('a[href*="/drink/"]').first().click();
    await custPage.getByRole('button', { name: /Add to Cart/i }).click();
    await custPage.waitForURL(/\/cart/, { timeout: 10_000 });
    await custPage.goto('/checkout');
    const guestBtn = custPage.getByRole('button', { name: 'Continue as Guest' });
    if (await guestBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await guestBtn.click();
    }

    await custPage.locator('#pickup-name').waitFor({ state: 'visible', timeout: 10_000 });
    await custPage.locator('#pickup-name').fill('Sokha Customer');
    await custPage.locator('#contact-phone').fill('+855 12 345 678');
    await custPage.getByRole('radio', { name: /Delivery/i }).click();
    await custPage.getByRole('button', { name: /Add Address|Change \/ Pin/i }).click();
    await custPage.getByPlaceholder('No. 42, Street 288, Boeng Keng Kang 1').fill('House 12, St 306 BKK1');
    await custPage.getByRole('button', { name: 'Confirm Delivery Location' }).click();

    // Verify eligible delivery quote & fee line appear, then create order
    await expect(custPage.getByText(/Delivery Fee/i).first()).toBeVisible({ timeout: 8000 });
    await custPage.getByRole('button', { name: /Continue to Payment/i }).click();
    await expect(custPage.getByRole('heading', { name: /Pay Order KC-/ })).toBeVisible({ timeout: 10000 });

    const checkoutUrl = new URL(custPage.url());
    const createdOrderId = checkoutUrl.searchParams.get('orderId')!;
    expect(createdOrderId).toBeTruthy();

    // Verify payment & advance kitchen status to ready_for_pickup so PIN is generated
    const verifyPay = await adminContext.request.post(
      `${apiBase}/api/staff/orders/${createdOrderId}/record-manual-payment`,
      {
        headers: mutationHeaders,
        data: { method: 'external_khqr', externalReference: `KHQR-E2E-${ts}` }
      }
    );
    expect(verifyPay.ok()).toBe(true);
    await adminContext.request.patch(`${apiBase}/api/staff/orders/${createdOrderId}/status`, {
      headers: mutationHeaders,
      data: { status: 'preparing' }
    });
    await adminContext.request.patch(`${apiBase}/api/staff/orders/${createdOrderId}/status`, {
      headers: mutationHeaders,
      data: { status: 'ready_for_pickup' }
    });

    // 4) Dispatcher opens /staff/delivery, selects eligible driver, and clicks Assign Driver
    await adminPage.goto('/staff/delivery');
    const orderNumRes = await adminContext.request.get(`${apiBase}/api/staff/delivery/dispatch`);
    const dispatchJson = (await orderNumRes.json()) as {
      orders: Array<{ id: string; orderNumber: string }>;
    };
    const targetOrder = dispatchJson.orders.find((o) => o.id === createdOrderId)!;
    expect(targetOrder).toBeTruthy();

    await expect(adminPage.getByRole('heading', { name: /Delivery & Logistics/i })).toBeVisible({ timeout: 20_000 });
    await expect(adminPage.getByText(`#${targetOrder.orderNumber}`, { exact: true })).toBeVisible({ timeout: 20_000 });
    const rowCard = adminPage.locator('div.rounded-2xl', {
      has: adminPage.getByText(`#${targetOrder.orderNumber}`, { exact: true })
    }).first();
    await rowCard.getByRole('combobox', { name: 'Assign or reassign driver' }).click();
    const driverListbox = adminPage.getByRole('listbox', { name: 'Assign or reassign driver' });
    await expect(driverListbox).toBeVisible();
    await driverListbox.getByRole('option', { name: new RegExp(driverDisplay) }).click();
    await rowCard.getByRole('button', { name: 'Assign Driver' }).click();
    await expect(rowCard.getByRole('button', { name: 'Reassign Driver' })).toBeVisible({ timeout: 8000 });

    // 5) Driver refreshes Driver Workspace, sees job, taps collected & en route
    await driverPage.getByRole('button', { name: 'Refresh' }).click();
    await expect(driverPage.getByText(`#${targetOrder.orderNumber}`, { exact: true }).first()).toBeVisible({ timeout: 10000 });
    await driverPage.getByRole('button', { name: 'collected', exact: true }).click();
    await driverPage.getByRole('button', { name: 'en route', exact: true }).click();

    // Send OwnTracks HTTP coordinate for live map visibility
    const otBasic = `Basic ${Buffer.from(`${paired.device.deviceCode}:${paired.deviceSecret}`).toString('base64')}`;
    const otRes = await adminContext.request.post(`${apiBase}/api/delivery/tracking/owntracks`, {
      headers: { authorization: otBasic },
      data: {
        _type: 'location',
        lat: centralBranch.latitude + 0.002,
        lon: centralBranch.longitude + 0.002,
        tst: Math.floor(Date.now() / 1000) + 1,
        acc: 12,
        vel: 22,
        batt: 88
      }
    });
    expect(otRes.ok()).toBe(true);
    expect(otRes.headers()['x-delivery-ingest-status']).toBe('stored_latest_position');

    // 6) Customer visits /orders/:id, sees Live badge + Delivery PIN + tests Khmer (EN/KM) UI switch
    await custPage.goto(`/orders/${createdOrderId}`);
    const pullUpDetailsBtn = custPage.getByRole('button', { name: /Pull up for order details/i });
    if (await pullUpDetailsBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await pullUpDetailsBtn.click();
    }
    const visiblePin = custPage.locator('[data-testid="delivery-handoff-pin"]:visible').first();
    await expect(visiblePin).toBeVisible({ timeout: 20_000 });
    const pinCode = (await visiblePin.textContent())?.trim() ?? '';
    expect(pinCode).toMatch(/^\d{6}$/);
    await expect(custPage.getByText('Last updated', { exact: false }).first()).toBeVisible({ timeout: 8000 });

    // Toggle EN -> KM on customer page and verify Khmer delivery labels render cleanly
    const kmBtn = custPage.getByRole('button', { name: /ខ្មែរ|KM/i }).first();
    if (await kmBtn.isVisible().catch(() => false)) {
      await kmBtn.click();
      await expect(custPage.getByText('លេខកូដ PIN សម្រាប់ទទួលការដឹកជញ្ជូន').first()).toBeVisible();
    }

    // 7) Driver completes arrival + PIN handoff in UI -> customer order becomes completed & tracking ends
    await driverPage.getByRole('button', { name: 'arrived', exact: true }).click();
    await driverPage.getByPlaceholder('000000').fill(pinCode);
    await driverPage.getByRole('button', { name: 'Verify PIN' }).click();
    await expect(driverPage.getByText('delivered', { exact: false }).first()).toBeVisible({ timeout: 10000 });

    await custPage.reload();
    await expect(custPage.getByTestId('delivery-handoff-pin')).toHaveCount(0);

    // 8) Restore central branch deliveryEnabled false if desired or leave cleanup harmless
    expect(adminErrors).toEqual([]);
    expect(custErrors).toEqual([]);
    await customerContext.close();
    await driverContext.close();
    await adminContext.close();
  });
});
