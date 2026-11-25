import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  resolveLocalizedField,
  type DiscoveryMerchantDto,
  type DiscoveryProductDto,
  type DiscoveryRankingFactorDto,
  type PickupLocationDto,
  type SupportedLocale
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { merchants } from '../../db/merchantsSchema.js';
import { pickupLocations, storeSettings } from '../../db/schema.js';
import { loadProductSummaries } from '../catalog/queries.js';
import { resolveRequestLocale } from '../tenancy/resolver.js';

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(6371 * c * 100) / 100;
}

function mapLocationDto(
  row: typeof pickupLocations.$inferSelect,
  locale: SupportedLocale
): PickupLocationDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    slug: row.slug,
    name: resolveLocalizedField(row.name, row.translationsJson, locale, 'name'),
    district: resolveLocalizedField(row.district, row.translationsJson, locale, 'district'),
    address: resolveLocalizedField(row.address, row.translationsJson, locale, 'address'),
    pickupInstructions: resolveLocalizedField(
      row.pickupInstructions,
      row.translationsJson,
      locale,
      'pickupInstructions'
    ),
    operatingHoursText: row.operatingHoursText,
    latitude: row.latitude,
    longitude: row.longitude,
    isOpen: row.isOpen,
    isDefault: row.isDefault,
    sortOrder: row.sortOrder,
    translationsJson: row.translationsJson ?? null
  };
}

function getNearestBranch(
  branches: PickupLocationDto[],
  lat: number | null,
  lng: number | null
): { branch: PickupLocationDto | null; distanceKm: number | null } {
  if (branches.length === 0) return { branch: null, distanceKm: null };
  if (lat === null || lng === null) {
    const def = branches.find((b) => b.isDefault && b.isOpen) ?? branches.find((b) => b.isOpen) ?? branches[0]!;
    return { branch: def, distanceKm: null };
  }
  let best = branches[0]!;
  let bestDist = haversineKm(lat, lng, best.latitude, best.longitude);
  for (const b of branches.slice(1)) {
    const d = haversineKm(lat, lng, b.latitude, b.longitude);
    if (d < bestDist) {
      best = b;
      bestDist = d;
    }
  }
  return { branch: best, distanceKm: bestDist };
}

