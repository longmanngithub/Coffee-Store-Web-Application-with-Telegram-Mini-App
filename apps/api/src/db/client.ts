import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as coreSchema from './schema.js';
import * as platformTenancySchema from './platformTenancySchema.js';
import * as catalogRecipesSchema from './catalogRecipesSchema.js';
import * as operationsPosSchema from './operationsPosSchema.js';
import * as inventoryProcurementSchema from './inventoryProcurementSchema.js';
import * as loyaltyPassesSchema from './loyaltyPassesSchema.js';
import * as staffOpsSchema from './staffOpsSchema.js';
import * as deliveryLogisticsSchema from './deliveryLogisticsSchema.js';

const schema = {
  ...coreSchema,
  ...platformTenancySchema,
  ...catalogRecipesSchema,
  ...operationsPosSchema,
  ...inventoryProcurementSchema,
  ...loyaltyPassesSchema,
  ...staffOpsSchema,
  ...deliveryLogisticsSchema
};

export type AppDb = NodePgDatabase<typeof schema>;

function requiresSsl(databaseUrl: string): boolean {
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    return (
      host.endsWith('.supabase.co') ||
      host.endsWith('.supabase.com') ||
      sslMode === 'require' ||
      sslMode === 'verify-full' ||
      sslMode === 'no-verify'
    );
  } catch {
    return databaseUrl.includes('supabase.co') || databaseUrl.includes('sslmode=require');
  }
}

export function createDb(databaseUrl: string): { db: AppDb; pool: pg.Pool } {
  const isServerless = Boolean(process.env.VERCEL);
  const useSsl = requiresSsl(databaseUrl);

  // Strip sslmode from connectionString when configuring ssl object explicitly
  // so pg-connection-string does not override rejectUnauthorized: false on Supabase poolers.
  let cleanUrl = databaseUrl;
  if (useSsl) {
    try {
      const parsed = new URL(databaseUrl);
      parsed.searchParams.delete('sslmode');
      parsed.searchParams.delete('pgbouncer');
      cleanUrl = parsed.toString();
    } catch {
      cleanUrl = databaseUrl;
    }
  }

  const pool = new pg.Pool({
    connectionString: cleanUrl,
    max: isServerless ? 3 : 15,
    idleTimeoutMillis: isServerless ? 10_000 : 30_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: isServerless,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {})
  });
  const db = drizzle(pool, { schema });
  return { db, pool };
}
