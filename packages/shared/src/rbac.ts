import type {
  Domain1Permission,
  OrderPreparationStatus,
  OrderStatus,
  StaffRole
} from './enums.js';

/** 17 role badge swatches matching the Roles & Permissions color picker. */
export const ROLE_COLORS = [
  '#EF4444',
  '#EC4899',
  '#D946EF',
  '#A855F7',
  '#8B5CF6',
  '#6366F1',
  '#3B82F6',
  '#0EA5E9',
  '#06B6D4',
  '#14B8A6',
  '#10B981',
  '#22C55E',
  '#84CC16',
  '#A16207',
  '#D97706',
  '#EA580C',
  '#F97316'
] as const;

export type PermissionCategoryKey =
  | 'orders'
  | 'payments'
  | 'catalog'
  | 'store'
  | 'team'
  | 'operations'
  | 'delivery'
  | 'security';

export type PermissionGranularity = 'coarse' | 'fine';
export type PermissionRiskLevel = 'standard' | 'elevated' | 'critical';
export type PermissionResourceScope = 'merchant' | 'branch' | 'self' | 'platform';

export interface PermissionDefinition {
  key: Domain1Permission;
  categoryKey: PermissionCategoryKey;
  categoryLabel: string;
  title: string;
  description: string;
  scope: 'merchant' | 'platform';
  granularity: PermissionGranularity;
  parentCoarseKey?: Domain1Permission;
  resourceScope: PermissionResourceScope;
  riskLevel: PermissionRiskLevel;
}

export const PERMISSION_CATEGORIES: ReadonlyArray<{
  key: PermissionCategoryKey;
  label: string;
}> = [
  { key: 'orders', label: 'Order & Queue Operations' },
  { key: 'payments', label: 'Payment & Financial Ledger' },
  { key: 'catalog', label: 'Catalog, Menu & Pricing' },
  { key: 'store', label: 'Branch & Store Configuration' },
  { key: 'team', label: 'Team, Roles & Customers' },
  { key: 'operations', label: 'Staff & Daily Operations' },
  { key: 'delivery', label: 'Delivery & Fleet Logistics' },
  { key: 'security', label: 'Security, Audit & Platform' }
];

interface BasePermissionDefinition {
  key: Domain1Permission;
  categoryKey: PermissionCategoryKey;
  categoryLabel: string;
  title: string;
  description: string;
  scope: 'merchant' | 'platform';
}

export const PERMISSION_CLASSIFICATION: Readonly<
  Record<
    Domain1Permission,
    {
      granularity: PermissionGranularity;
      parentCoarseKey?: Domain1Permission;
      resourceScope: PermissionResourceScope;
      riskLevel: PermissionRiskLevel;
    }
  >
