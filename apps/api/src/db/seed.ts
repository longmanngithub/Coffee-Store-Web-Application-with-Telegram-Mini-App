import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { and, eq, like, or } from 'drizzle-orm';
import { parseEnv, type AppEnv } from '../config/env.js';
import { createBetterAuth, hashBetterAuthPassword } from '../lib/auth.js';
import { noopEmailSender } from '../lib/email.js';
import { resolveBannerImagePath, resolveProductImagePath } from '../lib/storage.js';
import { ensureKampotMerchant, runDomain1Backfill } from './backfillPlatformTenancy.js';
import { KAMPOT_MERCHANT_ID } from './merchantsSchema.js';
import { createDb, type AppDb } from './client.js';
import { BANNER_SEEDS, CATEGORY_SEEDS, DRINK_SEEDS } from './drinksCatalog.js';
import {
  getRequiredEquipmentForDrink,
  seedCatalogRecipesAndInventoryItems,
  seedRealisticBranchInventoryLedger
} from './seedInventory.js';
import { seedDomain5LoyaltyDefaults } from '../modules/loyalty/service.js';
import { seedDomain6Defaults } from '../modules/staffOps/helpers.js';
import { seedDemoData } from './seedDemoData.js';
import {
  branchDeliveryConfigs,
  branchDeliveryZones,
  merchantDeliveryDefaults
} from './deliveryLogisticsSchema.js';
import {
  productBundles,
  productBundleSlotItems,
  productBundleSlots
} from './catalogRecipesSchema.js';
import {
  DEFAULT_BANNERS_SEED_ASSETS_DIR,
  DEFAULT_DRINKS_SEED_ASSETS_DIR,
  DEFAULT_FOODS_SEED_ASSETS_DIR,
  DEFAULT_INGREDIENTS_SEED_ASSETS_DIR,
  findAndReadSeedAssetDataUrl,
  seedImagesFromDirectory
} from './seedImages.js';
import {
  authAccounts,
  authUsers,
  categories,
  optionGroups,
  optionValues,
  pickupLocations,
  productOptionGroups,
  products,
  promoBanners,
  storeSettings
} from './schema.js';

export interface SeedDatabaseOptions {
  seedRealisticInventory?: boolean;
  maxInventoryBranches?: number;
  maxBranches?: number;
  productSlugs?: string[];
  skipSeedImages?: boolean;
  inventoryItemCodes?: string[];
}

const testPasswordHashCache = new Map<string, string>();

