import type { TemperatureMode } from '@coffee/shared';

export interface CategorySeed {
  slug: string;
  name: string;
  sortOrder: number;
}

export interface BannerSeed {
  slug: string;
  alt: string;
  ctaLabel: string;
  ctaAriaLabel: string;
  theme: 'espresso' | 'cream';
  actionType: 'category' | 'link';
  actionTarget: string;
  sortOrder: number;
}

export interface DrinkGroupSeed {
  groupCode: string;
  isRequired: boolean;
  defaultValueCode?: string;
  sortOrder: number;
}

export interface DrinkSeed {
  categorySlug: string;
  slug: string;
  name: string;
  description: string;
  basePriceCents: number;
  temperatureMode: TemperatureMode;
  sortOrder: number;
  groups: DrinkGroupSeed[];
}

export const CATEGORY_SEEDS: CategorySeed[] = [
  { slug: 'espresso-classics', name: 'Espresso Classics', sortOrder: 1 },
  { slug: 'milk-signature', name: 'Milk & Signature', sortOrder: 2 },
  { slug: 'shaken-iced-espresso', name: 'Shaken Espresso', sortOrder: 3 },
  { slug: 'cold-craft', name: 'Cold Craft', sortOrder: 4 },
  { slug: 'mocha-cacao', name: 'Mocha & Cacao', sortOrder: 5 },
  { slug: 'matcha-tea-latte', name: 'Matcha & Tea', sortOrder: 6 },
  { slug: 'blended-ice-craft', name: 'Glacier Frappes', sortOrder: 7 },
  { slug: 'botanical-refreshers', name: 'Botanical Coolers', sortOrder: 8 },
  { slug: 'hot-breakfast', name: 'Hot Breakfast', sortOrder: 9 },
  { slug: 'bakery-pastries', name: 'Bakery & Pastries', sortOrder: 10 },
  { slug: 'lunch-sandwiches', name: 'Sandwiches & Bistro', sortOrder: 11 },
  { slug: 'sweet-treats', name: 'Sweet Treats & Cakes', sortOrder: 12 },
  { slug: 'oatmeal-yogurt-bowls', name: 'Oatmeal & Parfaits', sortOrder: 13 }
];

export const BANNER_SEEDS: BannerSeed[] = [
  {
    slug: 'banner-1',
    alt: 'Kampot Coffee — Your morning, made better. Rich, balanced coffee crafted to start your day right.',
    ctaLabel: 'Order Now',
    ctaAriaLabel: 'Order Now — browse Kampot Coffee menu',
    theme: 'espresso',
    actionType: 'category',
    actionTarget: 'all',
    sortOrder: 1
  },
  {
    slug: 'banner-2',
    alt: 'Kampot Coffee — Iced coffee, anytime. A refreshing blend of rich espresso and smooth, creamy milk.',
    ctaLabel: 'Explore Iced Drinks',
    ctaAriaLabel: 'Explore Cold Craft category',
    theme: 'espresso',
    actionType: 'category',
    actionTarget: 'cold-craft',
    sortOrder: 2
  },
  {
    slug: 'banner-3',
    alt: 'Kampot Coffee — Chocolate meets coffee. Rich espresso and velvety chocolate, finished with a smooth, creamy layer.',
    ctaLabel: 'View Mocha',
    ctaAriaLabel: 'View Caffe Mocha product page',
    theme: 'cream',
    actionType: 'link',
    actionTarget: '/drink/caffe-mocha',
    sortOrder: 3
  }
];

function espressoShotGroups(defaultSweetness = '0'): DrinkGroupSeed[] {
  return [
    { groupCode: 'sweetness', isRequired: true, defaultValueCode: defaultSweetness, sortOrder: 1 },
    { groupCode: 'addon', isRequired: false, sortOrder: 2 }
  ];
}

function hotMilkGroups(defaultMilk = 'whole', defaultSweetness = '0'): DrinkGroupSeed[] {
  return [
    { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 1 },
    { groupCode: 'milk', isRequired: true, defaultValueCode: defaultMilk, sortOrder: 2 },
    { groupCode: 'sweetness', isRequired: true, defaultValueCode: defaultSweetness, sortOrder: 3 },
    { groupCode: 'addon', isRequired: false, sortOrder: 4 }
  ];
}

function hotAndIcedGroups(params: {
  defaultTemp?: 'hot' | 'iced';
  defaultMilk?: string;
  defaultSweetness?: string;
} = {}): DrinkGroupSeed[] {
  return [
    {
      groupCode: 'temperature',
      isRequired: true,
      defaultValueCode: params.defaultTemp ?? 'hot',
      sortOrder: 1
    },
    { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 2 },
    {
      groupCode: 'milk',
      isRequired: true,
      defaultValueCode: params.defaultMilk ?? 'whole',
      sortOrder: 3
    },
    {
      groupCode: 'sweetness',
      isRequired: true,
      defaultValueCode: params.defaultSweetness ?? '50',
      sortOrder: 4
    },
    { groupCode: 'ice_level', isRequired: true, defaultValueCode: 'regular', sortOrder: 5 },
    { groupCode: 'addon', isRequired: false, sortOrder: 6 }
  ];
}

function icedOnlyGroups(params: {
  defaultMilk?: string;
  defaultSweetness?: string;
} = {}): DrinkGroupSeed[] {
  return [
    { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 1 },
    {
      groupCode: 'milk',
      isRequired: true,
      defaultValueCode: params.defaultMilk ?? 'oat',
      sortOrder: 2
    },
    {
      groupCode: 'sweetness',
      isRequired: true,
      defaultValueCode: params.defaultSweetness ?? '75',
      sortOrder: 3
    },
    { groupCode: 'ice_level', isRequired: true, defaultValueCode: 'regular', sortOrder: 4 },
    { groupCode: 'addon', isRequired: false, sortOrder: 5 }
  ];
}

function coolerGroups(defaultMilk = 'no_milk', defaultSweetness = '75'): DrinkGroupSeed[] {
  return [
    { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 1 },
    { groupCode: 'milk', isRequired: true, defaultValueCode: defaultMilk, sortOrder: 2 },
    { groupCode: 'sweetness', isRequired: true, defaultValueCode: defaultSweetness, sortOrder: 3 },
    { groupCode: 'ice_level', isRequired: true, defaultValueCode: 'regular', sortOrder: 4 },
    { groupCode: 'addon', isRequired: false, sortOrder: 5 }
  ];
}

function warmSavoryFoodGroups(defaultWarming: 'warmed' | 'toasted_crisp' = 'warmed'): DrinkGroupSeed[] {
  return [
    { groupCode: 'warming', isRequired: true, defaultValueCode: defaultWarming, sortOrder: 1 },
    { groupCode: 'food_addons', isRequired: false, sortOrder: 2 }
  ];
}

function warmPastryFoodGroups(defaultWarming: 'warmed' | 'as_is' = 'warmed'): DrinkGroupSeed[] {
  return [
    { groupCode: 'warming', isRequired: true, defaultValueCode: defaultWarming, sortOrder: 1 },
    { groupCode: 'food_addons', isRequired: false, sortOrder: 2 }
  ];
}

function chilledFoodGroups(): DrinkGroupSeed[] {
  return [
    { groupCode: 'warming', isRequired: true, defaultValueCode: 'as_is', sortOrder: 1 },
    { groupCode: 'food_addons', isRequired: false, sortOrder: 2 }
  ];
}