> = {
  // Orders & Queue
  'orders.read': { granularity: 'coarse', resourceScope: 'branch', riskLevel: 'standard' },
  'orders.fulfill': { granularity: 'coarse', resourceScope: 'branch', riskLevel: 'standard' },
  'orders.cancel': {
    granularity: 'fine',
    parentCoarseKey: 'orders.fulfill',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },
  'orders.issue_alert': {
    granularity: 'fine',
    parentCoarseKey: 'orders.fulfill',
    resourceScope: 'branch',
    riskLevel: 'standard'
  },
  'orders.notes.write': {
    granularity: 'fine',
    parentCoarseKey: 'orders.fulfill',
    resourceScope: 'branch',
    riskLevel: 'standard'
  },
  'orders.export': {
    granularity: 'fine',
    parentCoarseKey: 'orders.read',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },

  // Payments & Financial Ledger
  'payments.read': { granularity: 'coarse', resourceScope: 'branch', riskLevel: 'standard' },
  'payments.verify': {
    granularity: 'fine',
    parentCoarseKey: 'payments.read',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },
  'payments.record_manual': {
    granularity: 'fine',
    parentCoarseKey: 'payments.read',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },
  'payments.correct': {
    granularity: 'fine',
    parentCoarseKey: 'payments.read',
    resourceScope: 'branch',
    riskLevel: 'critical'
  },
  'reports.revenue.read': { granularity: 'coarse', resourceScope: 'branch', riskLevel: 'standard' },
  'merchant.exchange_rates.manage': {
    granularity: 'fine',
    parentCoarseKey: 'merchant.settings.write',
    resourceScope: 'merchant',
    riskLevel: 'elevated'
  },

  // Catalog & Pricing
  'catalog.read': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'standard' },
  'catalog.write': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'elevated' },
  'catalog.modifiers.write': {
    granularity: 'fine',
    parentCoarseKey: 'catalog.write',
    resourceScope: 'merchant',
    riskLevel: 'standard'
  },
  'catalog.availability.toggle': {
    granularity: 'fine',
    parentCoarseKey: 'catalog.write',
    resourceScope: 'branch',
    riskLevel: 'standard'
  },
  'catalog.import_export': {
    granularity: 'fine',
    parentCoarseKey: 'catalog.write',
    resourceScope: 'merchant',
    riskLevel: 'elevated'
  },
  'catalog.promotions.manage': {
    granularity: 'fine',
    parentCoarseKey: 'catalog.write',
    resourceScope: 'merchant',
    riskLevel: 'standard'
  },

  // Branch & Store
  'merchant.settings.read': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'standard' },
  'merchant.settings.write': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'elevated' },
  'merchant.branches.read': { granularity: 'coarse', resourceScope: 'branch', riskLevel: 'standard' },
  'merchant.branches.manage': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'elevated' },
  'merchant.branches.overrides': {
    granularity: 'fine',
    parentCoarseKey: 'merchant.branches.manage',
    resourceScope: 'branch',
    riskLevel: 'standard'
  },
  'merchant.integrations.read': {
    granularity: 'fine',
    parentCoarseKey: 'merchant.settings.read',
    resourceScope: 'merchant',
    riskLevel: 'standard'
  },

  // Team, Roles & Customers
  'merchant.team.read': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'standard' },
  'merchant.team.manage': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'critical' },
  'merchant.roles.read': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'standard' },
  'merchant.roles.manage': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'critical' },
  'customers.read': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'standard' },
  'customers.privacy.manage': {
    granularity: 'fine',
    parentCoarseKey: 'customers.read',
    resourceScope: 'merchant',
    riskLevel: 'critical'
  },

  // Staff & Daily Operations
  'ops.self.access': { granularity: 'coarse', resourceScope: 'self', riskLevel: 'standard' },
  'ops.schedules.manage': {
    granularity: 'fine',
    parentCoarseKey: 'ops.self.access',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },
  'ops.payroll.manage': {
    granularity: 'fine',
    parentCoarseKey: 'ops.self.access',
    resourceScope: 'merchant',
    riskLevel: 'critical'
  },
  'ops.training.manage': {
    granularity: 'fine',
    parentCoarseKey: 'ops.self.access',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },
  'ops.checklists.manage': {
    granularity: 'fine',
    parentCoarseKey: 'ops.self.access',
    resourceScope: 'branch',
    riskLevel: 'standard'
  },
  'ops.maintenance.manage': {
    granularity: 'fine',
    parentCoarseKey: 'ops.self.access',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },

  // Delivery & Fleet Logistics
  'delivery.config.read': { granularity: 'coarse', resourceScope: 'branch', riskLevel: 'standard' },
  'delivery.config.manage': {
    granularity: 'fine',
    parentCoarseKey: 'delivery.config.read',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },
  'delivery.dispatch.read': { granularity: 'coarse', resourceScope: 'branch', riskLevel: 'standard' },
  'delivery.dispatch.manage': {
    granularity: 'fine',
    parentCoarseKey: 'delivery.dispatch.read',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },
  'delivery.driver.access': { granularity: 'coarse', resourceScope: 'self', riskLevel: 'standard' },
  'delivery.fleet.read': { granularity: 'coarse', resourceScope: 'branch', riskLevel: 'standard' },
  'delivery.fleet.manage': {
    granularity: 'fine',
    parentCoarseKey: 'delivery.fleet.read',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },
  'delivery.expenses.submit': {
    granularity: 'fine',
    parentCoarseKey: 'delivery.driver.access',
    resourceScope: 'self',
    riskLevel: 'standard'
  },
  'delivery.expenses.approve': {
    granularity: 'fine',
    parentCoarseKey: 'delivery.fleet.read',
    resourceScope: 'branch',
    riskLevel: 'elevated'
  },

  // Security, Audit & Platform
  'merchant.integrations.manage': {
    granularity: 'coarse',
    resourceScope: 'merchant',
    riskLevel: 'critical'
  },
  'audit.read': { granularity: 'coarse', resourceScope: 'branch', riskLevel: 'elevated' },
  'notifications.read': { granularity: 'coarse', resourceScope: 'merchant', riskLevel: 'standard' },
  'platform.merchants.review': { granularity: 'coarse', resourceScope: 'platform', riskLevel: 'elevated' },
  'platform.merchants.manage': {
    granularity: 'fine',
    parentCoarseKey: 'platform.merchants.review',
    resourceScope: 'platform',
    riskLevel: 'critical'
  },
  'platform.plans.manage': {
    granularity: 'fine',
    parentCoarseKey: 'platform.merchants.review',
    resourceScope: 'platform',
    riskLevel: 'critical'
  },
  'platform.audit.read': { granularity: 'coarse', resourceScope: 'platform', riskLevel: 'elevated' }
};

