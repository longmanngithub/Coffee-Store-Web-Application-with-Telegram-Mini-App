import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { InventoryItemType, RecipeRuleType, RecipeUnit } from '@coffee/shared';
import type { AppDb } from './client.js';
import { DRINK_SEEDS, type DrinkSeed } from './drinksCatalog.js';
import { KAMPOT_MERCHANT_ID } from './merchantsSchema.js';
import {
  branchEquipmentStatus,
  branchIngredientStocks
} from './catalogRecipesSchema.js';
import {
  inventoryItems,
  inventoryLots,
  inventoryMovements,
  inventorySupplierPriceHistory,
  inventorySuppliers,
  merchantInventoryPolicies
} from './inventoryProcurementSchema.js';
import {
  pickupLocations,
  productRecipeItems,
  products
} from './schema.js';
import {
  ensureBranchStockroomLocation,
  ensureCentralWarehouseLocation,
  recomputeItemWeightedAverageCost,
  recordLotMovement,
  syncBranchIngredientStockProjection
} from '../modules/inventory/ledger.js';

export interface InventoryItemSeed {
  itemCode: string;
  name: string;
  nameKh: string;
  itemType: InventoryItemType;
  baseUnit: RecipeUnit;
  reorderPoint: number;
  parLevel: number;
  defaultUnitCostMicroCents: number;
  /** Default opening stock at a flagship/standard branch (in baseUnit). */
  branchOpeningQty: number;
  /** Optional split into an earlier-expiring FEFO lot (percent of branchOpeningQty). */
  daysUntilExpiry: number | null;
  warehouseOpeningQty: number;
}

