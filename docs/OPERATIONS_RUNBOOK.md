# Production Concurrency, Worker & Operations Runbook — Kampot Coffee

> Last updated: 2026-12-17  
> Scope: Multi-instance Fastify API deployment across all 55 Kampot Coffee branches using Redis/Valkey for shared rate-limit/lockout state and PostgreSQL (`notification_deliveries`) as the durable notification outbox.

---

## 1. Shared Rate-Limit, Lockout & Replay Store (Redis / Valkey)

### Configuration
| Environment Variable | Required in Production | Default | Description |
|---|---|---|---|
| `REDIS_URL` | **Yes** (`parseEnv` fails fast if unset/placeholder when `NODE_ENV=production`) | — | Redis 7+ or Valkey TCP connection string (`redis://...` or TLS `rediss://...`). If provisioning Upstash via Vercel Marketplace, copy the `rediss://` TCP URL rather than `https://` REST URLs. |
| `REDIS_KEY_PREFIX` | No | `kampot:rl` | Namespace prefix prepended to all rate-limit, lockout, and one-time replay keys. |

### Key Hygiene & Atomicity
- Every Redis key hashes its variable scope material (`clientIp`, normalized `email|ip`, `user:<id>`, OwnTracks device credential hash, Telegram login `hash`) through SHA-256 (`hashScopeKey()`, 32 hex chars) so **no raw credentials, auth tokens, phone numbers, emails, or client IPs ever appear in Redis keys or logs**.
- Sliding/fixed window increments use atomic Lua `INCR` + `PEXPIRE` on first hit (`PTTL < 0` repair).
- Failed-login lockouts (`auth-login`) use a two-key Lua script (`INCR` failure count + `SET ... PX` lockout flag atomically when threshold is reached).
- Telegram widget replay protection (`tg-widget-hash`) uses atomic `SET ... PX <ttlMs> NX`.

### Store Outage Policy per Protected Path
| Protected Path / Scope | Policy on Redis Failure | Rationale |
|---|---|---|
| `/api/auth/sign-in/email`, `/api/auth/sign-up/email`, `/api/auth/request-password-reset`, `/api/auth/reset-password`, `/api/auth/telegram/*`, `/api/auth/link/redeem`, `/api/auth/otp/send`, `/api/auth/otp/verify` | **Fail-closed (`503 RATE_LIMIT_STORE_UNAVAILABLE`)** when `NODE_ENV=production` or `backend === 'redis'` | Authentication and account-linking controls never silently degrade to per-instance in-memory counters in production. Cold instances share a bounded single-flight readiness wait (`waitUntilReady`, 1.5s default) before failing closed if Redis stays unreachable. |
| Global API HTTP rate limit (`240 req/min/IP`) & OwnTracks HTTP ingest (`/api/delivery/tracking/owntracks`, `120 req/min/device`) | **Fail-open** with sanitized warning log and metric increment (`storeErrorsTotal`) | Prevents a transient Redis network blip or cold-start outage from blocking active customer checkouts, KDS screens, or driver GPS ingest; operators alert on `rateLimitStore.healthy === false` or rising `storeErrorsTotal`. |
| Local `development` & `test` (without `REDIS_URL`) | Automatic `MemoryRateLimitStore` | Allows local quickstart and isolated unit tests without requiring Redis. Set `REDIS_URL=redis://localhost:6379` (via `docker compose up -d redis` or local `redis-server`) to exercise shared behavior locally. |

---

## 2. Durable PostgreSQL Notification Worker

### Why Outbox over Direct Request-Path Calls
Order transitions (Stripe Sandbox webhooks, CutLuy webhooks, manual payment verification, KDS station bumps, pickup/delivery handoff, cancellations, barista issue alerts) enqueue rows in `notification_deliveries` **inside the same database transaction** as the business update:
- HTTP responses never wait on Telegram Bot API or Gmail SMTP latency or retry sleeps.
- If the business transaction rolls back, zero phantom notifications are enqueued.
- Duplicate webhook deliveries or repeated handoff calls collide harmlessly on `notification_deliveries_dedupe_key_uq` (`ON CONFLICT DO NOTHING`).
- Stale receipt protection (`orders.telegram_receipt_sequence` compared against `notification_deliveries.event_sequence`) and cross-worker per-order lease coordination (`orders.telegram_receipt_lock_token` + `telegram_receipt_lock_expires_at`, held across the external Telegram request and result commit) prevent retrying or concurrently delivering an older Telegram status update (`paid`) from overwriting a newer receipt (`preparing` / `ready_for_pickup` / `completed`) without serializing different orders.
- Ambiguous provider timeouts mark `orders.telegram_receipt_ambiguous_at` and automatically schedule a sequence-bound deduplicated reconciliation send/edit (`enqueueTelegramReceiptRepair`, keeping `targetSequence` tied to the original event and never advancing `orders.telegram_receipt_sequence`). When a final attempt times out ambiguously into `dead_letter`, a `terminalReceiptRecovery` job delayed by 15 seconds reasserts the latest canonical delivered status under the order lock while preserving `orders.telegram_receipt_sequence`, and `notification_deliveries.claim_token` fencing ensures an expired worker whose job was reclaimed can never mutate job status or receipt metadata after losing its claim.