const RAW_PERMISSION_CATALOG: ReadonlyArray<BasePermissionDefinition> = [
  // Orders (6)
  {
    key: 'orders.read',
    categoryKey: 'orders',
    categoryLabel: 'Order & Queue Operations',
    title: 'View Order Queue',
    description: 'Opens the live pickup board, ticket details, and historical orders.',
    scope: 'merchant'
  },
  {
    key: 'orders.fulfill',
    categoryKey: 'orders',
    categoryLabel: 'Order & Queue Operations',
    title: 'Fulfill Pickup Orders',
    description: 'Advances orders across preparing, ready for pickup, and completed stages.',
    scope: 'merchant'
  },
  {
    key: 'orders.cancel',
    categoryKey: 'orders',
    categoryLabel: 'Order & Queue Operations',
    title: 'Cancel Active Orders',
    description: 'Allows canceling orders with a mandatory documented reason.',
    scope: 'merchant'
  },
  {
    key: 'orders.issue_alert',
    categoryKey: 'orders',
    categoryLabel: 'Order & Queue Operations',
    title: 'Send Order Issue Alerts',
    description: 'Dispatches Telegram/email customer issue alerts from the pickup queue.',
    scope: 'merchant'
  },
  {
    key: 'orders.notes.write',
    categoryKey: 'orders',
    categoryLabel: 'Order & Queue Operations',
    title: 'Add Preparation Notes',
    description: 'Records internal preparation updates and pickup notes on order timelines.',
    scope: 'merchant'
  },
  {
    key: 'orders.export',
    categoryKey: 'orders',
    categoryLabel: 'Order & Queue Operations',
    title: 'Export Order & Ticket Data',
    description: 'Exports filtered order lists and ticket logs for offline reconciliation.',
    scope: 'merchant'
  },

  // Payments (6)
  {
    key: 'payments.read',
    categoryKey: 'payments',
    categoryLabel: 'Payment & Financial Ledger',
    title: 'View Payment Status & Ledger',
    description: 'Displays payment classifications, provider evidence, and verification history.',
    scope: 'merchant'
  },
  {
    key: 'payments.verify',
    categoryKey: 'payments',
    categoryLabel: 'Payment & Financial Ledger',
    title: 'Verify Real External Payments',
    description: 'Confirms CutLuy KHQR and external bank evidence into verified real revenue.',
    scope: 'merchant'
  },
  {
    key: 'payments.record_manual',
    categoryKey: 'payments',
    categoryLabel: 'Payment & Financial Ledger',
    title: 'Record Cash & Direct KHQR',
    description: 'Marks counter cash and external KHQR receipts as paid and staff-verified.',
    scope: 'merchant'
  },
  {
    key: 'payments.correct',
    categoryKey: 'payments',
    categoryLabel: 'Payment & Financial Ledger',
    title: 'Reject or Reverse Verifications',
    description: 'Appends corrective reversal or rejection entries to the verification ledger.',
    scope: 'merchant'
  },
  {
    key: 'reports.revenue.read',
    categoryKey: 'payments',
    categoryLabel: 'Payment & Financial Ledger',
    title: 'View Verified Revenue Analytics',
    description: 'Unlocks revenue KPIs, 7-day trend charts, and verified top-seller summaries.',
    scope: 'merchant'
  },
  {
    key: 'merchant.exchange_rates.manage',
    categoryKey: 'payments',
    categoryLabel: 'Payment & Financial Ledger',
    title: 'Manage KHR Exchange Rates',
    description: 'Updates USD-to-KHR conversion rates and 100-riel rounding rules.',
    scope: 'merchant'
  },

  // Catalog (6)
  {
    key: 'catalog.read',
    categoryKey: 'catalog',
    categoryLabel: 'Catalog, Menu & Pricing',
    title: 'View Merchant Menu Catalog',
    description: 'Reads drinks, categories, modifier groups, pricing, and banner schedules.',
    scope: 'merchant'
  },
  {
    key: 'catalog.write',
    categoryKey: 'catalog',
    categoryLabel: 'Catalog, Menu & Pricing',
    title: 'Create & Edit Menu Items',
    description: 'Creates, edits, archives, and reorders drinks, categories, and prices.',
    scope: 'merchant'
  },
  {
    key: 'catalog.modifiers.write',
    categoryKey: 'catalog',
    categoryLabel: 'Catalog, Menu & Pricing',
    title: 'Manage Drink Modifier Groups',
    description: 'Configures sizes, sweetness, milk options, ice levels, and temperature gating.',
    scope: 'merchant'
  },
  {
    key: 'catalog.availability.toggle',
    categoryKey: 'catalog',
    categoryLabel: 'Catalog, Menu & Pricing',
    title: 'Toggle Stock Availability',
    description: 'Immediately marks drinks and add-ons sold out or back in stock.',
    scope: 'merchant'
  },
  {
    key: 'catalog.import_export',
    categoryKey: 'catalog',
    categoryLabel: 'Catalog, Menu & Pricing',
    title: 'Bulk CSV Catalog Import & Export',
    description: 'Imports and exports menu categories and drink catalogs via CSV.',
    scope: 'merchant'
  },
  {
    key: 'catalog.promotions.manage',
    categoryKey: 'catalog',
    categoryLabel: 'Catalog, Menu & Pricing',
    title: 'Manage Storefront Banners',
    description: 'Publishes, schedules, reorders, and localizes promotional storefront banners.',
    scope: 'merchant'
  },

  // Branch & Store (6)
  {
    key: 'merchant.settings.read',
    categoryKey: 'store',
    categoryLabel: 'Branch & Store Configuration',
    title: 'View Store Settings & Quotas',
    description: 'Reads merchant store profile, operating hours, and CutLuy usage status.',
    scope: 'merchant'
  },
  {
    key: 'merchant.settings.write',
    categoryKey: 'store',
    categoryLabel: 'Branch & Store Configuration',
    title: 'Edit Storefront Settings',
    description: 'Updates store branding, pickup instructions, open status, and locales.',
    scope: 'merchant'
  },
  {
    key: 'merchant.branches.read',
    categoryKey: 'store',
    categoryLabel: 'Branch & Store Configuration',
    title: 'View Branch Directory',
    description: 'Lists merchant pickup branches, addresses, coordinates, and open states.',
    scope: 'merchant'
  },
  {
    key: 'merchant.branches.manage',
    categoryKey: 'store',
    categoryLabel: 'Branch & Store Configuration',
    title: 'Create & Edit Branches',
    description: 'Creates new pickup branches within plan limits and updates branch details.',
    scope: 'merchant'
  },
  {
    key: 'merchant.branches.overrides',
    categoryKey: 'store',
    categoryLabel: 'Branch & Store Configuration',
    title: 'Manage Branch Price & Stock Overrides',
    description: 'Applies per-branch pricing overrides and branch-specific item availability.',
    scope: 'merchant'
  },
  {
    key: 'merchant.integrations.read',
    categoryKey: 'store',
    categoryLabel: 'Branch & Store Configuration',
    title: 'View Integration Configuration',
    description: 'Displays Telegram bot, Stripe Sandbox test mode, and CutLuy QR status.',
    scope: 'merchant'
  },

  // Team, Roles & Customers (6)
  {
    key: 'merchant.team.read',
    categoryKey: 'team',
    categoryLabel: 'Team, Roles & Customers',
    title: 'View Merchant Team Roster',
    description: 'Lists staff memberships, branch scope assignments, and active statuses.',
    scope: 'merchant'
  },
  {
    key: 'merchant.team.manage',
    categoryKey: 'team',
    categoryLabel: 'Team, Roles & Customers',
    title: 'Manage Staff Members & Scopes',
    description: 'Invites staff accounts, assigns branch scopes, resets passwords, or deactivates access.',
    scope: 'merchant'
  },
  {
    key: 'merchant.roles.read',
    categoryKey: 'team',
    categoryLabel: 'Team, Roles & Customers',
    title: 'View Roles & Permission Matrix',
    description: 'Inspects system and custom roles alongside assigned permission toggles.',
    scope: 'merchant'
  },
  {
    key: 'merchant.roles.manage',
    categoryKey: 'team',
    categoryLabel: 'Team, Roles & Customers',
    title: 'Create & Edit Custom Roles',
    description: 'Creates, customizes, deletes custom roles, and assigns role members.',
    scope: 'merchant'
  },
  {
    key: 'customers.read',
    categoryKey: 'team',
    categoryLabel: 'Team, Roles & Customers',
    title: 'View Customer Directory',
    description: 'Reads merchant-scoped customers, linked channels, and verified order spend.',
    scope: 'merchant'
  },
  {
    key: 'customers.privacy.manage',
    categoryKey: 'team',
    categoryLabel: 'Team, Roles & Customers',
    title: 'Manage Privacy & Consent Records',
    description: 'Oversees marketing opt-in state and data export/anonymization requests.',
    scope: 'merchant'
  },

  // Staff & Daily Operations (6)
  {
    key: 'ops.self.access',
    categoryKey: 'operations',
    categoryLabel: 'Staff & Daily Operations',
    title: 'Self Schedule, Time Clock & Training',
    description:
      'Views own schedule, clocks in/out, requests leave/swaps, completes assigned checklists, and reads own training & shared feedback.',
    scope: 'merchant'
  },
  {
    key: 'ops.schedules.manage',
    categoryKey: 'operations',
    categoryLabel: 'Staff & Daily Operations',
    title: 'Manage Shifts, Swaps & Kiosks',
    description:
      'Creates and publishes branch shifts, approves leave and swaps, configures kiosks, and audits attendance corrections.',
    scope: 'merchant'
  },
  {
    key: 'ops.payroll.manage',
    categoryKey: 'operations',
    categoryLabel: 'Staff & Daily Operations',
    title: 'Review Timesheets & Tip Allocations',
    description:
      'Generates, approves, and exports payroll-ready timesheets and approves verified real-order tip pools.',
    scope: 'merchant'
  },
  {
    key: 'ops.training.manage',
    categoryKey: 'operations',
    categoryLabel: 'Staff & Daily Operations',
    title: 'Manage Training & Evaluations',
    description:
      'Assigns training/certifications, manages staff skills and goals, and records confidential manager performance evaluations.',
    scope: 'merchant'
  },
  {
    key: 'ops.checklists.manage',
    categoryKey: 'operations',
    categoryLabel: 'Staff & Daily Operations',
    title: 'Manage SOPs & Checklist Reviews',
    description:
      'Publishes versioned opening/closing/cleaning checklists, monitors missed tasks, and reviews submitted evidence.',
    scope: 'merchant'
  },
  {
    key: 'ops.maintenance.manage',
    categoryKey: 'operations',
    categoryLabel: 'Staff & Daily Operations',
    title: 'Manage Equipment Maintenance & Lockouts',
    description:
      'Manages preventive maintenance schedules, repair tickets, inspections, and confirmed out-of-service equipment restrictions.',
    scope: 'merchant'
  },

  // Delivery & Fleet Logistics (9)
  {
    key: 'delivery.config.read',
    categoryKey: 'delivery',
    categoryLabel: 'Delivery & Fleet Logistics',
    title: 'View Delivery Zones & Fee Settings',
    description: 'Inspects merchant delivery defaults, branch zones, hours, fees, and readiness.',
    scope: 'merchant'
  },
  {
    key: 'delivery.config.manage',
    categoryKey: 'delivery',
    categoryLabel: 'Delivery & Fleet Logistics',
    title: 'Configure Delivery Zones, Fees & Activation',
    description: 'Edits delivery zones, distance fee tiers, hours, bulk setup, and per-branch delivery switches.',
    scope: 'merchant'
  },
  {
    key: 'delivery.dispatch.read',
    categoryKey: 'delivery',
    categoryLabel: 'Delivery & Fleet Logistics',
    title: 'View Dispatch Queue & Live Fleet',
    description: 'Views branch delivery dispatch queues and active delivery driver positions.',
    scope: 'merchant'
  },
  {
    key: 'delivery.dispatch.manage',
    categoryKey: 'delivery',
    categoryLabel: 'Delivery & Fleet Logistics',
    title: 'Dispatch, Reassign & Manage Delivery Exceptions',
    description: 'Assigns or reassigns eligible drivers, schedules redeliveries, and handles failed attempts or returns.',
    scope: 'merchant'
  },
  {
    key: 'delivery.driver.access',
    categoryKey: 'delivery',
    categoryLabel: 'Delivery & Fleet Logistics',
    title: 'Driver Mobile Workspace & Handoff',
    description: 'Accesses assigned delivery jobs, updates en-route/arrival status, completes PIN handoffs, and runs pre-shift safety checks.',
    scope: 'merchant'
  },
  {
    key: 'delivery.fleet.read',
    categoryKey: 'delivery',
    categoryLabel: 'Delivery & Fleet Logistics',
    title: 'View Drivers, Vehicles & Compliance Docs',
    description: 'Reads driver profiles, paired OwnTracks devices, vehicles, safety checks, and document expiry status.',
    scope: 'merchant'
  },
  {
    key: 'delivery.fleet.manage',
    categoryKey: 'delivery',
    categoryLabel: 'Delivery & Fleet Logistics',
    title: 'Manage Drivers, Vehicles, Devices & Docs',
    description: 'Pairs or revokes OwnTracks device credentials, assigns vehicles, and verifies private driver documents.',
    scope: 'merchant'
  },
  {
    key: 'delivery.expenses.submit',
    categoryKey: 'delivery',
    categoryLabel: 'Delivery & Fleet Logistics',
    title: 'Submit Delivery Reimbursements',
    description: 'Submits driver fuel, parking, and minor maintenance reimbursement requests with receipts.',
    scope: 'merchant'
  },
  {
    key: 'delivery.expenses.approve',
    categoryKey: 'delivery',
    categoryLabel: 'Delivery & Fleet Logistics',
    title: 'Approve Driver Reimbursements',
    description: 'Approves or rejects driver reimbursement requests and records external payout references.',
    scope: 'merchant'
  },

  // Security, Audit & Platform (7)
  {
    key: 'merchant.integrations.manage',
    categoryKey: 'security',
    categoryLabel: 'Security, Audit & Platform',
    title: 'Manage Integrations & Secrets Vault',
    description:
      'Configures encrypted API credentials, live connection tests, secret reveals, and environment overrides.',
    scope: 'merchant'
  },
  {
    key: 'audit.read',
    categoryKey: 'security',
    categoryLabel: 'Security, Audit & Platform',
    title: 'View Merchant Audit Log',
    description: 'Inspects immutable security, role, payment verification, and branch audit events.',
    scope: 'merchant'
  },
  {
    key: 'notifications.read',
    categoryKey: 'security',
    categoryLabel: 'Security, Audit & Platform',
    title: 'View Notification Outbox',
    description: 'Inspects customer and staff delivery attempts across email and Telegram.',
    scope: 'merchant'
  },
  {
    key: 'platform.merchants.review',
    categoryKey: 'security',
    categoryLabel: 'Security, Audit & Platform',
    title: 'Review Onboarding Applications (Platform)',
    description: 'Platform-level access to review merchant applications and merchant list.',
    scope: 'platform'
  },
  {
    key: 'platform.merchants.manage',
    categoryKey: 'security',
    categoryLabel: 'Security, Audit & Platform',
    title: 'Approve & Suspend Merchants (Platform)',
    description: 'Platform-level authority to provision tenants and suspend/reactivate accounts.',
    scope: 'platform'
  },
  {
    key: 'platform.plans.manage',
    categoryKey: 'security',
    categoryLabel: 'Security, Audit & Platform',
    title: 'Manage SaaS Plans & Quotas (Platform)',
    description: 'Platform-level authority to define plans and assign manual SaaS subscriptions.',
    scope: 'platform'
  },
  {
    key: 'platform.audit.read',
    categoryKey: 'security',
    categoryLabel: 'Security, Audit & Platform',
    title: 'View Platform Audit & Reconciliation (Platform)',
    description: 'Platform-level read access to cross-tenant logs and migration reports.',
    scope: 'platform'
  }
];

