import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { AppEnv } from '../config/env.js';
import { createBetterAuth, hashBetterAuthPassword } from '../lib/auth.js';
import { noopEmailSender } from '../lib/email.js';
import type { AppDb } from './client.js';
import { KAMPOT_MERCHANT_ID } from './merchantsSchema.js';
import {
  authAccounts,
  authUsers,
  customers,
  orderItemOptions,
  orderItems,
  orderStatusEvents,
  orders,
  payments,
  pickupLocations,
  products
} from './schema.js';
import {
  membershipBranchScopes,
  merchantCustomers,
  merchantMemberships,
  merchantRoles,
  paymentVerifications
} from './platformTenancySchema.js';
import { customerFavorites, productBundles } from './catalogRecipesSchema.js';
import {
  customerLoyaltyAccounts,
  customerPassPurchases,
  customerPasses,
  loyaltyLedgerEntries,
  loyaltyTiers,
  passPlans
} from './loyaltyPassesSchema.js';
import {
  customerDeliveryAddresses,
  deliveryAssignmentEvents,
  deliveryAssignments,
  deliveryVehicles,
  driverProfiles,
  driverSafetyChecks
} from './deliveryLogisticsSchema.js';
import {
  kdsOrderItemTickets,
  orderPackagingItems,
  orderPickupCredentials,
  posRegisterSessions
} from './operationsPosSchema.js';
import {
  checklistRuns,
  checklistTemplateVersions,
  checklistTemplates,
  staffShifts
} from './staffOpsSchema.js';

interface DemoStaffSpec {
  email: string;
  name: string;
  betterAuthRole: 'admin' | 'staff';
  merchantRoleKey: string;
  branchScopeMode: 'all_branches' | 'selected_branches';
  branchSlugs: string[];
}

const DEMO_STAFF_ACCOUNTS: DemoStaffSpec[] = [
  {
    email: 'owner.demo@kampotcoffee.kh',
    name: 'Sokha Chan',
    betterAuthRole: 'admin',
    merchantRoleKey: 'merchant_owner',
    branchScopeMode: 'all_branches',
    branchSlugs: []
  },
  {
    email: 'manager.bkk1@kampotcoffee.kh',
    name: 'Vanna Kim',
    betterAuthRole: 'staff',
    merchantRoleKey: 'branch_manager',
    branchScopeMode: 'selected_branches',
    branchSlugs: ['bkk1-flagship', 'riverside-sisowath']
  },
  {
    email: 'dispatch.pp@kampotcoffee.kh',
    name: 'Rathana Chea',
    betterAuthRole: 'staff',
    merchantRoleKey: 'dispatcher',
    branchScopeMode: 'selected_branches',
    branchSlugs: ['bkk1-flagship', 'toul-kork-tk']
  },
  {
    email: 'driver.bkk1@kampotcoffee.kh',
    name: 'Sovann Prak',
    betterAuthRole: 'staff',
    merchantRoleKey: 'driver',
    branchScopeMode: 'selected_branches',
    branchSlugs: ['bkk1-flagship', 'riverside-sisowath']
  },
  {
    email: 'cashier.bkk1@kampotcoffee.kh',
    name: 'Malis Meas',
    betterAuthRole: 'staff',
    merchantRoleKey: 'cashier',
    branchScopeMode: 'selected_branches',
    branchSlugs: ['bkk1-flagship']
  },
  {
    email: 'barista.tk@kampotcoffee.kh',
    name: 'Bora Heng',
    betterAuthRole: 'staff',
    merchantRoleKey: 'barista',
    branchScopeMode: 'selected_branches',
    branchSlugs: ['toul-kork-tk', 'bkk1-flagship']
  },
  {
    email: 'finance@kampotcoffee.kh',
    name: 'Nary Tep',
    betterAuthRole: 'staff',
    merchantRoleKey: 'accountant',
    branchScopeMode: 'all_branches',
    branchSlugs: []
  }
];

async function upsertAuthCredentialUser(
  db: AppDb,
  params: { email: string; name: string; role: string; passwordHash: string }
): Promise<string> {
  const now = new Date();
  const [existingUser] = await db
    .select({ id: authUsers.id })
    .from(authUsers)
    .where(eq(authUsers.email, params.email))
    .limit(1);

  let userId: string;
  if (existingUser) {
    userId = existingUser.id;
    await db
      .update(authUsers)
      .set({
        name: params.name,
        role: params.role,
        emailVerified: true,
        banned: false,
        banReason: null,
        banExpires: null,
        updatedAt: now
      })
      .where(eq(authUsers.id, userId));
  } else {
    userId = crypto.randomBytes(16).toString('hex');
    await db.insert(authUsers).values({
      id: userId,
      name: params.name,
      email: params.email,
      emailVerified: true,
      role: params.role,
      banned: false,
      createdAt: now,
      updatedAt: now
    });
  }

  const [existingAccount] = await db
    .select({ id: authAccounts.id })
    .from(authAccounts)
    .where(and(eq(authAccounts.userId, userId), eq(authAccounts.providerId, 'credential')))
    .limit(1);

  if (existingAccount) {
    await db
      .update(authAccounts)
      .set({ accountId: userId, password: params.passwordHash, updatedAt: now })
      .where(eq(authAccounts.id, existingAccount.id));
  } else {
    await db.insert(authAccounts).values({
      id: crypto.randomBytes(16).toString('hex'),
      accountId: userId,
      providerId: 'credential',
      userId,
      password: params.passwordHash,
      createdAt: now,
      updatedAt: now
    });
  }

  return userId;
}