export const DRINK_SEEDS: DrinkSeed[] = [
  // =========================================================================
  // 1. Espresso Classics (14 drinks)
  // =========================================================================
  {
    categorySlug: 'espresso-classics',
    slug: 'espresso',
    name: 'Espresso',
    description: 'Double shot pulled at 9 bars with dark cacao and roasted hazelnut notes.',
    basePriceCents: 300,
    temperatureMode: 'hot_only',
    sortOrder: 1,
    groups: espressoShotGroups('0')
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'americano',
    name: 'Americano',
    description: 'Freshly pulled double espresso lengthened with filtered water.',
    basePriceCents: 350,
    temperatureMode: 'hot_and_iced',
    sortOrder: 2,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'no_milk', defaultSweetness: '0' })
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'cappuccino',
    name: 'Cappuccino',
    description: 'Double espresso crowned with equal parts steamed milk and dense microfoam.',
    basePriceCents: 450,
    temperatureMode: 'hot_only',
    sortOrder: 3,
    groups: hotMilkGroups('whole', '0')
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'ristretto-double',
    name: 'Double Ristretto',
    description: 'Short-pulled concentrated espresso shots yielding syrupy body and sweet caramel finish.',
    basePriceCents: 325,
    temperatureMode: 'hot_only',
    sortOrder: 4,
    groups: espressoShotGroups('0')
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'cortado-gold',
    name: 'Golden Cortado',
    description: 'Equal parts rich double espresso and silky warm milk in a balanced pour.',
    basePriceCents: 400,
    temperatureMode: 'hot_only',
    sortOrder: 5,
    groups: hotMilkGroups('whole', '0')
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'velvet-macchiato',
    name: 'Velvet Espresso Cloud',
    description: 'Double espresso marked with a spoonful of steamed microfoam for a bold, cushioned sip.',
    basePriceCents: 375,
    temperatureMode: 'hot_only',
    sortOrder: 6,
    groups: hotMilkGroups('whole', '0')
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'breve-cortado',
    name: 'Half & Half Breve Cortado',
    description: 'Double espresso folded with warm cultured milk for an ultra-creamy mouthfeel.',
    basePriceCents: 425,
    temperatureMode: 'hot_only',
    sortOrder: 7,
    groups: hotMilkGroups('whole', '0')
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'lungo-noir',
    name: 'Black Velvet Lungo',
    description: 'Extended extraction double shot showcasing toasted walnut and dark berry aromatics.',
    basePriceCents: 375,
    temperatureMode: 'hot_and_iced',
    sortOrder: 8,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'no_milk', defaultSweetness: '0' })
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'kampot-red-eye',
    name: 'Red Eye Shot-In-The-Dark',
    description: 'Single-origin filter brew fortified with a fresh shot of Kampot espresso.',
    basePriceCents: 425,
    temperatureMode: 'hot_and_iced',
    sortOrder: 9,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'no_milk', defaultSweetness: '0' })
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'cardamom-espresso',
    name: 'Spiced Cardamom Espresso',
    description: 'Fragrant crushed green cardamom steeped beneath a freshly pulled double shot.',
    basePriceCents: 350,
    temperatureMode: 'hot_only',
    sortOrder: 10,
    groups: espressoShotGroups('25')
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'con-panna-crema',
    name: 'Espresso Cream Crown',
    description: 'Double espresso finished with a lightly sweetened vanilla cream cap.',
    basePriceCents: 375,
    temperatureMode: 'hot_only',
    sortOrder: 11,
    groups: espressoShotGroups('25')
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'kampot-long-black',
    name: 'Roasted Long Black',
    description: 'Hot filtered water crowned with a double espresso shot to preserve thick golden crema.',
    basePriceCents: 350,
    temperatureMode: 'hot_and_iced',
    sortOrder: 12,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'no_milk', defaultSweetness: '0' })
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'dry-foam-cappuccino',
    name: 'Dry-Foam Artisan Cappuccino',
    description: 'Light-textured high-foam cappuccino dusted with raw cacao nibs.',
    basePriceCents: 450,
    temperatureMode: 'hot_only',
    sortOrder: 13,
    groups: hotMilkGroups('whole', '0')
  },
  {
    categorySlug: 'espresso-classics',
    slug: 'honey-cortado',
    name: 'Wildflower Honey Cortado',
    description: 'Cambodian wildflower honey whisked into double espresso and velvety warm milk.',
    basePriceCents: 445,
    temperatureMode: 'hot_only',
    sortOrder: 14,
    groups: hotMilkGroups('whole', '50')
  },

  // =========================================================================
  // 2. Milk & Signature Lattes (18 drinks)
  // =========================================================================
  {
    categorySlug: 'milk-signature',
    slug: 'flat-white',
    name: 'Flat White',
    description: 'Velvety microfoam folded through a rich double ristretto shot.',
    basePriceCents: 450,
    temperatureMode: 'hot_only',
    sortOrder: 1,
    groups: hotMilkGroups('whole', '0')
  },
  {
    categorySlug: 'milk-signature',
    slug: 'caffe-latte',
    name: 'Caffe Latte',
    description: 'Balanced double espresso paired with silky steamed milk or over cold ice.',
    basePriceCents: 475,
    temperatureMode: 'hot_and_iced',
    sortOrder: 2,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'spanish-latte',
    name: 'Spanish Latte',
    description: 'Sweetened condensed milk base layered with double espresso and milk.',
    basePriceCents: 525,
    temperatureMode: 'hot_and_iced',
    sortOrder: 3,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'whole', defaultSweetness: '100' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'amber-caramel-drizzle-latte',
    name: 'Amber Caramel Drizzle Latte',
    description: 'Silky vanilla-infused milk marked with espresso and crosshatched amber caramel.',
    basePriceCents: 545,
    temperatureMode: 'hot_and_iced',
    sortOrder: 4,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'cinnamon-crumb-latte',
    name: 'Spiced Cinnamon Crumb Latte',
    description: 'Warm Saigon cinnamon syrup blended with espresso, steamed milk, and brown sugar spice.',
    basePriceCents: 545,
    temperatureMode: 'hot_and_iced',
    sortOrder: 5,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'brown-butter-oat-latte',
    name: 'Toasted Oat & Brown Butter Latte',
    description: 'Nutty browned butter aroma paired with barista oat milk and smooth double espresso.',
    basePriceCents: 550,
    temperatureMode: 'hot_and_iced',
    sortOrder: 6,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'kampot-palm-sugar-latte',
    name: 'Kampot Palm Sugar Latte',
    description: 'Caramelized Cambodian palm sugar syrup layered with roasted espresso and creamy milk.',
    basePriceCents: 535,
    temperatureMode: 'hot_and_iced',
    sortOrder: 7,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'vanilla-orchid-latte',
    name: 'Madagascar Vanilla Bean Latte',
    description: 'Light-roast espresso swirled with fragrant vanilla bean paste and microfoam.',
    basePriceCents: 525,
    temperatureMode: 'hot_and_iced',
    sortOrder: 8,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'hazelnut-praline-latte',
    name: 'Roasted Hazelnut Praline Latte',
    description: 'Slow-roasted hazelnut praline melted into velvety milk and double espresso.',
    basePriceCents: 545,
    temperatureMode: 'hot_and_iced',
    sortOrder: 9,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'honeycomb-almond-flat-white',
    name: 'Honeycomb Almond Flat White',
    description: 'Ristretto shots poured over steamed almond milk with golden honeycomb sweetness.',
    basePriceCents: 535,
    temperatureMode: 'hot_and_iced',
    sortOrder: 10,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'almond', defaultSweetness: '50' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'lavender-velvet-oat-latte',
    name: 'Lavender Velvet Oat Latte',
    description: 'Floral culinary lavender steeped into creamy oat milk and silky espresso.',
    basePriceCents: 555,
    temperatureMode: 'hot_and_iced',
    sortOrder: 11,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'pistachio-cream-latte',
    name: 'Roasted Pistachio Cream Latte',
    description: 'Savory-sweet pistachio butter blended with double espresso and browned butter salt.',
    basePriceCents: 575,
    temperatureMode: 'hot_and_iced',
    sortOrder: 12,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'pumpkin-spice-orchard-latte',
    name: 'Autumn Orchard Spice Latte',
    description: 'Nutmeg, clove, ginger, and roasted squash spiced crema balanced by bold espresso.',
    basePriceCents: 565,
    temperatureMode: 'hot_and_iced',
    sortOrder: 13,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'maple-pecan-crema-latte',
    name: 'Maple Pecan Crema Latte',
    description: 'Toasted pecan essence and dark maple syrup finished with crisp sugar crunch.',
    basePriceCents: 555,
    temperatureMode: 'hot_and_iced',
    sortOrder: 14,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'cardamom-rose-latte',
    name: 'Cardamom Rose Silk Latte',
    description: 'Aromatic Damascus rosewater and crushed green cardamom in velvety steamed milk.',
    basePriceCents: 550,
    temperatureMode: 'hot_and_iced',
    sortOrder: 15,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'toffee-brittle-latte',
    name: 'Smoked Toffee Brittle Latte',
    description: 'English toffee caramel folded with dark espresso and sea-salted milk.',
    basePriceCents: 545,
    temperatureMode: 'hot_and_iced',
    sortOrder: 16,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'pandan-coconut-latte',
    name: 'Pandan Coconut Silk Latte',
    description: 'Fresh pandan leaf infusion swirled over coconut-kissed milk and smooth espresso.',
    basePriceCents: 545,
    temperatureMode: 'hot_and_iced',
    sortOrder: 17,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'milk-signature',
    slug: 'salted-butterscotch-latte',
    name: 'Salted Butterscotch Velvet Latte',
    description: 'Slow-cooked smoked butterscotch paired with double espresso and silky milk.',
    basePriceCents: 555,
    temperatureMode: 'hot_and_iced',
    sortOrder: 18,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },

  // =========================================================================
  // 3. Shaken & Iced Espresso (14 drinks)
  // =========================================================================
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'iced-brown-sugar-espresso',
    name: 'Iced Brown Sugar Espresso',
    description: 'Shaken double espresso over muscovado brown sugar syrup, ice, and oat milk.',
    basePriceCents: 550,
    temperatureMode: 'iced_only',
    sortOrder: 1,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '75' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'shaken-hazelnut-oat-espresso',
    name: 'Shaken Hazelnut Oat Espresso',
    description: 'Hand-shaken double espresso chilled with roasted hazelnut syrup and oat milk.',
    basePriceCents: 565,
    temperatureMode: 'iced_only',
    sortOrder: 2,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'shaken-toasted-vanilla-espresso',
    name: 'Shaken Toasted Vanilla Espresso',
    description: 'Caramelized vanilla syrup shaken with hot espresso over ice and topped with oat milk.',
    basePriceCents: 555,
    temperatureMode: 'iced_only',
    sortOrder: 3,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'shaken-cinnamon-oat-crema',
    name: 'Shaken Cinnamon Oat Crema',
    description: 'Vigorous iced espresso shake spiced with warm cinnamon and velvety oat milk.',
    basePriceCents: 565,
    temperatureMode: 'iced_only',
    sortOrder: 4,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '75' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'shaken-maple-muscovado-espresso',
    name: 'Shaken Maple Muscovado Espresso',
    description: 'Dark maple and unrefined cane sugar shaken into frothy espresso over crystal ice.',
    basePriceCents: 565,
    temperatureMode: 'iced_only',
    sortOrder: 5,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '75' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'iced-kampot-pepper-tonic-espresso',
    name: 'Iced Kampot Citrus Espresso Tonic',
    description: 'Crisp tonic water infused with green Kampot peppercorn zest and bright espresso.',
    basePriceCents: 525,
    temperatureMode: 'iced_only',
    sortOrder: 6,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '25' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'shaken-cardamom-coconut-espresso',
    name: 'Shaken Cardamom Coconut Espresso',
    description: 'Aerated espresso shaken with aromatic cardamom and chilled creamy milk.',
    basePriceCents: 560,
    temperatureMode: 'iced_only',
    sortOrder: 7,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'iced-orange-blossom-espresso',
    name: 'Iced Orange Blossom Espresso',
    description: 'Fresh Valencia orange peel shaken with double espresso over cold mineral ice.',
    basePriceCents: 535,
    temperatureMode: 'iced_only',
    sortOrder: 8,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '25' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'shaken-blackberry-roast-espresso',
    name: 'Shaken Blackberry Roast Espresso',
    description: 'Ripe blackberry reduction shaken with double espresso and cold creamy oat milk.',
    basePriceCents: 565,
    temperatureMode: 'iced_only',
    sortOrder: 9,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'iced-pomelo-espresso-fizz',
    name: 'Iced Pomelo Espresso Fizz',
    description: 'Zesty Cambodian pomelo juice sparkling beneath a slow-poured double shot.',
    basePriceCents: 535,
    temperatureMode: 'iced_only',
    sortOrder: 10,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '50' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'shaken-almond-honey-espresso',
    name: 'Shaken Almond Honey Espresso',
    description: 'Wildflower honey and espresso shaken briskly with chilled roasted almond milk.',
    basePriceCents: 555,
    temperatureMode: 'iced_only',
    sortOrder: 11,
    groups: icedOnlyGroups({ defaultMilk: 'almond', defaultSweetness: '50' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'iced-sparkling-yuzu-americano',
    name: 'Iced Sparkling Yuzu Americano',
    description: 'Tart Japanese yuzu citrus sparkling soda crowned with vibrant double espresso.',
    basePriceCents: 515,
    temperatureMode: 'iced_only',
    sortOrder: 12,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '25' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'shaken-pistachio-espresso',
    name: 'Shaken Pistachio Espresso',
    description: 'Chilled espresso foam layered with nutty pistachio crema over cold oat milk.',
    basePriceCents: 575,
    temperatureMode: 'iced_only',
    sortOrder: 13,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'shaken-iced-espresso',
    slug: 'shaken-butter-pecan-espresso',
    name: 'Shaken Butter Pecan Espresso',
    description: 'Toasted pecan syrup shaken with bold double espresso and smooth cold milk.',
    basePriceCents: 565,
    temperatureMode: 'iced_only',
    sortOrder: 14,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },

  // =========================================================================
  // 4. Cold Brew & Velvet Foam (16 drinks)
  // =========================================================================
  {
    categorySlug: 'cold-craft',
    slug: 'cold-brew',
    name: 'Cold Brew',
    description: '18-hour cold-steeped washed coffee with clean cocoa sweetness.',
    basePriceCents: 450,
    temperatureMode: 'iced_only',
    sortOrder: 1,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '0' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'salted-caramel-velvet-cold-brew',
    name: 'Salted Caramel Velvet Cold Brew',
    description: '18-hour cold brew finished with lightly salted caramel cream foam.',
    basePriceCents: 545,
    temperatureMode: 'iced_only',
    sortOrder: 2,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'vanilla-silk-cold-brew',
    name: 'Vanilla Silk Cream Cold Brew',
    description: 'Slow-steeped cold brew kissed with vanilla and a cascade of sweet cream.',
    basePriceCents: 525,
    temperatureMode: 'iced_only',
    sortOrder: 3,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'dark-cocoa-foam-cold-brew',
    name: 'Dark Cocoa Foam Cold Brew',
    description: 'Rich cold brew crowned with bittersweet chocolate malt cold foam.',
    basePriceCents: 545,
    temperatureMode: 'iced_only',
    sortOrder: 4,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'pumpkin-cream-cold-brew',
    name: 'Spiced Autumn Cream Cold Brew',
    description: 'Vanilla-sweetened cold brew topped with spiced nutmeg and cinnamon cream foam.',
    basePriceCents: 555,
    temperatureMode: 'iced_only',
    sortOrder: 5,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '75' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'irish-cream-velvet-cold-brew',
    name: 'Non-Alcoholic Irish Velvet Cold Brew',
    description: 'Roasted cacao-vanilla sweet foam drifting over smooth 18-hour cold brew.',
    basePriceCents: 555,
    temperatureMode: 'iced_only',
    sortOrder: 6,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'cinnamon-caramel-cloud-cold-brew',
    name: 'Cinnamon Amber Cloud Cold Brew',
    description: 'Spiced cinnamon caramel cold brew layered with velvety sweet cream foam.',
    basePriceCents: 550,
    temperatureMode: 'iced_only',
    sortOrder: 7,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'pandan-cloud-cold-brew',
    name: 'Pandan Cloud Cold Brew',
    description: 'Fragrant emerald pandan cold foam floating atop silky Kampot cold brew.',
    basePriceCents: 545,
    temperatureMode: 'iced_only',
    sortOrder: 8,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'pistachio-foam-cold-brew',
    name: 'Pistachio Velvet Foam Cold Brew',
    description: 'Roasted pistachio cream cap dusted with crushed nuts over dark cold brew.',
    basePriceCents: 565,
    temperatureMode: 'iced_only',
    sortOrder: 9,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'white-cocoa-mint-cold-brew',
    name: 'White Cocoa Mint Cold Brew',
    description: 'Crisp peppermint white cacao foam floated over smooth cold-steeped coffee.',
    basePriceCents: 550,
    temperatureMode: 'iced_only',
    sortOrder: 10,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'nitro-silk-draft',
    name: 'Nitrogen Cascade Silk Draft',
    description: 'Cold brew infused with nitrogen for a velvety stout-like crema without dairy.',
    basePriceCents: 515,
    temperatureMode: 'iced_only',
    sortOrder: 11,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '0' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'nitro-vanilla-sweet-draft',
    name: 'Nitrogen Vanilla Velvet Draft',
    description: 'Cascading nitrogen cold brew swirled with house-made Madagascar vanilla cream.',
    basePriceCents: 545,
    temperatureMode: 'iced_only',
    sortOrder: 12,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'honey-ginger-cold-brew',
    name: 'Kampot Honey Ginger Cold Brew',
    description: 'Zesty fresh ginger and raw forest honey brightens crisp 18-hour cold brew.',
    basePriceCents: 525,
    temperatureMode: 'iced_only',
    sortOrder: 13,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'coconut-palm-cold-brew',
    name: 'Roasted Coconut Palm Cold Brew',
    description: 'Palm caramel and toasted coconut cream folded gently through dark cold brew.',
    basePriceCents: 535,
    temperatureMode: 'iced_only',
    sortOrder: 14,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'lavender-oat-foam-cold-brew',
    name: 'Lavender Oat Foam Cold Brew',
    description: 'Plant-based oat foam steeped with culinary lavender over chilled cold brew.',
    basePriceCents: 555,
    temperatureMode: 'iced_only',
    sortOrder: 15,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'cold-craft',
    slug: 'espresso-tonic-cold-brew-fusion',
    name: 'Double Steeped Espresso Cold Brew',
    description: '18-hour cold brew topped with a fresh hot espresso shot for layered complexity.',
    basePriceCents: 525,
    temperatureMode: 'iced_only',
    sortOrder: 16,
    groups: icedOnlyGroups({ defaultMilk: 'no_milk', defaultSweetness: '0' })
  },

  // =========================================================================
  // 5. Mocha & Cacao Bar (12 drinks)
  // =========================================================================
  {
    categorySlug: 'mocha-cacao',
    slug: 'caffe-mocha',
    name: 'Caffe Mocha',
    description: 'Single-origin dark chocolate melted into espresso and textured milk.',
    basePriceCents: 525,
    temperatureMode: 'hot_and_iced',
    sortOrder: 1,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '100' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'ivory-cacao-mocha',
    name: 'Ivory White Cacao Mocha',
    description: 'Silky cocoa butter white chocolate whisked with espresso and steamed milk.',
    basePriceCents: 545,
    temperatureMode: 'hot_and_iced',
    sortOrder: 2,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'tuxedo-marbled-mocha',
    name: 'Marbled Midnight & Ivory Mocha',
    description: 'Dual swirl of dark 70% cacao and creamy white chocolate over double espresso.',
    basePriceCents: 565,
    temperatureMode: 'hot_and_iced',
    sortOrder: 3,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'peppermint-cacao-mocha',
    name: 'Crisp Mint Dark Mocha',
    description: 'Garden peppermint essence folded into dark melted chocolate and double espresso.',
    basePriceCents: 555,
    temperatureMode: 'hot_and_iced',
    sortOrder: 4,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'salted-caramel-fudge-mocha',
    name: 'Salted Caramel Fudge Mocha',
    description: 'Bittersweet fudge mocha finished with sea-salted amber caramel and espresso.',
    basePriceCents: 565,
    temperatureMode: 'hot_and_iced',
    sortOrder: 5,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'toasted-white-cocoa-mocha',
    name: 'Caramelized Ivory Cocoa Mocha',
    description: 'Slow-toasted white cacao butter balanced by rich espresso and steamed milk.',
    basePriceCents: 555,
    temperatureMode: 'hot_and_iced',
    sortOrder: 6,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'hazelnut-gianduja-mocha',
    name: 'Roasted Hazelnut Gianduja Mocha',
    description: 'Piedmont-style hazelnut chocolate praline melted into double espresso.',
    basePriceCents: 565,
    temperatureMode: 'hot_and_iced',
    sortOrder: 7,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'spiced-aztec-chili-mocha',
    name: 'Kampot Pepper & Chili Cacao Mocha',
    description: 'Warming red Kampot peppercorn and cinnamon spice in dark single-origin cacao.',
    basePriceCents: 565,
    temperatureMode: 'hot_and_iced',
    sortOrder: 8,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'raspberry-velvet-mocha',
    name: 'Tart Raspberry Velvet Mocha',
    description: 'Bright ruby raspberry coulis layered beneath bittersweet dark chocolate espresso.',
    basePriceCents: 560,
    temperatureMode: 'hot_and_iced',
    sortOrder: 9,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'single-origin-hot-cacao',
    name: 'Single-Origin Artisanal Hot Cacao',
    description: 'Caffeine-light steamed whole milk whisked with stone-ground dark cacao and vanilla.',
    basePriceCents: 465,
    temperatureMode: 'hot_only',
    sortOrder: 10,
    groups: hotMilkGroups('whole', '75')
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'peppermint-ivory-cocoa',
    name: 'Crisp Mint Ivory Cocoa',
    description: 'Cooling peppermint blended into creamy white chocolate and double espresso.',
    basePriceCents: 535,
    temperatureMode: 'hot_and_iced',
    sortOrder: 11,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'mocha-cacao',
    slug: 'coconut-almond-praline-mocha',
    name: 'Coconut Almond Praline Mocha',
    description: 'Toasted coconut and almond milk steamed with dark chocolate and bold espresso.',
    basePriceCents: 575,
    temperatureMode: 'hot_and_iced',
    sortOrder: 12,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'almond', defaultSweetness: '75' })
  },

  // =========================================================================
  // 6. Matcha & Tea Lattes (14 drinks)
  // =========================================================================
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'uji-ceremonial-matcha-latte',
    name: 'Uji Ceremonial Matcha Latte',
    description: 'First-harvest Uji stone-milled matcha whisked smooth into silky milk.',
    basePriceCents: 535,
    temperatureMode: 'hot_and_iced',
    sortOrder: 1,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'iced-strawberry-foam-matcha',
    name: 'Iced Berry Cream Matcha Latte',
    description: 'Earthy ceremonial matcha over ice crowned with ruby strawberry sweet cream foam.',
    basePriceCents: 575,
    temperatureMode: 'iced_only',
    sortOrder: 2,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'iced-lavender-oat-matcha',
    name: 'Iced Lavender Cloud Oat Matcha',
    description: 'Creamy oat matcha topped with fragrant botanical lavender velvet foam.',
    basePriceCents: 585,
    temperatureMode: 'iced_only',
    sortOrder: 3,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'pandan-creme-matcha-latte',
    name: 'Pandan Cloud Matcha Latte',
    description: 'Vibrant Uji matcha layered with sweet pandan crema and silky cold milk.',
    basePriceCents: 565,
    temperatureMode: 'hot_and_iced',
    sortOrder: 4,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'coconut-cloud-matcha',
    name: 'Coconut Cream Matcha Latte',
    description: 'Rich ceremonial green tea whisked over tropical coconut-infused milk.',
    basePriceCents: 565,
    temperatureMode: 'hot_and_iced',
    sortOrder: 5,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'spiced-masala-chai-latte',
    name: 'Spiced Masala Chai Silk Latte',
    description: 'Black Assam tea simmered with cinnamon, ginger, cardamom, cloves, and milk.',
    basePriceCents: 515,
    temperatureMode: 'hot_and_iced',
    sortOrder: 6,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'dirty-kampot-chai-latte',
    name: 'Espresso-Spiked Masala Chai Latte',
    description: 'Warming spiced chai latte fortified with a freshly pulled double shot of espresso.',
    basePriceCents: 575,
    temperatureMode: 'hot_and_iced',
    sortOrder: 7,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'iced-pumpkin-foam-chai',
    name: 'Iced Autumn Cream Chai Latte',
    description: 'Chilled spiced masala chai finished with velvety nutmeg-cinnamon cream foam.',
    basePriceCents: 565,
    temperatureMode: 'iced_only',
    sortOrder: 8,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'london-mist-earl-grey',
    name: 'Bergamot Vanilla Silk Fog',
    description: 'Aromatic Earl Grey black tea steeped with Madagascar vanilla and steamed milk.',
    basePriceCents: 495,
    temperatureMode: 'hot_and_iced',
    sortOrder: 9,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'roasted-hojicha-oat-latte',
    name: 'Roasted Hojicha Oat Latte',
    description: 'Slow-roasted Kyoto green tea with comforting caramel-toasted nut notes and oat milk.',
    basePriceCents: 535,
    temperatureMode: 'hot_and_iced',
    sortOrder: 10,
    groups: hotAndIcedGroups({ defaultTemp: 'hot', defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'honey-citron-ginger-tea',
    name: 'Honey Citron & Ginger Infusion',
    description: 'Soothing yuzu citron marmalade, ginger root, and green mint steeped in hot water.',
    basePriceCents: 465,
    temperatureMode: 'hot_only',
    sortOrder: 11,
    groups: [
      { groupCode: 'size', isRequired: true, defaultValueCode: 'regular', sortOrder: 1 },
      { groupCode: 'sweetness', isRequired: true, defaultValueCode: '75', sortOrder: 2 },
      { groupCode: 'addon', isRequired: false, sortOrder: 3 }
    ]
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'jasmine-peach-milk-tea',
    name: 'Jasmine Peach Silk Tea',
    description: 'Floral green jasmine tea blended with white peach nectar and creamy milk.',
    basePriceCents: 515,
    temperatureMode: 'hot_and_iced',
    sortOrder: 12,
    groups: hotAndIcedGroups({ defaultTemp: 'iced', defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'black-sesame-matcha-cloud',
    name: 'Roasted Black Sesame Matcha',
    description: 'Nutty stone-ground black sesame cream layered over ceremonial iced Uji matcha.',
    basePriceCents: 585,
    temperatureMode: 'iced_only',
    sortOrder: 13,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '50' })
  },
  {
    categorySlug: 'matcha-tea-latte',
    slug: 'mango-crema-matcha-cooler',
    name: 'Iced Mango Crema Matcha',
    description: 'Golden Kampot mango puree swirled below emerald Uji matcha and milk.',
    basePriceCents: 575,
    temperatureMode: 'iced_only',
    sortOrder: 14,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '50' })
  },

  // =========================================================================
  // 7. Glacier Blended Frappes (12 drinks)
  // =========================================================================
  {
    categorySlug: 'blended-ice-craft',
    slug: 'caramel-crunch-glacier',
    name: 'Amber Caramel Crunch Glacier',
    description: 'Ice-blended espresso, milk, and smoked butter caramel topped with crunch crystals.',
    basePriceCents: 585,
    temperatureMode: 'iced_only',
    sortOrder: 1,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'espresso-fudge-chip-glacier',
    name: 'Espresso Cacao Nib Glacier',
    description: 'Roasted espresso blended with crushed cacao nibs, dark chocolate, and milk.',
    basePriceCents: 595,
    temperatureMode: 'iced_only',
    sortOrder: 2,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'double-dark-fudge-glacier',
    name: 'Double Dark Fudge Cream Glacier',
    description: 'Coffee-free velvety dark chocolate chip ice blend swirled with bittersweet fudge.',
    basePriceCents: 575,
    temperatureMode: 'iced_only',
    sortOrder: 3,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'uji-matcha-velvet-glacier',
    name: 'Uji Matcha Velvet Glacier',
    description: 'Ceremonial green tea spun smooth with crushed ice, vanilla bean, and milk.',
    basePriceCents: 585,
    temperatureMode: 'iced_only',
    sortOrder: 4,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'strawberry-silk-glacier',
    name: 'Crushed Strawberry Silk Glacier',
    description: 'Sweet strawberry puree blended smooth with cold milk and vanilla cream.',
    basePriceCents: 565,
    temperatureMode: 'iced_only',
    sortOrder: 5,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'vanilla-bean-cream-glacier',
    name: 'Madagascar Vanilla Cream Glacier',
    description: 'Speckled vanilla bean pods spun into an ultra-smooth, coffee-free milk chill.',
    basePriceCents: 545,
    temperatureMode: 'iced_only',
    sortOrder: 6,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'mocha-cookie-crumble-glacier',
    name: 'Cocoa Biscuit Mocha Glacier',
    description: 'Espresso and dark chocolate ice blend layered with crunchy cocoa wafer crumbles.',
    basePriceCents: 595,
    temperatureMode: 'iced_only',
    sortOrder: 7,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'ivory-cacao-glacier',
    name: 'Ivory Cacao Espresso Glacier',
    description: 'Smooth white chocolate cocoa butter spun with chilled espresso and milk.',
    basePriceCents: 585,
    temperatureMode: 'iced_only',
    sortOrder: 8,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'salted-pistachio-glacier',
    name: 'Roasted Pistachio Cream Glacier',
    description: 'Ice-blended pistachio praline and espresso finished with salted toasted crumb.',
    basePriceCents: 605,
    temperatureMode: 'iced_only',
    sortOrder: 9,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '50' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'thai-amber-tea-glacier',
    name: 'Spiced Amber Milk Tea Glacier',
    description: 'Slow-brewed red tea with star anise and vanilla spun into a frost-smooth frappe.',
    basePriceCents: 565,
    temperatureMode: 'iced_only',
    sortOrder: 10,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'coffee-jelly-espresso-glacier',
    name: 'Roasted Coffee Jelly Glacier',
    description: 'Chilled espresso milk ice blend poured over house-made cold brew coffee jelly cubes.',
    basePriceCents: 595,
    temperatureMode: 'iced_only',
    sortOrder: 11,
    groups: icedOnlyGroups({ defaultMilk: 'whole', defaultSweetness: '75' })
  },
  {
    categorySlug: 'blended-ice-craft',
    slug: 'mango-coconut-snow-glacier',
    name: 'Tropical Mango Coconut Glacier',
    description: 'Sun-ripened Cambodian mango blended frosty with creamy coconut-oat milk.',
    basePriceCents: 575,
    temperatureMode: 'iced_only',
    sortOrder: 12,
    groups: icedOnlyGroups({ defaultMilk: 'oat', defaultSweetness: '50' })
  },

  // =========================================================================
  // 8. Botanical & Citrus Coolers (10 drinks)
  // =========================================================================
  {
    categorySlug: 'botanical-refreshers',
    slug: 'strawberry-hibiscus-coconut-milk',
    name: 'Berry Hibiscus Coconut Silk',
    description: 'Crushed red berries and white tea shaken with creamy plant milk over ice.',
    basePriceCents: 535,
    temperatureMode: 'iced_only',
    sortOrder: 1,
    groups: coolerGroups('oat', '75')
  },
  {
    categorySlug: 'botanical-refreshers',
    slug: 'strawberry-acai-botanical-cooler',
    name: 'Wild Strawberry Acai Cooler',
    description: 'Vibrant berry acai infusion shaken with green coffee extract and freeze-dried berries.',
    basePriceCents: 495,
    temperatureMode: 'iced_only',
    sortOrder: 2,
    groups: coolerGroups('no_milk', '75')
  },
  {
    categorySlug: 'botanical-refreshers',
    slug: 'dragonfruit-mango-citrus-cooler',
    name: 'Pitaya Mango Citrus Cooler',
    description: 'Ruby Cambodian dragonfruit and ripe mango shaken crisp over sparkling ice.',
    basePriceCents: 515,
    temperatureMode: 'iced_only',
    sortOrder: 3,
    groups: coolerGroups('no_milk', '75')
  },
  {
    categorySlug: 'botanical-refreshers',
    slug: 'dragonfruit-coconut-silk',
    name: 'Pitaya Coconut Velvet',
    description: 'Vibrant magenta dragonfruit and tropical mango smoothed with creamy plant milk.',
    basePriceCents: 535,
    temperatureMode: 'iced_only',
    sortOrder: 4,
    groups: coolerGroups('oat', '75')
  },
  {
    categorySlug: 'botanical-refreshers',
    slug: 'passionfruit-pineapple-sparkler',
    name: 'Passionfruit Pineapple Botanical',
    description: 'Tangy golden passionfruit and charred pineapple shaken briskly with green tea.',
    basePriceCents: 515,
    temperatureMode: 'iced_only',
    sortOrder: 5,
    groups: coolerGroups('no_milk', '50')
  },
  {
    categorySlug: 'botanical-refreshers',
    slug: 'yuzu-hibiscus-lemonade',
    name: 'Yuzu Hibiscus Pressed Lemonade',
    description: 'Crimson hibiscus petals steeped cold and shaken with zesty yuzu lemonade.',
    basePriceCents: 495,
    temperatureMode: 'iced_only',
    sortOrder: 6,
    groups: coolerGroups('no_milk', '50')
  },
  {
    categorySlug: 'botanical-refreshers',
    slug: 'peach-green-tea-cooler',
    name: 'White Peach & Green Tea Cooler',
    description: 'Delicate jade green tea shaken with sweet orchard peach and garden mint.',
    basePriceCents: 475,
    temperatureMode: 'iced_only',
    sortOrder: 7,
    groups: coolerGroups('no_milk', '50')
  },
  {
    categorySlug: 'botanical-refreshers',
    slug: 'blackberry-sage-citrus-cooler',
    name: 'Blackberry Sage Citrus Cooler',
    description: 'Muddled dark blackberries and fresh garden sage shaken over chilled citrus tea.',
    basePriceCents: 515,
    temperatureMode: 'iced_only',
    sortOrder: 8,
    groups: coolerGroups('no_milk', '50')
  },
  {
    categorySlug: 'botanical-refreshers',
    slug: 'lychee-rose-green-tea',
    name: 'Lychee Rose Jasmine Cooler',
    description: 'Juicy peeled lychee and floral jasmine tea chilled over crystal ice.',
    basePriceCents: 505,
    temperatureMode: 'iced_only',
    sortOrder: 9,
    groups: coolerGroups('no_milk', '50')
  },
  {
    categorySlug: 'botanical-refreshers',
    slug: 'tamarind-kumquat-sparkler',
    name: 'Kampot Tamarind Kumquat Fizz',
    description: 'Sweet-tangy Cambodian tamarind nectar brightened with pressed kumquat over ice.',
    basePriceCents: 485,
    temperatureMode: 'iced_only',
    sortOrder: 10,
    groups: coolerGroups('no_milk', '50')
  },

  // =========================================================================
  // 9. Hot Breakfast (10 food items)
  // =========================================================================
  {
    categorySlug: 'hot-breakfast',
    slug: 'smoked-bacon-gouda-ciabatta',
    name: 'Smoked Bacon & Aged Gouda Ciabatta',
    description: 'Applewood-smoked bacon, fluffy cage-free egg patty, and melted aged gouda on crisp ciabatta.',
    basePriceCents: 525,
    temperatureMode: 'hot_only',
    sortOrder: 1,
    groups: warmSavoryFoodGroups('warmed')
  },
  {
    categorySlug: 'hot-breakfast',
    slug: 'sausage-cheddar-brioche-melt',
    name: 'Herb Sausage & Sharp Cheddar Brioche',
    description: 'Savory herb-seasoned sausage patty, baked egg, and aged sharp cheddar on a toasted brioche bun.',
    basePriceCents: 515,
    temperatureMode: 'hot_only',
    sortOrder: 2,
    groups: warmSavoryFoodGroups('warmed')
  },
  {
    categorySlug: 'hot-breakfast',
    slug: 'truffle-mushroom-gruyere-egg-bites',
    name: 'Velvet Gruyere & Roasted Mushroom Egg Bites',
    description: 'Sous-vide slow-cooked cage-free eggs folded with Alpine gruyere and roasted cremini mushrooms.',
    basePriceCents: 495,
    temperatureMode: 'hot_only',
    sortOrder: 3,
    groups: warmSavoryFoodGroups('warmed')
  },
  {
    categorySlug: 'hot-breakfast',
    slug: 'roasted-pepper-egg-white-bites',
    name: 'Charred Red Pepper & Spinach Egg White Bites',
    description: 'Lightly whipped egg whites baked velvety smooth with charred sweet peppers, spinach, and monterey jack.',
    basePriceCents: 485,
    temperatureMode: 'hot_only',
    sortOrder: 4,
    groups: warmSavoryFoodGroups('warmed')
  },
  {
    categorySlug: 'hot-breakfast',
    slug: 'feta-spinach-egg-white-lavash',
    name: 'Mediterranean Feta & Spinach Egg White Wrap',
    description: 'Fluffy egg whites, baby spinach, sun-dried tomato spread, and crumbled feta in a toasted flatbread wrap.',
    basePriceCents: 505,
    temperatureMode: 'hot_only',
    sortOrder: 5,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'hot-breakfast',
    slug: 'plant-harvest-sausage-english-muffin',
    name: 'Plant-Based Harvest Patty & Cheddar Muffin',
    description: 'Savory rosemary plant-based breakfast patty, folded egg, and vintage cheddar on an English muffin.',
    basePriceCents: 545,
    temperatureMode: 'hot_only',
    sortOrder: 6,
    groups: warmSavoryFoodGroups('warmed')
  },
  {
    categorySlug: 'hot-breakfast',
    slug: 'double-cured-bacon-croissant-bun',
    name: 'Double-Cured Hickory Bacon & Egg Croissant',
    description: 'Thick-cut hickory smoked bacon, cheddar cheese, and folded egg tucked inside a flaky butter croissant.',
    basePriceCents: 565,
    temperatureMode: 'hot_only',
    sortOrder: 7,
    groups: warmSavoryFoodGroups('warmed')
  },
  {
    categorySlug: 'hot-breakfast',
    slug: 'turkey-bacon-egg-white-wheat-muffin',
    name: 'Smoked Turkey Bacon & Egg White Muffin',
    description: 'Crisp peppered turkey bacon, cage-free egg whites, and reduced-fat cheddar on a seeded wheat muffin.',
    basePriceCents: 495,
    temperatureMode: 'hot_only',
    sortOrder: 8,
    groups: warmSavoryFoodGroups('warmed')
  },
  {
    categorySlug: 'hot-breakfast',
    slug: 'chorizo-potato-egg-artisan-wrap',
    name: 'Spiced Chorizo, Crispy Potato & Egg Wrap',
    description: 'Warm flour tortilla filled with spiced pork chorizo, crispy breakfast potatoes, scrambled egg, and jack cheese.',
    basePriceCents: 550,
    temperatureMode: 'hot_only',
    sortOrder: 9,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'hot-breakfast',
    slug: 'caramelized-onion-brie-egg-tartlet',
    name: 'Caramelized Onion & Melted Brie Egg Tartlet',
    description: 'Flaky puff pastry cup baked with golden caramelized onions, creamy French brie, and free-range egg custard.',
    basePriceCents: 535,
    temperatureMode: 'hot_only',
    sortOrder: 10,
    groups: warmSavoryFoodGroups('warmed')
  },

  // =========================================================================
  // 10. Bakery & Pastries (10 food items)
  // =========================================================================
  {
    categorySlug: 'bakery-pastries',
    slug: 'french-cultured-butter-croissant',
    name: 'French Cultured Butter Croissant',
    description: 'Twenty-seven flaky laminated pastry layers crafted with Normandy-style cultured butter.',
    basePriceCents: 375,
    temperatureMode: 'hot_only',
    sortOrder: 1,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'bakery-pastries',
    slug: 'dark-cacao-baton-pain-au-chocolat',
    name: 'Dark Cacao Baton Croissant',
    description: 'Golden crisp croissant dough wrapped generously around two ribbons of bittersweet dark chocolate.',
    basePriceCents: 415,
    temperatureMode: 'hot_only',
    sortOrder: 2,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'bakery-pastries',
    slug: 'toasted-almond-frangipane-croissant',
    name: 'Toasted Almond Frangipane Croissant',
    description: 'Twice-baked croissant filled with sweet almond frangipane cream and topped with toasted flaked almonds.',
    basePriceCents: 450,
    temperatureMode: 'hot_only',
    sortOrder: 3,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'bakery-pastries',
    slug: 'whipped-ricotta-vanilla-danish',
    name: 'Whipped Sweet Cheese & Vanilla Danish',
    description: 'Delicate flaky pastry cradling velvety Madagascar vanilla bean cream cheese custard.',
    basePriceCents: 395,
    temperatureMode: 'hot_only',
    sortOrder: 4,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'bakery-pastries',
    slug: 'ham-swiss-gruyere-folded-croissant',
    name: 'Smoked Ham & Alpine Swiss Folded Croissant',
    description: 'Savory buttery croissant pocket stuffed with beechwood-smoked ham and nutty melted Swiss cheese.',
    basePriceCents: 485,
    temperatureMode: 'hot_only',
    sortOrder: 5,
    groups: warmSavoryFoodGroups('warmed')
  },
  {
    categorySlug: 'bakery-pastries',
    slug: 'roasted-banana-walnut-pecan-loaf',
    name: 'Caramelized Banana, Walnut & Pecan Loaf',
    description: 'Tender homestyle banana bread studded with roasted California walnuts and toasted pecans.',
    basePriceCents: 385,
    temperatureMode: 'hot_only',
    sortOrder: 6,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'bakery-pastries',
    slug: 'spiced-autumn-pepita-hearth-loaf',
    name: 'Spiced Autumn Squash & Toasted Pepita Loaf',
    description: 'Moist cinnamon-nutmeg harvest loaf crowned with lightly salted toasted green pumpkin seeds.',
    basePriceCents: 395,
    temperatureMode: 'hot_only',
    sortOrder: 7,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'bakery-pastries',
    slug: 'lemon-zest-poppyseed-pound-slice',
    name: 'Sicilian Lemon Zest & Poppyseed Iced Loaf',
    description: 'Bright lemon butter pound cake finished with a crackly tangy citrus sugar glaze.',
    basePriceCents: 385,
    temperatureMode: 'hot_only',
    sortOrder: 8,
    groups: warmPastryFoodGroups('as_is')
  },
  {
    categorySlug: 'bakery-pastries',
    slug: 'wild-blueberry-streusel-dome-muffin',
    name: 'Wild Blueberry & Oat Streusel Muffin',
    description: 'Buttermilk bakery muffin bursting with wild blueberries beneath a golden cinnamon-sugar crumble.',
    basePriceCents: 375,
    temperatureMode: 'hot_only',
    sortOrder: 9,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'bakery-pastries',
    slug: 'kampot-cinnamon-brown-butter-brioche-roll',
    name: 'Brown Butter & Cinnamon Swirl Brioche',
    description: 'Pillowy brioche spiral glazed with browned butter and fragrant Ceylon cinnamon vanilla icing.',
    basePriceCents: 435,
    temperatureMode: 'hot_only',
    sortOrder: 10,
    groups: warmPastryFoodGroups('warmed')
  },

  // =========================================================================
  // 11. Sandwiches & Bistro (10 food items)
  // =========================================================================
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'three-cheese-sourdough-griddle-melt',
    name: 'Artisan Three-Cheese Sourdough Melt',
    description: 'Sharp white cheddar, creamy mozzarella, and nutty gouda toasted crisp between garlic-buttered sourdough.',
    basePriceCents: 645,
    temperatureMode: 'hot_only',
    sortOrder: 1,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'heirloom-tomato-mozzarella-basil-focaccia',
    name: 'Vine Tomato, Fresh Mozzarella & Pesto Focaccia',
    description: 'Sweet roasted tomatoes, creamy buffalo mozzarella, spinach, and basil pesto pressed on rosemary focaccia.',
    basePriceCents: 675,
    temperatureMode: 'hot_only',
    sortOrder: 2,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'roasted-turkey-provolone-pesto-ciabatta',
    name: 'Herb-Roasted Turkey, Provolone & Pesto Panini',
    description: 'Slow-roasted breast of turkey layered with aged provolone and arugula pesto on crusty rustic ciabatta.',
    basePriceCents: 715,
    temperatureMode: 'hot_only',
    sortOrder: 3,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'smoked-ham-aged-swiss-dijon-baguette',
    name: 'Black Forest Ham & Aged Swiss Dijon Baguette',
    description: 'Thinly sliced Black Forest ham, Swiss cheese, and whole-grain Dijon butter on a crisp French baguette.',
    basePriceCents: 695,
    temperatureMode: 'hot_only',
    sortOrder: 4,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'chargrilled-chicken-bacon-brioche-panini',
    name: 'Chargrilled Chicken & Maple Bacon Brioche',
    description: 'Chargrilled chicken breast, maple bacon, sweet mustard glaze, and smoked cheddar on toasted brioche.',
    basePriceCents: 735,
    temperatureMode: 'hot_only',
    sortOrder: 5,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'crispy-falafel-tahini-flatbread-roll',
    name: 'Spiced Chickpea Falafel & Herb Tahini Wrap',
    description: 'Crisp cumin-herb chickpea falafel, roasted vegetables, pickled turnip, and sesame tahini in warm flatbread.',
    basePriceCents: 655,
    temperatureMode: 'hot_only',
    sortOrder: 6,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'kampot-pepper-beef-caramelized-onion-melt',
    name: 'Kampot Pepper Seared Beef & Gruyere Ciabatta',
    description: 'Cracked black Kampot pepper steak slices, sweet onion jam, and melted gruyere on griddled ciabatta.',
    basePriceCents: 765,
    temperatureMode: 'hot_only',
    sortOrder: 7,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'artisan-cheese-fruit-nut-bistro-box',
    name: 'Artisan Three-Cheese, Fig & Almond Bistro Box',
    description: 'Chilled grazing box with brie, gouda, white cheddar, seeded multigrain crackers, dried figs, and almonds.',
    basePriceCents: 685,
    temperatureMode: 'iced_only',
    sortOrder: 8,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'free-range-egg-cheddar-orchard-bistro-box',
    name: 'Free-Range Egg, Sharp Cheddar & Apple Bistro Box',
    description: 'Protein-packed chilled box with two boiled eggs, cheddar cubes, crisp apple slices, grapes, and peanut butter.',
    basePriceCents: 665,
    temperatureMode: 'iced_only',
    sortOrder: 9,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'lunch-sandwiches',
    slug: 'mediterranean-chicken-hummus-bistro-box',
    name: 'Lemon-Herb Chicken, Hummus & Naan Bistro Box',
    description: 'Chilled sliced lemon-herb chicken strips paired with roasted garlic hummus, cucumber, olives, and soft naan.',
    basePriceCents: 725,
    temperatureMode: 'iced_only',
    sortOrder: 10,
    groups: chilledFoodGroups()
  },

  // =========================================================================
  // 12. Sweet Treats & Cakes (10 food items)
  // =========================================================================
  {
    categorySlug: 'sweet-treats',
    slug: 'madagascar-vanilla-confetti-truffle-pop',
    name: 'Madagascar Vanilla Confetti Cake Truffle',
    description: 'Velvety vanilla sponge blended with buttercream, dipped in pink pastel coating with sugar confetti.',
    basePriceCents: 295,
    temperatureMode: 'iced_only',
    sortOrder: 1,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'sweet-treats',
    slug: 'belgian-dark-fudge-cacao-truffle-pop',
    name: 'Belgian Dark Fudge Cake Truffle',
    description: 'Rich chocolate fudge cake bite enrobed in glossy dark cocoa shell and finished with crisp chocolate curls.',
    basePriceCents: 295,
    temperatureMode: 'iced_only',
    sortOrder: 2,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'sweet-treats',
    slug: 'strawberry-shortcake-velvet-truffle-pop',
    name: 'Strawberry Cream Velvet Cake Truffle',
    description: 'Creamy berry-infused sponge truffle dipped in white cocoa coating and dusted with freeze-dried strawberries.',
    basePriceCents: 305,
    temperatureMode: 'iced_only',
    sortOrder: 3,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'sweet-treats',
    slug: 'sea-salt-dark-chocolate-espresso-brownie',
    name: 'Sea Salt Dark Cacao & Espresso Brownie',
    description: 'Dense fudgy dark chocolate brownie kissed with espresso roast and a scatter of Kampot flaky sea salt.',
    basePriceCents: 375,
    temperatureMode: 'hot_only',
    sortOrder: 4,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'sweet-treats',
    slug: 'brown-butter-chunk-chocolate-cookie',
    name: 'Brown Butter & Flaky Sea Salt Chocolate Cookie',
    description: 'Chewy-edged bakery cookie loaded with pooled dark cacao chunks, toasted brown butter, and sea salt.',
    basePriceCents: 345,
    temperatureMode: 'hot_only',
    sortOrder: 5,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'sweet-treats',
    slug: 'french-honey-shell-madeleine-trio',
    name: 'Classic French Blossom Honey Madeleines',
    description: 'Three golden scallop-shell sponge cakes delicately scented with orange blossom and wildflower honey.',
    basePriceCents: 335,
    temperatureMode: 'iced_only',
    sortOrder: 6,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'sweet-treats',
    slug: 'cranberry-white-cacao-bliss-bar',
    name: 'Tart Cranberry & Ivory Cacao Oat Bar',
    description: 'Spiced blondie square topped with tangy cream cheese frosting, tart dried cranberries, and white chocolate drizzle.',
    basePriceCents: 365,
    temperatureMode: 'iced_only',
    sortOrder: 7,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'sweet-treats',
    slug: 'uji-matcha-white-chocolate-cookie',
    name: 'Uji Matcha & Roasted Macadamia Soft Cookie',
    description: 'Vibrant ceremonial green tea soft-baked cookie studded with ivory cocoa chips and roasted macadamias.',
    basePriceCents: 365,
    temperatureMode: 'hot_only',
    sortOrder: 8,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'sweet-treats',
    slug: 'burnt-basque-vanilla-cheesecake-slice',
    name: 'Caramelized Basque Vanilla Bean Cheesecake',
    description: 'Creamy high-heat baked crustless cheesecake with a deeply caramelized top and custardy vanilla center.',
    basePriceCents: 525,
    temperatureMode: 'iced_only',
    sortOrder: 9,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'sweet-treats',
    slug: 'salted-pistachio-raspberry-frangipane-tart',
    name: 'Roasted Pistachio & Tart Raspberry Tartlet',
    description: 'Crisp shortcrust shell filled with whipped pistachio cream, fresh red raspberries, and crushed pistachios.',
    basePriceCents: 495,
    temperatureMode: 'iced_only',
    sortOrder: 10,
    groups: chilledFoodGroups()
  },

  // =========================================================================
  // 13. Oatmeal & Parfaits (10 food items)
  // =========================================================================
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'classic-steel-cut-oats-berry-nut-bowl',
    name: 'Warm Steel-Cut Oats with Walnuts & Dried Berries',
    description: 'Slow-simmered heart-healthy rolled and steel-cut oats served warm with roasted walnuts, cranberries, and brown sugar.',
    basePriceCents: 445,
    temperatureMode: 'hot_only',
    sortOrder: 1,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'apple-cinnamon-pecan-hearth-oatmeal',
    name: 'Roasted Apple, Cinnamon & Pecan Rolled Oats',
    description: 'Creamy warm oatmeal topped with spiced orchard apples, caramelized pecans, and toasted oat clusters.',
    basePriceCents: 465,
    temperatureMode: 'hot_only',
    sortOrder: 2,
    groups: warmPastryFoodGroups('warmed')
  },
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'greek-yogurt-wild-berry-granola-parfait',
    name: 'Strained Greek Yogurt, Wild Berry & Honey Granola Parfait',
    description: 'Thick chilled honey-kissed Greek yogurt layered with strawberry-blueberry compote and crunchy almond granola.',
    basePriceCents: 495,
    temperatureMode: 'iced_only',
    sortOrder: 3,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'mango-passionfruit-coconut-chia-parfait',
    name: 'Tropical Mango, Passionfruit & Coconut Chia Parfait',
    description: 'Creamy coconut-soaked black chia pudding crowned with ripe Cambodian mango cubes and tangy passionfruit seeds.',
    basePriceCents: 515,
    temperatureMode: 'iced_only',
    sortOrder: 4,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'vanilla-almond-butter-overnight-oats',
    name: 'Madagascar Vanilla & Almond Butter Overnight Oats',
    description: 'Chilled oat milk overnight oats swirled with roasted almond butter, chia seeds, and sliced banana.',
    basePriceCents: 485,
    temperatureMode: 'iced_only',
    sortOrder: 5,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'uji-matcha-pistachio-chia-pudding-cup',
    name: 'Ceremonial Matcha & Pistachio Chia Pudding',
    description: 'Velvety oat chia parfait whisked with Uji matcha green tea and finished with toasted pistachios and coconut.',
    basePriceCents: 525,
    temperatureMode: 'iced_only',
    sortOrder: 6,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'dark-cacao-hazelnut-protein-oat-bowl',
    name: 'Dark Cacao & Roasted Hazelnut Overnight Oats',
    description: 'Rich cocoa overnight oats layered with Greek yogurt, crushed roasted hazelnuts, and dark cacao nibs.',
    basePriceCents: 495,
    temperatureMode: 'iced_only',
    sortOrder: 7,
    groups: chilledFoodGroups()
  },
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'everything-artisan-hearth-bagel',
    name: 'Toasted Sesame, Garlic & Poppy Everything Bagel',
    description: 'Kettle-boiled chewy artisan bagel generously coated with roasted sesame, poppy seeds, sea salt, and toasted garlic.',
    basePriceCents: 345,
    temperatureMode: 'hot_only',
    sortOrder: 8,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'cinnamon-raisin-sourdough-hearth-bagel',
    name: 'Cinnamon Swirl & Plump Raisin Sourdough Bagel',
    description: 'Warm chewy bagel marbled with fragrant ground cinnamon and plump California raisins.',
    basePriceCents: 345,
    temperatureMode: 'hot_only',
    sortOrder: 9,
    groups: warmSavoryFoodGroups('toasted_crisp')
  },
  {
    categorySlug: 'oatmeal-yogurt-bowls',
    slug: 'smashed-avocado-kampot-pepper-sourdough-toast',
    name: 'Smashed Avocado & Kampot Pepper Sourdough Toast',
    description: 'Thick charred artisan sourdough topped with smashed lime avocado, sesame dukkah, and cracked Kampot pepper.',
    basePriceCents: 545,
    temperatureMode: 'hot_only',
    sortOrder: 10,
    groups: warmSavoryFoodGroups('toasted_crisp')
  }
];