export const PERMISSION_CATALOG: ReadonlyArray<PermissionDefinition> = RAW_PERMISSION_CATALOG.map(
  (item) => ({
    ...item,
    ...PERMISSION_CLASSIFICATION[item.key]
  })
);

export const MERCHANT_PERMISSION_CATALOG: ReadonlyArray<PermissionDefinition> =
  PERMISSION_CATALOG.filter((p) => p.scope === 'merchant');

const MERCHANT_PERMISSION_SET = new Set<Domain1Permission>(
  MERCHANT_PERMISSION_CATALOG.map((p) => p.key)
);

const ALL_PERMISSION_SET = new Set<Domain1Permission>(PERMISSION_CATALOG.map((p) => p.key));

export interface PermissionTreeNode {
  permission: PermissionDefinition;
  depth: 0 | 1 | 2;
  parentKey?: Domain1Permission;
}

const ORDERED_PERMISSION_SPECS: ReadonlyArray<{
  key: Domain1Permission;
  depth: 0 | 1 | 2;
  parentKey?: Domain1Permission;
}> = [
  // Orders (6)
  { key: 'orders.fulfill', depth: 0 },
  { key: 'orders.read', depth: 1, parentKey: 'orders.fulfill' },
  { key: 'orders.cancel', depth: 1, parentKey: 'orders.fulfill' },
  { key: 'orders.issue_alert', depth: 1, parentKey: 'orders.fulfill' },
  { key: 'orders.notes.write', depth: 1, parentKey: 'orders.fulfill' },
  { key: 'orders.export', depth: 0 },

  // Payments (6)
  { key: 'payments.read', depth: 0 },
  { key: 'payments.verify', depth: 0 },
  { key: 'payments.record_manual', depth: 0 },
  { key: 'payments.correct', depth: 0 },
  { key: 'reports.revenue.read', depth: 0 },
  { key: 'merchant.exchange_rates.manage', depth: 0 },

  // Catalog (6)
  { key: 'catalog.write', depth: 0 },
  { key: 'catalog.read', depth: 1, parentKey: 'catalog.write' },
  { key: 'catalog.modifiers.write', depth: 1, parentKey: 'catalog.write' },
  { key: 'catalog.availability.toggle', depth: 1, parentKey: 'catalog.write' },
  { key: 'catalog.import_export', depth: 1, parentKey: 'catalog.write' },
  { key: 'catalog.promotions.manage', depth: 1, parentKey: 'catalog.write' },

  // Store & Branches (6)
  { key: 'merchant.settings.write', depth: 0 },
  { key: 'merchant.settings.read', depth: 1, parentKey: 'merchant.settings.write' },
  { key: 'merchant.integrations.read', depth: 2, parentKey: 'merchant.settings.read' },
  { key: 'merchant.branches.manage', depth: 0 },
  { key: 'merchant.branches.read', depth: 1, parentKey: 'merchant.branches.manage' },
  { key: 'merchant.branches.overrides', depth: 1, parentKey: 'merchant.branches.manage' },

  // Team, Roles & Customers (6)
  { key: 'merchant.team.manage', depth: 0 },
  { key: 'merchant.team.read', depth: 1, parentKey: 'merchant.team.manage' },
  { key: 'merchant.roles.manage', depth: 0 },
  { key: 'merchant.roles.read', depth: 1, parentKey: 'merchant.roles.manage' },
  { key: 'customers.read', depth: 0 },
  { key: 'customers.privacy.manage', depth: 0 },

  // Staff & Daily Operations (6)
  { key: 'ops.self.access', depth: 0 },
  { key: 'ops.schedules.manage', depth: 0 },
  { key: 'ops.payroll.manage', depth: 0 },
  { key: 'ops.training.manage', depth: 0 },
  { key: 'ops.checklists.manage', depth: 0 },
  { key: 'ops.maintenance.manage', depth: 0 },

  // Delivery & Fleet Logistics (9)
  { key: 'delivery.config.manage', depth: 0 },
  { key: 'delivery.config.read', depth: 1, parentKey: 'delivery.config.manage' },
  { key: 'delivery.dispatch.manage', depth: 0 },
  { key: 'delivery.dispatch.read', depth: 1, parentKey: 'delivery.dispatch.manage' },
  { key: 'delivery.fleet.manage', depth: 0 },
  { key: 'delivery.fleet.read', depth: 1, parentKey: 'delivery.fleet.manage' },
  { key: 'delivery.driver.access', depth: 0 },
  { key: 'delivery.expenses.submit', depth: 0 },
  { key: 'delivery.expenses.approve', depth: 0 },

  // Security & Audit (3 merchant)
  { key: 'merchant.integrations.manage', depth: 0 },
  { key: 'audit.read', depth: 0 },
  { key: 'notifications.read', depth: 0 }
];