export const INVENTORY_ITEM_SEEDS: InventoryItemSeed[] = [
  // Coffee & Tea
  {
    itemCode: 'espresso_beans',
    name: 'Kampot Espresso Beans',
    nameKh: 'គ្រាប់កាហ្វេកំពត',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 600,
    parLevel: 2500,
    defaultUnitCostMicroCents: 320_000,
    branchOpeningQty: 1800,
    daysUntilExpiry: 45,
    warehouseOpeningQty: 12000
  },
  {
    itemCode: 'cold_brew_concentrate',
    name: '18h Cold Brew Concentrate',
    nameKh: 'កាហ្វេត្រជាក់ប្រមូលផ្តុំ',
    itemType: 'prepared_item',
    baseUnit: 'ml',
    reorderPoint: 1200,
    parLevel: 4800,
    defaultUnitCostMicroCents: 35_000,
    branchOpeningQty: 3600,
    daysUntilExpiry: 5,
    warehouseOpeningQty: 10000
  },
  {
    itemCode: 'matcha_powder',
    name: 'Uji Ceremonial Matcha Powder',
    nameKh: 'ម្សៅតែបៃតងម៉ាតឆា',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 80,
    parLevel: 400,
    defaultUnitCostMicroCents: 1_200_000,
    branchOpeningQty: 260,
    daysUntilExpiry: 90,
    warehouseOpeningQty: 1500
  },
  {
    itemCode: 'spiced_chai_concentrate',
    name: 'Masala Chai Concentrate',
    nameKh: 'តែគ្រឿងទេសឆាយ',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 900,
    parLevel: 3000,
    defaultUnitCostMicroCents: 28_000,
    branchOpeningQty: 2100,
    daysUntilExpiry: 21,
    warehouseOpeningQty: 8000
  },
  {
    itemCode: 'artisan_tea_base',
    name: 'Jasmine & Bergamot Loose Tea',
    nameKh: 'ស្លឹកតែផ្កាម្លិះ',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 120,
    parLevel: 500,
    defaultUnitCostMicroCents: 450_000,
    branchOpeningQty: 320,
    daysUntilExpiry: 120,
    warehouseOpeningQty: 2000
  },

  // Milks & Dairy
  {
    itemCode: 'whole_milk',
    name: 'Fresh Whole Milk',
    nameKh: 'ទឹកដោះគោស្រស់',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 2000,
    parLevel: 8000,
    defaultUnitCostMicroCents: 22_000,
    branchOpeningQty: 5400,
    daysUntilExpiry: 7,
    warehouseOpeningQty: 24000
  },
  {
    itemCode: 'skim_milk',
    name: 'Fresh Skim Milk',
    nameKh: 'ទឹកដោះគោគ្មានខ្លាញ់',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 1200,
    parLevel: 4800,
    defaultUnitCostMicroCents: 22_000,
    branchOpeningQty: 2400,
    daysUntilExpiry: 7,
    warehouseOpeningQty: 12000
  },
  {
    itemCode: 'soy_milk',
    name: 'Barista Soy Milk',
    nameKh: 'ទឹកដោះគោសណ្តែកសៀង',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 1200,
    parLevel: 4800,
    defaultUnitCostMicroCents: 32_000,
    branchOpeningQty: 2600,
    daysUntilExpiry: 30,
    warehouseOpeningQty: 12000
  },
  {
    itemCode: 'oat_milk',
    name: 'Barista Oat Milk',
    nameKh: 'ទឹកដោះគោអូត',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 1500,
    parLevel: 6000,
    defaultUnitCostMicroCents: 38_000,
    branchOpeningQty: 4000,
    daysUntilExpiry: 30,
    warehouseOpeningQty: 18000
  },
  {
    itemCode: 'almond_milk',
    name: 'Barista Almond Milk',
    nameKh: 'ទឹកដោះគោអាល់ម៉ុន',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 1000,
    parLevel: 4000,
    defaultUnitCostMicroCents: 40_000,
    branchOpeningQty: 2400,
    daysUntilExpiry: 30,
    warehouseOpeningQty: 10000
  },
  {
    itemCode: 'condensed_milk',
    name: 'Sweetened Condensed Milk',
    nameKh: 'ទឹកដោះគោខាប់',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 500,
    parLevel: 2000,
    defaultUnitCostMicroCents: 30_000,
    branchOpeningQty: 1400,
    daysUntilExpiry: 60,
    warehouseOpeningQty: 6000
  },
  {
    itemCode: 'sweet_cream_foam',
    name: 'Vanilla Cold Foam Base',
    nameKh: 'ហ្វូមទឹកដោះគោវ៉ានីឡា',
    itemType: 'prepared_item',
    baseUnit: 'ml',
    reorderPoint: 600,
    parLevel: 2400,
    defaultUnitCostMicroCents: 32_000,
    branchOpeningQty: 1600,
    daysUntilExpiry: 4,
    warehouseOpeningQty: 4000
  },

  // Syrups, Cacao, Purees & Ice
  {
    itemCode: 'dark_cacao_sauce',
    name: 'Single-Origin Dark Cacao Sauce',
    nameKh: 'ទឹកសូកូឡាខ្មៅ',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 500,
    parLevel: 2000,
    defaultUnitCostMicroCents: 45_000,
    branchOpeningQty: 1400,
    daysUntilExpiry: 45,
    warehouseOpeningQty: 6000
  },
  {
    itemCode: 'white_cacao_sauce',
    name: 'Ivory Cocoa Butter Sauce',
    nameKh: 'ទឹកសូកូឡាស',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 400,
    parLevel: 1600,
    defaultUnitCostMicroCents: 48_000,
    branchOpeningQty: 1200,
    daysUntilExpiry: 45,
    warehouseOpeningQty: 5000
  },
  {
    itemCode: 'vanilla_syrup',
    name: 'Madagascar Vanilla Syrup',
    nameKh: 'សេរ៉ូមវ៉ានីឡា',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 400,
    parLevel: 1500,
    defaultUnitCostMicroCents: 25_000,
    branchOpeningQty: 1200,
    daysUntilExpiry: 90,
    warehouseOpeningQty: 6000
  },
  {
    itemCode: 'caramel_syrup',
    name: 'Salted Amber Caramel Syrup',
    nameKh: 'សេរ៉ូមការ៉ាមែល',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 400,
    parLevel: 1500,
    defaultUnitCostMicroCents: 26_000,
    branchOpeningQty: 1200,
    daysUntilExpiry: 90,
    warehouseOpeningQty: 6000
  },
  {
    itemCode: 'hazelnut_praline_syrup',
    name: 'Roasted Hazelnut Praline Syrup',
    nameKh: 'សេរ៉ូមហាហ្សែលណាត់',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 300,
    parLevel: 1200,
    defaultUnitCostMicroCents: 29_000,
    branchOpeningQty: 900,
    daysUntilExpiry: 90,
    warehouseOpeningQty: 4500
  },
  {
    itemCode: 'palm_sugar_syrup',
    name: 'Kampot Palm Sugar Syrup',
    nameKh: 'ទឹកស្ករត្នោតកំពត',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 400,
    parLevel: 1500,
    defaultUnitCostMicroCents: 24_000,
    branchOpeningQty: 1100,
    daysUntilExpiry: 60,
    warehouseOpeningQty: 5000
  },
  {
    itemCode: 'pistachio_cream_base',
    name: 'Roasted Pistachio Cream Base',
    nameKh: 'គ្រីមភីស្តាស្យូ',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 300,
    parLevel: 1200,
    defaultUnitCostMicroCents: 95_000,
    branchOpeningQty: 800,
    daysUntilExpiry: 30,
    warehouseOpeningQty: 3000
  },
  {
    itemCode: 'pandan_coconut_syrup',
    name: 'Pandan & Coconut Silk Syrup',
    nameKh: 'សេរ៉ូមស្លឹកតយនិងដូង',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 350,
    parLevel: 1400,
    defaultUnitCostMicroCents: 27_000,
    branchOpeningQty: 950,
    daysUntilExpiry: 30,
    warehouseOpeningQty: 4000
  },
  {
    itemCode: 'botanical_floral_syrup',
    name: 'Cardamom & Lavender Botanical Syrup',
    nameKh: 'សេរ៉ូមផ្កានិងគ្រឿងទេស',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 300,
    parLevel: 1200,
    defaultUnitCostMicroCents: 28_000,
    branchOpeningQty: 900,
    daysUntilExpiry: 60,
    warehouseOpeningQty: 3500
  },
  {
    itemCode: 'wildflower_honey',
    name: 'Cambodian Wildflower Honey',
    nameKh: 'ទឹកឃ្មុំព្រៃកម្ពុជា',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 300,
    parLevel: 1200,
    defaultUnitCostMicroCents: 35_000,
    branchOpeningQty: 900,
    daysUntilExpiry: 180,
    warehouseOpeningQty: 4000
  },
  {
    itemCode: 'berry_acai_puree',
    name: 'Wild Berry & Acai Puree',
    nameKh: 'ផ្លែបឺរីកិន',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 600,
    parLevel: 2400,
    defaultUnitCostMicroCents: 34_000,
    branchOpeningQty: 1600,
    daysUntilExpiry: 14,
    warehouseOpeningQty: 6000
  },
  {
    itemCode: 'mango_tropical_puree',
    name: 'Kampot Mango & Passionfruit Puree',
    nameKh: 'ផ្លែស្វាយនិងផាសិនកិន',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 600,
    parLevel: 2400,
    defaultUnitCostMicroCents: 29_000,
    branchOpeningQty: 1600,
    daysUntilExpiry: 14,
    warehouseOpeningQty: 6000
  },
  {
    itemCode: 'citrus_yuzu_puree',
    name: 'Pressed Yuzu & Kumquat Nectar',
    nameKh: 'ទឹកក្រូចយូហ្សុ',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 500,
    parLevel: 2000,
    defaultUnitCostMicroCents: 36_000,
    branchOpeningQty: 1400,
    daysUntilExpiry: 21,
    warehouseOpeningQty: 5000
  },
  {
    itemCode: 'sparkling_tonic_water',
    name: 'Chilled Mineral Tonic Water',
    nameKh: 'ទឹកសូដាតូនីក',
    itemType: 'ingredient',
    baseUnit: 'ml',
    reorderPoint: 800,
    parLevel: 3000,
    defaultUnitCostMicroCents: 12_000,
    branchOpeningQty: 2400,
    daysUntilExpiry: 90,
    warehouseOpeningQty: 12000
  },
  {
    itemCode: 'filtered_ice_cubes',
    name: 'Filtered Crystal Ice',
    nameKh: 'ទឹកកកបរិសុទ្ធ',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 4000,
    parLevel: 20000,
    defaultUnitCostMicroCents: 2_000,
    branchOpeningQty: 16000,
    daysUntilExpiry: null,
    warehouseOpeningQty: 40000
  },

  // Bakery, Kitchen & Food
  {
    itemCode: 'laminated_pastry_dough',
    name: 'Cultured Butter Pastry Dough',
    nameKh: 'ម្សៅនំខ្រូសង់ប៊័រ',
    itemType: 'ingredient',
    baseUnit: 'pc',
    reorderPoint: 15,
    parLevel: 60,
    defaultUnitCostMicroCents: 950_000,
    branchOpeningQty: 42,
    daysUntilExpiry: 3,
    warehouseOpeningQty: 200
  },
  {
    itemCode: 'artisan_bread_carrier',
    name: 'Sourdough, Ciabatta & Brioche Bread',
    nameKh: 'នំប៉័ងស៊ូដូនិងប្រ៊ីយ៉ូស',
    itemType: 'ingredient',
    baseUnit: 'pc',
    reorderPoint: 20,
    parLevel: 80,
    defaultUnitCostMicroCents: 750_000,
    branchOpeningQty: 55,
    daysUntilExpiry: 4,
    warehouseOpeningQty: 250
  },
  {
    itemCode: 'cage_free_egg_portion',
    name: 'Cage-Free Egg Portion',
    nameKh: 'ស៊ុតមាន់ស្រែ',
    itemType: 'ingredient',
    baseUnit: 'pc',
    reorderPoint: 15,
    parLevel: 60,
    defaultUnitCostMicroCents: 350_000,
    branchOpeningQty: 40,
    daysUntilExpiry: 10,
    warehouseOpeningQty: 180
  },
  {
    itemCode: 'aged_cheese_portion',
    name: 'Aged Gouda, Cheddar & Gruyere Blend',
    nameKh: 'ឈីសចំណិត',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 400,
    parLevel: 1600,
    defaultUnitCostMicroCents: 90_000,
    branchOpeningQty: 1100,
    daysUntilExpiry: 14,
    warehouseOpeningQty: 4500
  },
  {
    itemCode: 'savory_protein_portion',
    name: 'Smoked Bacon, Ham, Chicken & Steak',
    nameKh: 'សាច់បន្ទះនិងប្រូតេអ៊ីន',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 500,
    parLevel: 2000,
    defaultUnitCostMicroCents: 110_000,
    branchOpeningQty: 1350,
    daysUntilExpiry: 5,
    warehouseOpeningQty: 6000
  },
  {
    itemCode: 'fresh_avocado_produce',
    name: 'Fresh Avocado & Baby Spinach Produce',
    nameKh: 'ផ្លែប័រនិងបន្លែស្រស់',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 400,
    parLevel: 1600,
    defaultUnitCostMicroCents: 65_000,
    branchOpeningQty: 1100,
    daysUntilExpiry: 3,
    warehouseOpeningQty: 4000
  },
  {
    itemCode: 'cultured_butter',
    name: 'Cultured Sea Salt Butter',
    nameKh: 'ប៊័រអំបិលសមុទ្រ',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 200,
    parLevel: 900,
    defaultUnitCostMicroCents: 75_000,
    branchOpeningQty: 600,
    daysUntilExpiry: 30,
    warehouseOpeningQty: 2500
  },
  {
    itemCode: 'cream_cheese_spread',
    name: 'Whipped Herb Cream Cheese',
    nameKh: 'គ្រីមឈីស',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 250,
    parLevel: 1000,
    defaultUnitCostMicroCents: 70_000,
    branchOpeningQty: 600,
    daysUntilExpiry: 12,
    warehouseOpeningQty: 2400
  },
  {
    itemCode: 'berry_compote',
    name: 'House Berry Compote',
    nameKh: 'ដំណាប់បឺរី',
    itemType: 'prepared_item',
    baseUnit: 'ml',
    reorderPoint: 300,
    parLevel: 1200,
    defaultUnitCostMicroCents: 40_000,
    branchOpeningQty: 800,
    daysUntilExpiry: 7,
    warehouseOpeningQty: 3000
  },
  {
    itemCode: 'chili_crisp_condiment',
    name: 'Kampot Pepper Chili Crisp',
    nameKh: 'ម្ទេសឆាម្រេចកំពត',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 150,
    parLevel: 600,
    defaultUnitCostMicroCents: 60_000,
    branchOpeningQty: 450,
    daysUntilExpiry: 60,
    warehouseOpeningQty: 1800
  },
  {
    itemCode: 'artisan_dessert_base',
    name: 'Pastry Tart, Brownie & Truffle Portion',
    nameKh: 'នំផ្អែមនិងបង្អែម',
    itemType: 'ingredient',
    baseUnit: 'pc',
    reorderPoint: 15,
    parLevel: 60,
    defaultUnitCostMicroCents: 900_000,
    branchOpeningQty: 40,
    daysUntilExpiry: 4,
    warehouseOpeningQty: 160
  },
  {
    itemCode: 'rolled_oats_grain_base',
    name: 'Steel-Cut & Rolled Oats Base',
    nameKh: 'អូតមីល',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 600,
    parLevel: 2400,
    defaultUnitCostMicroCents: 18_000,
    branchOpeningQty: 1800,
    daysUntilExpiry: 90,
    warehouseOpeningQty: 8000
  },
  {
    itemCode: 'greek_yogurt_base',
    name: 'Strained Greek Yogurt & Chia Base',
    nameKh: 'ទឹកដោះគោជូរក្រិក',
    itemType: 'ingredient',
    baseUnit: 'g',
    reorderPoint: 800,
    parLevel: 3200,
    defaultUnitCostMicroCents: 35_000,
    branchOpeningQty: 2200,
    daysUntilExpiry: 6,
    warehouseOpeningQty: 7000
  },

  // Authoritative Domain 3/4 Packaging Items
  {
    itemCode: 'hot_cup_sleeve',
    name: 'Hot Cup, Sip Lid & Kraft Sleeve',
    nameKh: 'កែវក្តៅនិងគម្រប',
    itemType: 'packaging',
    baseUnit: 'pc',
    reorderPoint: 60,
    parLevel: 300,
    defaultUnitCostMicroCents: 120_000,
    branchOpeningQty: 220,
    daysUntilExpiry: null,
    warehouseOpeningQty: 2000
  },
  {
    itemCode: 'cold_cup_lid',
    name: 'Recyclable Cold Cup & Lid',
    nameKh: 'កែវត្រជាក់និងគម្រប',
    itemType: 'packaging',
    baseUnit: 'pc',
    reorderPoint: 60,
    parLevel: 300,
    defaultUnitCostMicroCents: 130_000,
    branchOpeningQty: 220,
    daysUntilExpiry: null,
    warehouseOpeningQty: 2000
  },
  {
    itemCode: 'cup_carrier',
    name: 'Molded Fiber 2-Cup Carrier',
    nameKh: 'ប្រអប់ដាក់កែវ',
    itemType: 'packaging',
    baseUnit: 'pc',
    reorderPoint: 30,
    parLevel: 150,
    defaultUnitCostMicroCents: 150_000,
    branchOpeningQty: 120,
    daysUntilExpiry: null,
    warehouseOpeningQty: 1000
  },
  {
    itemCode: 'pastry_bistro_bag',
    name: 'Artisan Kraft Bag & Napkin Set',
    nameKh: 'ថង់ក្រដាសនំ',
    itemType: 'packaging',
    baseUnit: 'pc',
    reorderPoint: 50,
    parLevel: 250,
    defaultUnitCostMicroCents: 100_000,
    branchOpeningQty: 180,
    daysUntilExpiry: null,
    warehouseOpeningQty: 1500
  }
];

