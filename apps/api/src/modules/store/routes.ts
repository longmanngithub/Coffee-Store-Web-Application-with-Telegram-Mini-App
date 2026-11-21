import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { updatePickupLocationSchema, updateStoreSettingsSchema } from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { pickupLocations, storeSettings } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import {
  loadPickupLocationById,
  loadPickupLocations,
  loadStoreSettings
} from '../catalog/queries.js';

export function registerStoreRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  const { requireAdmin } = createAuthMiddleware(db, env, betterAuth);

  fastify.get('/api/store', async (_request, reply) => {
    const [store, locations] = await Promise.all([
      loadStoreSettings(db),
      loadPickupLocations(db)
    ]);
    reply.header('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    return { store, locations };
  });

  fastify.get('/api/locations', async (_request, reply) => {
    const locations = await loadPickupLocations(db);
    reply.header('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    return { locations };
  });

  fastify.patch<{ Params: { locationId: string } }>(
    '/api/staff/locations/:locationId',
    async (request) => {
      await requireAdmin(request);
      const locationId = parseUuid(request.params.locationId, 'locationId');
      const body = parseBody(updatePickupLocationSchema, request.body);

      const [updated] = await db
        .update(pickupLocations)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.district !== undefined ? { district: body.district } : {}),
          ...(body.address !== undefined ? { address: body.address } : {}),
          ...(body.pickupInstructions !== undefined
            ? { pickupInstructions: body.pickupInstructions }
            : {}),
          ...(body.operatingHoursText !== undefined
            ? { operatingHoursText: body.operatingHoursText }
            : {}),
          ...(body.isOpen !== undefined ? { isOpen: body.isOpen } : {}),
          updatedAt: new Date()
        })
        .where(eq(pickupLocations.id, locationId))
        .returning({ id: pickupLocations.id });

      if (!updated) {
        throw notFound('LOCATION_NOT_FOUND', 'Pickup location not found.');
      }

      const location = await loadPickupLocationById(db, locationId);
      return { location };
    }
  );

  fastify.patch('/api/staff/store', async (request) => {
    await requireAdmin(request);
    const body = parseBody(updateStoreSettingsSchema, request.body);

    await db
      .update(storeSettings)
      .set({
        ...(body.storeName !== undefined ? { storeName: body.storeName } : {}),
        ...(body.tagline !== undefined ? { tagline: body.tagline } : {}),
        ...(body.pickupAddress !== undefined ? { pickupAddress: body.pickupAddress } : {}),
        ...(body.pickupInstructions !== undefined
          ? { pickupInstructions: body.pickupInstructions }
          : {}),
        ...(body.operatingHoursText !== undefined
          ? { operatingHoursText: body.operatingHoursText }
          : {}),
        ...(body.isOpen !== undefined ? { isOpen: body.isOpen } : {}),
        updatedAt: new Date()
      })
      .where(eq(storeSettings.id, 1));

    const store = await loadStoreSettings(db);
    return { store };
  });
}