const PERM_BY_KEY = new Map<Domain1Permission, PermissionDefinition>(
  MERCHANT_PERMISSION_CATALOG.map((p) => [p.key, p])
);

/** Returns merchant permissions grouped by category with parent->child tree depth. */
export function buildMerchantPermissionTree(): Array<{
  key: PermissionCategoryKey;
  label: string;
  items: PermissionTreeNode[];
}> {
  return PERMISSION_CATEGORIES.map((cat) => {
    const items: PermissionTreeNode[] = [];
    for (const spec of ORDERED_PERMISSION_SPECS) {
      const def = PERM_BY_KEY.get(spec.key);
      if (def && def.categoryKey === cat.key) {
        items.push({
          permission: def,
          depth: spec.depth,
          ...(spec.parentKey ? { parentKey: spec.parentKey } : {})
        });
      }
    }
    return { ...cat, items };
  }).filter((cat) => cat.items.length > 0);
}

export const PERMISSION_IMPLICATIONS: Readonly<
  Partial<Record<Domain1Permission, readonly Domain1Permission[]>>
> = {
  'orders.read': ['payments.read', 'ops.self.access'],
  'catalog.read': ['ops.self.access'],
  'orders.fulfill': ['orders.read', 'orders.cancel', 'orders.issue_alert', 'orders.notes.write'],
  'catalog.write': [
    'catalog.read',
    'catalog.modifiers.write',
    'catalog.availability.toggle',
    'catalog.import_export',
    'catalog.promotions.manage'
  ],
  'merchant.settings.read': ['merchant.branches.read', 'merchant.integrations.read'],
  'merchant.integrations.manage': ['merchant.integrations.read', 'merchant.settings.read'],
  'merchant.settings.write': ['merchant.settings.read', 'merchant.exchange_rates.manage'],
  'merchant.branches.manage': ['merchant.branches.read', 'merchant.branches.overrides'],
  'merchant.team.manage': ['merchant.team.read', 'merchant.roles.read'],
  'merchant.roles.manage': ['merchant.roles.read', 'merchant.team.read'],
  'ops.schedules.manage': ['ops.self.access', 'merchant.team.read', 'merchant.branches.read'],
  'ops.payroll.manage': ['ops.self.access', 'merchant.team.read', 'reports.revenue.read'],
  'ops.training.manage': ['ops.self.access', 'merchant.team.read'],
  'ops.checklists.manage': ['ops.self.access', 'merchant.branches.read'],
  'ops.maintenance.manage': [
    'ops.self.access',
    'catalog.availability.toggle',
    'merchant.branches.read'
  ],
  'delivery.config.manage': ['delivery.config.read', 'merchant.branches.read'],
  'delivery.dispatch.manage': ['delivery.dispatch.read', 'orders.read'],
  'delivery.fleet.manage': ['delivery.fleet.read'],
  'delivery.expenses.approve': ['delivery.fleet.read'],
  'delivery.driver.access': ['ops.self.access']
};