export function registerDiscoveryRoutes(fastify: FastifyInstance, db: AppDb): void {
  fastify.get<{
    Querystring: {
      q?: string;
      lat?: string;
      lng?: string;
      maxDistanceKm?: string;
      openNow?: string;
      serviceMode?: string;
    };
  }>('/api/discovery/merchants', async (request, reply) => {
    const locale = resolveRequestLocale(request, 'en');
    const q = request.query?.q?.trim().toLowerCase() ?? '';
    const lat = request.query?.lat ? Number.parseFloat(request.query.lat) : null;
    const lng = request.query?.lng ? Number.parseFloat(request.query.lng) : null;
    const validCoords =
      lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)
        ? { lat, lng }
        : { lat: null, lng: null };
    const maxDistanceKm = request.query?.maxDistanceKm
      ? Number.parseFloat(request.query.maxDistanceKm)
      : null;
    const openNowOnly = request.query?.openNow === 'true';
    const serviceMode = request.query?.serviceMode === 'delivery' ? 'delivery' : 'pickup';

    // Delivery fulfillment is not currently enabled on this pickup-first platform; report accurately.
    if (serviceMode === 'delivery') {
      reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
      return {
        merchants: [],
        filters: { serviceMode: 'delivery', supportedServiceModes: ['pickup'] },
        notice:
          'Merchant delivery fleets are not yet active; switch filter to pickup to browse approved active merchants.'
      };
    }

    const activeMerchants = await db
      .select()
      .from(merchants)
      .where(eq(merchants.status, 'active'));

    if (activeMerchants.length === 0) {
      return { merchants: [], filters: { serviceMode: 'pickup', supportedServiceModes: ['pickup'] } };
    }

    const activeIds = activeMerchants.map((m) => m.id);
    const [settingsRows, locationRows] = await Promise.all([
      db.select().from(storeSettings).where(inArray(storeSettings.merchantId, activeIds)),
      db.select().from(pickupLocations).where(inArray(pickupLocations.merchantId, activeIds))
    ]);

    const settingsByMerchant = new Map(settingsRows.map((s) => [s.merchantId, s]));
    const results: DiscoveryMerchantDto[] = [];

    for (const m of activeMerchants) {
      const store = settingsByMerchant.get(m.id);
      if (!store) continue;
      const branches = locationRows
        .filter((l) => l.merchantId === m.id)
        .map((l) => mapLocationDto(l, locale));
      const openBranches = branches.filter((b) => b.isOpen);
      const { branch: nearestBranch, distanceKm } = getNearestBranch(
        openBranches.length > 0 ? openBranches : branches,
        validCoords.lat,
        validCoords.lng
      );

      const merchantOpen = store.isOpen && openBranches.length > 0;
      if (openNowOnly && !merchantOpen) continue;
      if (
        maxDistanceKm !== null &&
        Number.isFinite(maxDistanceKm) &&
        distanceKm !== null &&
        distanceKm > maxDistanceKm
      ) {
        continue;
      }

      const activeProducts = await loadProductSummaries(db, {
        merchantId: m.id,
        includeArchived: false,
        locale,
        branchId: nearestBranch?.id,
        hideBranchUnavailable: true
      });

      const storeName = resolveLocalizedField(store.storeName, store.translationsJson, locale, 'storeName');
      const tagline = resolveLocalizedField(store.tagline, store.translationsJson, locale, 'tagline');

      let matchedQuery = q.length === 0;
      let textRelevancePoints = 0;
      if (q.length > 0) {
        const khStore =
          store.translationsJson &&
          typeof store.translationsJson.kh === 'object' &&
          store.translationsJson.kh !== null
            ? (store.translationsJson.kh as Record<string, unknown>)
            : {};
        const merchantHaystack = [
          m.name,
          m.slug,
          storeName,
          tagline,
          typeof khStore.storeName === 'string' ? khStore.storeName : '',
          typeof khStore.tagline === 'string' ? khStore.tagline : '',
          ...branches.map((b) => `${b.name} ${b.district}`)
        ]
          .join(' ')
          .toLowerCase();

        if (merchantHaystack.includes(q)) {
          matchedQuery = true;
          textRelevancePoints = 40;
        } else {
          const matchingProd = activeProducts.some((p) => {
            const kh =
              p.translationsJson &&
              typeof p.translationsJson.kh === 'object' &&
              p.translationsJson.kh !== null
                ? (p.translationsJson.kh as Record<string, unknown>)
                : {};
            return `${p.name} ${p.description} ${typeof kh.name === 'string' ? kh.name : ''}`
              .toLowerCase()
              .includes(q);
          });
          if (matchingProd) {
            matchedQuery = true;
            textRelevancePoints = 25;
          }
        }
      }

      if (!matchedQuery) continue;

      const factors: DiscoveryRankingFactorDto[] = [
        {
          key: 'open_status',
          label: merchantOpen ? 'Open for pickup now' : 'Currently closed',
          points: merchantOpen ? 30 : 0
        },
        ...(distanceKm !== null
          ? [
              {
                key: 'distance_proximity',
                label: `${distanceKm} km away`,
                points: Math.max(0, Math.round(30 - Math.min(30, distanceKm * 3)))
              }
            ]
          : []),
        ...(textRelevancePoints > 0
          ? [
              {
                key: 'query_match',
                label: 'Matches search terms',
                points: textRelevancePoints
              }
            ]
          : []),
        {
          key: 'menu_depth',
          label: `${activeProducts.length} active item(s) at branch`,
          points: Math.min(15, activeProducts.length)
        }
      ];

      const rankingScore = factors.reduce((s, f) => s + f.points, 0);

      results.push({
        merchantId: m.id,
        merchantSlug: m.slug,
        name: storeName,
        tagline,
        isOpen: merchantOpen,
        supportsPickup: true,
        supportsDelivery: false,
        deliveryNotice: 'Pickup only — third-party delivery not enabled',
        rating: null,
        ratingCount: 0,
        ratingStatus: 'not_yet_rated',
        nearestBranch,
        distanceKm,
        activeBranchesCount: branches.length,
        activeProductsCount: activeProducts.length,
        rankingScore,
        rankingFactors: factors
      });
    }

    results.sort((a, b) => b.rankingScore - a.rankingScore || a.name.localeCompare(b.name));
    reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    return {
      merchants: results,
      filters: { serviceMode: 'pickup', supportedServiceModes: ['pickup'] }
    };
  });

  fastify.get<{
    Querystring: {
      q?: string;
      dietaryTag?: string;
      allergenExclude?: string;
      maxPriceCents?: string;
      lat?: string;
      lng?: string;
      maxDistanceKm?: string;
      merchantSlug?: string;
    };
  }>('/api/discovery/products', async (request, reply) => {
    const locale = resolveRequestLocale(request, 'en');
    const q = request.query?.q?.trim() || undefined;
    const dietaryTag = request.query?.dietaryTag?.trim() || undefined;
    const allergenExclude = request.query?.allergenExclude?.trim() || undefined;
    const maxPriceCents = request.query?.maxPriceCents
      ? Number.parseInt(request.query.maxPriceCents, 10)
      : null;
    const lat = request.query?.lat ? Number.parseFloat(request.query.lat) : null;
    const lng = request.query?.lng ? Number.parseFloat(request.query.lng) : null;
    const validCoords =
      lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)
        ? { lat, lng }
        : { lat: null, lng: null };
    const maxDistanceKm = request.query?.maxDistanceKm
      ? Number.parseFloat(request.query.maxDistanceKm)
      : null;
    const merchantSlugFilter = request.query?.merchantSlug?.trim().toLowerCase() || null;

    const activeMerchants = await db
      .select()
      .from(merchants)
      .where(
        merchantSlugFilter
          ? and(eq(merchants.status, 'active'), eq(merchants.slug, merchantSlugFilter))
          : eq(merchants.status, 'active')
      );

    if (activeMerchants.length === 0) {
      return { products: [] };
    }

    const activeIds = activeMerchants.map((m) => m.id);
    const locationRows = await db
      .select()
      .from(pickupLocations)
      .where(inArray(pickupLocations.merchantId, activeIds));

    const results: DiscoveryProductDto[] = [];

    for (const m of activeMerchants) {
      const branches = locationRows
        .filter((l) => l.merchantId === m.id)
        .map((l) => mapLocationDto(l, locale));
      const openBranches = branches.filter((b) => b.isOpen);
      const { branch: nearestBranch, distanceKm } = getNearestBranch(
        openBranches.length > 0 ? openBranches : branches,
        validCoords.lat,
        validCoords.lng
      );

      if (
        maxDistanceKm !== null &&
        Number.isFinite(maxDistanceKm) &&
        distanceKm !== null &&
        distanceKm > maxDistanceKm
      ) {
        continue;
      }

      const items = await loadProductSummaries(db, {
        merchantId: m.id,
        includeArchived: false,
        locale,
        branchId: nearestBranch?.id,
        hideBranchUnavailable: true,
        search: q
      });

      for (const product of items) {
        if (!product.isAvailable) continue;
        if (
          dietaryTag &&
          !(product.dietaryTags ?? []).includes(dietaryTag as NonNullable<typeof product.dietaryTags>[number])
        ) {
          continue;
        }
        if (
          allergenExclude &&
          (product.allergens ?? []).includes(allergenExclude as NonNullable<typeof product.allergens>[number])
        ) {
          continue;
        }
        if (maxPriceCents !== null && Number.isFinite(maxPriceCents) && product.basePriceCents > maxPriceCents) {
          continue;
        }

        const factors: DiscoveryRankingFactorDto[] = [
          { key: 'available_now', label: 'In stock & inside window', points: 30 },
          ...(distanceKm !== null
            ? [
                {
                  key: 'distance_proximity',
                  label: `${distanceKm} km to nearest branch`,
                  points: Math.max(0, Math.round(30 - Math.min(30, distanceKm * 3)))
                }
              ]
            : []),
          ...(q ? [{ key: 'search_match', label: `Matches "${q}"`, points: 35 }] : [])
        ];
        const rankingScore = factors.reduce((s, f) => s + f.points, 0);

        results.push({
          product,
          merchantId: m.id,
          merchantSlug: m.slug,
          merchantName: m.name,
          nearestBranchId: nearestBranch?.id ?? null,
          nearestBranchName: nearestBranch?.name ?? null,
          distanceKm,
          supportsPickup: true,
          supportsDelivery: false,
          rating: null,
          ratingStatus: 'not_yet_rated',
          rankingScore,
          rankingFactors: factors
        });
      }
    }

    results.sort(
      (a, b) =>
        b.rankingScore - a.rankingScore ||
        a.product.basePriceCents - b.product.basePriceCents ||
        a.product.name.localeCompare(b.product.name)
    );

    reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    return { products: results };
  });
}
