import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { updateStoreSettingsSchema } from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { storeSettings } from '../../db/schema.js';
import { parseBody } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { loadStoreSettings } from '../catalog/queries.js';

export function registerStoreRoutes(fastify: FastifyInstance, db: AppDb, env: AppEnv): void {
  const { requireAdmin } = createAuthMiddleware(db, env);

  fastify.get('/api/store', async () => {
    const store = await loadStoreSettings(db);
    return { store };
  });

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