/**
 * Resolve effective permissions for a principal, expanding parent grants to implied
 * granular permissions while strictly blocking `platform.*` from merchant roles.
 */
export function resolveEffectivePermissions(
  granted: Iterable<string> | null | undefined,
  roleKey?: string
): Set<Domain1Permission> {
  if (roleKey === 'merchant_owner') {
    return new Set<Domain1Permission>(MERCHANT_PERMISSION_SET);
  }

  const resolved = new Set<Domain1Permission>();
  if (!granted) {
    return resolved;
  }

  const queue: Domain1Permission[] = [];
  for (const raw of granted) {
    if (ALL_PERMISSION_SET.has(raw as Domain1Permission)) {
      const perm = raw as Domain1Permission;
      if (!resolved.has(perm)) {
        resolved.add(perm);
        queue.push(perm);
      }
    }
  }

  while (queue.length > 0) {
    const current = queue.pop()!;
    const implied = PERMISSION_IMPLICATIONS[current];
    if (!implied) continue;
    for (const child of implied) {
      if (!resolved.has(child)) {
        resolved.add(child);
        queue.push(child);
      }
    }
  }

  return resolved;
}

export function hasPermission(
  granted: Iterable<string> | null | undefined,
  required: Domain1Permission,
  roleKey?: string
): boolean {
  return resolveEffectivePermissions(granted, roleKey).has(required);
}

