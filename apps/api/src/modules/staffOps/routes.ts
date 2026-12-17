import type { FastifyInstance } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import { registerStaffOpsAttendanceRoutes } from './attendance.js';
import { registerStaffOpsChecklistRoutes } from './checklists.js';
import { registerStaffOpsMaintenanceRoutes } from './maintenance.js';
import { registerStaffOpsPayrollAndTipsRoutes } from './payrollAndTips.js';
import { registerStaffOpsSchedulingRoutes } from './scheduling.js';
import { registerStaffOpsTrainingAndPerformanceRoutes } from './trainingAndPerformance.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';

export function registerDomain6StaffOpsRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  realtimeHub?: OrderRealtimeHub,
  emailSender?: EmailSender,
  telegramNotifier?: TelegramNotifier,
  evidenceStorageFetch?: typeof fetch,
  integrationResolver?: IntegrationRuntimeResolver
): void {
  registerStaffOpsSchedulingRoutes(fastify, db, env, betterAuth, {
    emailSender,
    telegramNotifier
  });
  registerStaffOpsAttendanceRoutes(fastify, db, env, betterAuth);
  registerStaffOpsPayrollAndTipsRoutes(fastify, db, env, betterAuth);
  registerStaffOpsTrainingAndPerformanceRoutes(fastify, db, env, betterAuth);
  registerStaffOpsChecklistRoutes(fastify, db, env, betterAuth, {
    emailSender,
    telegramNotifier,
    evidenceStorageFetch,
    integrationResolver
  });
  registerStaffOpsMaintenanceRoutes(fastify, db, env, betterAuth, realtimeHub);
}