### Running the Worker in Production
Build artifacts produce `apps/api/dist/worker.js` alongside `apps/api/dist/server.js`.

**Recommended Runtime (Container / Render / Railway / Fly / VPS `systemd` service):**
```bash
NODE_ENV=production \
DATABASE_URL="postgresql://..." \
TELEGRAM_BOT_TOKEN="..." \
SMTP_HOST="smtp.gmail.com" \
SMTP_PORT=465 \
SMTP_USER="..." \
SMTP_PASS="..." \
NOTIFICATION_WORKER_POLL_MS=1500 \
NOTIFICATION_WORKER_BATCH_SIZE=25 \
NOTIFICATION_WORKER_CONCURRENCY=5 \
NOTIFICATION_WORKER_LEASE_SECONDS=60 \
node apps/api/dist/worker.js
```
You may run multiple stateless worker instances safely: claims use `SELECT ... FOR UPDATE SKIP LOCKED`, hold short DB transactions only for claiming and final state updates, perform Telegram/SMTP calls outside transactions, reclaim crashed workers automatically after `lease_expires_at`, retry transient errors/timeouts with exponential backoff + jitter (up to `max_attempts = 5`), and transition non-retryable or exhausted failures to `status = 'dead_letter'`.

**Serverless / Cron Fallback (External `POST` Scheduler):**
If running without a persistent background worker process, schedule `POST /api/internal/cron/process-notifications` every 1 minute with `Authorization: Bearer $CRON_SECRET` (or `x-cron-secret: $CRON_SECRET`). Note that `/api/internal/cron/process-notifications` accepts `POST` only (legacy Vercel `crons` issue `GET` requests).

---

## 3. Scheduled Cron Jobs & Timing Verification

| Job Name (`scheduler_runs.job_name`) | Endpoint (Auth: `Authorization: Bearer $CRON_SECRET`) | Recommended Cron Cadence | Timing SLA Requirement & Verification |
|---|---|---|---|
| `cleanup_delivery_locations` | `POST /api/internal/cron/cleanup-delivery-locations` | Every **10 minutes** (`*/10 * * * *`) | `driver_latest_locations.expires_at` uses branch `locationTtlMinutes` (default `30m`). Running every `<= 15m` (`10m` recommended) bounds abandoned location retention to `<= 45m` (`<= 40m` at 10m cadence), while active assignment completions & device revocations delete rows immediately inline. |
| `expire_unpaid_orders` | `POST /api/internal/cron/expire-unpaid-orders` (or CLI `pnpm --filter @coffee/api expire-unpaid`) | Every **5 minutes** (`*/5 * * * *`) | Releases inventory/loyalty/pass reservations for idle branches where inline sweep traffic isn't running (`unpaidExpiresAt` window is 15m; 5m cron bounds reservation hold overhang to `<= 20m`). |
| `staff_ops_checklists` | `POST /api/internal/cron/staff-ops-checklists` | Every **15 minutes** (`*/15 * * * *`) | Generates due SOP checklist runs across branches and flags overdue runs/missed alerts in branch local time (`Asia/Phnom_Penh`). |
| `notification_worker` | Daemon `node apps/api/dist/worker.js` OR `POST /api/internal/cron/process-notifications` | Continuous (`1.5s` poll) / `* * * * *` fallback | Drains `notification_deliveries` backlog and updates `scheduler_runs` heartbeat without blocking HTTP checkout/KDS endpoints. |
| `supabase_keep_alive` | `GET` / `POST /api/internal/cron/keep-alive` | Every **2 days** (`0 3 */2 * *` Vercel Schedules + `0 4 */2 * *` GitHub Actions backup) | Prevents Supabase Free-tier 7-day inactivity pause via real PostgreSQL table reads, `scheduler_runs` heartbeat write (60s cooldown), and optional Supabase Storage ping. |

---

## 4. Operator Diagnostics & Incident Recovery

### Diagnostics API (`GET /api/staff/ops/diagnostics`)
Authenticated for staff/operators with `notifications.read`, `orders.read`, or `reports.read` permission. Exposes zero customer PII, emails, Telegram IDs, or secrets:
- `notifications`: `pendingCount`, `processingCount`, `deadLetterCount`, `failedCount`, `skippedStaleCount`, `sentLast24h`, `totalRetriesLast24h`, `oldestPendingAgeSeconds`.
- `rateLimitStore`: `backend` (`redis` or `memory`), `healthy` (`PING`), `pingLatencyMs`, `pingErrorCode`, `storeErrorsTotal`, `lastErrorAt`, `lastErrorCode`, `lastErrorScope`.
- `schedulers`: Array of `scheduler_runs` records (`jobName`, `lastStartedAt`, `lastFinishedAt`, `lastStatus`, `lastDurationMs`, `lastProcessedCount`, `lastErrorCode`).

