import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { eq, like, or } from 'drizzle-orm';
import { parseEnv, type AppEnv } from '../config/env.js';
import { hashPassword } from '../lib/crypto.js';
import { createDb, type AppDb } from './client.js';
import {
  categories,
  optionGroups,
  optionValues,
  pickupLocations,
  productOptionGroups,
  products,
  staffUsers,
  storeSettings
} from './schema.js';

export async function seedDatabase(db: AppDb, env: AppEnv): Promise<void> {
  // 1. Store settings singleton
  const kampotDefaults = {
    storeName: 'Kampot Coffee',
    tagline: 'Small-batch Cambodian espresso & cold craft, roasted for Phnom Penh.',
    pickupAddress: 'Kampot Coffee — BKK1 Flagship, #28 Street 306, Boeung Keng Kang 1, Phnom Penh',
    pickupInstructions:
      'Order ahead and pick up at your chosen Kampot Coffee bar counter in Phnom Penh using your order number (e.g., KC-1004).',
    operatingHoursText: 'Mon–Sun, 06:30 – 20:00'
  };

  await db
    .insert(storeSettings)
    .values({
      id: 1,
      ...kampotDefaults,
      isOpen: true,
      currency: 'USD'
    })
    .onConflictDoNothing({ target: storeSettings.id });

  await db
    .update(storeSettings)
    .set({
      ...kampotDefaults,
      updatedAt: new Date()
    })
    .where(or(eq(storeSettings.storeName, 'Coffee'), like(storeSettings.pickupAddress, '%42 Artisan Lane%')));

  // 1b. Phnom Penh pickup locations
  const locationSeeds = [
    {
      slug: 'bkk1-flagship',
      name: 'Kampot Coffee — BKK1 Flagship',
      district: 'Boeung Keng Kang 1',
      address: '#28 Street 306, Sangkat Boeung Keng Kang 1, Khan Boeung Keng Kang, Phnom Penh',
      pickupInstructions: 'Pick up at the main espresso bar inside the courtyard using your order number.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5529,
      longitude: 104.9255,
      isOpen: true,
      isDefault: true,
      sortOrder: 1
    },
    {
      slug: 'toul-kork-tk',
      name: 'Kampot Coffee — Toul Kork',
      district: 'Toul Kork',
      address: '#14 Street 315, near TK Avenue, Sangkat Boeung Kak 1, Khan Toul Kork, Phnom Penh',
      pickupInstructions: 'Express counter pickup beside the Street 315 glass entrance.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:30',
      latitude: 11.5772,
      longitude: 104.8989,
      isOpen: true,
      isDefault: false,
      sortOrder: 2
    },
    {
      slug: 'riverside-sisowath',
      name: 'Kampot Coffee — Riverside',
      district: 'Daun Penh',
      address: '#183 Preah Sisowath Quay, near Wat Ounalom, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Collect your drinks at the riverside walk-up window.',
      operatingHoursText: 'Mon–Sun, 06:30 – 21:00',
      latitude: 11.5698,
      longitude: 104.9312,
      isOpen: true,
      isDefault: false,
      sortOrder: 3
    },
    {
      slug: 'russian-market-ttp',
      name: 'Kampot Coffee — Russian Market',
      district: 'Toul Tom Poung',
      address: '#45 Street 155, Sangkat Toul Tom Poung 1, Khan Chamkar Mon, Phnom Penh',
      pickupInstructions: 'Grab-and-go pickup shelf at the roastery bar on Street 155.',
      operatingHoursText: 'Mon–Sun, 07:00 – 19:30',
      latitude: 11.5404,
      longitude: 104.9145,
      isOpen: true,
      isDefault: false,
      sortOrder: 4
    },
    {
      slug: 'koh-pich',
      name: 'Kampot Coffee — Koh Pich',
      district: 'Tonle Bassac',
      address: 'Elite Town Street, Koh Pich, Sangkat Tonle Bassac, Khan Chamkar Mon, Phnom Penh',
      pickupInstructions: 'Counter pickup at the north promenade entrance facing the river.',
      operatingHoursText: 'Mon–Sun, 07:00 – 21:00',
      latitude: 11.5538,
      longitude: 104.9412,
      isOpen: true,
      isDefault: false,
      sortOrder: 5
    }
  ];

  for (const loc of locationSeeds) {
    await db
      .insert(pickupLocations)
      .values(loc)
      .onConflictDoNothing({ target: pickupLocations.slug });
  }

  // 2. Categories
  const categorySeeds = [
    { slug: 'espresso-classics', name: 'Espresso Classics', sortOrder: 1 },
    { slug: 'milk-signature', name: 'Milk & Signature', sortOrder: 2 },
    { slug: 'cold-craft', name: 'Cold Craft', sortOrder: 3 }
  ];

  const categoryIdBySlug = new Map<string, string>();
  for (const cat of categorySeeds) {
    await db.insert(categories).values(cat).onConflictDoNothing({ target: categories.slug });
    const [existing] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.slug, cat.slug))
      .limit(1);
    if (existing) {
      categoryIdBySlug.set(cat.slug, existing.id);
    }
  }

  // 3. Option groups & values
  const groupSeeds = [
    {
      code: 'temperature',
      name: 'Temperature',
      selectionType: 'single' as const,
      isRequired: true,
      onlyWhenIced: false,
      sortOrder: 1,
      values: [
        { code: 'hot', label: 'Hot', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 1 },
        { code: 'iced', label: 'Iced', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 2 }
      ]
    },
    {
      code: 'size',
      name: 'Cup Size',
      selectionType: 'single' as const,
      isRequired: true,
      onlyWhenIced: false,
      sortOrder: 2,
      values: [
        { code: 'regular', label: 'Regular 12 oz', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 1 },
        { code: 'large', label: 'Large 16 oz', priceDeltaCents: 75, onlyWhenIced: false, sortOrder: 2 }
      ]
    },
    {
      code: 'milk',
      name: 'Milk',
      selectionType: 'single' as const,
      isRequired: true,
      onlyWhenIced: false,
      sortOrder: 3,
      values: [
        { code: 'no_milk', label: 'No Milk', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 1 },
        { code: 'whole', label: 'Whole Milk', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 2 },
        { code: 'skim', label: 'Skim Milk', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 3 },
        { code: 'soy', label: 'Soy Milk', priceDeltaCents: 50, onlyWhenIced: false, sortOrder: 4 },
        { code: 'oat', label: 'Oat Milk', priceDeltaCents: 75, onlyWhenIced: false, sortOrder: 5 },
        { code: 'almond', label: 'Almond Milk', priceDeltaCents: 75, onlyWhenIced: false, sortOrder: 6 }
      ]
    },
    {
      code: 'sweetness',
      name: 'Sweetness',
      selectionType: 'single' as const,
      isRequired: true,
      onlyWhenIced: false,
      sortOrder: 4,
      values: [
        { code: '0', label: '0% Unsweetened', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 1 },
        { code: '25', label: '25%', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 2 },
        { code: '50', label: '50%', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 3 },
        { code: '75', label: '75%', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 4 },
        { code: '100', label: '100% Standard', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 5 }
      ]
    },
    {
      code: 'ice_level',
      name: 'Ice Level',
      selectionType: 'single' as const,
      isRequired: true,
      onlyWhenIced: true,
      sortOrder: 5,
      values: [
        { code: 'less', label: 'Less Ice', priceDeltaCents: 0, onlyWhenIced: true, sortOrder: 1 },
        { code: 'regular', label: 'Regular Ice', priceDeltaCents: 0, onlyWhenIced: true, sortOrder: 2 },
        { code: 'extra', label: 'Extra Ice', priceDeltaCents: 0, onlyWhenIced: true, sortOrder: 3 }
      ]
    },
    {
      code: 'addon',
      name: 'Add-Ons',
      selectionType: 'multi' as const,
      isRequired: false,
      onlyWhenIced: false,
      sortOrder: 6,
      values: [
        { code: 'extra_shot', label: 'Extra Espresso Shot', priceDeltaCents: 100, onlyWhenIced: false, sortOrder: 1 },
        { code: 'vanilla_syrup', label: 'Vanilla Syrup', priceDeltaCents: 50, onlyWhenIced: false, sortOrder: 2 },
        { code: 'caramel_syrup', label: 'Caramel Syrup', priceDeltaCents: 50, onlyWhenIced: false, sortOrder: 3 },
        { code: 'salted_cold_foam', label: 'Salted Cold Foam', priceDeltaCents: 75, onlyWhenIced: true, sortOrder: 4 }
      ]
    }
  ];

  const groupIdByCode = new Map<string, string>();
  const valueIdByKey = new Map<string, string>(); // `${groupCode}:${valueCode}`

  for (const grp of groupSeeds) {
    await db
      .insert(optionGroups)
      .values({
        code: grp.code,
        name: grp.name,
        selectionType: grp.selectionType,
        isRequired: grp.isRequired,
        onlyWhenIced: grp.onlyWhenIced,
        sortOrder: grp.sortOrder
      })
      .onConflictDoNothing({ target: optionGroups.code });

    const [existingGroup] = await db
      .select({ id: optionGroups.id })
      .from(optionGroups)
      .where(eq(optionGroups.code, grp.code))
      .limit(1);

    if (!existingGroup) {
      throw new Error(`Failed to resolve option group ${grp.code}`);
    }
    groupIdByCode.set(grp.code, existingGroup.id);

    for (const val of grp.values) {
      await db
        .insert(optionValues)
        .values({
          optionGroupId: existingGroup.id,
          code: val.code,
          label: val.label,
          priceDeltaCents: val.priceDeltaCents,
          onlyWhenIced: val.onlyWhenIced,
          sortOrder: val.sortOrder
        })
        .onConflictDoNothing({ target: [optionValues.optionGroupId, optionValues.code] });

      const allVals = await db
        .select({ id: optionValues.id, code: optionValues.code })
        .from(optionValues)
        .where(eq(optionValues.optionGroupId, existingGroup.id));

      for (const row of allVals) {
        valueIdByKey.set(`${grp.code}:${row.code}`, row.id);
      }
    }
  }

  // 4. Sample 9 prepared-coffee drinks
  type DrinkSeed = {
    categorySlug: string;
    slug: string;
    name: string;
    description: string;
    imagePath: string;
    basePriceCents: number;
    temperatureMode: 'hot_only' | 'iced_only' | 'hot_and_iced';
    sortOrder: number;
    groups: Array<{
      groupCode: string;
      isRequired: boolean;
      defaultValueCode?: string;
      sortOrder: number;
    }>;
  };

  const drinkSeeds: DrinkSeed[] = [
    {
      categorySlug: 'espresso-classics',
      slug: 'espresso',
      name: 'Espresso',
      description: 'Double shot pulled at 9 bars with dark cacao and roasted hazelnut notes.',
      imagePath: '/assets/drinks/espresso.webp',
      basePriceCents: 300,
      temperatureMode: 'hot_only',
      sortOrder: 1,
      groups: [
        { groupCode: 'sweetness', isRequired: true, defaultValueCode: '0', sortOrder: 1 },
        { groupCode: 'addon', isRequired: false, sortOrder: 2 }
      ]
    },
    {
      categorySlug: 'espresso-classics',
      slug: 'americano',
      name: 'Americano',
      description: 'Freshly pulled double espresso lengthened with filtered water.',
      imagePath: '/assets/drinks/americano.webp',
      basePriceCents: 350,
      temperatureMode: 'hot_and_iced',
      sortOrder: 2,
      groups: [
        { groupCode: 'temperature', isRequired: true, defaultValueCode: 'hot', sortOrder: 1 },
        { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 2 },
        { groupCode: 'milk', isRequired: true, defaultValueCode: 'no_milk', sortOrder: 3 },
        { groupCode: 'sweetness', isRequired: true, defaultValueCode: '0', sortOrder: 4 },
        { groupCode: 'ice_level', isRequired: true, defaultValueCode: 'regular', sortOrder: 5 },
        { groupCode: 'addon', isRequired: false, sortOrder: 6 }
      ]
    },
    {
      categorySlug: 'espresso-classics',
      slug: 'cappuccino',
      name: 'Cappuccino',
      description: 'Double espresso crowned with equal parts steamed milk and dense microfoam.',
      imagePath: '/assets/drinks/cappuccino.webp',
      basePriceCents: 450,
      temperatureMode: 'hot_only',
      sortOrder: 3,
      groups: [
        { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 1 },
        { groupCode: 'milk', isRequired: true, defaultValueCode: 'whole', sortOrder: 2 },
        { groupCode: 'sweetness', isRequired: true, defaultValueCode: '0', sortOrder: 3 },
        { groupCode: 'addon', isRequired: false, sortOrder: 4 }
      ]
    },
    {
      categorySlug: 'milk-signature',
      slug: 'flat-white',
      name: 'Flat White',
      description: 'Velvety microfoam folded through a rich double ristretto shot.',
      imagePath: '/assets/drinks/flat-white.webp',
      basePriceCents: 450,
      temperatureMode: 'hot_only',
      sortOrder: 4,
      groups: [
        { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 1 },
        { groupCode: 'milk', isRequired: true, defaultValueCode: 'whole', sortOrder: 2 },
        { groupCode: 'sweetness', isRequired: true, defaultValueCode: '0', sortOrder: 3 },
        { groupCode: 'addon', isRequired: false, sortOrder: 4 }
      ]
    },
    {
      categorySlug: 'milk-signature',
      slug: 'caffe-latte',
      name: 'Caffe Latte',
      description: 'Balanced double espresso paired with silky steamed milk or over cold ice.',
      imagePath: '/assets/drinks/caffe-latte.webp',
      basePriceCents: 475,
      temperatureMode: 'hot_and_iced',
      sortOrder: 5,
      groups: [
        { groupCode: 'temperature', isRequired: true, defaultValueCode: 'hot', sortOrder: 1 },
        { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 2 },
        { groupCode: 'milk', isRequired: true, defaultValueCode: 'whole', sortOrder: 3 },
        { groupCode: 'sweetness', isRequired: true, defaultValueCode: '50', sortOrder: 4 },
        { groupCode: 'ice_level', isRequired: true, defaultValueCode: 'regular', sortOrder: 5 },
        { groupCode: 'addon', isRequired: false, sortOrder: 6 }
      ]
    },
    {
      categorySlug: 'milk-signature',
      slug: 'caffe-mocha',
      name: 'Caffe Mocha',
      description: 'Single-origin dark chocolate melted into espresso and textured milk.',
      imagePath: '/assets/drinks/caffe-mocha.webp',
      basePriceCents: 525,
      temperatureMode: 'hot_and_iced',
      sortOrder: 6,
      groups: [
        { groupCode: 'temperature', isRequired: true, defaultValueCode: 'hot', sortOrder: 1 },
        { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 2 },
        { groupCode: 'milk', isRequired: true, defaultValueCode: 'whole', sortOrder: 3 },
        { groupCode: 'sweetness', isRequired: true, defaultValueCode: '100', sortOrder: 4 },
        { groupCode: 'ice_level', isRequired: true, defaultValueCode: 'regular', sortOrder: 5 },
        { groupCode: 'addon', isRequired: false, sortOrder: 6 }
      ]
    },
    {
      categorySlug: 'milk-signature',
      slug: 'spanish-latte',
      name: 'Spanish Latte',
      description: 'Sweetened condensed milk base layered with double espresso and milk.',
      imagePath: '/assets/drinks/spanish-latte.webp',
      basePriceCents: 525,
      temperatureMode: 'hot_and_iced',
      sortOrder: 7,
      groups: [
        { groupCode: 'temperature', isRequired: true, defaultValueCode: 'iced', sortOrder: 1 },
        { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 2 },
        { groupCode: 'milk', isRequired: true, defaultValueCode: 'whole', sortOrder: 3 },
        { groupCode: 'sweetness', isRequired: true, defaultValueCode: '100', sortOrder: 4 },
        { groupCode: 'ice_level', isRequired: true, defaultValueCode: 'regular', sortOrder: 5 },
        { groupCode: 'addon', isRequired: false, sortOrder: 6 }
      ]
    },
    {
      categorySlug: 'cold-craft',
      slug: 'cold-brew',
      name: 'Cold Brew',
      description: '18-hour cold-steeped washed coffee with clean cocoa sweetness.',
      imagePath: '/assets/drinks/cold-brew.webp',
      basePriceCents: 450,
      temperatureMode: 'iced_only',
      sortOrder: 8,
      groups: [
        { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 1 },
        { groupCode: 'milk', isRequired: true, defaultValueCode: 'no_milk', sortOrder: 2 },
        { groupCode: 'sweetness', isRequired: true, defaultValueCode: '0', sortOrder: 3 },
        { groupCode: 'ice_level', isRequired: true, defaultValueCode: 'regular', sortOrder: 4 },
        { groupCode: 'addon', isRequired: false, sortOrder: 5 }
      ]
    },
    {
      categorySlug: 'cold-craft',
      slug: 'iced-brown-sugar-espresso',
      name: 'Iced Brown Sugar Espresso',
      description: 'Shaken double espresso over muscovado brown sugar syrup, ice, and oat milk.',
      imagePath: '/assets/drinks/iced-brown-sugar-espresso.webp',
      basePriceCents: 550,
      temperatureMode: 'iced_only',
      sortOrder: 9,
      groups: [
        { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 1 },
        { groupCode: 'milk', isRequired: true, defaultValueCode: 'oat', sortOrder: 2 },
        { groupCode: 'sweetness', isRequired: true, defaultValueCode: '75', sortOrder: 3 },
        { groupCode: 'ice_level', isRequired: true, defaultValueCode: 'regular', sortOrder: 4 },
        { groupCode: 'addon', isRequired: false, sortOrder: 5 }
      ]
    }
  ];

  for (const drink of drinkSeeds) {
    const categoryId = categoryIdBySlug.get(drink.categorySlug);
    if (!categoryId) {
      throw new Error(`Missing category ${drink.categorySlug}`);
    }

    await db
      .insert(products)
      .values({
        categoryId,
        slug: drink.slug,
        name: drink.name,
        description: drink.description,
        imagePath: drink.imagePath,
        basePriceCents: drink.basePriceCents,
        currency: 'USD',
        temperatureMode: drink.temperatureMode,
        isAvailable: true,
        isArchived: false,
        sortOrder: drink.sortOrder
      })
      .onConflictDoNothing({ target: products.slug });

    const [productRow] = await db
      .select({ id: products.id })
      .from(products)
      .where(eq(products.slug, drink.slug))
      .limit(1);

    if (!productRow) {
      throw new Error(`Failed to resolve product ${drink.slug}`);
    }

    for (const g of drink.groups) {
      const optionGroupId = groupIdByCode.get(g.groupCode);
      if (!optionGroupId) {
        throw new Error(`Missing option group ${g.groupCode}`);
      }
      const defaultOptionValueId = g.defaultValueCode
        ? (valueIdByKey.get(`${g.groupCode}:${g.defaultValueCode}`) ?? null)
        : null;

      await db
        .insert(productOptionGroups)
        .values({
          productId: productRow.id,
          optionGroupId,
          isRequired: g.isRequired,
          defaultOptionValueId,
          sortOrder: g.sortOrder
        })
        .onConflictDoNothing({
          target: [productOptionGroups.productId, productOptionGroups.optionGroupId]
        });
    }
  }

  // 5. Initial Admin & Barista Staff accounts
  const [adminHash, staffHash] = await Promise.all([
    hashPassword(env.SEED_ADMIN_PASSWORD),
    hashPassword(env.SEED_STAFF_PASSWORD)
  ]);

  await db
    .insert(staffUsers)
    .values({
      email: env.SEED_ADMIN_EMAIL,
      displayName: 'Store Owner',
      role: 'admin',
      passwordHash: adminHash,
      isActive: true
    })
    .onConflictDoUpdate({
      target: staffUsers.email,
      set: {
        role: 'admin',
        passwordHash: adminHash,
        isActive: true,
        updatedAt: new Date()
      }
    });

  await db
    .insert(staffUsers)
    .values({
      email: env.SEED_STAFF_EMAIL,
      displayName: 'Lead Barista',
      role: 'staff',
      passwordHash: staffHash,
      isActive: true
    })
    .onConflictDoUpdate({
      target: staffUsers.email,
      set: {
        role: 'staff',
        passwordHash: staffHash,
        isActive: true,
        updatedAt: new Date()
      }
    });
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  const env = parseEnv(process.env);
  const { db, pool } = createDb(env.DATABASE_URL);
  seedDatabase(db, env)
    .then(() => {
      console.log('Database seeded cleanly.');
    })
    .catch((err) => {
      console.error('Database seed failed:', err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await pool.end();
    });
}
