import { pathToFileURL } from 'node:url';
import { eq, inArray, sql } from 'drizzle-orm';
import { buildApp } from '../app.js';
import { parseEnv } from '../config/env.js';
import { createDb } from '../db/client.js';
import {
  branchDeliveryConfigs,
  branchDeliveryZones,
  deliveryAssignments,
  driverLatestLocations,
  driverProfiles,
  driverTrackingDevices
} from '../db/deliveryLogisticsSchema.js';
import { KAMPOT_MERCHANT_ID } from '../db/merchantsSchema.js';
import { merchantMemberships, merchantRoles } from '../db/platformTenancySchema.js';
import { customers, orders, pickupLocations } from '../db/schema.js';
import { hashTrackingDeviceSecret } from '../modules/delivery/driverOpsService.js';

export function isSafeTestDatabase(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const dbName = new URL(url).pathname.replace(/^\/+/, '').toLowerCase();
    return dbName === 'coffee_test' || dbName.endsWith('_test');
  } catch {
    return false;
  }
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1);
  return Number(sorted[idx]!.toFixed(2));
}

export interface DeliveryLoadRehearsalSummary {
  runId: string;
  branchesCount: number;
  activeDriversSimulated: number;
  sustainedRounds: number;
  acceptedIngestCount: number;
  ignoredIngestCount: number;
  rejectedIngestCount: number;
  rateLimitedResponsesCount: number;
  perDeviceBurstRateLimitedCount: number;
  ingestP50Ms: number;
  ingestP95Ms: number;
  ingestMaxMs: number;
  customerPollCount: number;
  customerPollSuccessCount: number;
  customerPollFailedCount: number;
  customerPollP50Ms: number;
  customerPollP95Ms: number;
  dispatcherPollCount: number;
  dispatcherPollSuccessCount: number;
  dispatcherPollFailedCount: number;
  dispatcherPollP50Ms: number;
  dispatcherPollP95Ms: number;
  dbMetrics: Record<string, unknown>;
  poolTotalCount: number;
  poolIdleCount: number;
  poolWaitingCount: number;
  cleanedRecords: {
    deletedLocations: number;
    deletedDevices: number;
    deletedOrders: number;
    deletedMemberships: number;
    deletedZones: number;
    deletedBranchConfigs: number;
    deletedGuestCustomers: number;
  };
  hostingCostImplication: string;
}

