import { Redis } from 'ioredis';
import { Client } from 'pg';

function assertSafeTestDatabaseUrl(rawUrl: string | undefined): string {
  const url = rawUrl?.trim();
  if (!url) {
    throw new Error('TEST_DATABASE_URL is required for integration tests.');
  }
  let dbName = '';
  try {
    dbName = new URL(url).pathname.replace(/^\/+/, '').toLowerCase();
  } catch {
    throw new Error(`Invalid TEST_DATABASE_URL: ${url}`);
  }
  if (dbName !== 'coffee_test' && !dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to run integration tests against non-disposable database "${dbName}". TEST_DATABASE_URL must end in _test or equal coffee_test.`
    );
  }
  return url;
}

const dbUrl = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);
const redisUrl = process.env.REDIS_URL?.trim();
if (!redisUrl) {
  throw new Error('REDIS_URL is required for integration tests.');
}

if (process.env.INTEGRATION_DEPS_VERIFIED !== '1') {
  const client = new Client({ connectionString: dbUrl, connectionTimeoutMillis: 5000 });
  const redis = new Redis(redisUrl, {
    connectTimeout: 5000,
    maxRetriesPerRequest: 1,
    lazyConnect: true
  });
  redis.on('error', () => {});

  try {
    await client.connect();
    await client.query('SELECT 1');
    const pong = await redis.ping();
    if (pong !== 'PONG') {
      throw new Error(`Unexpected Redis PING response: ${pong}`);
    }
  } finally {
    await client.end().catch(() => {});
    await redis.quit().catch(() => redis.disconnect());
  }
}