const SEED_META_BY_CODE = new Map(INVENTORY_ITEM_SEEDS.map((i) => [i.itemCode, i]));

interface BlueprintRecipeLine {
  optionValueId?: string | null;
  ingredientCode: string;
  quantityPerUnit: number;
  ruleType?: RecipeRuleType;
  ingredientSlot?: string | null;
  scaleFactor?: number | null;
}

function addLine(
  lines: BlueprintRecipeLine[],
  ingredientCode: string,
  quantityPerUnit: number,
  optionValueId: string | null = null,
  rule?: { ruleType?: RecipeRuleType; ingredientSlot?: string | null; scaleFactor?: number | null }
) {
  const ruleType = rule?.ruleType ?? 'add';
  const existing = lines.find(
    (l) =>
      l.ingredientCode === ingredientCode &&
      (l.optionValueId ?? null) === optionValueId &&
      (l.ruleType ?? 'add') === ruleType
  );
  if (existing && ruleType === 'add') {
    existing.quantityPerUnit = Math.round((existing.quantityPerUnit + quantityPerUnit) * 10000) / 10000;
  } else if (!existing) {
    lines.push({
      optionValueId,
      ingredientCode,
      quantityPerUnit,
      ...(rule?.ruleType ? { ruleType: rule.ruleType } : {}),
      ...(rule?.ingredientSlot !== undefined ? { ingredientSlot: rule.ingredientSlot } : {}),
      ...(rule?.scaleFactor !== undefined ? { scaleFactor: rule.scaleFactor } : {})
    });
  }
}

