import type { FastifyInstance } from 'fastify';
import {
  reportingDrilldownQuerySchema,
  reportingExportQuerySchema,
  reportingFilterQuerySchema,
  reportingForecastQuerySchema,
  type Domain1Permission,
  type ReportingCsvType,
  type ReportingDrilldownKind
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { forbidden } from '../../lib/errors.js';
import { parseBody } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { buildCsvFilename, buildReportCsv, type ReportCsvPayload } from './csv.js';
import { REPORTING_METRIC_DEFINITIONS } from './definitions.js';
import {
  getBranchOperationsReport,
  getDeliveryReport,
  getDemandForecastReport,
  getInventoryMarginReport,
  getOverviewReport,
  getReportDrilldown,
  getSalesAndPaymentsReport
} from './queries.js';

const DRILLDOWN_PERMISSION_MAP: Record<ReportingDrilldownKind, readonly Domain1Permission[]> = {
  // Financial / payment / refund drilldowns require reports.revenue.read
  verified_orders: ['reports.revenue.read'],
  refunds: ['reports.revenue.read'],
  pending_verification: ['reports.revenue.read'],
  sandbox_orders: ['reports.revenue.read'],
  register_discrepancies: ['reports.revenue.read'],
  // Operational / inventory / loyalty drilldowns allow domain permissions with monetary columns redacted unless reports.revenue.read is present
  cancellations_noshows: ['reports.revenue.read', 'orders.read'],
  checklists: ['reports.revenue.read', 'orders.read', 'ops.checklists.manage'],
  equipment_downtime: ['reports.revenue.read', 'orders.read', 'ops.maintenance.manage'],
  inventory_movements: ['reports.revenue.read', 'catalog.read'],
  waste_records: ['reports.revenue.read', 'catalog.read'],
  unresolved_cost_layers: ['reports.revenue.read', 'catalog.read'],
  loyalty_ledger: ['reports.revenue.read', 'catalog.read'],
  pass_redemptions: ['reports.revenue.read', 'catalog.read'],
  delivery_orders: ['reports.revenue.read', 'orders.read', 'delivery.dispatch.read']
};

const CSV_PERMISSION_MAP: Record<ReportingCsvType, readonly Domain1Permission[]> = {
  overview: ['reports.revenue.read', 'orders.read'],
  sales: ['reports.revenue.read'],
  operations: ['reports.revenue.read', 'orders.read', 'ops.checklists.manage', 'ops.maintenance.manage'],
  inventory_margin: ['reports.revenue.read', 'catalog.read'],
  forecast: ['reports.revenue.read', 'orders.read', 'ops.schedules.manage'],
  delivery: ['reports.revenue.read', 'orders.read', 'delivery.dispatch.read']
};

export function registerReportingRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  fastify.get('/api/staff/reports/definitions', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: [
        'reports.revenue.read',
        'orders.read',
        'catalog.read',
        'ops.checklists.manage',
        'ops.maintenance.manage',
        'ops.schedules.manage'
      ]
    });
    if (!scoped) return;
    return {
      timezone: 'Asia/Phnom_Penh',
      definitions: REPORTING_METRIC_DEFINITIONS
    };
  });

  fastify.get('/api/staff/reports/overview', async (request, reply) => {
    const query = parseBody(reportingFilterQuerySchema, request.query ?? {});
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['orders.read', 'reports.revenue.read'],
      branchId: query.branchId
    });
    if (!scoped) return;

    const overview = await getOverviewReport(db, {
      merchantId: scoped.merchant.merchantId,
      access: scoped.access,
      fromDate: query.fromDate,
      toDate: query.toDate,
      branchId: query.branchId
    });
    return { overview };
  });

  fastify.get('/api/staff/reports/sales', async (request, reply) => {
    const query = parseBody(reportingFilterQuerySchema, request.query ?? {});
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'reports.revenue.read',
      branchId: query.branchId
    });
    if (!scoped) return;

    const report = await getSalesAndPaymentsReport(db, {
      merchantId: scoped.merchant.merchantId,
      access: scoped.access,
      fromDate: query.fromDate,
      toDate: query.toDate,
      branchId: query.branchId
    });
    return { report };
  });

  fastify.get('/api/staff/reports/operations', async (request, reply) => {
    const query = parseBody(reportingFilterQuerySchema, request.query ?? {});
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['reports.revenue.read', 'orders.read', 'ops.checklists.manage', 'ops.maintenance.manage'],
      branchId: query.branchId
    });
    if (!scoped) return;

    const report = await getBranchOperationsReport(db, {
      merchantId: scoped.merchant.merchantId,
      access: scoped.access,
      fromDate: query.fromDate,
      toDate: query.toDate,
      branchId: query.branchId
    });
    return { report };
  });

  fastify.get('/api/staff/reports/inventory-margin', async (request, reply) => {
    const query = parseBody(reportingFilterQuerySchema, request.query ?? {});
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['reports.revenue.read', 'catalog.read'],
      branchId: query.branchId
    });
    if (!scoped) return;

    const report = await getInventoryMarginReport(db, {
      merchantId: scoped.merchant.merchantId,
      access: scoped.access,
      fromDate: query.fromDate,
      toDate: query.toDate,
      branchId: query.branchId
    });
    return { report };
  });

  fastify.get('/api/staff/reports/forecast', async (request, reply) => {
    const query = parseBody(reportingForecastQuerySchema, request.query ?? {});
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['reports.revenue.read', 'orders.read', 'ops.schedules.manage'],
      branchId: query.branchId
    });
    if (!scoped) return;

    const forecast = await getDemandForecastReport(db, {
      merchantId: scoped.merchant.merchantId,
      access: scoped.access,
      branchId: query.branchId,
      horizonDays: query.horizonDays,
      lookbackDays: query.lookbackDays,
      targetStartDate: query.targetStartDate
    });
    return { forecast };
  });

  fastify.get('/api/staff/reports/delivery', async (request, reply) => {
    const query = parseBody(reportingFilterQuerySchema, request.query ?? {});
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['reports.revenue.read', 'orders.read', 'delivery.dispatch.read'],
      branchId: query.branchId
    });
    if (!scoped) return;

    const report = await getDeliveryReport(db, {
      merchantId: scoped.merchant.merchantId,
      access: scoped.access,
      fromDate: query.fromDate,
      toDate: query.toDate,
      branchId: query.branchId
    });
    return { report };
  });

  fastify.get('/api/staff/reports/drilldown', async (request, reply) => {
    const query = parseBody(reportingDrilldownQuerySchema, request.query ?? {});
    const allowedPerms = DRILLDOWN_PERMISSION_MAP[query.kind];
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: allowedPerms,
      branchId: query.branchId
    });
    if (!scoped) return;

    const drilldown = await getReportDrilldown(db, {
      merchantId: scoped.merchant.merchantId,
      access: scoped.access,
      kind: query.kind,
      fromDate: query.fromDate,
      toDate: query.toDate,
      branchId: query.branchId,
      limit: query.limit,
      offset: query.offset
    });
    return { drilldown };
  });

  fastify.get('/api/staff/reports/export.csv', async (request, reply) => {
    const query = parseBody(reportingExportQuerySchema, request.query ?? {});
    // CSV export always requires explicit orders.export permission in addition to report-specific access
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'orders.export',
      branchId: query.branchId
    });
    if (!scoped) return;

    const targetPerms = CSV_PERMISSION_MAP[query.reportType];
    const hasTargetPermission = targetPerms.some((p) => scoped.access.permissions.has(p));
    if (!hasTargetPermission) {
      throw forbidden(
        'PERMISSION_DENIED',
        `Missing required permission for ${query.reportType} export: ${targetPerms.join(' or ')}`
      );
    }

    let payload: ReportCsvPayload;
    let periodFrom = query.fromDate ?? '';
    let periodTo = query.toDate ?? '';

    if (query.reportType === 'overview') {
      const data = await getOverviewReport(db, {
        merchantId: scoped.merchant.merchantId,
        access: scoped.access,
        fromDate: query.fromDate,
        toDate: query.toDate,
        branchId: query.branchId
      });
      payload = { type: 'overview', data };
      periodFrom = data.period.fromDate;
      periodTo = data.period.toDate;
    } else if (query.reportType === 'sales') {
      const data = await getSalesAndPaymentsReport(db, {
        merchantId: scoped.merchant.merchantId,
        access: scoped.access,
        fromDate: query.fromDate,
        toDate: query.toDate,
        branchId: query.branchId
      });
      payload = { type: 'sales', data };
      periodFrom = data.period.fromDate;
      periodTo = data.period.toDate;
    } else if (query.reportType === 'operations') {
      const data = await getBranchOperationsReport(db, {
        merchantId: scoped.merchant.merchantId,
        access: scoped.access,
        fromDate: query.fromDate,
        toDate: query.toDate,
        branchId: query.branchId
      });
      payload = { type: 'operations', data };
      periodFrom = data.period.fromDate;
      periodTo = data.period.toDate;
    } else if (query.reportType === 'inventory_margin') {
      const data = await getInventoryMarginReport(db, {
        merchantId: scoped.merchant.merchantId,
        access: scoped.access,
        fromDate: query.fromDate,
        toDate: query.toDate,
        branchId: query.branchId
      });
      payload = { type: 'inventory_margin', data };
      periodFrom = data.period.fromDate;
      periodTo = data.period.toDate;
    } else if (query.reportType === 'delivery') {
      const data = await getDeliveryReport(db, {
        merchantId: scoped.merchant.merchantId,
        access: scoped.access,
        fromDate: query.fromDate,
        toDate: query.toDate,
        branchId: query.branchId
      });
      payload = { type: 'delivery', data };
      periodFrom = data.period.fromDate;
      periodTo = data.period.toDate;
    } else {
      const data = await getDemandForecastReport(db, {
        merchantId: scoped.merchant.merchantId,
        access: scoped.access,
        branchId: query.branchId,
        horizonDays: query.horizonDays,
        lookbackDays: query.lookbackDays
      });
      payload = { type: 'forecast', data };
      periodFrom = data.windowStartDate;
      periodTo = data.windowEndDate;
    }

    const { csv, rowCount } = buildReportCsv(payload);
    const filename = buildCsvFilename(query.reportType, periodFrom, periodTo);

    await recordAuditLog(db, {
      merchantId: scoped.merchant.merchantId,
      branchId: query.branchId ?? null,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'reports.csv.exported',
      targetType: 'report_export',
      targetId: query.reportType,
      metadata: {
        reportType: query.reportType,
        fromDate: periodFrom,
        toDate: periodTo,
        branchId: query.branchId ?? null,
        branchScopeMode: scoped.access.branchScopeMode,
        rowCount,
        piiExcluded: true
      }
    });

    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Cache-Control', 'private, no-store');
    return csv;
  });
}