export const ADMIN_TIER_PERMISSIONS: readonly Domain1Permission[] = [
  'merchant.team.manage',
  'merchant.roles.manage',
  'merchant.settings.write',
  'merchant.integrations.manage',
  'merchant.branches.manage',
  'catalog.write',
  'payments.verify',
  'payments.correct',
  'reports.revenue.read',
  'ops.schedules.manage',
  'ops.payroll.manage',
  'ops.training.manage',
  'ops.checklists.manage',
  'ops.maintenance.manage',
  'delivery.config.manage',
  'delivery.dispatch.manage',
  'delivery.fleet.manage',
  'delivery.expenses.approve'
];

export function inferLegacyStaffRole(
  permissions: Iterable<string> | null | undefined,
  roleKey?: string
): StaffRole {
  if (roleKey === 'merchant_owner' || roleKey === 'branch_manager') {
    return 'admin';
  }
  const effective = resolveEffectivePermissions(permissions, roleKey);
  return ADMIN_TIER_PERMISSIONS.some((p) => effective.has(p)) ? 'admin' : 'staff';
}

export interface OrderCancellationPolicyResult {
  inPreparationOrReady: boolean;
  requiresManagerApproval: boolean;
  isManagerAuthorized: boolean;
  hasCancelPermission: boolean;
  canCancelDirectly: boolean;
}