export async function seedDemoData(db: AppDb, env: AppEnv): Promise<void> {
  const betterAuth = createBetterAuth(db, env, noopEmailSender);
  const [staffPasswordHash, customerPasswordHash] = await Promise.all([
    hashBetterAuthPassword(betterAuth, 'KampotStaff123!'),
    hashBetterAuthPassword(betterAuth, 'KampotUser123!')
  ]);

  const branches = await db
    .select({
      id: pickupLocations.id,
      slug: pickupLocations.slug,
      name: pickupLocations.name,
      address: pickupLocations.address
    })
    .from(pickupLocations)
    .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));

  const branchBySlug = new Map(branches.map((b) => [b.slug, b]));
  const bkk1 = branchBySlug.get('bkk1-flagship') ?? branches[0];
  const toulKork = branchBySlug.get('toul-kork-tk') ?? bkk1;
  const riverside = branchBySlug.get('riverside-sisowath') ?? bkk1;
  if (!bkk1 || !toulKork || !riverside) return;

  const roles = await db
    .select({ id: merchantRoles.id, roleKey: merchantRoles.roleKey })
    .from(merchantRoles)
    .where(eq(merchantRoles.merchantId, KAMPOT_MERCHANT_ID));
  const roleIdByKey = new Map(roles.map((r) => [r.roleKey, r.id]));

  // 1. Seed multi-role staff accounts & branch scopes
  const membershipByEmail = new Map<string, { membershipId: string; authUserId: string }>();

  for (const spec of DEMO_STAFF_ACCOUNTS) {
    const authUserId = await upsertAuthCredentialUser(db, {
      email: spec.email,
      name: spec.name,
      role: spec.betterAuthRole,
      passwordHash: staffPasswordHash
    });

    const roleId = roleIdByKey.get(spec.merchantRoleKey) ?? null;
    const now = new Date();
    const [existingMember] = await db
      .select({ id: merchantMemberships.id })
      .from(merchantMemberships)
      .where(
        and(
          eq(merchantMemberships.merchantId, KAMPOT_MERCHANT_ID),
          eq(merchantMemberships.email, spec.email)
        )
      )
      .limit(1);

    let membershipId: string;
    if (existingMember) {
      membershipId = existingMember.id;
      await db
        .update(merchantMemberships)
        .set({
          authUserId,
          displayName: spec.name,
          roleId,
          branchScopeMode: spec.branchScopeMode,
          isActive: true,
          updatedAt: now
        })
        .where(eq(merchantMemberships.id, membershipId));
    } else {
      const [inserted] = await db
        .insert(merchantMemberships)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          authUserId,
          email: spec.email,
          displayName: spec.name,
          roleId,
          branchScopeMode: spec.branchScopeMode,
          isActive: true
        })
        .returning({ id: merchantMemberships.id });
      membershipId = inserted!.id;
    }

    if (spec.branchScopeMode === 'selected_branches' && spec.branchSlugs.length > 0) {
      await db
        .delete(membershipBranchScopes)
        .where(eq(membershipBranchScopes.membershipId, membershipId));
      const scopeRows = spec.branchSlugs
        .map((slug) => branchBySlug.get(slug)?.id)
        .filter((id): id is string => Boolean(id))
        .map((branchId) => ({ membershipId, branchId }));
      if (scopeRows.length > 0) {
        await db.insert(membershipBranchScopes).values(scopeRows).onConflictDoNothing();
      }
    }

    membershipByEmail.set(spec.email, { membershipId, authUserId });
  }

  const driverAccount = membershipByEmail.get('driver.bkk1@kampotcoffee.kh')!;
  const cashierAccount = membershipByEmail.get('cashier.bkk1@kampotcoffee.kh')!;
  const baristaAccount = membershipByEmail.get('barista.tk@kampotcoffee.kh')!;
  const dispatcherAccount = membershipByEmail.get('dispatch.pp@kampotcoffee.kh')!;
  const ownerAccount = membershipByEmail.get('owner.demo@kampotcoffee.kh')!;

  // 2. Seed realistic customer accounts + loyalty + pass + addresses + favorites
  const demoCustomers = [
    {
      email: 'dara@kampotcoffee.kh',
      name: 'Dara Seng',
      phone: '+85512345001',
      locale: 'kh' as const,
      pointsBalance: 1450,
      lifetimePoints: 2800,
      stampsBalance: 7,
      lifetimeStamps: 17,
      address: {
        label: 'Home — BKK1',
        addressLine: 'Street 310, #18B, Boeung Keng Kang 1, Phnom Penh',
        landmark: 'Near Kampot Coffee BKK1 Flagship',
        deliveryInstructions: 'Call on arrival at main gate',
        latitude: 11.5509,
        longitude: 104.9225
      }
    },
    {
      email: 'sophea@kampotcoffee.kh',
      name: 'Sophea Ly',
      phone: '+85512345002',
      locale: 'en' as const,
      pointsBalance: 420,
      lifetimePoints: 620,
      stampsBalance: 3,
      lifetimeStamps: 3,
      address: {
        label: 'Office — Toul Kork',
        addressLine: 'Street 289, TK Avenue, Phnom Penh',
        landmark: 'Ground floor reception desk',
        deliveryInstructions: 'Leave with lobby reception',
        latitude: 11.5772,
        longitude: 104.8994
      }
    }
  ];

  const tierRows = await db
    .select({ id: loyaltyTiers.id, minLifetimePoints: loyaltyTiers.minLifetimePoints })
    .from(loyaltyTiers)
    .where(eq(loyaltyTiers.merchantId, KAMPOT_MERCHANT_ID));
  const sortedTiers = [...tierRows].sort((a, b) => a.minLifetimePoints - b.minLifetimePoints);

  const productRows = await db
    .select({
      id: products.id,
      slug: products.slug,
      name: products.name,
      basePriceCents: products.basePriceCents
    })
    .from(products)
    .where(eq(products.merchantId, KAMPOT_MERCHANT_ID));
  const productBySlug = new Map(productRows.map((p) => [p.slug, p]));
  const sampleDrinks = productRows.slice(0, 8);

  const customerIdByEmail = new Map<string, string>();

  for (const custSpec of demoCustomers) {
    const authUserId = await upsertAuthCredentialUser(db, {
      email: custSpec.email,
      name: custSpec.name,
      role: 'customer',
      passwordHash: customerPasswordHash
    });

    const [existingCustomer] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.betterAuthUserId, authUserId))
      .limit(1);

    let customerId: string;
    if (existingCustomer) {
      customerId = existingCustomer.id;
      await db
        .update(customers)
        .set({
          displayName: custSpec.name,
          phone: custSpec.phone,
          preferredLocale: custSpec.locale,
          isGuest: false,
          updatedAt: new Date()
        })
        .where(eq(customers.id, customerId));
    } else {
      const [insertedCust] = await db
        .insert(customers)
        .values({
          betterAuthUserId: authUserId,
          displayName: custSpec.name,
          phone: custSpec.phone,
          preferredLocale: custSpec.locale,
          isGuest: false
        })
        .returning({ id: customers.id });
      customerId = insertedCust!.id;
    }

    customerIdByEmail.set(custSpec.email, customerId);

    await db
      .insert(merchantCustomers)
      .values({
        merchantId: KAMPOT_MERCHANT_ID,
        customerId,
        isGuest: false,
        preferredLocale: custSpec.locale,
        marketingConsentStatus: 'opted_in',
        marketingConsentedAt: new Date()
      })
      .onConflictDoNothing({
        target: [merchantCustomers.merchantId, merchantCustomers.customerId]
      });

    const earnedTier =
      [...sortedTiers]
        .reverse()
        .find((t) => custSpec.lifetimePoints >= t.minLifetimePoints)?.id ??
      sortedTiers[0]?.id ??
      null;

    await db
      .insert(customerLoyaltyAccounts)
      .values({
        merchantId: KAMPOT_MERCHANT_ID,
        customerId,
        pointsBalance: custSpec.pointsBalance,
        reservedPoints: 0,
        lifetimePointsEarned: custSpec.lifetimePoints,
        stampsBalance: custSpec.stampsBalance,
        lifetimeStampsEarned: custSpec.lifetimeStamps,
        currentTierId: earnedTier
      })
      .onConflictDoNothing({
        target: [customerLoyaltyAccounts.merchantId, customerLoyaltyAccounts.customerId]
      });

    await db
      .insert(loyaltyLedgerEntries)
      .values({
        merchantId: KAMPOT_MERCHANT_ID,
        customerId,
        branchId: bkk1.id,
        actorUserId: ownerAccount.authUserId,
        entryType: 'staff_adjustment',
        pointsDelta: custSpec.pointsBalance,
        stampsDelta: custSpec.stampsBalance,
        balanceAfterPoints: custSpec.pointsBalance,
        balanceAfterStamps: custSpec.stampsBalance,
        reason: 'Demo loyalty balance initialization',
        idempotencyKey: `demo-loyalty-init:${custSpec.email}`
      })
      .onConflictDoNothing({
        target: [loyaltyLedgerEntries.merchantId, loyaltyLedgerEntries.idempotencyKey]
      });

    const existingAddr = await db
      .select({ id: customerDeliveryAddresses.id })
      .from(customerDeliveryAddresses)
      .where(
        and(
          eq(customerDeliveryAddresses.merchantId, KAMPOT_MERCHANT_ID),
          eq(customerDeliveryAddresses.customerId, customerId)
        )
      )
      .limit(1);

    if (existingAddr.length === 0) {
      await db.insert(customerDeliveryAddresses).values({
        merchantId: KAMPOT_MERCHANT_ID,
        customerId,
        label: custSpec.address.label,
        recipientName: custSpec.name,
        contactPhone: custSpec.phone,
        addressLine: custSpec.address.addressLine,
        landmark: custSpec.address.landmark,
        deliveryInstructions: custSpec.address.deliveryInstructions,
        latitude: custSpec.address.latitude,
        longitude: custSpec.address.longitude,
        isDefault: true
      });
    }

    const existingFav = await db
      .select({ id: customerFavorites.id })
      .from(customerFavorites)
      .where(
        and(
          eq(customerFavorites.merchantId, KAMPOT_MERCHANT_ID),
          eq(customerFavorites.customerId, customerId)
        )
      )
      .limit(1);
    if (existingFav.length === 0 && sampleDrinks.length > 0) {
      await db.insert(customerFavorites).values(
        sampleDrinks.slice(0, 2).map((drink) => ({
          merchantId: KAMPOT_MERCHANT_ID,
          customerId,
          productId: drink.id,
          label: `${drink.name} — Usual`
        }))
      );
    }
  }

  // Give Dara an active Drink Pass
  const daraCustomerId = customerIdByEmail.get('dara@kampotcoffee.kh');
  const sopheaCustomerId = customerIdByEmail.get('sophea@kampotcoffee.kh');
  const [firstPassPlan] = await db
    .select()
    .from(passPlans)
    .where(and(eq(passPlans.merchantId, KAMPOT_MERCHANT_ID), eq(passPlans.isActive, true)))
    .limit(1);

  if (daraCustomerId && firstPassPlan) {
    const settlementKey = 'demo-pass-dara-2026';
    const [existingPass] = await db
      .select({ id: customerPasses.id })
      .from(customerPasses)
      .where(
        and(
          eq(customerPasses.merchantId, KAMPOT_MERCHANT_ID),
          eq(customerPasses.settlementKey, settlementKey)
        )
      )
      .limit(1);

    if (!existingPass) {
      const [purchase] = await db
        .insert(customerPassPurchases)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          customerId: daraCustomerId,
          planId: firstPassPlan.id,
          branchId: bkk1.id,
          paymentMethod: 'cutluy_khqr',
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          providerEvidenceStatus: 'webhook_completed',
          amountCents: firstPassPlan.priceCents,
          currency: 'USD',
          externalReference: 'CL-PASS-DEMO-001',
          settlementKey,
          verifiedByUserId: cashierAccount.authUserId,
          verifiedAt: new Date()
        })
        .returning({ id: customerPassPurchases.id });

      const expiresAt = new Date(Date.now() + firstPassPlan.validityDays * 86_400_000);
      await db.insert(customerPasses).values({
        merchantId: KAMPOT_MERCHANT_ID,
        customerId: daraCustomerId,
        planId: firstPassPlan.id,
        purchaseId: purchase!.id,
        sourceType: 'pass_purchase',
        settlementKey,
        planNameSnapshot: firstPassPlan.name,
        status: 'active',
        totalDrinks: firstPassPlan.totalDrinks,
        reservedDrinks: 0,
        redeemedDrinks: 2,
        carryoverDrinks: 0,
        termsSnapshotJson: {
          planId: firstPassPlan.id,
          code: firstPassPlan.code,
          name: firstPassPlan.name,
          nameKh: firstPassPlan.nameKh,
          planType: firstPassPlan.planType,
          totalDrinks: firstPassPlan.totalDrinks,
          maxDrinksPerDay: firstPassPlan.maxDrinksPerDay,
          maxDrinksPerOrder: firstPassPlan.maxDrinksPerOrder,
          validityDays: firstPassPlan.validityDays,
          coveredUnitCapCents: firstPassPlan.coveredUnitCapCents,
          eligibleCategorySlugs: firstPassPlan.eligibleCategorySlugsJson,
          eligibleProductIds: firstPassPlan.eligibleProductIdsJson,
          eligibleBranchIds: firstPassPlan.eligibleBranchIdsJson,
          carryoverAppliedDrinks: 0
        },
        expiresAt
      });
    }
  }

  // 3. Seed Delivery Vehicle, Driver Profile & Pre-shift Safety Check
  let [vehicle] = await db
    .select({ id: deliveryVehicles.id })
    .from(deliveryVehicles)
    .where(
      and(
        eq(deliveryVehicles.merchantId, KAMPOT_MERCHANT_ID),
        eq(deliveryVehicles.plateNumber, 'PP-2AB-8841')
      )
    )
    .limit(1);

  if (!vehicle) {
    [vehicle] = await db
      .insert(deliveryVehicles)
      .values({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: bkk1.id,
        plateNumber: 'PP-2AB-8841',
        vehicleType: 'motorbike',
        makeModel: 'Honda Scoopy i 2025',
        status: 'active',
        assignedMembershipId: driverAccount.membershipId,
        notes: 'Insulated thermal coffee carrier fitted'
      })
      .returning({ id: deliveryVehicles.id });
  }

  await db
    .insert(driverProfiles)
    .values({
      merchantId: KAMPOT_MERCHANT_ID,
      membershipId: driverAccount.membershipId,
      availabilityStatus: 'available',
      maxActiveJobs: 2,
      defaultVehicleId: vehicle!.id,
      isDeliveryEligible: true,
      notes: 'Primary BKK1 & Riverside courier'
    })
    .onConflictDoNothing({ target: driverProfiles.membershipId });

  const todayStr = new Date().toISOString().slice(0, 10);
  const existingSafety = await db
    .select({ id: driverSafetyChecks.id })
    .from(driverSafetyChecks)
    .where(
      and(
        eq(driverSafetyChecks.merchantId, KAMPOT_MERCHANT_ID),
        eq(driverSafetyChecks.membershipId, driverAccount.membershipId),
        eq(driverSafetyChecks.localShiftDate, todayStr)
      )
    )
    .limit(1);
  if (existingSafety.length === 0) {
    await db.insert(driverSafetyChecks).values({
      merchantId: KAMPOT_MERCHANT_ID,
      membershipId: driverAccount.membershipId,
      branchId: bkk1.id,
      vehicleId: vehicle!.id,
      localShiftDate: todayStr,
      passed: true,
      checklistJson: {
        helmet_checked: true,
        brakes_tested: true,
        thermal_bag_sanitized: true,
        phone_battery_above_50: true
      },
      notes: 'Morning inspection passed'
    });
  }

  // 4. POS Register Session, Staff Shifts & Daily SOP Checklist Run
  let [openRegister] = await db
    .select({ id: posRegisterSessions.id })
    .from(posRegisterSessions)
    .where(
      and(
        eq(posRegisterSessions.merchantId, KAMPOT_MERCHANT_ID),
        eq(posRegisterSessions.branchId, bkk1.id),
        eq(posRegisterSessions.status, 'open')
      )
    )
    .limit(1);

  if (!openRegister) {
    [openRegister] = await db
      .insert(posRegisterSessions)
      .values({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: bkk1.id,
        registerCode: 'REG-BKK1-1',
        status: 'open',
        openedByUserId: cashierAccount.authUserId,
        openingFloatCents: 15000,
        expectedCashCents: 16250
      })
      .returning({ id: posRegisterSessions.id });
  }

  const existingShifts = await db
    .select({ id: staffShifts.id })
    .from(staffShifts)
    .where(
      and(
        eq(staffShifts.merchantId, KAMPOT_MERCHANT_ID),
        eq(staffShifts.localShiftDate, todayStr)
      )
    )
    .limit(1);
  if (existingShifts.length === 0) {
    const startMorning = new Date(`${todayStr}T07:00:00+07:00`);
    const endMorning = new Date(`${todayStr}T15:00:00+07:00`);
    await db.insert(staffShifts).values([
      {
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: bkk1.id,
        membershipId: cashierAccount.membershipId,
        stationCode: 'pack_handoff',
        title: 'BKK1 Morning Cashier Shift',
        localShiftDate: todayStr,
        endLocalShiftDate: todayStr,
        startsAt: startMorning,
        endsAt: endMorning,
        status: 'published',
        publishedAt: new Date(),
        publishedByUserId: ownerAccount.authUserId,
        createdByUserId: ownerAccount.authUserId
      },
      {
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: toulKork.id,
        membershipId: baristaAccount.membershipId,
        stationCode: 'espresso_bar',
        title: 'Toul Kork Espresso Bar Shift',
        localShiftDate: todayStr,
        endLocalShiftDate: todayStr,
        startsAt: startMorning,
        endsAt: endMorning,
        status: 'published',
        publishedAt: new Date(),
        publishedByUserId: ownerAccount.authUserId,
        createdByUserId: ownerAccount.authUserId
      },
      {
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: bkk1.id,
        membershipId: driverAccount.membershipId,
        stationCode: null,
        title: 'BKK1 Courier Midday Shift',
        localShiftDate: todayStr,
        endLocalShiftDate: todayStr,
        startsAt: startMorning,
        endsAt: endMorning,
        status: 'published',
        publishedAt: new Date(),
        publishedByUserId: dispatcherAccount.authUserId,
        createdByUserId: dispatcherAccount.authUserId
      }
    ]);
  }

  const [tpl] = await db
    .select({ id: checklistTemplates.id })
    .from(checklistTemplates)
    .where(eq(checklistTemplates.merchantId, KAMPOT_MERCHANT_ID))
    .limit(1);
  if (tpl) {
    const [ver] = await db
      .select()
      .from(checklistTemplateVersions)
      .where(eq(checklistTemplateVersions.templateId, tpl.id))
      .limit(1);
    if (ver) {
      await db
        .insert(checklistRuns)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          branchId: bkk1.id,
          templateId: tpl.id,
          templateVersionId: ver.id,
          templateVersionNumber: ver.versionNumber,
          sopBodyEnSnapshot: ver.sopBodyEn,
          sopBodyKhSnapshot: ver.sopBodyKh,
          assignedMembershipId: baristaAccount.membershipId,
          localRunDate: todayStr,
          recurrenceSlotKey: 'morning_demo',
          dueAt: new Date(),
          status: 'completed',
          acknowledgedByUserId: baristaAccount.authUserId,
          acknowledgedAt: new Date(),
          completedByUserId: baristaAccount.authUserId,
          completedAt: new Date()
        })
        .onConflictDoNothing();
    }
  }

  // 5. Seed 6 Realistic Demo Orders across statuses (Pickup, Combo, COD Delivery, KDS, POS, Pending)
  if (!daraCustomerId || !sopheaCustomerId || sampleDrinks.length < 3) return;

  const [demoCombo] = await db
    .select({ id: productBundles.id, name: productBundles.name })
    .from(productBundles)
    .where(eq(productBundles.merchantId, KAMPOT_MERCHANT_ID))
    .limit(1);

  const espresso = productBySlug.get('kampot-iced-latte') ?? sampleDrinks[0];
  const matcha = productBySlug.get('uji-ceremonial-matcha-latte') ?? sampleDrinks[1];
  const pastry = productBySlug.get('butter-croissant') ?? sampleDrinks[2];
  if (!espresso || !matcha || !pastry || !openRegister) return;

  const orderSpecs = [
    {
      orderNumber: 'ORD-DEMO-1001',
      customerId: daraCustomerId,
      branch: bkk1,
      pickupName: 'Dara Seng',
      phone: '+85512345001',
      sourcePlatform: 'web' as const,
      fulfillmentMode: 'pickup' as const,
      status: 'completed',
      preparationStatus: 'packed',
      handoffStatus: 'picked_up',
      verificationStatus: 'staff_verified',
      provider: 'cutluy' as const,
      paymentStatus: 'succeeded',
      kdsStatus: 'packed' as const,
      packagingStatus: 'packed' as const,
      pinCode: '4821',
      credentialStatus: 'consumed' as const,
      items: [{ product: espresso, qty: 2, unitCents: espresso.basePriceCents }]
    },
    {
      orderNumber: 'ORD-DEMO-1002',
      customerId: sopheaCustomerId,
      branch: bkk1,
      pickupName: 'Sophea Ly',
      phone: '+85512345002',
      sourcePlatform: 'web' as const,
      fulfillmentMode: 'pickup' as const,
      status: 'ready_for_pickup',
      preparationStatus: 'ready',
      handoffStatus: 'ready_for_handoff',
      verificationStatus: 'provider_verified',
      provider: 'cutluy' as const,
      paymentStatus: 'succeeded',
      kdsStatus: 'ready' as const,
      packagingStatus: 'packed' as const,
      pinCode: '7390',
      credentialStatus: 'active' as const,
      combo: demoCombo ?? null,
      items: [
        { product: espresso, qty: 1, unitCents: 375 },
        { product: pastry, qty: 1, unitCents: 375 }
      ]
    },
    {
      orderNumber: 'ORD-DEMO-1003',
      customerId: daraCustomerId,
      branch: bkk1,
      pickupName: 'Dara Seng',
      phone: '+85512345001',
      sourcePlatform: 'telegram' as const,
      fulfillmentMode: 'delivery' as const,
      deliveryFeeCents: 150,
      isCod: true,
      status: 'ready_for_pickup',
      preparationStatus: 'packed',
      handoffStatus: 'dispatched',
      verificationStatus: 'unverified',
      provider: 'cod' as const,
      paymentStatus: 'requires_action',
      kdsStatus: 'packed' as const,
      packagingStatus: 'packed' as const,
      items: [
        { product: matcha, qty: 1, unitCents: matcha.basePriceCents },
        { product: espresso, qty: 1, unitCents: espresso.basePriceCents }
      ]
    },
    {
      orderNumber: 'ORD-DEMO-1004',
      customerId: sopheaCustomerId,
      branch: toulKork,
      pickupName: 'Sophea Ly',
      phone: '+85512345002',
      sourcePlatform: 'web' as const,
      fulfillmentMode: 'pickup' as const,
      status: 'preparing',
      preparationStatus: 'in_progress',
      handoffStatus: 'not_ready',
      verificationStatus: 'provider_verified',
      provider: 'stripe' as const,
      paymentStatus: 'succeeded',
      kdsStatus: 'in_progress' as const,
      packagingStatus: 'pending' as const,
      items: [
        { product: matcha, qty: 1, unitCents: matcha.basePriceCents },
        { product: pastry, qty: 1, unitCents: pastry.basePriceCents }
      ]
    },
    {
      orderNumber: 'ORD-DEMO-1005',
      customerId: daraCustomerId,
      branch: bkk1,
      pickupName: 'Dara Seng (Counter)',
      phone: '+85512345001',
      sourcePlatform: 'pos' as const,
      fulfillmentMode: 'pickup' as const,
      status: 'paid',
      preparationStatus: 'queued',
      handoffStatus: 'not_ready',
      verificationStatus: 'staff_verified',
      provider: 'cash' as const,
      paymentStatus: 'succeeded',
      kdsStatus: 'queued' as const,
      packagingStatus: 'pending' as const,
      registerSessionId: openRegister.id,
      items: [{ product: espresso, qty: 1, unitCents: espresso.basePriceCents }]
    },
    {
      orderNumber: 'ORD-DEMO-1006',
      customerId: sopheaCustomerId,
      branch: riverside,
      pickupName: 'Sophea Ly',
      phone: '+85512345002',
      sourcePlatform: 'web' as const,
      fulfillmentMode: 'pickup' as const,
      status: 'pending_payment',
      preparationStatus: 'queued',
      handoffStatus: 'not_ready',
      verificationStatus: 'unverified',
      provider: 'cutluy' as const,
      paymentStatus: 'requires_action',
      kdsStatus: null,
      packagingStatus: null,
      items: [{ product: matcha, qty: 1, unitCents: matcha.basePriceCents }]
    }
  ];

  for (const spec of orderSpecs) {
    const [existingOrder] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(eq(orders.merchantId, KAMPOT_MERCHANT_ID), eq(orders.orderNumber, spec.orderNumber))
      )
      .limit(1);
    if (existingOrder) continue;

    const subtotalCents = spec.items.reduce((sum, i) => sum + i.unitCents * i.qty, 0);
    const deliveryFeeCents = spec.deliveryFeeCents ?? 0;
    const totalCents = subtotalCents + deliveryFeeCents;
    const now = new Date();
    const isPaid = spec.status !== 'pending_payment' && !spec.isCod;

    const [createdOrder] = await db
      .insert(orders)
      .values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderNumber: spec.orderNumber,
        customerId: spec.customerId,
        sourcePlatform: spec.sourcePlatform,
        pickupName: spec.pickupName,
        contactPhone: spec.phone,
        pickupLocationId: spec.branch.id,
        pickupLocationNameSnapshot: spec.branch.name,
        pickupLocationAddressSnapshot: spec.branch.address,
        status: spec.status,
        subtotalCents,
        totalCents,
        currency: 'USD',
        paidAt: isPaid ? now : null,
        verificationStatus: spec.verificationStatus,
        providerEvidenceStatus: spec.provider === 'cutluy' && isPaid ? 'webhook_completed' : 'none',
        verifiedByUserId:
          spec.verificationStatus === 'staff_verified' ? cashierAccount.authUserId : null,
        verifiedAt: spec.verificationStatus === 'staff_verified' ? now : null,
        checkoutCurrency: 'USD',
        checkoutTotalMinor: totalCents,
        acceptanceStatus: 'accepted',
        preparationStatus: spec.preparationStatus,
        handoffStatus: spec.handoffStatus,
        acceptedAt: spec.status !== 'pending_payment' ? now : null,
        acceptedByUserId: spec.status !== 'pending_payment' ? baristaAccount.authUserId : null,
        readyAt:
          spec.status === 'ready_for_pickup' || spec.status === 'completed' ? now : null,
        handoffCompletedAt: spec.status === 'completed' ? now : null,
        posRegisterSessionId: spec.registerSessionId ?? null,
        fulfillmentMode: spec.fulfillmentMode,
        deliveryFeeCents,
        deliveryDistanceKm: spec.fulfillmentMode === 'delivery' ? 1.4 : null,
        deliveryZoneNameSnapshot: spec.fulfillmentMode === 'delivery' ? 'BKK1 Core Zone' : null,
        deliveryAddressSnapshotJson:
          spec.fulfillmentMode === 'delivery'
            ? {
                label: 'Home — BKK1',
                recipientName: 'Dara Seng',
                contactPhone: '+85512345001',
                addressLine: 'Street 310, #18B, Boeung Keng Kang 1, Phnom Penh',
                landmark: 'Near Kampot Coffee BKK1 Flagship',
                deliveryInstructions: 'Call on arrival at main gate',
                latitude: 11.5509,
                longitude: 104.9225,
                distanceBasis: 'straight_line_haversine' as const,
                distanceKm: 1.4,
                feeRuleDescription: 'Flat BKK1 delivery fee ($1.50)'
              }
            : null,
        deliveryStatus: spec.fulfillmentMode === 'delivery' ? 'en_route' : null,
        isCod: Boolean(spec.isCod),
        codAmountCents: spec.isCod ? totalCents : 0,
        codStatus: spec.isCod ? 'pending_collection' : 'not_applicable'
      })
      .returning({ id: orders.id });

    const createdOrderId = createdOrder!.id;
    const createdItems: Array<{ id: string; productName: string }> = [];
    for (let idx = 0; idx < spec.items.length; idx += 1) {
      const item = spec.items[idx]!;
      const [createdItem] = await db
        .insert(orderItems)
        .values({
          orderId: createdOrderId,
          productId: item.product.id,
          productNameSnapshot: item.product.name,
          basePriceCentsSnapshot: item.product.basePriceCents,
          quantity: item.qty,
          unitTotalCentsSnapshot: item.unitCents,
          lineTotalCentsSnapshot: item.unitCents * item.qty,
          bundleId: spec.combo?.id ?? null,
          bundleInstanceKey: spec.combo ? `${spec.orderNumber}-combo-1` : null,
          bundleNameSnapshot: spec.combo?.name ?? null,
          bundleSlotNameSnapshot: spec.combo ? `Pick ${idx + 1}` : null
        })
        .returning({ id: orderItems.id });
      const createdItemId = createdItem!.id;
      createdItems.push({ id: createdItemId, productName: item.product.name });

      await db.insert(orderItemOptions).values({
        orderItemId: createdItemId,
        optionCodeSnapshot: 'iced',
        groupNameSnapshot: 'Temperature',
        optionLabelSnapshot: 'Iced',
        priceDeltaCentsSnapshot: 0,
        quantity: 1
      });
    }

    const [createdPayment] = await db
      .insert(payments)
      .values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: createdOrderId,
        provider: spec.provider,
        idempotencyKey: `demo-pay:${spec.orderNumber}`,
        amountCents: totalCents,
        currency: 'USD',
        status: spec.paymentStatus,
        verificationStatus: spec.verificationStatus,
        providerEvidenceStatus: isPaid ? 'webhook_completed' : 'none',
        verifiedByUserId:
          spec.verificationStatus === 'staff_verified' ? cashierAccount.authUserId : null,
        verifiedAt: spec.verificationStatus === 'staff_verified' ? now : null,
        externalReference: isPaid ? `REF-${spec.orderNumber}` : null
      })
      .returning({ id: payments.id });

    if (spec.verificationStatus === 'staff_verified') {
      await db.insert(paymentVerifications).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: createdOrderId,
        paymentId: createdPayment!.id,
        action: 'verify',
        method: spec.provider === 'cash' ? 'cash' : 'cutluy_khqr',
        classification: 'real_external',
        verificationStatus: 'staff_verified',
        amountCents: totalCents,
        currency: 'USD',
        externalReference: `REF-${spec.orderNumber}`,
        note: 'Verified demo settlement',
        actorUserId: cashierAccount.authUserId
      });
    }

    await db.insert(orderStatusEvents).values({
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: createdOrderId,
      fromStatus: null,
      toStatus: spec.status,
      actorType: spec.sourcePlatform === 'pos' ? 'staff' : 'customer',
      note: `Seeded demo order (${spec.orderNumber})`
    });

    if (spec.kdsStatus) {
      await db.insert(kdsOrderItemTickets).values(
        createdItems.map((item, idx) => ({
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: createdOrderId,
          orderItemId: item.id,
          branchId: spec.branch.id,
          stationCode: idx === 0 ? ('espresso_bar' as const) : ('cold_bar' as const),
          status: spec.kdsStatus!,
          sequenceNum: idx + 1,
          startedAt: spec.kdsStatus !== 'queued' ? now : null,
          readyAt: spec.kdsStatus === 'ready' || spec.kdsStatus === 'packed' ? now : null,
          packedAt: spec.kdsStatus === 'packed' ? now : null,
          bumpedByUserId: spec.kdsStatus !== 'queued' ? baristaAccount.authUserId : null
        }))
      );
    }

    if (spec.packagingStatus) {
      await db.insert(orderPackagingItems).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: createdOrderId,
        packagingCode: 'CUP-CARRIER-2',
        packagingName: '2-Cup Kraft Carrier + Napkins',
        requiredQty: 1,
        packedQty: spec.packagingStatus === 'packed' ? 1 : 0,
        status: spec.packagingStatus,
        verifiedByUserId: spec.packagingStatus === 'packed' ? baristaAccount.authUserId : null
      });
    }

    if (spec.pinCode && spec.credentialStatus) {
      const qrToken = `demo-pickup:${spec.orderNumber}:${spec.pinCode}`;
      const tokenHash = crypto.createHash('sha256').update(qrToken).digest('hex');
      await db.insert(orderPickupCredentials).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: createdOrderId,
        branchId: spec.branch.id,
        pinCode: spec.pinCode,
        qrToken,
        tokenHash,
        status: spec.credentialStatus,
        expiresAt: new Date(Date.now() + 86_400_000),
        consumedAt: spec.credentialStatus === 'consumed' ? now : null,
        consumedByUserId: spec.credentialStatus === 'consumed' ? cashierAccount.authUserId : null,
        consumedBranchId: spec.credentialStatus === 'consumed' ? spec.branch.id : null
      });
    }

    if (spec.fulfillmentMode === 'delivery') {
      const [assignment] = await db
        .insert(deliveryAssignments)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: createdOrderId,
          branchId: spec.branch.id,
          assignedMembershipId: driverAccount.membershipId,
          vehicleId: vehicle!.id,
          status: 'en_route',
          assignedAt: now,
          collectedAt: now,
          enRouteAt: now,
          assignedByUserId: dispatcherAccount.authUserId,
          isCod: true,
          codAmountCents: totalCents,
          codStatus: 'pending_collection'
        })
        .returning({ id: deliveryAssignments.id });

      await db.insert(deliveryAssignmentEvents).values({
        merchantId: KAMPOT_MERCHANT_ID,
        assignmentId: assignment!.id,
        orderId: createdOrderId,
        eventType: 'dispatched',
        fromStatus: 'assigned',
        toStatus: 'en_route',
        actorUserId: dispatcherAccount.authUserId,
        note: 'Demo courier en route to BKK1'
      });
    }
  }
}