export async function runDeliveryLoadRehearsal(
  explicitDbUrl = process.env.TEST_DATABASE_URL?.trim()
): Promise<DeliveryLoadRehearsalSummary> {
  if (!isSafeTestDatabase(explicitDbUrl)) {
    throw new Error(
      'Explicit disposable TEST_DATABASE_URL ending in _test (or coffee_test) is required. Refusing to fall back to DATABASE_URL.'
    );
  }

  const env = parseEnv({
    STRIPE_SECRET_KEY: 'sk_test_load_rehearsal',
    STRIPE_WEBHOOK_SECRET: 'whsec_load_rehearsal',
    TELEGRAM_BOT_TOKEN: '123456:load_rehearsal_bot',
    TELEGRAM_BOT_USERNAME: 'KampotCoffeeLoadBot',
    TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_load_rehearsal',
    BETTER_AUTH_SECRET: 'load-rehearsal-better-auth-secret-32c',
    BETTER_AUTH_URL: 'http://localhost:5173',
    SEED_ADMIN_EMAIL: 'admin@coffee.local',
    SEED_ADMIN_PASSWORD: 'KampotAdmin#2026!',
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: explicitDbUrl,
    ACTIVE_MERCHANT_SLUG: 'kampot-coffee'
  });

  const { db, pool } = createDb(explicitDbUrl);
  // Enable production-like rate limits during load rehearsal
  const app = await buildApp({ env, db, enableRateLimit: true, logger: false });

  const runId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const createdBranchConfigIds: string[] = [];
  const createdZoneIds: string[] = [];
  const createdDriverMembershipIds: string[] = [];
  const createdDeviceIds: string[] = [];
  const createdOrderIds: string[] = [];
  let createdGuestCustomerId: string | null = null;
  let cleanedLocations = 0;
  let cleanedDevices = 0;
  let cleanedOrders = 0;
  let cleanedMemberships = 0;
  let cleanedZones = 0;
  let cleanedBranchConfigs = 0;
  let cleanedGuestCustomers = 0;

  try {
    const branches = await db
      .select()
      .from(pickupLocations)
      .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));

    if (branches.length === 0) {
      throw new Error('No branches found in test DB; run db:seed on TEST_DATABASE_URL first.');
    }

    const [driverRole] = await db
      .select()
      .from(merchantRoles)
      .where(eq(merchantRoles.roleKey, 'driver'))
      .limit(1);
    if (!driverRole) {
      throw new Error('Missing seeded driver role in test DB; run db:seed on TEST_DATABASE_URL first.');
    }

    // Ensure every branch has a config and zone; track ONLY newly created rows for cleanup
    for (const b of branches) {
      const [insertedCfg] = await db
        .insert(branchDeliveryConfigs)
        .values({ merchantId: KAMPOT_MERCHANT_ID, branchId: b.id, deliveryEnabled: true })
        .onConflictDoNothing({ target: branchDeliveryConfigs.branchId })
        .returning({ id: branchDeliveryConfigs.id });
      if (insertedCfg) {
        createdBranchConfigIds.push(insertedCfg.id);
      }

      const existingZone = await db
        .select({ id: branchDeliveryZones.id })
        .from(branchDeliveryZones)
        .where(eq(branchDeliveryZones.branchId, b.id))
        .limit(1);
      if (existingZone.length === 0) {
        const [insertedZone] = await db
          .insert(branchDeliveryZones)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            branchId: b.id,
            name: `${b.district} 5km (${runId})`,
            zoneType: 'radius_km',
            radiusKm: 5,
            priority: 1,
            isActive: true
          })
          .returning({ id: branchDeliveryZones.id });
        if (insertedZone) {
          createdZoneIds.push(insertedZone.id);
        }
      }
    }

    // Create and validate guest customer session during setup (zero dependency on pre-existing customers)
    const guestRes = await app.inject({
      method: 'POST',
      url: '/api/auth/guest',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: { displayName: `Load Test Customer ${runId}` }
    });
    if (guestRes.statusCode !== 201) {
      throw new Error(`Guest customer session creation failed (${guestRes.statusCode}): ${guestRes.body}`);
    }
    const guestBody = guestRes.json() as { customer?: { id?: string } };
    const guestCookie = guestRes.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    if (!guestBody.customer?.id || !guestCookie) {
      throw new Error('Guest session creation did not return valid customer id and session cookie.');
    }
    createdGuestCustomerId = guestBody.customer.id;

    // Obtain and validate admin/staff session cookie for dispatcher fleet polling
    const staffLoginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: env.SEED_ADMIN_EMAIL,
        password: env.SEED_ADMIN_PASSWORD
      }
    });
    const adminCookie = staffLoginRes.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    if (staffLoginRes.statusCode !== 200 || !adminCookie) {
      throw new Error(
        `Dispatcher sign-in failed (${staffLoginRes.statusCode}) for ${env.SEED_ADMIN_EMAIL}. Verify seeded credentials.`
      );
    }

    // Simulate all 55 branches x 2 active drivers = 110 active drivers & 110 concurrent active deliveries
    const simOrders: Array<{
      orderId: string;
      assignmentId: string;
      membershipId: string;
      deviceId: string;
      branchLat: number;
      branchLng: number;
      secret: string;
      deviceCode: string;
    }> = [];
    const now = new Date();
    const assignedAt = new Date(now.getTime() - 120_000);

    for (let i = 0; i < branches.length; i++) {
      const branch = branches[i]!;
      for (let dIdx = 0; dIdx < 2; dIdx++) {
        const slot = i * 2 + dIdx;
        const email = `load-driver-${runId}-${slot}@kampot.local`;
        const [member] = await db
          .insert(merchantMemberships)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            email,
            displayName: `Load Driver ${slot + 1}`,
            roleId: driverRole.id,
            branchScopeMode: 'selected_branches',
            isActive: true
          })
          .returning();
        if (!member) {
          throw new Error(`Failed to insert load driver membership slot ${slot}`);
        }
        createdDriverMembershipIds.push(member.id);

        await db.insert(driverProfiles).values({
          merchantId: KAMPOT_MERCHANT_ID,
          membershipId: member.id,
          availabilityStatus: 'available',
          maxActiveJobs: 3
        });

        const secret = `load-secret-${runId}-${slot}`;
        const deviceCode = `load-dev-${runId}-${slot}`;
        const tokenHash = hashTrackingDeviceSecret(secret);
        const [device] = await db
          .insert(driverTrackingDevices)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            membershipId: member.id,
            deviceCode,
            deviceLabel: `Load Phone ${slot}`,
            platform: 'android',
            tokenHash,
            isActive: true
          })
          .returning();
        if (!device) {
          throw new Error(`Failed to insert load tracking device slot ${slot}`);
        }
        createdDeviceIds.push(device.id);

        const orderNum = `KC-LOAD-${runId}-${90000 + slot}`;
        const [ord] = await db
          .insert(orders)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            orderNumber: orderNum,
            customerId: createdGuestCustomerId,
            sourcePlatform: 'web',
            pickupName: 'Load Test Customer',
            pickupLocationId: branch.id,
            pickupLocationNameSnapshot: branch.name,
            pickupLocationAddressSnapshot: branch.address,
            status: 'ready_for_pickup',
            subtotalCents: 500,
            totalCents: 650,
            fulfillmentMode: 'delivery',
            deliveryFeeCents: 150,
            deliveryStatus: 'en_route',
            paymentClassification: 'simulated_sandbox',
            verificationStatus: 'simulated_not_real'
          })
          .returning();
        if (!ord) {
          throw new Error(`Failed to insert load order slot ${slot}`);
        }
        createdOrderIds.push(ord.id);

        const [assignment] = await db
          .insert(deliveryAssignments)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            orderId: ord.id,
            branchId: branch.id,
            assignedMembershipId: member.id,
            status: 'en_route',
            assignedAt,
            primaryTrackingStartedAt: assignedAt,
            collectedAt: assignedAt,
            enRouteAt: assignedAt
          })
          .returning();
        if (!assignment) {
          throw new Error(`Failed to insert load assignment slot ${slot}`);
        }

        simOrders.push({
          orderId: ord.id,
          assignmentId: assignment.id,
          membershipId: member.id,
          deviceId: device.id,
          branchLat: branch.latitude,
          branchLng: branch.longitude,
          secret,
          deviceCode
        });
      }
    }

    const ingestLatencies: number[] = [];
    const customerPollLatencies: number[] = [];
    const dispatcherPollLatencies: number[] = [];
    let acceptedIngestCount = 0;
    let ignoredIngestCount = 0;
    let rejectedIngestCount = 0;
    let rateLimitedResponsesCount = 0;
    let customerPollSuccessCount = 0;
    let customerPollFailedCount = 0;
    let dispatcherPollSuccessCount = 0;
    let dispatcherPollFailedCount = 0;

    // Sustained 3 rounds across all 55 branches x 2 drivers (330 fresh fixes + 55 out-of-order fixes + customer & dispatcher polls)
    const baseTst = Math.floor(Date.now() / 1000) - 40;
    const rounds = 3;

    for (let r = 0; r < rounds; r++) {
      const tst = baseTst + r * 10;
      for (let start = 0; start < simOrders.length; start += 22) {
        const batch = simOrders.slice(start, start + 22);
        await Promise.all(
          batch.map(async (sim, idx) => {
            const t0 = performance.now();
            const basicAuth = `Basic ${Buffer.from(`${sim.deviceCode}:${sim.secret}`).toString('base64')}`;
            const res = await app.inject({
              method: 'POST',
              url: '/api/delivery/tracking/owntracks',
              headers: { authorization: basicAuth },
              payload: {
                _type: 'location',
                lat: sim.branchLat + 0.002 + r * 0.0005 + idx * 0.00005,
                lon: sim.branchLng + 0.002,
                tst,
                acc: 15,
                vel: 24,
                batt: 85
              }
            });
            ingestLatencies.push(performance.now() - t0);
            if (res.statusCode === 429) {
              rateLimitedResponsesCount++;
              return;
            }
            if (res.statusCode >= 400) {
              rejectedIngestCount++;
              return;
            }
            if (res.headers['x-delivery-ingest-status'] === 'stored_latest_position') {
              acceptedIngestCount++;
            } else {
              ignoredIngestCount++;
            }
          })
        );
      }

      // Send 1 stale/out-of-order batch on round 2 to verify monotonic timestamp guard under load
      if (r === 1) {
        await Promise.all(
          simOrders.slice(0, 55).map(async (sim) => {
            const basicAuth = `Basic ${Buffer.from(`${sim.deviceCode}:${sim.secret}`).toString('base64')}`;
            const res = await app.inject({
              method: 'POST',
              url: '/api/delivery/tracking/owntracks',
              headers: { authorization: basicAuth },
              payload: {
                _type: 'location',
                lat: sim.branchLat + 0.001,
                lon: sim.branchLng + 0.001,
                tst: baseTst - 10,
                acc: 15,
                vel: 20,
                batt: 84
              }
            });
            if (res.statusCode === 429) rateLimitedResponsesCount++;
            else if (res.statusCode >= 400) rejectedIngestCount++;
            else if (res.headers['x-delivery-ingest-status'] === 'stored_latest_position') acceptedIngestCount++;
            else ignoredIngestCount++;
          })
        );
      }

      // Customer live-map tracking polls (55 sampled active customers per round, staying within global per-IP limit)
      const custSample = simOrders.filter((_, idx) => idx % 2 === 0);
      await Promise.all(
        custSample.map(async (sim) => {
          const t0 = performance.now();
          const res = await app.inject({
            method: 'GET',
            url: `/api/orders/${sim.orderId}/delivery-tracking`,
            headers: { cookie: guestCookie }
          });
          customerPollLatencies.push(performance.now() - t0);
          if (res.statusCode === 429) {
            rateLimitedResponsesCount++;
            customerPollFailedCount++;
            return;
          }
          if (res.statusCode === 200) {
            const payload = res.json() as { orderId?: string };
            if (payload.orderId === sim.orderId) {
              customerPollSuccessCount++;
              return;
            }
          }
          customerPollFailedCount++;
        })
      );

      // Dispatcher dashboard poll
      const td0 = performance.now();
      const dispRes = await app.inject({
        method: 'GET',
        url: '/api/staff/delivery/dispatch',
        headers: { cookie: adminCookie }
      });
      dispatcherPollLatencies.push(performance.now() - td0);
      if (dispRes.statusCode === 429) {
        rateLimitedResponsesCount++;
        dispatcherPollFailedCount++;
      } else if (
        dispRes.statusCode === 200 &&
        Array.isArray((dispRes.json() as { orders?: unknown }).orders)
      ) {
        dispatcherPollSuccessCount++;
      } else {
        dispatcherPollFailedCount++;
      }
    }

    // Exercise OwnTracks per-device 120 req/min rate limit using 130 burst requests on device 0
    const burstDevice = simOrders[0]!;
    const burstAuth = `Basic ${Buffer.from(`${burstDevice.deviceCode}:${burstDevice.secret}`).toString('base64')}`;
    let burstRateLimitedCount = 0;
    for (let b = 0; b < 130; b++) {
      const bRes = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: burstAuth },
        payload: {
          _type: 'location',
          lat: burstDevice.branchLat + 0.004,
          lon: burstDevice.branchLng + 0.004,
          tst: baseTst + 25,
          acc: 15,
          vel: 10,
          batt: 80
        }
      });
      if (bRes.statusCode === 429) {
        burstRateLimitedCount++;
        rateLimitedResponsesCount++;
      } else if (bRes.statusCode >= 400) {
        rejectedIngestCount++;
      } else if (bRes.headers['x-delivery-ingest-status'] === 'stored_latest_position') {
        acceptedIngestCount++;
      } else {
        ignoredIngestCount++;
      }
    }

    const dbMetricsResult = await db.execute(sql`
      SELECT
        pg_total_relation_size('driver_latest_locations') AS latest_locations_bytes,
        pg_total_relation_size('delivery_assignments') AS assignments_bytes,
        (SELECT COUNT(*)::int FROM driver_latest_locations) AS latest_locations_rows
    `);
    const dbMetrics = (dbMetricsResult.rows[0] ?? {}) as Record<string, unknown>;

    const summary: DeliveryLoadRehearsalSummary = {
      runId,
      branchesCount: branches.length,
      activeDriversSimulated: simOrders.length,
      sustainedRounds: rounds,
      acceptedIngestCount,
      ignoredIngestCount,
      rejectedIngestCount,
      rateLimitedResponsesCount,
      perDeviceBurstRateLimitedCount: burstRateLimitedCount,
      ingestP50Ms: percentile(ingestLatencies, 0.5),
      ingestP95Ms: percentile(ingestLatencies, 0.95),
      ingestMaxMs: percentile(ingestLatencies, 1),
      customerPollCount: customerPollLatencies.length,
      customerPollSuccessCount,
      customerPollFailedCount,
      customerPollP50Ms: percentile(customerPollLatencies, 0.5),
      customerPollP95Ms: percentile(customerPollLatencies, 0.95),
      dispatcherPollCount: dispatcherPollLatencies.length,
      dispatcherPollSuccessCount,
      dispatcherPollFailedCount,
      dispatcherPollP50Ms: percentile(dispatcherPollLatencies, 0.5),
      dispatcherPollP95Ms: percentile(dispatcherPollLatencies, 0.95),
      dbMetrics,
      poolTotalCount: pool.totalCount,
      poolIdleCount: pool.idleCount,
      poolWaitingCount: pool.waitingCount,
      cleanedRecords: {
        deletedLocations: 0,
        deletedDevices: 0,
        deletedOrders: 0,
        deletedMemberships: 0,
        deletedZones: 0,
        deletedBranchConfigs: 0,
        deletedGuestCustomers: 0
      },
      hostingCostImplication:
        'Zero extra map/tracking SaaS fee (OwnTracks + MapLibre + OpenFreeMap + existing Fastify/PostgreSQL).'
    };

    // Perform scoped cleanup before returning summary so callers inspecting summary see cleanup counts
    if (createdDriverMembershipIds.length > 0) {
      const delLocs = await db
        .delete(driverLatestLocations)
        .where(inArray(driverLatestLocations.membershipId, createdDriverMembershipIds))
        .returning({ id: driverLatestLocations.id });
      cleanedLocations = delLocs.length;
    }
    if (createdDeviceIds.length > 0) {
      const delDevs = await db
        .delete(driverTrackingDevices)
        .where(inArray(driverTrackingDevices.id, createdDeviceIds))
        .returning({ id: driverTrackingDevices.id });
      cleanedDevices = delDevs.length;
    }
    if (createdOrderIds.length > 0) {
      const delOrders = await db
        .delete(orders)
        .where(inArray(orders.id, createdOrderIds))
        .returning({ id: orders.id });
      cleanedOrders = delOrders.length;
    }
    if (createdDriverMembershipIds.length > 0) {
      const delMembers = await db
        .delete(merchantMemberships)
        .where(inArray(merchantMemberships.id, createdDriverMembershipIds))
        .returning({ id: merchantMemberships.id });
      cleanedMemberships = delMembers.length;
    }
    if (createdZoneIds.length > 0) {
      const delZones = await db
        .delete(branchDeliveryZones)
        .where(inArray(branchDeliveryZones.id, createdZoneIds))
        .returning({ id: branchDeliveryZones.id });
      cleanedZones = delZones.length;
    }
    if (createdBranchConfigIds.length > 0) {
      const delCfgs = await db
        .delete(branchDeliveryConfigs)
        .where(inArray(branchDeliveryConfigs.id, createdBranchConfigIds))
        .returning({ id: branchDeliveryConfigs.id });
      cleanedBranchConfigs = delCfgs.length;
    }
    if (createdGuestCustomerId) {
      const delCust = await db
        .delete(customers)
        .where(eq(customers.id, createdGuestCustomerId))
        .returning({ id: customers.id });
      cleanedGuestCustomers = delCust.length;
      createdGuestCustomerId = null;
    }

    // Clear arrays so finally block stays idempotent
    createdDriverMembershipIds.length = 0;
    createdDeviceIds.length = 0;
    createdOrderIds.length = 0;
    createdZoneIds.length = 0;
    createdBranchConfigIds.length = 0;

    summary.cleanedRecords = {
      deletedLocations: cleanedLocations,
      deletedDevices: cleanedDevices,
      deletedOrders: cleanedOrders,
      deletedMemberships: cleanedMemberships,
      deletedZones: cleanedZones,
      deletedBranchConfigs: cleanedBranchConfigs,
      deletedGuestCustomers: cleanedGuestCustomers
    };

    return summary;
  } finally {
    // Fallback scoped cleanup on partial setup or mid-run failure (never touches pre-existing rows)
    try {
      if (createdDriverMembershipIds.length > 0) {
        await db
          .delete(driverLatestLocations)
          .where(inArray(driverLatestLocations.membershipId, createdDriverMembershipIds));
      }
      if (createdDeviceIds.length > 0) {
        await db
          .delete(driverTrackingDevices)
          .where(inArray(driverTrackingDevices.id, createdDeviceIds));
      }
      if (createdOrderIds.length > 0) {
        await db.delete(orders).where(inArray(orders.id, createdOrderIds));
      }
      if (createdDriverMembershipIds.length > 0) {
        await db
          .delete(merchantMemberships)
          .where(inArray(merchantMemberships.id, createdDriverMembershipIds));
      }
      if (createdZoneIds.length > 0) {
        await db
          .delete(branchDeliveryZones)
          .where(inArray(branchDeliveryZones.id, createdZoneIds));
      }
      if (createdBranchConfigIds.length > 0) {
        await db
          .delete(branchDeliveryConfigs)
          .where(inArray(branchDeliveryConfigs.id, createdBranchConfigIds));
      }
      if (createdGuestCustomerId) {
        await db.delete(customers).where(eq(customers.id, createdGuestCustomerId));
      }
    } catch (cleanupErr) {
      console.error('Load rehearsal partial cleanup warning:', cleanupErr);
    }

    await app.close();
    await pool.end();
  }
}

const isCliEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  pathToFileURL(process.argv[1]!).href === import.meta.url;

if (isCliEntrypoint) {
  runDeliveryLoadRehearsal()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error('Load rehearsal failed:', err);
      process.exitCode = 1;
    });
}
