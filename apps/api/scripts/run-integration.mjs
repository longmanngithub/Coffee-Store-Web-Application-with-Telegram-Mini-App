import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { Client } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const API_ROOT = path.resolve(__dirname, '..');
const TEST_ROOT = path.join(API_ROOT, 'test');

// Balanced across 2 shards using measured post-fixture-optimization suite runtimes.
const TWO_SHARD_ASSIGNMENTS = {
  1: [
    'test/inventory-procurement.integration.test.ts',
    'test/delivery.integration.test.ts',
    'test/platform-tenancy.integration.test.ts',
    'test/reporting-intelligence.integration.test.ts',
    'test/platform-overhaul-features.integration.test.ts',
    'test/notification-outbox.integration.test.ts',
    'test/integrations-and-keepalive.integration.test.ts'
  ],
  2: [
    'test/staff-daily-ops.integration.test.ts',
    'test/api.integration.test.ts',
    'test/orders-kds-pos.integration.test.ts',
    'test/loyalty-and-passes.integration.test.ts',
    'test/catalog-and-recipes.integration.test.ts',
    'test/security-audit-regressions.integration.test.ts',
    'test/shared-rate-limits.integration.test.ts'
  ]
};

function parseArgs(argv) {
  let shard = null;
  let total = null;
  let verifyOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--verify-shards') {
      verifyOnly = true;
    } else if (arg === '--shard') {
      shard = Number(argv[++i]);
    } else if (arg.startsWith('--shard=')) {
      shard = Number(arg.split('=')[1]);
    } else if (arg === '--total') {
      total = Number(argv[++i]);
    } else if (arg.startsWith('--total=')) {
      total = Number(arg.split('=')[1]);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { shard, total, verifyOnly };
}

function collectTestFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTestFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      results.push(path.relative(API_ROOT, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

function buildShardBuckets(integrationFiles, totalShards) {
  const known = new Set(integrationFiles);
  const buckets = Array.from({ length: totalShards }, () => []);
  const assigned = new Set();

  if (totalShards === 2) {
    for (const [shardNum, files] of Object.entries(TWO_SHARD_ASSIGNMENTS)) {
      const idx = Number(shardNum) - 1;
      for (const file of files) {
        if (!known.has(file)) {
          throw new Error(`Shard plan references missing integration test file: ${file}`);
        }
        if (assigned.has(file)) {
          throw new Error(`Integration test file assigned to multiple shards: ${file}`);
        }
        buckets[idx].push(file);
        assigned.add(file);
      }
    }
  }

  const remaining = integrationFiles.filter((f) => !assigned.has(f));
  remaining.forEach((file, idx) => {
    buckets[idx % totalShards].push(file);
    assigned.add(file);
  });

  // Invariant check: union equals all discovered integration files, zero overlaps.
  const combined = buckets.flat();
  if (combined.length !== integrationFiles.length || new Set(combined).size !== integrationFiles.length) {
    throw new Error('Shard invariant failure: integration test coverage mismatch or duplication.');
  }

  return buckets;
}

async function verifyDependencies() {
  const rawDbUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!rawDbUrl) {
    throw new Error('TEST_DATABASE_URL is missing. Refusing to skip integration tests.');
  }

  let dbName = '';
  try {
    dbName = new URL(rawDbUrl).pathname.replace(/^\/+/, '').toLowerCase();
  } catch {
    throw new Error(`TEST_DATABASE_URL is not a valid URL: ${rawDbUrl}`);
  }
  if (dbName !== 'coffee_test' && !dbName.endsWith('_test')) {
    throw new Error(
      `Unsafe TEST_DATABASE_URL database "${dbName}". Must equal coffee_test or end in _test.`
    );
  }

  const rawRedisUrl = process.env.REDIS_URL?.trim();
  if (!rawRedisUrl) {
    throw new Error('REDIS_URL is missing. Refusing to skip integration tests.');
  }

  const pgClient = new Client({ connectionString: rawDbUrl, connectionTimeoutMillis: 5000 });
  const redisClient = new Redis(rawRedisUrl, {
    connectTimeout: 5000,
    maxRetriesPerRequest: 1,
    lazyConnect: true
  });
  redisClient.on('error', () => {});

  try {
    await pgClient.connect();
    await pgClient.query('SELECT 1');
    const pong = await redisClient.ping();
    if (pong !== 'PONG') {
      throw new Error(`Unexpected Redis PING response: ${pong}`);
    }
  } finally {
    await pgClient.end().catch(() => {});
    await redisClient.quit().catch(() => redisClient.disconnect());
  }
}

async function main() {
  const { shard, total, verifyOnly } = parseArgs(process.argv.slice(2));
  const allFiles = collectTestFiles(TEST_ROOT);
  const integrationFiles = allFiles.filter((f) => f.endsWith('.integration.test.ts'));
  const unitFiles = allFiles.filter((f) => !f.endsWith('.integration.test.ts'));

  if (allFiles.length !== integrationFiles.length + unitFiles.length) {
    throw new Error('Test partition invariant failure between unit and integration files.');
  }

  const totalShards = total ?? 2;
  if (!Number.isInteger(totalShards) || totalShards < 1) {
    throw new Error(`Invalid --total value: ${total}`);
  }

  const buckets = buildShardBuckets(integrationFiles, totalShards);

  if (verifyOnly) {
    console.log(
      JSON.stringify(
        {
          totalTestFiles: allFiles.length,
          unitFileCount: unitFiles.length,
          integrationFileCount: integrationFiles.length,
          shards: buckets.map((files, idx) => ({ shard: idx + 1, files }))
        },
        null,
        2
      )
    );
    return;
  }

  let selectedFiles = integrationFiles;
  if (shard !== null) {
    if (!Number.isInteger(shard) || shard < 1 || shard > totalShards) {
      throw new Error(`Invalid --shard ${shard} for --total ${totalShards}`);
    }
    selectedFiles = buckets[shard - 1];
    console.log(
      `[integration-shard ${shard}/${totalShards}] Running ${selectedFiles.length} suites:\n- ${selectedFiles.join('\n- ')}`
    );
  } else {
    console.log(`[integration] Running all ${selectedFiles.length} integration suites.`);
  }

  await verifyDependencies();

  const child = spawn(
    'pnpm',
    ['exec', 'vitest', 'run', '--config', 'vitest.integration.config.ts', ...selectedFiles],
    {
      cwd: API_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        REQUIRE_INTEGRATION_DEPS: '1',
        INTEGRATION_DEPS_VERIFIED: '1'
      }
    }
  );

  const exitCode = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) {
        resolve(1);
      } else {
        resolve(code ?? 1);
      }
    });
  });

  process.exitCode = exitCode;
}

main().catch((err) => {
  console.error(`[integration-runner] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