export function buildRealisticRecipeBlueprint(
  drink: DrinkSeed,
  optionValueIdByKey: Map<string, string>
): { lines: BlueprintRecipeLine[]; requiredEquipmentCodes: string[] } {
  const lines: BlueprintRecipeLine[] = [];
  const equipment: string[] = [];
  const s = `${drink.slug} ${drink.name}`.toLowerCase();
  const milkDefault = drink.groups.find((g) => g.groupCode === 'milk')?.defaultValueCode ?? 'no_milk';

  const addMilkChoice = (mlQty: number) => {
    if (milkDefault === 'no_milk') return;
    if (milkDefault === 'oat') addLine(lines, 'oat_milk', mlQty, null, { ingredientSlot: 'milk' });
    else if (milkDefault === 'almond') addLine(lines, 'almond_milk', mlQty, null, { ingredientSlot: 'milk' });
    else if (milkDefault === 'soy') addLine(lines, 'soy_milk', mlQty, null, { ingredientSlot: 'milk' });
    else if (milkDefault === 'skim') addLine(lines, 'skim_milk', mlQty, null, { ingredientSlot: 'milk' });
    else addLine(lines, 'whole_milk', mlQty, null, { ingredientSlot: 'milk' });
  };

  switch (drink.categorySlug) {
    case 'espresso-classics': {
      addLine(lines, 'espresso_beans', s.includes('lungo') ? 22 : 18);
      if (milkDefault !== 'no_milk') {
        addMilkChoice(s.includes('macchiato') ? 35 : s.includes('cortado') ? 75 : 150);
      }
      if (s.includes('honey')) addLine(lines, 'wildflower_honey', 15, null, { ingredientSlot: 'sweetener' });
      if (s.includes('cardamom')) addLine(lines, 'botanical_floral_syrup', 10, null, { ingredientSlot: 'sweetener' });
      if (s.includes('con-panna') || s.includes('crema')) addLine(lines, 'sweet_cream_foam', 35);
      if (drink.temperatureMode === 'iced_only') {
        addLine(lines, 'filtered_ice_cubes', 110, null, { ingredientSlot: 'ice' });
      }
      equipment.push('espresso_machine', 'grinder_main');
      break;
    }

    case 'milk-signature': {
      addLine(lines, 'espresso_beans', 18);
      addMilkChoice(drink.slug === 'flat-white' ? 160 : 180);
      if (s.includes('spanish')) addLine(lines, 'condensed_milk', 30);
      if (s.includes('caramel') || s.includes('toffee') || s.includes('butterscotch') || s.includes('maple')) {
        addLine(lines, 'caramel_syrup', 20);
      }
      if (s.includes('vanilla') || s.includes('cinnamon') || s.includes('spice')) {
        addLine(lines, 'vanilla_syrup', 20);
      }
      if (s.includes('hazelnut')) addLine(lines, 'hazelnut_praline_syrup', 20);
      if (s.includes('palm')) addLine(lines, 'palm_sugar_syrup', 25);
      if (s.includes('pistachio')) addLine(lines, 'pistachio_cream_base', 20);
      if (s.includes('pandan')) addLine(lines, 'pandan_coconut_syrup', 25);
      if (s.includes('lavender') || s.includes('cardamom') || s.includes('rose')) {
        addLine(lines, 'botanical_floral_syrup', 20);
      }
      if (s.includes('honey')) addLine(lines, 'wildflower_honey', 15);
      equipment.push('espresso_machine', 'grinder_main');
      break;
    }

    case 'shaken-iced-espresso': {
      addLine(lines, 'espresso_beans', 18);
      addLine(lines, 'filtered_ice_cubes', 160);
      addMilkChoice(140);
      if (s.includes('tonic') || s.includes('fizz') || s.includes('sparkling')) {
        addLine(lines, 'sparkling_tonic_water', 140);
      }
      if (s.includes('yuzu') || s.includes('pomelo') || s.includes('orange') || s.includes('citrus')) {
        addLine(lines, 'citrus_yuzu_puree', 30);
      }
      if (s.includes('blackberry')) addLine(lines, 'berry_acai_puree', 30);
      if (s.includes('hazelnut')) addLine(lines, 'hazelnut_praline_syrup', 20);
      if (s.includes('vanilla') || s.includes('brown-sugar') || s.includes('cinnamon') || s.includes('maple') || s.includes('pecan')) {
        addLine(lines, 'palm_sugar_syrup', 20);
      }
      if (s.includes('pistachio')) addLine(lines, 'pistachio_cream_base', 20);
      if (s.includes('cardamom')) addLine(lines, 'botanical_floral_syrup', 15);
      if (s.includes('honey')) addLine(lines, 'wildflower_honey', 15);
      equipment.push('espresso_machine', 'grinder_main', 'ice_maker');
      break;
    }

    case 'cold-craft': {
      addLine(lines, 'cold_brew_concentrate', 120);
      addLine(lines, 'filtered_ice_cubes', 150);
      if (milkDefault !== 'no_milk') addMilkChoice(90);
      if (s.includes('foam') || s.includes('cloud') || s.includes('cream') || s.includes('velvet') || s.includes('draft')) {
        addLine(lines, 'sweet_cream_foam', 45);
      }
      if (s.includes('espresso')) {
        addLine(lines, 'espresso_beans', 18);
        equipment.push('espresso_machine');
      }
      if (s.includes('cocoa') || s.includes('irish')) addLine(lines, 'dark_cacao_sauce', 20);
      if (s.includes('pandan') || s.includes('coconut')) addLine(lines, 'pandan_coconut_syrup', 20);
      if (s.includes('pistachio')) addLine(lines, 'pistachio_cream_base', 15);
      if (s.includes('caramel')) addLine(lines, 'caramel_syrup', 15);
      if (s.includes('vanilla')) addLine(lines, 'vanilla_syrup', 15);
      if (s.includes('honey')) addLine(lines, 'wildflower_honey', 15);
      if (s.includes('lavender')) addLine(lines, 'botanical_floral_syrup', 15);
      equipment.push('cold_brew_tower', 'ice_maker');
      break;
    }

    case 'mocha-cacao': {
      if (drink.slug !== 'single-origin-hot-cacao') {
        addLine(lines, 'espresso_beans', 18);
        equipment.push('espresso_machine', 'grinder_main');
      }
      addMilkChoice(180);
      if (s.includes('ivory') || s.includes('white-cocoa')) {
        addLine(lines, 'white_cacao_sauce', 35);
      } else if (s.includes('marbled') || s.includes('tuxedo')) {
        addLine(lines, 'dark_cacao_sauce', 20);
        addLine(lines, 'white_cacao_sauce', 20);
      } else {
        addLine(lines, 'dark_cacao_sauce', 35);
      }
      if (s.includes('caramel')) addLine(lines, 'caramel_syrup', 15);
      if (s.includes('hazelnut')) addLine(lines, 'hazelnut_praline_syrup', 20);
      if (s.includes('raspberry')) addLine(lines, 'berry_acai_puree', 25);
      if (s.includes('chili')) addLine(lines, 'chili_crisp_condiment', 4);
      break;
    }

    case 'matcha-tea-latte': {
      if (s.includes('matcha')) {
        addLine(lines, 'matcha_powder', 4);
        addMilkChoice(180);
        equipment.push('tea_whisk_station');
      } else if (s.includes('chai')) {
        addLine(lines, 'spiced_chai_concentrate', 90);
        addMilkChoice(140);
        if (s.includes('dirty') || s.includes('espresso')) {
          addLine(lines, 'espresso_beans', 18);
          equipment.push('espresso_machine');
        }
        if (s.includes('foam')) addLine(lines, 'sweet_cream_foam', 35);
        equipment.push('tea_whisk_station');
      } else {
        addLine(lines, 'artisan_tea_base', 6);
        if (milkDefault !== 'no_milk') addMilkChoice(140);
        equipment.push('tea_whisk_station');
      }
      if (s.includes('strawberry') || s.includes('berry')) addLine(lines, 'berry_acai_puree', 25);
      if (s.includes('mango') || s.includes('peach')) addLine(lines, 'mango_tropical_puree', 30);
      if (s.includes('citron') || s.includes('yuzu')) {
        addLine(lines, 'citrus_yuzu_puree', 30);
        addLine(lines, 'wildflower_honey', 15);
      }
      if (s.includes('pandan') || s.includes('coconut')) addLine(lines, 'pandan_coconut_syrup', 20);
      if (s.includes('lavender')) addLine(lines, 'botanical_floral_syrup', 15);
      if (drink.temperatureMode === 'iced_only') addLine(lines, 'filtered_ice_cubes', 130);
      break;
    }

    case 'blended-ice-craft': {
      addLine(lines, 'filtered_ice_cubes', 180);
      addMilkChoice(140);
      if (s.includes('espresso') || s.includes('caramel') || s.includes('mocha') || s.includes('ivory') || s.includes('pistachio') || s.includes('coffee-jelly')) {
        addLine(lines, 'espresso_beans', 16);
      }
      if (s.includes('matcha')) addLine(lines, 'matcha_powder', 4);
      if (s.includes('fudge') || s.includes('mocha')) addLine(lines, 'dark_cacao_sauce', 30);
      if (s.includes('ivory')) addLine(lines, 'white_cacao_sauce', 30);
      if (s.includes('strawberry')) addLine(lines, 'berry_acai_puree', 45);
      if (s.includes('mango')) addLine(lines, 'mango_tropical_puree', 50);
      if (s.includes('pistachio')) addLine(lines, 'pistachio_cream_base', 20);
      if (s.includes('vanilla') || s.includes('thai')) addLine(lines, 'vanilla_syrup', 25);
      if (s.includes('caramel')) addLine(lines, 'caramel_syrup', 25);
      equipment.push('high_speed_blender', 'ice_maker');
      break;
    }

    case 'botanical-refreshers': {
      addLine(lines, 'artisan_tea_base', 4);
      addLine(lines, 'filtered_ice_cubes', 160);
      if (milkDefault !== 'no_milk') addMilkChoice(90);
      if (s.includes('strawberry') || s.includes('hibiscus') || s.includes('blackberry')) {
        addLine(lines, 'berry_acai_puree', 45);
      } else if (s.includes('mango') || s.includes('dragonfruit') || s.includes('peach') || s.includes('passionfruit')) {
        addLine(lines, 'mango_tropical_puree', 45);
      } else {
        addLine(lines, 'citrus_yuzu_puree', 45);
      }
      equipment.push('ice_maker');
      break;
    }

    case 'hot-breakfast': {
      addLine(lines, 'cage_free_egg_portion', 1);
      addLine(lines, 'aged_cheese_portion', 35);
      if (s.includes('croissant') || s.includes('tartlet')) {
        addLine(lines, 'laminated_pastry_dough', 1);
      } else if (!s.includes('bites')) {
        addLine(lines, 'artisan_bread_carrier', 1);
      }
      if (s.includes('bacon') || s.includes('sausage') || s.includes('chorizo')) {
        addLine(lines, 'savory_protein_portion', 45);
      }
      if (s.includes('spinach')) addLine(lines, 'fresh_avocado_produce', 30);
      equipment.push('speed_oven');
      break;
    }

    case 'bakery-pastries': {
      if (s.includes('croissant') || s.includes('danish')) {
        addLine(lines, 'laminated_pastry_dough', 1);
      } else {
        addLine(lines, 'artisan_bread_carrier', 1);
      }
      addLine(lines, 'cultured_butter', 12);
      if (s.includes('cacao') || s.includes('chocolat')) addLine(lines, 'dark_cacao_sauce', 18);
      if (s.includes('ham')) {
        addLine(lines, 'savory_protein_portion', 40);
        addLine(lines, 'aged_cheese_portion', 30);
      }
      if (s.includes('blueberry')) addLine(lines, 'berry_compote', 25);
      equipment.push('speed_oven');
      break;
    }

    case 'lunch-sandwiches': {
      addLine(lines, 'artisan_bread_carrier', 1);
      if (s.includes('cheese') || s.includes('melt') || s.includes('mozzarella') || s.includes('provolone') || s.includes('swiss') || s.includes('cheddar')) {
        addLine(lines, 'aged_cheese_portion', 40);
      }
      if (s.includes('turkey') || s.includes('ham') || s.includes('chicken') || s.includes('beef')) {
        addLine(lines, 'savory_protein_portion', 65);
      }
      if (s.includes('egg')) addLine(lines, 'cage_free_egg_portion', 2);
      if (drink.temperatureMode === 'hot_only') {
        equipment.push('panini_press');
      }
      break;
    }

    case 'sweet-treats': {
      addLine(lines, 'artisan_dessert_base', 1);
      if (s.includes('cacao') || s.includes('chocolate') || s.includes('fudge') || s.includes('brownie')) {
        addLine(lines, 'dark_cacao_sauce', 15);
      }
      if (s.includes('matcha')) addLine(lines, 'matcha_powder', 3);
      if (s.includes('honey')) addLine(lines, 'wildflower_honey', 10);
      if (s.includes('pistachio')) addLine(lines, 'pistachio_cream_base', 12);
      if (drink.temperatureMode === 'hot_only') {
        equipment.push('speed_oven');
      }
      break;
    }

    case 'oatmeal-yogurt-bowls': {
      if (s.includes('oats') || s.includes('oatmeal')) {
        addLine(lines, 'rolled_oats_grain_base', 80);
      } else if (s.includes('yogurt') || s.includes('parfait') || s.includes('chia')) {
        addLine(lines, 'greek_yogurt_base', 160);
      } else {
        addLine(lines, 'artisan_bread_carrier', 1);
      }
      if (s.includes('berry')) addLine(lines, 'berry_compote', 30);
      if (s.includes('mango')) addLine(lines, 'mango_tropical_puree', 40);
      if (s.includes('avocado')) addLine(lines, 'fresh_avocado_produce', 65);
      if (s.includes('matcha')) addLine(lines, 'matcha_powder', 3);
      if (s.includes('cacao')) addLine(lines, 'dark_cacao_sauce', 18);
      if (drink.temperatureMode === 'hot_only') {
        equipment.push('speed_oven');
      }
      break;
    }
  }

  // Attach modifier recipe rules so milk swaps, cup sizes, temperatures, ice levels, sweetness, and add-ons
  // accurately adjust BOM consumption and live branch servings.
  const boundCodes = new Set(drink.groups.map((g) => g.groupCode));

  if (boundCodes.has('temperature')) {
    const hotId = optionValueIdByKey.get('temperature:hot');
    const icedId = optionValueIdByKey.get('temperature:iced');
    if (hotId) {
      addLine(lines, 'filtered_ice_cubes', 0, hotId, {
        ruleType: 'omit',
        ingredientSlot: 'ice'
      });
    }
    if (icedId) {
      addLine(lines, 'filtered_ice_cubes', 130, icedId, {
        ruleType: 'add',
        ingredientSlot: 'ice'
      });
    }
  }

  if (boundCodes.has('size')) {
    const largeId = optionValueIdByKey.get('size:large');
    if (largeId) {
      addLine(lines, 'all_ingredients', 0, largeId, {
        ruleType: 'scale_group',
        ingredientSlot: 'all',
        scaleFactor: 1.33
      });
    }
  }

  if (boundCodes.has('milk')) {
    const noMilkId = optionValueIdByKey.get('milk:no_milk');
    const wholeId = optionValueIdByKey.get('milk:whole');
    const skimId = optionValueIdByKey.get('milk:skim');
    const soyId = optionValueIdByKey.get('milk:soy');
    const oatId = optionValueIdByKey.get('milk:oat');
    const almondId = optionValueIdByKey.get('milk:almond');
    const fallbackMilkMl = milkDefault === 'no_milk' ? 60 : 0;

    if (noMilkId) {
      addLine(lines, 'whole_milk', 0, noMilkId, { ruleType: 'omit', ingredientSlot: 'milk' });
    }
    if (wholeId) {
      addLine(lines, 'whole_milk', fallbackMilkMl, wholeId, { ruleType: 'replace', ingredientSlot: 'milk' });
    }
    if (skimId) {
      addLine(lines, 'skim_milk', fallbackMilkMl, skimId, { ruleType: 'replace', ingredientSlot: 'milk' });
    }
    if (soyId) {
      addLine(lines, 'soy_milk', fallbackMilkMl, soyId, { ruleType: 'replace', ingredientSlot: 'milk' });
    }
    if (oatId) {
      addLine(lines, 'oat_milk', fallbackMilkMl, oatId, { ruleType: 'replace', ingredientSlot: 'milk' });
    }
    if (almondId) {
      addLine(lines, 'almond_milk', fallbackMilkMl, almondId, { ruleType: 'replace', ingredientSlot: 'milk' });
    }
  }

  if (boundCodes.has('ice_level')) {
    const lessIceId = optionValueIdByKey.get('ice_level:less');
    const extraIceId = optionValueIdByKey.get('ice_level:extra');
    if (lessIceId) {
      addLine(lines, 'filtered_ice_cubes', 0, lessIceId, {
        ruleType: 'scale_group',
        ingredientSlot: 'ice',
        scaleFactor: 0.5
      });
    }
    if (extraIceId) {
      addLine(lines, 'filtered_ice_cubes', 0, extraIceId, {
        ruleType: 'scale_group',
        ingredientSlot: 'ice',
        scaleFactor: 1.3
      });
    }
  }

  if (boundCodes.has('sweetness')) {
    const s0 = optionValueIdByKey.get('sweetness:0');
    const s25 = optionValueIdByKey.get('sweetness:25');
    const s50 = optionValueIdByKey.get('sweetness:50');
    const s75 = optionValueIdByKey.get('sweetness:75');
    if (s0) addLine(lines, 'palm_sugar_syrup', 0, s0, { ruleType: 'omit', ingredientSlot: 'sweetener' });
    if (s25) addLine(lines, 'palm_sugar_syrup', 0, s25, { ruleType: 'scale_group', ingredientSlot: 'sweetener', scaleFactor: 0.25 });
    if (s50) addLine(lines, 'palm_sugar_syrup', 0, s50, { ruleType: 'scale_group', ingredientSlot: 'sweetener', scaleFactor: 0.5 });
    if (s75) addLine(lines, 'palm_sugar_syrup', 0, s75, { ruleType: 'scale_group', ingredientSlot: 'sweetener', scaleFactor: 0.75 });
  }

  if (boundCodes.has('addon')) {
    const extraShotId = optionValueIdByKey.get('addon:extra_shot');
    const vanillaId = optionValueIdByKey.get('addon:vanilla_syrup');
    const caramelId = optionValueIdByKey.get('addon:caramel_syrup');
    const foamId = optionValueIdByKey.get('addon:salted_cold_foam');
    if (extraShotId) addLine(lines, 'espresso_beans', 9, extraShotId);
    if (vanillaId) addLine(lines, 'vanilla_syrup', 15, vanillaId);
    if (caramelId) addLine(lines, 'caramel_syrup', 15, caramelId);
    if (foamId) addLine(lines, 'sweet_cream_foam', 40, foamId);
  }
  if (boundCodes.has('food_addons')) {
    const butterId = optionValueIdByKey.get('food_addons:cultured_butter');
    const cheeseId = optionValueIdByKey.get('food_addons:whipped_cream_cheese');
    const avoId = optionValueIdByKey.get('food_addons:kampot_avocado_mash');
    const honeyId = optionValueIdByKey.get('food_addons:wildflower_honey');
    const chiliId = optionValueIdByKey.get('food_addons:kampot_chili_crisp');
    const berryId = optionValueIdByKey.get('food_addons:berry_compote');
    if (butterId) addLine(lines, 'cultured_butter', 15, butterId);
    if (cheeseId) addLine(lines, 'cream_cheese_spread', 30, cheeseId);
    if (avoId) addLine(lines, 'fresh_avocado_produce', 45, avoId);
    if (honeyId) addLine(lines, 'wildflower_honey', 15, honeyId);
    if (chiliId) addLine(lines, 'chili_crisp_condiment', 12, chiliId);
    if (berryId) addLine(lines, 'berry_compote', 30, berryId);
  }

  return {
    lines,
    requiredEquipmentCodes: Array.from(new Set(equipment))
  };
}