/**
 * Single authoritative stage-gated order cancellation policy shared across
 * the staff queue UI, PATCH /api/staff/orders/:orderId/status, and POST /cancel.
 */
export function evaluateOrderCancellationPolicy(input: {
  status: OrderStatus;
  preparationStatus?: OrderPreparationStatus | null;
  roleKey?: string | null;
  permissions?: Iterable<string> | null;
}): OrderCancellationPolicyResult {
  const effective = resolveEffectivePermissions(
    input.permissions,
    input.roleKey ?? undefined
  );
  const inPreparationOrReady =
    input.status === 'preparing' ||
    input.status === 'ready_for_pickup' ||
    input.preparationStatus === 'preparing' ||
    input.preparationStatus === 'ready_for_pickup';
  const isManagerAuthorized =
    input.roleKey === 'merchant_owner' ||
    input.roleKey === 'branch_manager' ||
    effective.has('payments.correct') ||
    effective.has('merchant.branches.manage');
  const hasCancelPermission = isManagerAuthorized || effective.has('orders.cancel');
  const canCancelDirectly = hasCancelPermission && (!inPreparationOrReady || isManagerAuthorized);

  return {
    inPreparationOrReady,
    requiresManagerApproval: inPreparationOrReady,
    isManagerAuthorized,
    hasCancelPermission,
    canCancelDirectly
  };
}

export function getPermissionMetadata(key: Domain1Permission): PermissionDefinition | undefined {
  return PERMISSION_CATALOG.find((p) => p.key === key);
}

export function getCoarsePermissions(scope?: 'merchant' | 'platform'): PermissionDefinition[] {
  return PERMISSION_CATALOG.filter(
    (p) => p.granularity === 'coarse' && (scope === undefined || p.scope === scope)
  );
}

export function getFinePermissionsForCoarse(coarseKey: Domain1Permission): PermissionDefinition[] {
  return PERMISSION_CATALOG.filter(
    (p) => p.granularity === 'fine' && p.parentCoarseKey === coarseKey
  );
}

export function splitPermissionsByGranularity(
  catalog: ReadonlyArray<PermissionDefinition> = MERCHANT_PERMISSION_CATALOG
): {
  coarse: PermissionDefinition[];
  fine: PermissionDefinition[];
} {
  const coarse: PermissionDefinition[] = [];
  const fine: PermissionDefinition[] = [];
  for (const item of catalog) {
    if (item.granularity === 'fine') fine.push(item);
    else coarse.push(item);
  }
  return { coarse, fine };
}

export function hasFinePermission(
  directPermissions: Iterable<Domain1Permission>,
  requiredFinePermission: Domain1Permission,
  roleKey?: string
): boolean {
  const effective = resolveEffectivePermissions(directPermissions, roleKey);
  return effective.has(requiredFinePermission);
}

export function hasCoarseAccess(
  directPermissions: Iterable<Domain1Permission>,
  categoryOrCoarseKey: PermissionCategoryKey | Domain1Permission,
  roleKey?: string
): boolean {
  const effective = resolveEffectivePermissions(directPermissions, roleKey);
  if (PERMISSION_CATALOG.some((p) => p.key === categoryOrCoarseKey)) {
    const key = categoryOrCoarseKey as Domain1Permission;
    if (effective.has(key)) return true;
    return getFinePermissionsForCoarse(key).some((child) => effective.has(child.key));
  }
  return PERMISSION_CATALOG.some(
    (p) => p.categoryKey === categoryOrCoarseKey && effective.has(p.key)
  );
}