### Alert Thresholds
- **Notification backlog aging:** Alert when `oldestPendingAgeSeconds > 120` or `deadLetterCount > 0`.
- **Rate-limit store degradation:** Alert when `rateLimitStore.healthy === false` or `storeErrorsTotal` increases continuously across polls.
- **Scheduler staleness:** Alert when `cleanup_delivery_locations` has not completed in `> 20 minutes`, `expire_unpaid_orders` in `> 10 minutes`, or `supabase_keep_alive` has not completed in `> 72 hours` on Supabase Free tier.

### Live Credential Rotation & Audit Inspection
- **Hot-Reloadable Credentials (`/staff/integrations`):** Operators with `merchant.integrations.manage` can rotate Gmail SMTP, Telegram Bot, CutLuy KHQR, Stripe Sandbox, Supabase Storage, Social OAuth, or Automation/Telemetry secrets without restarting servers or editing `.env` (`vault > .env > unset`), run live connection checks (`Test Connection` / `Send Test Email`), and rely on Redis pub/sub invalidation across API instances.
- **System-Wide Audit Logs (`/staff/audit`):** Inspect `audit_logs` (including credential saves, 15s secret reveals, role/staff updates, payment verifications, and CSV exports) with `GET /api/staff/audit-logs`, infinite-scroll filtering by action/target/actor, and JSON metadata inspection.

### Recovering Dead-Letter Notification Jobs
1. Inspect sanitized jobs via `GET /api/staff/notifications` (look for `status: "dead_letter"`, `providerStatus`, `lastError`, `jobKind`, `targetStatus`).
2. Fix the root cause (e.g., SMTP credentials, Gmail App Password quota, bot webhook/network reachability). Note: jobs with `providerStatus = 'superseded_stale'` (`status = 'skipped_stale'`) should **not** be retried because a newer order status receipt was already delivered.
3. Requeue individual failed/dead-letter jobs via API:
   ```bash
   curl -X POST "https://<host>/api/staff/notifications/<deliveryId>/retry" \
     -H "Cookie: <staff_session_cookie>"
   ```
   Or bulk requeue transient-outage dead letters directly in PostgreSQL maintenance window (sets `attempt_count = 0`, `status = 'pending'`, `available_at = NOW()`):
   ```sql
   UPDATE notification_deliveries
   SET status = 'pending',
       attempt_count = 0,
       available_at = NOW(),
       locked_at = NULL,
       locked_by = NULL,
       lease_expires_at = NULL,
       failed_permanently_at = NULL,
       last_error = NULL,
       provider_status = 'operator_requeued',
       updated_at = NOW()
   WHERE status = 'dead_letter'
     AND created_at >= NOW() - INTERVAL '24 hours';
   ```
   Verify recovery via `GET /api/staff/ops/diagnostics` until `pendingCount === 0` and `deadLetterCount === 0`.

---

## 5. PostgreSQL Backup & Restore Verification Procedure

Run periodic non-destructive restore drills into a **disposable** scratch database (never overwrite live/shared databases):

```bash
# 1. Create custom-format logical backup from source database
pg_dump "$SOURCE_DATABASE_URL" -Fc -f "/tmp/kampot_backup_$(date +%Y%m%d_%H%M%S).dump"

# 2. Provision a disposable verification database
psql "$ADMIN_POSTGRES_URL" -c "DROP DATABASE IF EXISTS coffee_restore_verify_test;"
psql "$ADMIN_POSTGRES_URL" -c "CREATE DATABASE coffee_restore_verify_test;"

# 3. Restore backup into the disposable database cleanly
pg_restore --no-owner --no-acl -d "$RESTORE_VERIFY_DATABASE_URL" /tmp/kampot_backup_*.dump

# 4. Verify schema migrations & critical table counts match source expectations
psql "$RESTORE_VERIFY_DATABASE_URL" -c "
  SELECT 'drizzle_migrations' AS tbl, COUNT(*)::int FROM drizzle.__drizzle_migrations
  UNION ALL SELECT 'pickup_locations', COUNT(*)::int FROM pickup_locations
  UNION ALL SELECT 'products', COUNT(*)::int FROM products
  UNION ALL SELECT 'orders', COUNT(*)::int FROM orders
  UNION ALL SELECT 'notification_deliveries', COUNT(*)::int FROM notification_deliveries
  UNION ALL SELECT 'scheduler_runs', COUNT(*)::int FROM scheduler_runs;
"

# 5. Clean up disposable database & temporary dump artifact
psql "$ADMIN_POSTGRES_URL" -c "DROP DATABASE IF EXISTS coffee_restore_verify_test;"
rm -f /tmp/kampot_backup_*.dump
```