/**
 * Returns the static equipment dependencies for a catalog item without DB access.
 */
export function getRequiredEquipmentForDrink(drink: DrinkSeed): string[] {
  return buildRealisticRecipeBlueprint(drink, new Map()).requiredEquipmentCodes;
}

/**
 * Seeds authoritative Domain 4 `inventory_items` catalog and realistic BOM recipes
 * (`product_recipe_items` + `required_equipment_codes_json`) for all 160 catalog items
 * when a product currently has no recipe rows.
 */
export async function seedCatalogRecipesAndInventoryItems(
  db: AppDb,
  optionValueIdByKey: Map<string, string>,
  productIdBySlug: Map<string, string>
): Promise<void> {
  const now = new Date();
  if (INVENTORY_ITEM_SEEDS.length > 0) {
    await db
      .insert(inventoryItems)
      .values(
        INVENTORY_ITEM_SEEDS.map((item) => ({
          merchantId: KAMPOT_MERCHANT_ID,
          itemCode: item.itemCode,
          name: item.name,
          nameKh: item.nameKh,
          itemType: item.itemType,
          baseUnit: item.baseUnit,
          reorderPoint: item.reorderPoint,
          parLevel: item.parLevel,
          defaultUnitCostMicroCents: item.defaultUnitCostMicroCents,
          weightedAvgCostMicroCents: item.defaultUnitCostMicroCents,
          costStatus: 'resolved' as const,
          isLotTracked: true,
          isActive: true,
          updatedAt: now
        }))
      )
      .onConflictDoNothing({ target: [inventoryItems.merchantId, inventoryItems.itemCode] });
  }

  const allProdIds = Array.from(productIdBySlug.values());
  const [existingRecipes, existingProductEquip] =
    allProdIds.length > 0
      ? await Promise.all([
          db
            .select({
              productId: productRecipeItems.productId,
              ruleType: productRecipeItems.ruleType
            })
            .from(productRecipeItems)
            .where(inArray(productRecipeItems.productId, allProdIds)),
          db
            .select({
              id: products.id,
              requiredEquipmentCodesJson: products.requiredEquipmentCodesJson
            })
            .from(products)
            .where(inArray(products.id, allProdIds))
        ])
      : [[], []];
  const productsWithRecipes = new Set(existingRecipes.map((r) => r.productId));
  const productsWithModifierRules = new Set(
    existingRecipes
      .filter((r) => r.ruleType === 'replace' || r.ruleType === 'scale_group' || r.ruleType === 'omit')
      .map((r) => r.productId)
  );
  const existingEquipByProdId = new Map(
    existingProductEquip.map((p) => [p.id, p.requiredEquipmentCodesJson ?? []])
  );

  const recipeInserts: Array<typeof productRecipeItems.$inferInsert> = [];
  const equipmentUpdatesByKey = new Map<string, { codes: string[]; productIds: string[] }>();
  for (const drink of DRINK_SEEDS) {
    const productId = productIdBySlug.get(drink.slug);
    if (!productId) continue;
    const hasRecipe = productsWithRecipes.has(productId);
    const hasModifierBom = productsWithModifierRules.has(productId);
    if (hasRecipe && hasModifierBom) {
      continue;
    }
    const { lines, requiredEquipmentCodes } = buildRealisticRecipeBlueprint(drink, optionValueIdByKey);
    if (hasRecipe && !hasModifierBom) {
      // Backfill modifier BoM rules onto existing seeded products without disturbing base recipe lines
      const modLines = lines.filter((l) => Boolean(l.optionValueId) && (l.ruleType ?? 'add') !== 'add');
      for (let idx = 0; idx < modLines.length; idx++) {
        const line = modLines[idx]!;
        const meta = SEED_META_BY_CODE.get(line.ingredientCode);
        recipeInserts.push({
          merchantId: KAMPOT_MERCHANT_ID,
          productId,
          optionValueId: line.optionValueId ?? null,
          ingredientCode: line.ingredientCode,
          ingredientName:
            line.ingredientCode === 'all_ingredients'
              ? 'All Cup Ingredients'
              : (meta?.name ?? line.ingredientCode),
          unit: meta?.baseUnit ?? 'g',
          quantityPerUnit: line.quantityPerUnit,
          ruleType: line.ruleType ?? 'add',
          ingredientSlot: line.ingredientSlot ?? null,
          scaleFactor: line.scaleFactor ?? null,
          sortOrder: 200 + idx
        });
      }
      continue;
    }
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx]!;
      const meta = SEED_META_BY_CODE.get(line.ingredientCode);
      recipeInserts.push({
        merchantId: KAMPOT_MERCHANT_ID,
        productId,
        optionValueId: line.optionValueId ?? null,
        ingredientCode: line.ingredientCode,
        ingredientName:
          line.ingredientCode === 'all_ingredients'
            ? 'All Cup Ingredients'
            : (meta?.name ?? line.ingredientCode),
        unit: meta?.baseUnit ?? 'g',
        quantityPerUnit: line.quantityPerUnit,
        ruleType: line.ruleType ?? 'add',
        ingredientSlot: line.ingredientSlot ?? null,
        scaleFactor: line.scaleFactor ?? null,
        sortOrder: idx + 1
      });
    }
    const currentEquip = existingEquipByProdId.get(productId) ?? [];
    if (requiredEquipmentCodes.length > 0 && currentEquip.length === 0) {
      const key = JSON.stringify(requiredEquipmentCodes);
      const bucket = equipmentUpdatesByKey.get(key);
      if (bucket) {
        bucket.productIds.push(productId);
      } else {
        equipmentUpdatesByKey.set(key, { codes: requiredEquipmentCodes, productIds: [productId] });
      }
    }
  }

  for (const bucket of equipmentUpdatesByKey.values()) {
    await db
      .update(products)
      .set({
        requiredEquipmentCodesJson: bucket.codes,
        updatedAt: now
      })
      .where(inArray(products.id, bucket.productIds));
  }

  if (recipeInserts.length > 0) {
    const chunkSize = 250;
    for (let i = 0; i < recipeInserts.length; i += chunkSize) {
      await db.insert(productRecipeItems).values(recipeInserts.slice(i, i + chunkSize));
    }
  }
}

