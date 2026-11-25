import {
  DEFAULT_BRANCH_TIMEZONE,
  formatKhrRiel,
  formatUsdCents,
  hasPermission,
  toBranchLocalDate,
  type Domain1Permission,
  type DualCurrencyAmountDto,
  type PeriodDeltaDto,
  type PickupLocationDto,
  type StaffUserDto
} from '@coffee/shared';

export function hasStaffPermission(
  staff: Pick<StaffUserDto, 'role' | 'roleKey' | 'permissions'> | null | undefined,
  permission: Domain1Permission
): boolean {
  if (!staff) return false;
  // Preserve compatibility for minimal legacy test fixtures without RBAC roleKey/permissions fields.
  if (!staff.roleKey && (!staff.permissions || staff.permissions.length === 0)) {
    return staff.role === 'admin';
  }
  return hasPermission(staff.permissions, permission, staff.roleKey);
}

export function hasAnyStaffPermission(
  staff: Pick<StaffUserDto, 'role' | 'roleKey' | 'permissions'> | null | undefined,
  permissions: readonly Domain1Permission[]
): boolean {
  return permissions.some((permission) => hasStaffPermission(staff, permission));
}

export type ReportingPreset = 'today' | '7d' | '30d' | 'custom';
export type CurrencyDisplayMode = 'both' | 'usd' | 'khr';

export function shiftIctLocalDate(localDate: string, deltaDays: number): string {
  const [y, m, d] = localDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays, 0, 0, 0));
  return dt.toISOString().slice(0, 10);
}

export function getTodayIctDate(): string {
  return toBranchLocalDate(new Date(), DEFAULT_BRANCH_TIMEZONE);
}

export function getPresetRange(preset: Exclude<ReportingPreset, 'custom'>): {
  fromDate: string;
  toDate: string;
} {
  const today = getTodayIctDate();
  if (preset === 'today') {
    return { fromDate: today, toDate: today };
  }
  if (preset === '30d') {
    return { fromDate: shiftIctLocalDate(today, -29), toDate: today };
  }
  return { fromDate: shiftIctLocalDate(today, -6), toDate: today };
}

export function formatDualAmount(
  amount: DualCurrencyAmountDto | null | undefined,
  mode: CurrencyDisplayMode = 'both',
  unavailableText = '—'
): { primary: string; secondary: string | null } {
  if (!amount) {
    return { primary: unavailableText, secondary: null };
  }
  if (mode === 'usd') {
    return { primary: formatUsdCents(amount.usdCents), secondary: null };
  }
  if (mode === 'khr') {
    return { primary: formatKhrRiel(amount.khrRiel), secondary: null };
  }
  return {
    primary: formatUsdCents(amount.usdCents),
    secondary: formatKhrRiel(amount.khrRiel)
  };
}

export function formatDeltaLabel(
  delta: PeriodDeltaDto | null | undefined,
  unit: 'count' | 'usd'
): { text: string; direction: 'up' | 'down' | 'flat' } | null {
  if (!delta) return null;
  const dir: 'up' | 'down' | 'flat' =
    delta.deltaValue > 0 ? 'up' : delta.deltaValue < 0 ? 'down' : 'flat';
  const sign = delta.deltaValue > 0 ? '+' : '';
  const absFormatted =
    unit === 'usd' ? formatUsdCents(delta.deltaValue) : `${sign}${delta.deltaValue}`;
  const valStr = unit === 'usd' && delta.deltaValue > 0 ? `+${absFormatted}` : absFormatted;
  const pctStr =
    delta.deltaPct !== null ? ` (${delta.deltaPct > 0 ? '+' : ''}${delta.deltaPct}%)` : '';
  return { text: `${valStr}${pctStr} vs prior`, direction: dir };
}

export function filterAccessibleBranches(
  locations: PickupLocationDto[],
  staff: StaffUserDto | null
): PickupLocationDto[] {
  if (!staff) return [];
  if (staff.branchScopeMode !== 'selected_branches') {
    return locations;
  }
  const allowed = new Set(staff.branchIds ?? []);
  return locations.filter((l) => allowed.has(l.id));
}

export function canStaffViewReportTab(
  staff: StaffUserDto | null,
  tab: 'sales' | 'operations' | 'inventory_margin' | 'forecast' | 'delivery' | 'export'
): boolean {
  if (!staff) return false;
  const hasAny = (perms: string[]) =>
    perms.some((p) => hasPermission(staff.permissions, p as never, staff.roleKey));

  switch (tab) {
    case 'sales':
      return hasAny(['reports.revenue.read']);
    case 'operations':
      return hasAny([
        'reports.revenue.read',
        'orders.read',
        'ops.checklists.manage',
        'ops.maintenance.manage'
      ]);
    case 'inventory_margin':
      return hasAny(['reports.revenue.read', 'catalog.read']);
    case 'forecast':
      return hasAny(['reports.revenue.read', 'orders.read', 'ops.schedules.manage']);
    case 'delivery':
      return hasAny([
        'reports.revenue.read',
        'orders.read',
        'delivery.dispatch.read',
        'delivery.fleet.read'
      ]);
    case 'export':
      return (
        hasPermission(staff.permissions, 'orders.export', staff.roleKey) &&
        canStaffAccessReports(staff)
      );
  }
}

export function canStaffAccessReports(staff: StaffUserDto | null): boolean {
  if (!staff) return false;
  return (
    canStaffViewReportTab(staff, 'sales') ||
    canStaffViewReportTab(staff, 'operations') ||
    canStaffViewReportTab(staff, 'inventory_margin') ||
    canStaffViewReportTab(staff, 'forecast') ||
    canStaffViewReportTab(staff, 'delivery')
  );
}

export function canStaffExportReportTab(
  staff: StaffUserDto | null,
  tab: 'sales' | 'operations' | 'inventory_margin' | 'forecast' | 'delivery'
): boolean {
  if (!staff) return false;
  return (
    hasPermission(staff.permissions, 'orders.export', staff.roleKey) &&
    canStaffViewReportTab(staff, tab)
  );
}