export async function seedDatabase(
  db: AppDb,
  env: AppEnv,
  options: SeedDatabaseOptions = {}
): Promise<void> {
  await ensureKampotMerchant(db);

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
    },
    {
      slug: 'bkk2-street-288',
      name: 'Kampot Coffee — BKK2',
      district: 'Boeung Keng Kang 2',
      address: '#62 Street 288, Sangkat Boeung Keng Kang 2, Khan Boeung Keng Kang, Phnom Penh',
      pickupInstructions: 'Quick-pickup window next to the shaded courtyard entrance.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5495,
      longitude: 104.9188,
      isOpen: true,
      isDefault: false,
      sortOrder: 6
    },
    {
      slug: 'bkk3-tuol-sleng',
      name: 'Kampot Coffee — BKK3',
      district: 'Boeung Keng Kang 3',
      address: '#19 Street 360, Sangkat Boeung Keng Kang 3, Khan Boeung Keng Kang, Phnom Penh',
      pickupInstructions: 'Counter pickup inside the corner glass pavilion on Street 360.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5458,
      longitude: 104.9162,
      isOpen: true,
      isDefault: false,
      sortOrder: 7
    },
    {
      slug: 'aeon-mall-1',
      name: 'Kampot Coffee — AEON Mall 1',
      district: 'Tonle Bassac',
      address: 'Ground Floor, AEON Mall Phnom Penh, #132 Samdech Sothearos Blvd, Khan Chamkar Mon, Phnom Penh',
      pickupInstructions: 'Pickup shelf beside the South Atrium escalator.',
      operatingHoursText: 'Mon–Sun, 09:00 – 22:00',
      latitude: 11.5476,
      longitude: 104.9336,
      isOpen: true,
      isDefault: false,
      sortOrder: 8
    },
    {
      slug: 'naga-norea-bridge',
      name: 'Kampot Coffee — Bassac Lane',
      district: 'Tonle Bassac',
      address: '#22 Street 308, Bassac Lane, Sangkat Tonle Bassac, Khan Chamkar Mon, Phnom Penh',
      pickupInstructions: 'Collect at the espresso bar counter facing Street 308.',
      operatingHoursText: 'Mon–Sun, 07:00 – 21:30',
      latitude: 11.5531,
      longitude: 104.9301,
      isOpen: true,
      isDefault: false,
      sortOrder: 9
    },
    {
      slug: 'independence-monument',
      name: 'Kampot Coffee — Independence Monument',
      district: 'Boeung Keng Kang 1',
      address: '#5 Samdech Pan Ave (St 214), near Independence Monument, Khan Boeung Keng Kang, Phnom Penh',
      pickupInstructions: 'Front counter pickup overlooking Preah Sihanouk Blvd.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:30',
      latitude: 11.5564,
      longitude: 104.9282,
      isOpen: true,
      isDefault: false,
      sortOrder: 10
    },
    {
      slug: 'wat-botum-park',
      name: 'Kampot Coffee — Wat Botum',
      district: 'Chaktomuk',
      address: '#18 Oknha Suor Srun (St 7), facing Wat Botum Park, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Walk-up pickup window facing the park.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5598,
      longitude: 104.9317,
      isOpen: true,
      isDefault: false,
      sortOrder: 11
    },
    {
      slug: 'royal-palace-museum',
      name: 'Kampot Coffee — Chaktomuk',
      district: 'Chaktomuk',
      address: '#41 Street 240, Sangkat Chaktomuk, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Collect at the garden terrace counter on Street 240.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5612,
      longitude: 104.9278,
      isOpen: true,
      isDefault: false,
      sortOrder: 12
    },
    {
      slug: 'central-market-psar-thmey',
      name: 'Kampot Coffee — Central Market',
      district: 'Phsar Thmei 1',
      address: '#88 Kampuchea Krom Blvd (St 128), near Central Market, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Express pickup counter at the east entrance.',
      operatingHoursText: 'Mon–Sun, 06:00 – 19:30',
      latitude: 11.5695,
      longitude: 104.9209,
      isOpen: true,
      isDefault: false,
      sortOrder: 13
    },
    {
      slug: 'wat-phnom-roundabout',
      name: 'Kampot Coffee — Wat Phnom',
      district: 'Wat Phnom',
      address: '#12 Preah Norodom Blvd, near Wat Phnom, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Counter pickup inside the heritage corner building.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5761,
      longitude: 104.9231,
      isOpen: true,
      isDefault: false,
      sortOrder: 14
    },
    {
      slug: 'vattanac-tower',
      name: 'Kampot Coffee — Vattanac Capital',
      district: 'Wat Phnom',
      address: 'Level G, Vattanac Capital, #66 Preah Monivong Blvd, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Lobby kiosk pickup beside the Monivong Blvd drop-off.',
      operatingHoursText: 'Mon–Fri, 06:30 – 19:30; Sat–Sun, 07:30 – 18:00',
      latitude: 11.5731,
      longitude: 104.9194,
      isOpen: true,
      isDefault: false,
      sortOrder: 15
    },
    {
      slug: 'exchange-square',
      name: 'Kampot Coffee — Exchange Square',
      district: 'Wat Phnom',
      address: 'Ground Floor, Exchange Square, Street 106, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Mobile order shelf next to the main atrium doors.',
      operatingHoursText: 'Mon–Sun, 07:00 – 21:00',
      latitude: 11.5742,
      longitude: 104.9218,
      isOpen: true,
      isDefault: false,
      sortOrder: 16
    },
    {
      slug: 'night-market-quay',
      name: 'Kampot Coffee — Old Market Quay',
      district: 'Phsar Chas',
      address: '#107 Preah Sisowath Quay, Sangkat Phsar Chas, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Riverside pickup window near Street 108.',
      operatingHoursText: 'Mon–Sun, 06:30 – 21:30',
      latitude: 11.5754,
      longitude: 104.9267,
      isOpen: true,
      isDefault: false,
      sortOrder: 17
    },
    {
      slug: 'sorya-center-point',
      name: 'Kampot Coffee — Sorya Center',
      district: 'Phsar Thmei 2',
      address: '#13-61 Street 63 (Trasak Paem), Sangkat Phsar Thmei 2, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Ground-level express bar facing Street 63.',
      operatingHoursText: 'Mon–Sun, 07:00 – 20:30',
      latitude: 11.5666,
      longitude: 104.9222,
      isOpen: true,
      isDefault: false,
      sortOrder: 18
    },
    {
      slug: 'olympic-stadium',
      name: 'Kampot Coffee — Olympic Stadium',
      district: 'Veal Vong',
      address: '#54 Charles de Gaulle Blvd (St 217), near Olympic Stadium, Khan 7 Makara, Phnom Penh',
      pickupInstructions: 'Pickup counter facing the north stadium gate.',
      operatingHoursText: 'Mon–Sun, 06:00 – 20:00',
      latitude: 11.5594,
      longitude: 104.9116,
      isOpen: true,
      isDefault: false,
      sortOrder: 19
    },
    {
      slug: 'olympia-mall',
      name: 'Kampot Coffee — Olympia Mall',
      district: 'Veal Vong',
      address: 'Level 1, The Olympia Mall, Preah Monireth Blvd, Khan 7 Makara, Phnom Penh',
      pickupInstructions: 'Collect at the skybridge entrance kiosk.',
      operatingHoursText: 'Mon–Sun, 09:00 – 21:30',
      latitude: 11.5582,
      longitude: 104.9092,
      isOpen: true,
      isDefault: false,
      sortOrder: 20
    },
    {
      slug: 'orussey-market',
      name: 'Kampot Coffee — Orussey',
      district: 'Orussey 1',
      address: '#102 Oknha Tep Phan (St 182), near Orussey Market, Khan 7 Makara, Phnom Penh',
      pickupInstructions: 'Street-front pickup bar on Tep Phan.',
      operatingHoursText: 'Mon–Sun, 06:00 – 19:30',
      latitude: 11.5625,
      longitude: 104.9154,
      isOpen: true,
      isDefault: false,
      sortOrder: 21
    },
    {
      slug: 'bak-touk-7makara',
      name: 'Kampot Coffee — Bak Touk',
      district: 'Boeung Prolit',
      address: '#33 Street 169, Sangkat Boeung Prolit, Khan 7 Makara, Phnom Penh',
      pickupInstructions: 'Quick pickup shelf inside the study cafe entrance.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5646,
      longitude: 104.9141,
      isOpen: true,
      isDefault: false,
      sortOrder: 22
    },
    {
      slug: 'mittapheap-kampuchea-krom',
      name: 'Kampot Coffee — Kampuchea Krom',
      district: 'Mittapheap',
      address: '#214 Kampuchea Krom Blvd (St 128), Sangkat Mittapheap, Khan 7 Makara, Phnom Penh',
      pickupInstructions: 'Drive-up & walk-up counter at the main boulevard frontage.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:30',
      latitude: 11.5691,
      longitude: 104.9073,
      isOpen: true,
      isDefault: false,
      sortOrder: 23
    },
    {
      slug: 'tk-avenue',
      name: 'Kampot Coffee — TK Avenue',
      district: 'Boeung Kak 1',
      address: 'TK Avenue Mall, Street 315, Sangkat Boeung Kak 1, Khan Toul Kork, Phnom Penh',
      pickupInstructions: 'Outdoor courtyard pickup window near the central fountain.',
      operatingHoursText: 'Mon–Sun, 07:00 – 21:30',
      latitude: 11.5803,
      longitude: 104.8998,
      isOpen: true,
      isDefault: false,
      sortOrder: 24
    },
    {
      slug: 'eden-garden-boeng-kak',
      name: 'Kampot Coffee — Eden Garden',
      district: 'Srah Chak',
      address: 'Eden Garden, Phnom Penh City Center, Sangkat Srah Chak, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Counter pickup beside the central lawn walkway.',
      operatingHoursText: 'Mon–Sun, 07:00 – 22:00',
      latitude: 11.5768,
      longitude: 104.9114,
      isOpen: true,
      isDefault: false,
      sortOrder: 25
    },
    {
      slug: 'khalandale-mall',
      name: 'Kampot Coffee — Khalandale',
      district: 'Srah Chak',
      address: 'Khalandale Mall, Phnom Penh City Center, Khan Daun Penh, Phnom Penh',
      pickupInstructions: 'Ground-floor express pickup bar near the west entrance.',
      operatingHoursText: 'Mon–Sun, 08:00 – 21:00',
      latitude: 11.5749,
      longitude: 104.9096,
      isOpen: true,
      isDefault: false,
      sortOrder: 26
    },
    {
      slug: 'paragon-iu-tk',
      name: 'Kampot Coffee — Paragon Campus',
      district: 'Boeung Kak 1',
      address: '#8 Street 315, Sangkat Boeung Kak 1, Khan Toul Kork, Phnom Penh',
      pickupInstructions: 'Student express counter right at the main street entrance.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5822,
      longitude: 104.8981,
      isOpen: true,
      isDefault: false,
      sortOrder: 27
    },
    {
      slug: 'samai-square-tk',
      name: 'Kampot Coffee — Samai Square',
      district: 'Boeung Kak 2',
      address: 'Samai Square, Street 337, Sangkat Boeung Kak 2, Khan Toul Kork, Phnom Penh',
      pickupInstructions: 'Collect at the container bar facing Street 337.',
      operatingHoursText: 'Mon–Sun, 07:00 – 21:00',
      latitude: 11.5794,
      longitude: 104.8926,
      isOpen: true,
      isDefault: false,
      sortOrder: 28
    },
    {
      slug: 'fun-mall-tk',
      name: 'Kampot Coffee — Fun Mall TK',
      district: 'Boeung Kak 2',
      address: 'Fun Mall, Street 315, Sangkat Boeung Kak 2, Khan Toul Kork, Phnom Penh',
      pickupInstructions: 'Ground floor kiosk beside the main lobby doors.',
      operatingHoursText: 'Mon–Sun, 08:30 – 21:30',
      latitude: 11.5844,
      longitude: 104.8942,
      isOpen: true,
      isDefault: false,
      sortOrder: 29
    },
    {
      slug: 'iff-toul-kork',
      name: 'Kampot Coffee — IFL / RUPP',
      district: 'Teuk Laak 1',
      address: '#121 Russian Federation Blvd, near RUPP, Khan Toul Kork, Phnom Penh',
      pickupInstructions: 'Quick pickup bar beside the pedestrian overpass.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5688,
      longitude: 104.8907,
      isOpen: true,
      isDefault: false,
      sortOrder: 30
    },
    {
      slug: 'teuk-laak-2-st271',
      name: 'Kampot Coffee — Teuk Laak',
      district: 'Teuk Laak 2',
      address: '#78 Street 271, Sangkat Teuk Laak 2, Khan Toul Kork, Phnom Penh',
      pickupInstructions: 'Collect at the corner pickup counter on Street 271.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5632,
      longitude: 104.8938,
      isOpen: true,
      isDefault: false,
      sortOrder: 31
    },
    {
      slug: 'phsar-depo',
      name: 'Kampot Coffee — Phsar Depo',
      district: 'Phsar Depo 1',
      address: '#44 Mao Tse Toung Blvd (St 245), Sangkat Phsar Depo 1, Khan Toul Kork, Phnom Penh',
      pickupInstructions: 'Counter pickup inside the corner shopfront.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5651,
      longitude: 104.9016,
      isOpen: true,
      isDefault: false,
      sortOrder: 32
    },
    {
      slug: 'stueng-meanchey-skybridge',
      name: 'Kampot Coffee — Stung Meanchey',
      district: 'Stung Meanchey',
      address: '#160 Veng Sreng Blvd, near Stung Meanchey Flyover, Khan Meanchey, Phnom Penh',
      pickupInstructions: 'Express pickup window facing the main junction.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5469,
      longitude: 104.8884,
      isOpen: true,
      isDefault: false,
      sortOrder: 33
    },
    {
      slug: 'aeon-mall-2-sen-sok',
      name: 'Kampot Coffee — AEON Mall 2',
      district: 'Phnom Penh Thmey',
      address: 'Ground Floor, AEON Mall Sen Sok City, Street 1003, Khan Sen Sok, Phnom Penh',
      pickupInstructions: 'Pickup shelf opposite the central supermarket entrance.',
      operatingHoursText: 'Mon–Sun, 09:00 – 22:00',
      latitude: 11.5997,
      longitude: 104.8854,
      isOpen: true,
      isDefault: false,
      sortOrder: 34
    },
    {
      slug: 'makro-sen-sok',
      name: 'Kampot Coffee — Sen Sok Plaza',
      district: 'Phnom Penh Thmey',
      address: 'Street 1003, near Makro Sen Sok, Khan Sen Sok, Phnom Penh',
      pickupInstructions: 'Drive-up & counter pickup at the front glass pavilion.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:30',
      latitude: 11.5964,
      longitude: 104.8819,
      isOpen: true,
      isDefault: false,
      sortOrder: 35
    },
    {
      slug: 'chip-mong-sen-sok',
      name: 'Kampot Coffee — Chip Mong Sen Sok',
      district: 'Phnom Penh Thmey',
      address: 'Ground Floor, Chip Mong Sen Sok Mall, Oknha Mong Reththy St (1928), Khan Sen Sok, Phnom Penh',
      pickupInstructions: 'Collect at the main atrium coffee bar.',
      operatingHoursText: 'Mon–Sun, 08:30 – 21:30',
      latitude: 11.5902,
      longitude: 104.8806,
      isOpen: true,
      isDefault: false,
      sortOrder: 36
    },
    {
      slug: 'grand-phnom-penh',
      name: 'Kampot Coffee — Grand Phnom Penh',
      district: 'Khmuonh',
      address: 'Grand Phnom Penh Boulevard, Sangkat Khmuonh, Khan Sen Sok, Phnom Penh',
      pickupInstructions: 'Counter pickup beside the clubhouse roundabout.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.6134,
      longitude: 104.8725,
      isOpen: true,
      isDefault: false,
      sortOrder: 37
    },
    {
      slug: 'camko-city-sen-sok',
      name: 'Kampot Coffee — Camko City',
      district: 'Toul Sangke',
      address: '#15 Street 598 (Chea Sophara), Camko City Roundabout, Khan Russey Keo, Phnom Penh',
      pickupInstructions: 'Walk-up pickup counter facing the roundabout.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5948,
      longitude: 104.8968,
      isOpen: true,
      isDefault: false,
      sortOrder: 38
    },
    {
      slug: 'toul-sangke-st598',
      name: 'Kampot Coffee — Toul Sangke',
      district: 'Toul Sangke',
      address: '#92 Street 598, Sangkat Toul Sangke, Khan Russey Keo, Phnom Penh',
      pickupInstructions: 'Pickup shelf inside the shaded patio entrance.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.6021,
      longitude: 104.8995,
      isOpen: true,
      isDefault: false,
      sortOrder: 39
    },
    {
      slug: 'chroy-changvar-bridge',
      name: 'Kampot Coffee — Chroy Changvar',
      district: 'Chroy Changvar',
      address: 'National Road 6A, near Chroy Changvar Roundabout, Khan Chroy Changvar, Phnom Penh',
      pickupInstructions: 'Counter pickup overlooking the Tonle Sap bridge.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:30',
      latitude: 11.5887,
      longitude: 104.9261,
      isOpen: true,
      isDefault: false,
      sortOrder: 40
    },
    {
      slug: 'ocic-chroy-changvar',
      name: 'Kampot Coffee — OCIC Peninsula',
      district: 'Chroy Changvar',
      address: 'OCIC Bayon Boulevard, Sangkat Chroy Changvar, Khan Chroy Changvar, Phnom Penh',
      pickupInstructions: 'Collect at the Mekong promenade coffee pavilion.',
      operatingHoursText: 'Mon–Sun, 07:00 – 21:00',
      latitude: 11.5978,
      longitude: 104.9339,
      isOpen: true,
      isDefault: false,
      sortOrder: 41
    },
    {
      slug: 'chbar-ampov-bridge',
      name: 'Kampot Coffee — Chbar Ampov',
      district: 'Chbar Ampov 1',
      address: '#24 National Road 1, near Monivong Bridge, Khan Chbar Ampov, Phnom Penh',
      pickupInstructions: 'Express pickup counter at the National Road 1 corner.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5318,
      longitude: 104.9356,
      isOpen: true,
      isDefault: false,
      sortOrder: 42
    },
    {
      slug: 'the-park-community-mall',
      name: 'Kampot Coffee — The Park NR1',
      district: 'Niroth',
      address: 'The Park Community Mall, National Road 1, Sangkat Niroth, Khan Chbar Ampov, Phnom Penh',
      pickupInstructions: 'Ground-floor pickup counter facing the courtyard.',
      operatingHoursText: 'Mon–Sun, 07:00 – 21:00',
      latitude: 11.5295,
      longitude: 104.9502,
      isOpen: true,
      isDefault: false,
      sortOrder: 43
    },
    {
      slug: 'borey-peng-huoth-boeung-snor',
      name: 'Kampot Coffee — Boeung Snor',
      district: 'Niroth',
      address: 'PH Eco Mall, Borey Peng Huoth Boeung Snor, National Road 1, Khan Chbar Ampov, Phnom Penh',
      pickupInstructions: 'Collect at the European-quarter corner bar.',
      operatingHoursText: 'Mon–Sun, 07:00 – 21:00',
      latitude: 11.5269,
      longitude: 104.9618,
      isOpen: true,
      isDefault: false,
      sortOrder: 44
    },
    {
      slug: 'aeon-mall-3-mean-chey',
      name: 'Kampot Coffee — AEON Mall 3',
      district: 'Chak Angre Kraom',
      address: 'Ground Floor, AEON Mall Mean Chey, Samdech Hun Sen Blvd (60m), Khan Meanchey, Phnom Penh',
      pickupInstructions: 'Pickup shelf near the main Hun Sen Blvd entrance.',
      operatingHoursText: 'Mon–Sun, 09:00 – 22:00',
      latitude: 11.4914,
      longitude: 104.9206,
      isOpen: true,
      isDefault: false,
      sortOrder: 45
    },
    {
      slug: 'chip-mong-271-mega-mall',
      name: 'Kampot Coffee — 271 Mega Mall',
      district: 'Chak Angre Leu',
      address: 'Level 1, Chip Mong 271 Mega Mall, Street 271, Khan Meanchey, Phnom Penh',
      pickupInstructions: 'Counter pickup beside the central atrium.',
      operatingHoursText: 'Mon–Sun, 08:30 – 21:30',
      latitude: 11.5218,
      longitude: 104.9182,
      isOpen: true,
      isDefault: false,
      sortOrder: 46
    },
    {
      slug: 'chak-angre-leu-nr2',
      name: 'Kampot Coffee — Chak Angre',
      district: 'Chak Angre Leu',
      address: '#115 National Road 2, Sangkat Chak Angre Leu, Khan Meanchey, Phnom Penh',
      pickupInstructions: 'Street-front pickup bar on National Road 2.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5194,
      longitude: 104.9254,
      isOpen: true,
      isDefault: false,
      sortOrder: 47
    },
    {
      slug: 'boeng-tumpun-st271',
      name: 'Kampot Coffee — Boeung Tumpun',
      district: 'Boeung Tumpun',
      address: '#304 Street 271, Sangkat Boeung Tumpun, Khan Meanchey, Phnom Penh',
      pickupInstructions: 'Quick-pickup window next to the motorbike bay.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5312,
      longitude: 104.9041,
      isOpen: true,
      isDefault: false,
      sortOrder: 48
    },
    {
      slug: 'toul-tom-poung-st432',
      name: 'Kampot Coffee — TTP South',
      district: 'Toul Tom Poung 2',
      address: '#72 Street 432, Sangkat Toul Tom Poung 2, Khan Chamkar Mon, Phnom Penh',
      pickupInstructions: 'Counter pickup inside the roastery annex.',
      operatingHoursText: 'Mon–Sun, 07:00 – 20:00',
      latitude: 11.5364,
      longitude: 104.9132,
      isOpen: true,
      isDefault: false,
      sortOrder: 49
    },
    {
      slug: 'phnom-penh-airport-pnh',
      name: 'Kampot Coffee — Airport Plaza',
      district: 'Kakab 1',
      address: 'Russian Federation Blvd, opposite Phnom Penh International Airport, Khan Por Sen Chey, Phnom Penh',
      pickupInstructions: 'Express traveler pickup counter at the front entrance.',
      operatingHoursText: 'Mon–Sun, 05:30 – 21:30',
      latitude: 11.5529,
      longitude: 104.8476,
      isOpen: true,
      isDefault: false,
      sortOrder: 50
    },
    {
      slug: 'ratana-plaza-pnh',
      name: 'Kampot Coffee — Ratana Plaza',
      district: 'Tuek Thla',
      address: 'Ratana Plaza, Russian Federation Blvd, Sangkat Tuek Thla, Khan Sen Sok, Phnom Penh',
      pickupInstructions: 'Ground-floor kiosk beside the east parking entrance.',
      operatingHoursText: 'Mon–Sun, 08:00 – 21:00',
      latitude: 11.5615,
      longitude: 104.8721,
      isOpen: true,
      isDefault: false,
      sortOrder: 51
    },
    {
      slug: 'tuek-thla-hospital-st',
      name: 'Kampot Coffee — Tuek Thla',
      district: 'Tuek Thla',
      address: '#510 Russian Federation Blvd, Sangkat Tuek Thla, Khan Sen Sok, Phnom Penh',
      pickupInstructions: 'Walk-up pickup window facing the main boulevard.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.5641,
      longitude: 104.8794,
      isOpen: true,
      isDefault: false,
      sortOrder: 52
    },
    {
      slug: 'chaom-chau-roundabout',
      name: 'Kampot Coffee — Choam Chao',
      district: 'Choam Chao 1',
      address: '#18 Veng Sreng Blvd, near Choam Chao Flyover, Khan Por Sen Chey, Phnom Penh',
      pickupInstructions: 'Quick pickup counter at the corner storefront.',
      operatingHoursText: 'Mon–Sun, 06:00 – 19:30',
      latitude: 11.5298,
      longitude: 104.8442,
      isOpen: true,
      isDefault: false,
      sortOrder: 53
    },
    {
      slug: 'russey-keo-kilometer-6',
      name: 'Kampot Coffee — Russey Keo',
      district: 'Russey Keo',
      address: '#88 National Road 5, Sangkat Russey Keo, Khan Russey Keo, Phnom Penh',
      pickupInstructions: 'Counter pickup facing National Road 5.',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      latitude: 11.6168,
      longitude: 104.9094,
      isOpen: true,
      isDefault: false,
      sortOrder: 54
    },
    {
      slug: 'midtown-mall-st2004',
      name: 'Kampot Coffee — Midtown 2004',
      district: 'O Baek K\'am',
      address: 'Midtown Community Mall, Street 2004, Sangkat O Baek K\'am, Khan Sen Sok, Phnom Penh',
      pickupInstructions: 'Collect at the main courtyard espresso bar.',
      operatingHoursText: 'Mon–Sun, 07:00 – 21:00',
      latitude: 11.5542,
      longitude: 104.8768,
      isOpen: true,
      isDefault: false,
      sortOrder: 55
    }
  ];

  const locationsToSeed =
    options.maxBranches && options.maxBranches > 0
      ? locationSeeds.slice(0, options.maxBranches)
      : locationSeeds;

  await db
    .insert(pickupLocations)
    .values(locationsToSeed)
    .onConflictDoNothing({ target: [pickupLocations.merchantId, pickupLocations.slug] });

  // 2. Categories
  await db
    .insert(categories)
    .values(CATEGORY_SEEDS)
    .onConflictDoNothing({ target: [categories.merchantId, categories.slug] });

  const categoryRows = await db.select({ id: categories.id, slug: categories.slug }).from(categories);
  const categoryIdBySlug = new Map(categoryRows.map((c) => [c.slug, c.id]));

  // 2b. Promotional Banners (PostgreSQL / Supabase Storage)
  const existingBanners = await db
    .select({ id: promoBanners.id, slug: promoBanners.slug, imagePath: promoBanners.imagePath })
    .from(promoBanners);
  const existingBannerBySlug = new Map(existingBanners.map((b) => [b.slug, b]));

  for (const banner of BANNER_SEEDS) {
    const existing = existingBannerBySlug.get(banner.slug);
    const needsSeedImage =
      !options.skipSeedImages &&
      (!existing || !existing.imagePath || existing.imagePath.startsWith('/assets/'));
    let resolvedImagePath: string | null = existing?.imagePath ?? null;

    if (needsSeedImage) {
      const dataUrl = await findAndReadSeedAssetDataUrl(
        DEFAULT_BANNERS_SEED_ASSETS_DIR,
        banner.slug,
        true
      );
      if (dataUrl) {
        resolvedImagePath = await resolveBannerImagePath(env, {
          slug: banner.slug,
          imagePath: dataUrl,
          skipUpload: env.NODE_ENV === 'test'
        });
      }
    }

    if (!existing) {
      await db
        .insert(promoBanners)
        .values({
          slug: banner.slug,
          imagePath: resolvedImagePath,
          alt: banner.alt,
          ctaLabel: banner.ctaLabel,
          ctaAriaLabel: banner.ctaAriaLabel,
          theme: banner.theme,
          actionType: banner.actionType,
          actionTarget: banner.actionTarget,
          isActive: true,
          sortOrder: banner.sortOrder
        })
        .onConflictDoNothing({ target: [promoBanners.merchantId, promoBanners.slug] });
    } else if (needsSeedImage && resolvedImagePath && resolvedImagePath !== existing.imagePath) {
      await db
        .update(promoBanners)
        .set({ imagePath: resolvedImagePath, updatedAt: new Date() })
        .where(eq(promoBanners.id, existing.id));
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
    },
    {
      code: 'warming',
      name: 'Warming',
      selectionType: 'single' as const,
      isRequired: true,
      onlyWhenIced: false,
      sortOrder: 7,
      values: [
        { code: 'warmed', label: 'Oven Warmed', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 1 },
        { code: 'toasted_crisp', label: 'Extra Toasted & Crisp', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 2 },
        { code: 'as_is', label: 'Room Temp / Chilled (Not Warmed)', priceDeltaCents: 0, onlyWhenIced: false, sortOrder: 3 }
      ]
    },
    {
      code: 'food_addons',
      name: 'Spreads & Condiments',
      selectionType: 'multi' as const,
      isRequired: false,
      onlyWhenIced: false,
      sortOrder: 8,
      values: [
        { code: 'cultured_butter', label: 'Cultured Sea Salt Butter', priceDeltaCents: 50, onlyWhenIced: false, sortOrder: 1 },
        { code: 'whipped_cream_cheese', label: 'Whipped Herb Cream Cheese', priceDeltaCents: 75, onlyWhenIced: false, sortOrder: 2 },
        { code: 'kampot_avocado_mash', label: 'Kampot Pepper Avocado Mash', priceDeltaCents: 125, onlyWhenIced: false, sortOrder: 3 },
        { code: 'wildflower_honey', label: 'Wildflower Honey Drizzle', priceDeltaCents: 50, onlyWhenIced: false, sortOrder: 4 },
        { code: 'kampot_chili_crisp', label: 'Kampot Chili Crisp & Sriracha', priceDeltaCents: 50, onlyWhenIced: false, sortOrder: 5 },
        { code: 'berry_compote', label: 'House Berry Compote', priceDeltaCents: 50, onlyWhenIced: false, sortOrder: 6 }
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
      .onConflictDoNothing({ target: [optionGroups.merchantId, optionGroups.code] });

    const [existingGroup] = await db
      .select({ id: optionGroups.id })
      .from(optionGroups)
      .where(eq(optionGroups.code, grp.code))
      .limit(1);

    if (!existingGroup) {
      throw new Error(`Failed to resolve option group ${grp.code}`);
    }
    groupIdByCode.set(grp.code, existingGroup.id);

    const optionValueRowsToInsert = grp.values.map((val) => {
      const seededAllergens =
        val.code === 'whole' ||
        val.code === 'skim' ||
        val.code === 'salted_cold_foam' ||
        val.code === 'cultured_butter' ||
        val.code === 'whipped_cream_cheese'
          ? (['dairy'] as const)
          : val.code === 'soy'
            ? (['soy'] as const)
            : val.code === 'almond'
              ? (['nuts'] as const)
              : [];
      const seededDietary =
        val.code === 'soy' || val.code === 'oat' || val.code === 'almond'
          ? (['vegan', 'dairy_free'] as const)
          : [];

      return {
        optionGroupId: existingGroup.id,
        code: val.code,
        label: val.label,
        priceDeltaCents: val.priceDeltaCents,
        onlyWhenIced: val.onlyWhenIced,
        sortOrder: val.sortOrder,
        maxQuantity: val.code === 'extra_shot' ? 4 : 1,
        allergensJson: [...seededAllergens],
        dietaryTagsJson: [...seededDietary]
      };
    });

    if (optionValueRowsToInsert.length > 0) {
      await db
        .insert(optionValues)
        .values(optionValueRowsToInsert)
        .onConflictDoNothing({ target: [optionValues.optionGroupId, optionValues.code] });
    }

    const allVals = await db
      .select({ id: optionValues.id, code: optionValues.code })
      .from(optionValues)
      .where(eq(optionValues.optionGroupId, existingGroup.id));

    for (const row of allVals) {
      valueIdByKey.set(`${grp.code}:${row.code}`, row.id);
    }
  }

  // 4. Prepared Coffee, Beverage & Food Catalog (160 items across 13 categories)
  const drinksToSeed =
    options.productSlugs && options.productSlugs.length > 0
      ? (() => {
          const allowed = new Set(options.productSlugs);
          return DRINK_SEEDS.filter((d) => allowed.has(d.slug));
        })()
      : DRINK_SEEDS;

  const existingProducts = await db
    .select({ id: products.id, slug: products.slug, imagePath: products.imagePath })
    .from(products);
  const existingProductBySlug = new Map(existingProducts.map((p) => [p.slug, p]));

  const productsToInsert: Array<typeof products.$inferInsert> = [];
  const legacyImageUpdates: Array<{ id: string; imagePath: string }> = [];

  for (const drink of drinksToSeed) {
    const categoryId = categoryIdBySlug.get(drink.categorySlug);
    if (!categoryId) {
      throw new Error(`Missing category ${drink.categorySlug}`);
    }

    const existing = existingProductBySlug.get(drink.slug);
    const needsSeedImage =
      !options.skipSeedImages &&
      (!existing || !existing.imagePath || existing.imagePath.startsWith('/assets/'));
    let resolvedImagePath: string | null = existing?.imagePath ?? null;

    if (needsSeedImage) {
      const dataUrl =
        (await findAndReadSeedAssetDataUrl(
          DEFAULT_DRINKS_SEED_ASSETS_DIR,
          drink.slug,
          true
        )) ??
        (await findAndReadSeedAssetDataUrl(
          DEFAULT_FOODS_SEED_ASSETS_DIR,
          drink.slug,
          true
        ));
      if (dataUrl) {
        resolvedImagePath = await resolveProductImagePath(env, {
          slug: drink.slug,
          imagePath: dataUrl,
          skipUpload: env.NODE_ENV === 'test'
        });
      } else if (resolvedImagePath?.startsWith('/assets/')) {
        resolvedImagePath = null;
      }
    }

    if (!existing) {
      productsToInsert.push({
        categoryId,
        slug: drink.slug,
        name: drink.name,
        description: drink.description,
        imagePath: resolvedImagePath,
        basePriceCents: drink.basePriceCents,
        currency: 'USD',
        temperatureMode: drink.temperatureMode,
        requiredEquipmentCodesJson: getRequiredEquipmentForDrink(drink),
        isAvailable: true,
        isArchived: false,
        sortOrder: drink.sortOrder
      });
    } else if (needsSeedImage && resolvedImagePath && resolvedImagePath !== existing.imagePath) {
      legacyImageUpdates.push({ id: existing.id, imagePath: resolvedImagePath });
    }
  }

  if (productsToInsert.length > 0) {
    await db
      .insert(products)
      .values(productsToInsert)
      .onConflictDoNothing({ target: [products.merchantId, products.slug] });
  }

  for (const upd of legacyImageUpdates) {
    await db
      .update(products)
      .set({ imagePath: upd.imagePath, updatedAt: new Date() })
      .where(eq(products.id, upd.id));
  }

  const allProductRows = await db
    .select({ id: products.id, slug: products.slug })
    .from(products);
  const productIdBySlug = new Map(allProductRows.map((p) => [p.slug, p.id]));

  const bindingsToInsert: Array<typeof productOptionGroups.$inferInsert> = [];
  for (const drink of drinksToSeed) {
    const productId = productIdBySlug.get(drink.slug);
    if (!productId) {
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

      bindingsToInsert.push({
        productId,
        optionGroupId,
        isRequired: g.isRequired,
        defaultOptionValueId,
        sortOrder: g.sortOrder
      });
    }
  }

  if (bindingsToInsert.length > 0) {
    await db
      .insert(productOptionGroups)
      .values(bindingsToInsert)
      .onConflictDoNothing({
        target: [productOptionGroups.productId, productOptionGroups.optionGroupId]
      });
  }

  // 5. Initial Admin & Barista Staff accounts (Better Auth auth_users + credential auth_accounts)
  const betterAuth = createBetterAuth(db, env, noopEmailSender);
  const hashForSeed = async (password: string): Promise<string> => {
    if (env.NODE_ENV === 'test') {
      const cached = testPasswordHashCache.get(password);
      if (cached) return cached;
      const computed = await hashBetterAuthPassword(betterAuth, password);
      testPasswordHashCache.set(password, computed);
      return computed;
    }
    return hashBetterAuthPassword(betterAuth, password);
  };
  const [adminHash, staffHash] = await Promise.all([
    hashForSeed(env.SEED_ADMIN_PASSWORD),
    hashForSeed(env.SEED_STAFF_PASSWORD)
  ]);

  const staffSeeds = [
    {
      email: env.SEED_ADMIN_EMAIL,
      name: 'Store Owner',
      role: 'admin' as const,
      passwordHash: adminHash
    },
    {
      email: env.SEED_STAFF_EMAIL,
      name: 'Lead Barista',
      role: 'staff' as const,
      passwordHash: staffHash
    }
  ];

  for (const seedUser of staffSeeds) {
    const now = new Date();
    const [existingUser] = await db
      .select({ id: authUsers.id })
      .from(authUsers)
      .where(eq(authUsers.email, seedUser.email))
      .limit(1);

    let userId: string;
    if (existingUser) {
      userId = existingUser.id;
      await db
        .update(authUsers)
        .set({
          name: seedUser.name,
          role: seedUser.role,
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
        name: seedUser.name,
        email: seedUser.email,
        emailVerified: true,
        role: seedUser.role,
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
        .set({
          accountId: userId,
          password: seedUser.passwordHash,
          updatedAt: now
        })
        .where(eq(authAccounts.id, existingAccount.id));
    } else {
      await db.insert(authAccounts).values({
        id: crypto.randomBytes(16).toString('hex'),
        accountId: userId,
        providerId: 'credential',
        userId,
        password: seedUser.passwordHash,
        createdAt: now,
        updatedAt: now
      });
    }
  }

  await runDomain1Backfill(db);
  await seedDomain5LoyaltyDefaults(db, KAMPOT_MERCHANT_ID);
  await seedDomain6Defaults(db, KAMPOT_MERCHANT_ID);
  await seedDeliveryDefaultsAndBranches(db);
  await seedCatalogRecipesAndInventoryItems(db, valueIdByKey, productIdBySlug);
  await seedProductBundles(db, productIdBySlug);
  if (env.NODE_ENV !== 'test') {
    await seedImagesFromDirectory(db, env, {
      ingredientsDir: DEFAULT_INGREDIENTS_SEED_ASSETS_DIR
    });
  }
  const shouldSeedLedger =
    options.seedRealisticInventory !== undefined
      ? options.seedRealisticInventory
      : env.NODE_ENV !== 'test';
  if (shouldSeedLedger) {
    await seedRealisticBranchInventoryLedger(db, {
      maxBranches: options.maxInventoryBranches,
      itemCodes: options.inventoryItemCodes
    });
  }
  if (env.NODE_ENV !== 'test') {
    await seedDemoData(db, env);
  }
}

async function seedDeliveryDefaultsAndBranches(db: AppDb): Promise<void> {
  const defaultHours = { open: '06:00', close: '23:00', enabled: true };
  await db
    .insert(merchantDeliveryDefaults)
    .values({
      merchantId: KAMPOT_MERCHANT_ID,
      deliveryEnabledDefault: true,
      defaultHoursJson: defaultHours
    })
    .onConflictDoUpdate({
      target: merchantDeliveryDefaults.merchantId,
      set: {
        deliveryEnabledDefault: true,
        defaultHoursJson: defaultHours,
        updatedAt: new Date()
      }
    });

  const branches = await db
    .select({ id: pickupLocations.id })
    .from(pickupLocations)
    .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));

  if (branches.length === 0) return;

  const existingZones = await db
    .select({ branchId: branchDeliveryZones.branchId })
    .from(branchDeliveryZones)
    .where(eq(branchDeliveryZones.merchantId, KAMPOT_MERCHANT_ID));
  const branchesWithZones = new Set(existingZones.map((z) => z.branchId));

  const now = new Date();
  await db
    .insert(branchDeliveryConfigs)
    .values(
      branches.map((branch) => ({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: branch.id,
        deliveryEnabled: true,
        hoursOverrideJson: null,
        readinessHandoffCheckedAt: now,
        readinessHandoffCheckedByUserId: 'seed-admin'
      }))
    )
    .onConflictDoUpdate({
      target: branchDeliveryConfigs.branchId,
      set: {
        deliveryEnabled: true,
        readinessHandoffCheckedAt: now,
        updatedAt: now
      }
    });

  const zonesToInsert = branches
    .filter((branch) => !branchesWithZones.has(branch.id))
    .map((branch) => ({
      merchantId: KAMPOT_MERCHANT_ID,
      branchId: branch.id,
      name: 'Central 5km',
      zoneType: 'radius_km' as const,
      radiusKm: 5,
      priority: 1,
      isActive: true
    }));

  if (zonesToInsert.length > 0) {
    await db.insert(branchDeliveryZones).values(zonesToInsert);
  }
}

async function seedProductBundles(
  db: AppDb,
  productIdBySlug: Map<string, string>
): Promise<void> {

  const bundleSeeds: Array<{
    slug: string;
    name: string;
    description: string;
    bundlePriceCents: number;
    sortOrder: number;
    slots: Array<{
      slotCode: string;
      slotName: string;
      items: Array<{ slug: string; isDefault?: boolean; surchargeCents?: number }>;
    }>;
  }> = [
    {
      slug: 'kampot-morning-pairing',
      name: 'Kampot Morning Pairing',
      description: 'Choose any morning espresso or signature latte plus a fresh-baked pastry.',
      bundlePriceCents: 590,
      sortOrder: 1,
      slots: [
        {
          slotCode: 'drink',
          slotName: 'Choose Drink',
          items: [
            { slug: 'flat-white', isDefault: true, surchargeCents: 0 },
            { slug: 'caffe-latte', surchargeCents: 0 },
            { slug: 'kampot-palm-sugar-latte', surchargeCents: 50 }
          ]
        },
        {
          slotCode: 'pastry',
          slotName: 'Choose Pastry',
          items: [
            { slug: 'french-cultured-butter-croissant', isDefault: true, surchargeCents: 0 },
            { slug: 'dark-cacao-baton-pain-au-chocolat', surchargeCents: 35 },
            { slug: 'toasted-almond-frangipane-croissant', surchargeCents: 50 }
          ]
        }
      ]
    },
    {
      slug: 'iced-duo-for-two',
      name: 'Iced Signature Duo',
      description: 'Two chilled craft drinks for coffee runs with a friend or coworker.',
      bundlePriceCents: 750,
      sortOrder: 2,
      slots: [
        {
          slotCode: 'first_drink',
          slotName: 'First Drink',
          items: [
            { slug: 'iced-brown-sugar-espresso', isDefault: true, surchargeCents: 0 },
            { slug: 'shaken-hazelnut-oat-espresso', surchargeCents: 25 },
            { slug: 'americano', surchargeCents: 0 }
          ]
        },
        {
          slotCode: 'second_drink',
          slotName: 'Second Drink',
          items: [
            { slug: 'spanish-latte', isDefault: true, surchargeCents: 0 },
            { slug: 'uji-ceremonial-matcha-latte', surchargeCents: 50 },
            { slug: 'pandan-coconut-latte', surchargeCents: 25 }
          ]
        }
      ]
    },
    {
      slug: 'afternoon-matcha-treat',
      name: 'Matcha & Bakehouse Break',
      description: 'Ceremonial matcha paired with an artisan pastry for a balanced afternoon pick-me-up.',
      bundlePriceCents: 680,
      sortOrder: 3,
      slots: [
        {
          slotCode: 'matcha',
          slotName: 'Choose Matcha or Tea',
          items: [
            { slug: 'uji-ceremonial-matcha-latte', isDefault: true, surchargeCents: 0 },
            { slug: 'iced-strawberry-foam-matcha', surchargeCents: 40 },
            { slug: 'pandan-creme-matcha-latte', surchargeCents: 40 }
          ]
        },
        {
          slotCode: 'treat',
          slotName: 'Choose Treat',
          items: [
            { slug: 'whipped-ricotta-vanilla-danish', isDefault: true, surchargeCents: 0 },
            { slug: 'roasted-banana-walnut-pecan-loaf', surchargeCents: 0 }
          ]
        }
      ]
    },
    {
      slug: 'workday-bistro-box',
      name: 'Workday Brunch & Brew',
      description: 'Hearty hot breakfast paired with a classic espresso to power through your morning.',
      bundlePriceCents: 790,
      sortOrder: 4,
      slots: [
        {
          slotCode: 'coffee',
          slotName: 'Choose Coffee',
          items: [
            { slug: 'americano', isDefault: true, surchargeCents: 0 },
            { slug: 'cappuccino', surchargeCents: 0 },
            { slug: 'iced-brown-sugar-espresso', surchargeCents: 50 }
          ]
        },
        {
          slotCode: 'bistro',
          slotName: 'Choose Hot Breakfast',
          items: [
            { slug: 'smoked-bacon-gouda-ciabatta', isDefault: true, surchargeCents: 0 },
            { slug: 'sausage-cheddar-brioche-melt', surchargeCents: 0 },
            { slug: 'truffle-mushroom-gruyere-egg-bites', surchargeCents: 40 }
          ]
        }
      ]
    }
  ];

  for (const b of bundleSeeds) {
    const [existing] = await db
      .select({ id: productBundles.id })
      .from(productBundles)
      .where(and(eq(productBundles.merchantId, KAMPOT_MERCHANT_ID), eq(productBundles.slug, b.slug)))
      .limit(1);
    if (existing) continue;

    const resolvedSlots = b.slots
      .map((s, sIdx) => ({
        slotCode: s.slotCode,
        slotName: s.slotName,
        sortOrder: sIdx,
        items: s.items
          .map((item, iIdx) => {
            const productId = productIdBySlug.get(item.slug);
            return productId
              ? {
                  productId,
                  isDefault: Boolean(item.isDefault),
                  surchargeCents: item.surchargeCents ?? 0,
                  sortOrder: iIdx
                }
              : null;
          })
          .filter((item): item is NonNullable<typeof item> => Boolean(item))
      }))
      .filter((s) => s.items.length > 0);

    if (resolvedSlots.length !== b.slots.length) continue;

    const [createdBundle] = await db
      .insert(productBundles)
      .values({
        merchantId: KAMPOT_MERCHANT_ID,
        slug: b.slug,
        name: b.name,
        description: b.description,
        imagePath: null,
        bundleType: 'configurable',
        bundlePriceCents: b.bundlePriceCents,
        isActive: true,
        sortOrder: b.sortOrder
      })
      .returning({ id: productBundles.id });

    if (!createdBundle) continue;

    for (const slot of resolvedSlots) {
      const [createdSlot] = await db
        .insert(productBundleSlots)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          bundleId: createdBundle.id,
          slotCode: slot.slotCode,
          slotName: slot.slotName,
          minSelect: 1,
          maxSelect: 1,
          sortOrder: slot.sortOrder
        })
        .returning({ id: productBundleSlots.id });

      if (!createdSlot) continue;

      await db.insert(productBundleSlotItems).values(
        slot.items.map((item) => ({
          merchantId: KAMPOT_MERCHANT_ID,
          slotId: createdSlot.id,
          productId: item.productId,
          isDefault: item.isDefault,
          surchargeCents: item.surchargeCents,
          allowModifiers: true,
          sortOrder: item.sortOrder
        }))
      );
    }
  }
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