const BRANCH_EQUIPMENT_SEEDS = [
  { equipmentCode: 'espresso_machine', equipmentName: 'La Marzocco Linea PB #1' },
  { equipmentCode: 'grinder_main', equipmentName: 'Mazzer Kony E Espresso Grinder' },
  { equipmentCode: 'ice_maker', equipmentName: 'Hoshizaki Crystal Ice Dispenser' },
  { equipmentCode: 'cold_brew_tower', equipmentName: 'Cold Craft Immersion Tank' },
  { equipmentCode: 'tea_whisk_station', equipmentName: 'Uji Matcha & Tea Steeper' },
  { equipmentCode: 'high_speed_blender', equipmentName: 'Vitamix Quiet One Blender' },
  { equipmentCode: 'speed_oven', equipmentName: 'Merrychef High-Speed Pastry Oven' },
  { equipmentCode: 'panini_press', equipmentName: 'Cast-Iron Bistro Panini Grill' }
] as const;

/**
 * Seeds Central Warehouse + active Phnom Penh branches with realistic FEFO inventory lots,
 * reconciled `purchase_receipt` movements (zero ledger discrepancy), synchronized branch stock
 * projections, equipment readiness records, and local Kampot Coffee suppliers.
 */
export async function seedRealisticBranchInventoryLedger(
  db: AppDb,
  options: { maxBranches?: number; itemCodes?: string[]; now?: Date } = {}
): Promise<void> {
  const now = options.now ?? new Date();
  const merchantId = KAMPOT_MERCHANT_ID;
  const activeItemSeeds =
    options.itemCodes && options.itemCodes.length > 0
      ? (() => {
          const allowed = new Set(options.itemCodes);
          return INVENTORY_ITEM_SEEDS.filter((i) => allowed.has(i.itemCode));
        })()
      : INVENTORY_ITEM_SEEDS;

  await db
    .insert(merchantInventoryPolicies)
    .values({
      merchantId,
      valuationMethod: 'fifo',
      valuationPolicyStatus: 'configured_staging_pending_finance_signoff',
      unpaidOrderExpiryMinutes: 30,
      defaultTelemetryStaleSeconds: 300,
      failClosedOnStaleTelemetry: true
    })
    .onConflictDoNothing({ target: merchantInventoryPolicies.merchantId });

  const whLoc = await ensureCentralWarehouseLocation(db, merchantId);
  const itemRows = await db
    .select()
    .from(inventoryItems)
    .where(eq(inventoryItems.merchantId, merchantId));
  const itemIdByCode = new Map(itemRows.map((i) => [i.itemCode, i.id]));

  const orderedBranches = await db
    .select({ id: pickupLocations.id, slug: pickupLocations.slug, isDefault: pickupLocations.isDefault })
    .from(pickupLocations)
    .where(eq(pickupLocations.merchantId, merchantId))
    .orderBy(desc(pickupLocations.isDefault), asc(pickupLocations.sortOrder), asc(pickupLocations.slug));

  const activeBranches =
    options.maxBranches && options.maxBranches > 0
      ? orderedBranches.slice(0, options.maxBranches)
      : orderedBranches;

  const ensureOpeningLotWithMovement = async (params: {
    locationId: string;
    branchId: string | null;
    itemSeed: InventoryItemSeed;
    lotNumber: string;
    quantity: number;
    expiresAt: Date | null;
  }) => {
    const itemId = itemIdByCode.get(params.itemSeed.itemCode);
    if (!itemId || params.quantity <= 0) return;

    const existing = await db
      .select({ id: inventoryLots.id })
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.locationId, params.locationId),
          eq(inventoryLots.itemId, itemId),
          eq(inventoryLots.lotNumber, params.lotNumber)
        )
      )
      .limit(1);
    if (existing.length > 0) return;

    const [createdLot] = await db
      .insert(inventoryLots)
      .values({
        merchantId,
        locationId: params.locationId,
        branchId: params.branchId,
        itemId,
        itemCode: params.itemSeed.itemCode,
        lotNumber: params.lotNumber,
        sourceType: 'manual_receipt',
        receivedAt: now,
        expiresAt: params.expiresAt,
        status: 'available',
        initialQuantity: params.quantity,
        quantityOnHand: params.quantity,
        quantityReserved: 0,
        unitCostMicroCents: params.itemSeed.defaultUnitCostMicroCents,
        costStatus: 'resolved',
        notes: 'Realistic Kampot Coffee seeded stock lot'
      })
      .onConflictDoNothing({
        target: [inventoryLots.locationId, inventoryLots.itemId, inventoryLots.lotNumber]
      })
      .returning({ id: inventoryLots.id });

    if (createdLot) {
      await recordLotMovement(db, {
        merchantId,
        locationId: params.locationId,
        branchId: params.branchId,
        itemId,
        itemCode: params.itemSeed.itemCode,
        lotId: createdLot.id,
        movementType: 'purchase_receipt',
        quantityDelta: params.quantity,
        reservedDelta: 0,
        resultingOnHand: params.quantity,
        resultingReserved: 0,
        unitCostMicroCents: params.itemSeed.defaultUnitCostMicroCents,
        valuationMethod: 'fifo',
        referenceType: 'seed_opening_stock',
        referenceId: createdLot.id,
        idempotencyKey: `seed-lot:${params.locationId}:${params.itemSeed.itemCode}:${params.lotNumber}`,
        reason: `Seeded opening stock lot ${params.lotNumber}`
      });
    }
  };

  // 1. Seed Central Warehouse lots
  for (const item of activeItemSeeds) {
    const exp =
      item.daysUntilExpiry !== null
        ? new Date(now.getTime() + (item.daysUntilExpiry + 14) * 86400_000)
        : null;
    await ensureOpeningLotWithMovement({
      locationId: whLoc.id,
      branchId: null,
      itemSeed: item,
      lotNumber: `WH-${item.itemCode.toUpperCase()}-01`,
      quantity: item.warehouseOpeningQty,
      expiresAt: exp
    });
  }

  // 2. Seed Branch Stockrooms, FEFO lots (splitting expiring items into earlier/later lots for realistic FEFO), and Equipment
  for (let bIdx = 0; bIdx < activeBranches.length; bIdx++) {
    const branch = activeBranches[bIdx]!;
    const branchLoc = await ensureBranchStockroomLocation(db, merchantId, branch.id);
    const scale = branch.isDefault || bIdx === 0 ? 1 : 0.75;

    for (const item of activeItemSeeds) {
      const scaledQty =
        item.baseUnit === 'pc'
          ? Math.max(10, Math.round(item.branchOpeningQty * scale))
          : Math.round(item.branchOpeningQty * scale);

      if (item.daysUntilExpiry !== null && scaledQty >= 40) {
        const earlyQty = Math.round(scaledQty * 0.35);
        const lateQty = scaledQty - earlyQty;
        await ensureOpeningLotWithMovement({
          locationId: branchLoc.id,
          branchId: branch.id,
          itemSeed: item,
          lotNumber: `BR-${branch.slug.slice(0, 6).toUpperCase()}-A`,
          quantity: earlyQty,
          expiresAt: new Date(now.getTime() + Math.max(2, Math.floor(item.daysUntilExpiry * 0.6)) * 86400_000)
        });
        await ensureOpeningLotWithMovement({
          locationId: branchLoc.id,
          branchId: branch.id,
          itemSeed: item,
          lotNumber: `BR-${branch.slug.slice(0, 6).toUpperCase()}-B`,
          quantity: lateQty,
          expiresAt: new Date(now.getTime() + item.daysUntilExpiry * 86400_000)
        });
      } else {
        await ensureOpeningLotWithMovement({
          locationId: branchLoc.id,
          branchId: branch.id,
          itemSeed: item,
          lotNumber: `BR-${branch.slug.slice(0, 6).toUpperCase()}-01`,
          quantity: scaledQty,
          expiresAt:
            item.daysUntilExpiry !== null
              ? new Date(now.getTime() + item.daysUntilExpiry * 86400_000)
              : null
        });
      }

      await syncBranchIngredientStockProjection(db, {
        merchantId,
        branchId: branch.id,
        itemCode: item.itemCode,
        itemName: item.name,
        unit: item.baseUnit,
        forceTrackingEnabled: true,
        now
      });
    }

    await db
      .insert(branchEquipmentStatus)
      .values(
        BRANCH_EQUIPMENT_SEEDS.map((eqSeed) => ({
          merchantId,
          branchId: branch.id,
          equipmentCode: eqSeed.equipmentCode,
          equipmentName: eqSeed.equipmentName,
          isOperational: true,
          operationalStatus: 'operational' as const,
          readinessSource: 'manual_override' as const,
          manualOverrideActive: false,
          staleAfterSeconds: 300,
          updatedAt: now
        }))
      )
      .onConflictDoNothing({
        target: [branchEquipmentStatus.branchId, branchEquipmentStatus.equipmentCode]
      });
  }

  // Recompute weighted avg cost across seeded lots
  for (const item of activeItemSeeds) {
    const itemId = itemIdByCode.get(item.itemCode);
    if (itemId) {
      await recomputeItemWeightedAverageCost(db, merchantId, itemId);
    }
  }

  // 3. Seed realistic local suppliers & price history
  const supplierSeeds = [
    {
      code: 'SUP-KAMPOT-ROASTERS',
      name: 'Kampot Highland Coffee Roasters',
      contactName: 'Sokha Meas',
      email: 'supply@kampotroasters.local',
      phone: '+855 12 380 900',
      address: 'National Road 3, Kampot',
      leadTimeDays: 2
    },
    {
      code: 'SUP-PHNOM-PENH-DAIRY',
      name: 'Phnom Penh Barista Dairy & Bakery',
      contactName: 'Channary Keo',
      email: 'orders@ppbaristadairy.local',
      phone: '+855 15 442 110',
      address: 'Khan Sen Sok, Phnom Penh',
      leadTimeDays: 1
    }
  ];

  for (const sup of supplierSeeds) {
    await db
      .insert(inventorySuppliers)
      .values({ merchantId, ...sup, isActive: true })
      .onConflictDoNothing({ target: [inventorySuppliers.merchantId, inventorySuppliers.code] });
  }

  const supRows = await db
    .select()
    .from(inventorySuppliers)
    .where(eq(inventorySuppliers.merchantId, merchantId));
  const supByCode = new Map(supRows.map((s) => [s.code, s.id]));
  const existingPrices = await db
    .select({ id: inventorySupplierPriceHistory.id })
    .from(inventorySupplierPriceHistory)
    .where(eq(inventorySupplierPriceHistory.merchantId, merchantId))
    .limit(1);

  if (existingPrices.length === 0) {
    const roasterId = supByCode.get('SUP-KAMPOT-ROASTERS');
    const dairyId = supByCode.get('SUP-PHNOM-PENH-DAIRY');
    const priceInserts: Array<typeof inventorySupplierPriceHistory.$inferInsert> = [];
    for (const item of activeItemSeeds) {
      const itemId = itemIdByCode.get(item.itemCode);
      const supplierId =
        item.itemCode.includes('beans') || item.itemCode.includes('tea') || item.itemCode.includes('matcha')
          ? roasterId
          : dairyId;
      if (!itemId || !supplierId) continue;
      priceInserts.push({
        merchantId,
        supplierId,
        itemId,
        itemCode: item.itemCode,
        unit: item.baseUnit,
        unitCostMicroCents: item.defaultUnitCostMicroCents,
        currency: 'USD',
        minOrderQty: item.baseUnit === 'pc' ? 20 : 500
      });
    }
    if (priceInserts.length > 0) {
      await db.insert(inventorySupplierPriceHistory).values(priceInserts);
    }
  }
}
