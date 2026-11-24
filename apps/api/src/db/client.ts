import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as coreSchema from './schema.js';
import * as domain1Schema from './domain1Schema.js';
import * as domain2Schema from './domain2Schema.js';
import * as domain3Schema from './domain3Schema.js';
import * as domain4Schema from './domain4Schema.js';
import * as domain5Schema from './domain5Schema.js';
import * as domain6Schema from './domain6Schema.js';
import * as domain8DeliverySchema from './domain8DeliverySchema.js';

const schema = {
  ...coreSchema,
  ...domain1Schema,
  ...domain2Schema,
  ...domain3Schema,
  ...domain4Schema,
  ...domain5Schema,
  ...domain6Schema,
  ...domain8DeliverySchema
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
