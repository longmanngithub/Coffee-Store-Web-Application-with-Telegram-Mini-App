import * as maplibregl from 'maplibre-gl';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  MapPin,
  Navigation,
  Plus,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Trash2,
  Truck,
  Wallet,
  Wrench
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DRIVER_DOCUMENT_TYPES,
  DRIVER_EXPENSE_CATEGORIES,
  VEHICLE_TYPES,
  formatUsdCents,
  hasPermission,
  type BranchDeliveryConfigDto,
  type DriverDocumentType,
  type DriverExpenseCategory,
  type OrderDto,
  type VehicleType
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { StaffDashboardSkeleton } from '../../design-system/PageSkeletons.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import {
  ensureMapLibreWorker,
  OPENFREEMAP_STYLE_URL
} from '../map/openFreeMap.js';
import { FreshnessBadge } from '../orders/OrderDeliveryMap.js';
import { useStaffAuth } from './StaffAuthContext.js';
import { filterAccessibleBranches } from './reportingUiHelpers.js';

type DispatchTab = 'dispatch' | 'zones' | 'fleet';

function FleetMap({
  fleet
}: {
  fleet: Array<{
    assignmentId: string;
    orderNumber: string;
    branchName: string;
    branchLatitude: number;
    branchLongitude: number;
    driverName: string | null;
    assignmentStatus: string;
    freshnessState: 'live' | 'stale' | 'offline';
    lastUpdatedAt: string | null;
    driverLocation: {
      latitude: number;
      longitude: number;
      velocityKmh: number | null;
      batteryPct: number | null;
    } | null;
  }>;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let map: maplibregl.Map | null = null;
    const markers: maplibregl.Marker[] = [];

    try {
      ensureMapLibreWorker();
      map = new maplibregl.Map({
        container: el,
        style: OPENFREEMAP_STYLE_URL,
        center: [104.9282, 11.5564],
        zoom: 12,
        attributionControl: { compact: true }
      });

      const bounds = new maplibregl.LngLatBounds();
      let count = 0;

      for (const item of fleet) {
        if (!item.driverLocation) continue;
        const dot = document.createElement('div');
        dot.style.padding = '4px 8px';
        dot.style.borderRadius = '9999px';
        dot.style.backgroundColor = '#007A3D';
        dot.style.color = '#FFFFFF';
        dot.style.fontSize = '11px';
        dot.style.fontWeight = '700';
        dot.style.border = '2px solid #FFFFFF';
        dot.style.boxShadow = '0 3px 10px rgba(0,0,0,0.25)';
        dot.textContent = `${item.driverName ?? 'Driver'} · #${item.orderNumber}`;

        const m = new maplibregl.Marker({ element: dot, anchor: 'center' })
          .setLngLat([item.driverLocation.longitude, item.driverLocation.latitude])
          .addTo(map);
        markers.push(m);
        bounds.extend([item.driverLocation.longitude, item.driverLocation.latitude]);
        count++;
      }

      if (count > 0 && !bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 0 });
      }

      const t = window.setTimeout(() => map?.resize(), 150);
      return () => {
        window.clearTimeout(t);
        for (const m of markers) m.remove();
        map?.remove();
      };
    } catch {
      return undefined;
    }
  }, [fleet]);

  return (
    <div
      ref={containerRef}
      className="h-72 w-full overflow-hidden rounded-2xl border"
      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
      aria-label="Managed branches active delivery fleet map"
    />
  );
}

function DispatchOrderRow({
  order,
  canManage,
  onAssigned,
  onFailedAttempt,
  onReturnToBranch,
  onReissuePin
}: {
  order: OrderDto;
  canManage: boolean;
  onAssigned: (orderId: string, membershipId: string) => void;
  onFailedAttempt: (assignmentId: string) => void;
  onReturnToBranch: (assignmentId: string) => void;
  onReissuePin: (orderId: string) => void;
}) {
  const { t } = useI18n();
  const [selectedDriverId, setSelectedDriverId] = useState(
    order.deliveryAssignment?.assignedMembershipId ?? ''
  );

  const driversQuery = useQuery({
    queryKey: ['branch-drivers', order.pickupLocationId],
    queryFn: async () =>
      (await api.staffDelivery.branchDrivers(order.pickupLocationId!)).drivers,
    enabled: Boolean(order.pickupLocationId)
  });

  const isRealUnverified =
    order.paymentClassification === 'real_external' &&
    order.verificationStatus !== 'staff_verified';
  const assignment = order.deliveryAssignment;
  const drivers = driversQuery.data ?? [];
  const selectedDriver = drivers.find((d) => d.membershipId === selectedDriverId);

  return (
    <div
      className="rounded-2xl border p-4 space-y-3"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-ticket text-[0.9375rem] font-extrabold">
              #{order.orderNumber}
            </span>
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold uppercase"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              {order.status.replace(/_/g, ' ')}
            </span>
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold uppercase"
              style={{
                backgroundColor: isRealUnverified ? 'rgba(197, 48, 48, 0.12)' : 'var(--bg-subtle)',
                color: isRealUnverified ? 'var(--signal-danger)' : 'var(--text-secondary)'
              }}
            >
              {order.paymentClassification === 'simulated_sandbox'
                ? 'Sandbox'
                : order.verificationStatus === 'staff_verified'
                  ? 'Payment Verified'
                  : 'Payment Unverified'}
            </span>
            {assignment ? (
              <span
                className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold uppercase"
                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
              >
                {assignment.status.replace(/_/g, ' ')} (Attempt {assignment.attemptNumber})
              </span>
            ) : null}
          </div>
          <div className="text-[0.875rem] font-semibold">
            {order.pickupLocationName ?? 'Branch'} →{' '}
            {order.deliveryAddressSnapshot?.label ?? 'Customer'}:{' '}
            {order.deliveryAddressSnapshot?.addressLine ?? '—'}
          </div>
          <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            {order.pickupName} ({order.contactPhone ?? 'no phone'}) · Fee{' '}
            {formatUsdCents(order.deliveryFeeCents ?? 0)} · Total {formatUsdCents(order.totalCents)}
            {order.deliveryDistanceKm != null
              ? ` · ${order.deliveryDistanceKm.toFixed(2)} km straight-line`
              : ''}
          </div>
        </div>
      </div>

      {canManage ? (
        <div className="flex flex-wrap items-end gap-2 pt-1">
          <div className="min-w-[240px] flex-1">
            <label className="mb-1 block text-[0.75rem] font-semibold">
              Assign / Reassign Driver
            </label>
            <select
              value={selectedDriverId}
              onChange={(e) => setSelectedDriverId(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <option value="">Select eligible driver…</option>
              {drivers.map((d) => (
                <option key={d.membershipId} value={d.membershipId}>
                  {d.displayName} ({d.availabilityStatus}, {d.activeJobsCount}/{d.maxActiveJobs})
                  {d.eligible ? ' ✓ Ready' : ` — ${d.unavailabilityReasons.join('; ')}`}
                </option>
              ))}
            </select>
            {selectedDriver && !selectedDriver.eligible ? (
              <p className="mt-1 text-[0.75rem]" style={{ color: 'var(--signal-danger)' }}>
                Unavailable: {selectedDriver.unavailabilityReasons.join('; ')}
              </p>
            ) : null}
          </div>

          <Button
            size="sm"
            disabled={!selectedDriverId || isRealUnverified}
            onClick={() => onAssigned(order.id, selectedDriverId)}
          >
            {assignment?.assignedMembershipId ? 'Reassign Driver' : 'Assign Driver'}
          </Button>

          {assignment &&
          ['assigned', 'collected', 'en_route', 'arrived', 'redelivery_scheduled'].includes(
            assignment.status
          ) ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onFailedAttempt(assignment.id)}
              >
                Failed Attempt
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => onReturnToBranch(assignment.id)}
              >
                Return to Branch
              </Button>
            </>
          ) : null}
          {!['completed', 'canceled'].includes(order.status) ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onReissuePin(order.id)}
            >
              {t('dispatch.reissue_pin')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function StaffDeliveryDispatchPage() {
  const { staff } = useStaffAuth();
  const { t } = useI18n();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const canDispatchRead = hasPermission(staff?.permissions ?? [], 'delivery.dispatch.read', staff?.roleKey);
  const canDispatchManage = hasPermission(staff?.permissions ?? [], 'delivery.dispatch.manage', staff?.roleKey);
  const canConfigManage = hasPermission(staff?.permissions ?? [], 'delivery.config.manage', staff?.roleKey);
  const canFleetRead = hasPermission(staff?.permissions ?? [], 'delivery.fleet.read', staff?.roleKey);
  const canFleetManage = hasPermission(staff?.permissions ?? [], 'delivery.fleet.manage', staff?.roleKey);
  const canApproveExpenses = hasPermission(
    staff?.permissions ?? [],
    'delivery.expenses.approve',
    staff?.roleKey
  );

  const [tab, setTab] = useState<DispatchTab>(canDispatchRead ? 'dispatch' : 'zones');
  const [branchFilter, setBranchFilter] = useState('');
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVis = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get()
  });

  const branches = useMemo(
    () => filterAccessibleBranches(storeQuery.data?.locations ?? [], staff),
    [storeQuery.data?.locations, staff]
  );

  const dispatchQuery = useQuery({
    queryKey: ['staff-delivery-dispatch', branchFilter || 'all'],
    queryFn: () => api.staffDelivery.dispatchQueue(branchFilter || undefined),
    enabled: canDispatchRead && tab === 'dispatch',
    refetchInterval: pageVisible && tab === 'dispatch' ? 20_000 : false
  });

  const configQuery = useQuery({
    queryKey: ['staff-delivery-config'],
    queryFn: () => api.staffDelivery.getConfig(),
    enabled: (canConfigManage || canDispatchRead) && (tab === 'zones' || tab === 'fleet')
  });

  const readinessQuery = useQuery({
    queryKey: ['staff-delivery-readiness'],
    queryFn: () => api.staffDelivery.readiness(),
    enabled: canDispatchRead && tab === 'zones'
  });

  const devicesQuery = useQuery({
    queryKey: ['staff-delivery-devices'],
    queryFn: () => api.staffDelivery.listDevices(),
    enabled: canFleetRead && tab === 'fleet'
  });

  const vehiclesQuery = useQuery({
    queryKey: ['staff-delivery-vehicles', branchFilter || 'all'],
    queryFn: () => api.staffDelivery.listVehicles(branchFilter || undefined),
    enabled: canFleetRead && tab === 'fleet'
  });

  const docsQuery = useQuery({
    queryKey: ['staff-delivery-documents'],
    queryFn: () => api.staffDelivery.listDocuments(),
    enabled: canFleetRead && tab === 'fleet'
  });

  const expensesQuery = useQuery({
    queryKey: ['staff-delivery-expenses'],
    queryFn: () => api.staffDelivery.listExpenses(),
    enabled: (canFleetRead || canApproveExpenses) && tab === 'fleet'
  });

  const fleetDriversBranchId = branchFilter || branches[0]?.id || '';
  const fleetDriversQuery = useQuery({
    queryKey: ['branch-drivers', fleetDriversBranchId],
    queryFn: async () =>
      (await api.staffDelivery.branchDrivers(fleetDriversBranchId)).drivers,
    enabled: Boolean(fleetDriversBranchId) && tab === 'fleet'
  });

  // Dispatch Mutations
  const assignMutation = useMutation({
    mutationFn: ({ orderId, membershipId }: { orderId: string; membershipId: string }) =>
      api.staffDelivery.assignDriver(orderId, { membershipId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-dispatch'] });
      showToast('Driver assigned');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to assign driver', 'error');
    }
  });

  const failedAttemptMutation = useMutation({
    mutationFn: ({
      assignmentId,
      reason,
      scheduleRedelivery
    }: {
      assignmentId: string;
      reason: string;
      scheduleRedelivery: boolean;
    }) => api.staffDelivery.failedAttempt(assignmentId, { reason, scheduleRedelivery }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-dispatch'] });
      showToast('Failed attempt recorded');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Failed to record attempt', 'error');
    }
  });

  const returnMutation = useMutation({
    mutationFn: ({ assignmentId, reason }: { assignmentId: string; reason: string }) =>
      api.staffDelivery.returnToBranch(assignmentId, {
        action: 'returned_to_branch',
        reason,
        createRefundRequest: true
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-dispatch'] });
      showToast('Order returned to branch with Domain 4 waste rules');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Failed to return order', 'error');
    }
  });

  const reissuePinMutation = useMutation({
    mutationFn: ({ orderId, reason }: { orderId: string; reason?: string }) =>
      api.staffDelivery.reissuePin(orderId, { reason }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-dispatch'] });
      showToast(`Fresh customer PIN issued for #${res.orderNumber}`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to reissue customer PIN', 'error');
    }
  });

  // Config & Zones state
  const [selectedEditBranchId, setSelectedEditBranchId] = useState('');
  const [zoneName, setZoneName] = useState('Central Radius');
  const [zoneRadiusKm, setZoneRadiusKm] = useState('4.5');
  const [bulkRadiusKm, setBulkRadiusKm] = useState('4');
  const [bulkFlatFeeUsd, setBulkFlatFeeUsd] = useState('1.50');
  const [bulkEnable, setBulkEnable] = useState(false);

  const selectedBranchConfig: BranchDeliveryConfigDto | undefined = useMemo(() => {
    const list = configQuery.data?.branches ?? [];
    return list.find((b) => b.branchId === selectedEditBranchId) ?? list[0];
  }, [configQuery.data?.branches, selectedEditBranchId]);

  const toggleBranchMutation = useMutation({
    mutationFn: ({
      branchId,
      deliveryEnabled,
      markHandoffChecked
    }: {
      branchId: string;
      deliveryEnabled?: boolean;
      markHandoffChecked?: boolean;
    }) =>
      api.staffDelivery.updateBranch(branchId, {
        ...(deliveryEnabled !== undefined ? { deliveryEnabled } : {}),
        ...(markHandoffChecked !== undefined ? { markHandoffChecked } : {})
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-config'] });
      void qc.invalidateQueries({ queryKey: ['staff-delivery-readiness'] });
      showToast('Branch delivery settings saved');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to save branch settings', 'error');
    }
  });

  const bulkSetupMutation = useMutation({
    mutationFn: () =>
      api.staffDelivery.bulkSetup({
        branchIds: branches.map((b) => b.id),
        deliveryEnabled: bulkEnable,
        feeTypeOverride: 'flat',
        flatFeeCentsOverride: Math.max(0, Math.round(Number(bulkFlatFeeUsd || '0') * 100)),
        createDefaultRadiusZoneKm: Math.max(0.5, Number(bulkRadiusKm || '4'))
      }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-config'] });
      void qc.invalidateQueries({ queryKey: ['staff-delivery-readiness'] });
      showToast(`Applied bulk delivery defaults to ${res.updatedCount} branches`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Bulk setup failed', 'error');
    }
  });

  const createZoneMutation = useMutation({
    mutationFn: (branchId: string) =>
      api.staffDelivery.createZone(branchId, {
        name: zoneName.trim() || 'Coverage Radius',
        zoneType: 'radius_km',
        radiusKm: Math.max(0.5, Number(zoneRadiusKm || '4')),
        priority: 1,
        isActive: true
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-config'] });
      void qc.invalidateQueries({ queryKey: ['staff-delivery-readiness'] });
      showToast('Delivery zone added');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to add zone', 'error');
    }
  });

  const deleteZoneMutation = useMutation({
    mutationFn: (zoneId: string) => api.staffDelivery.deleteZone(zoneId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-config'] });
      void qc.invalidateQueries({ queryKey: ['staff-delivery-readiness'] });
      showToast('Zone deleted');
    }
  });

  // OwnTracks Pairing Modal + Fleet Forms
  const [pairDriverId, setPairDriverId] = useState('');
  const [pairDeviceLabel, setPairDeviceLabel] = useState('Driver Phone');
  const [pairPlatform, setPairPlatform] = useState<'android' | 'ios' | 'other'>('android');
  const [pairedSecretDialog, setPairedSecretDialog] = useState<{
    deviceCode: string;
    secret: string;
    endpointPath: string;
  } | null>(null);

  const pairDeviceMutation = useMutation({
    mutationFn: () =>
      api.staffDelivery.pairDevice({
        membershipId: pairDriverId,
        deviceLabel: pairDeviceLabel.trim() || 'Driver Phone',
        platform: pairPlatform
      }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-devices'] });
      void qc.invalidateQueries({ queryKey: ['branch-drivers'] });
      setPairedSecretDialog({
        deviceCode: res.device.deviceCode,
        secret: res.deviceSecret,
        endpointPath: res.owntracksConfig.endpointPath
      });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to pair device', 'error');
    }
  });

  const revokeDeviceMutation = useMutation({
    mutationFn: (deviceId: string) => api.staffDelivery.revokeDevice(deviceId, 'Revoked in dispatcher console'),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-devices'] });
      showToast('Tracking device credential revoked');
    }
  });

  const [vehPlate, setVehPlate] = useState('');
  const [vehType, setVehType] = useState<VehicleType>('motorbike');
  const [vehModel, setVehModel] = useState('');
  const [vehDriverId, setVehDriverId] = useState('');

  const createVehicleMutation = useMutation({
    mutationFn: () =>
      api.staffDelivery.createVehicle({
        branchId: fleetDriversBranchId,
        plateNumber: vehPlate.trim(),
        vehicleType: vehType,
        makeModel: vehModel.trim(),
        assignedMembershipId: vehDriverId || null
      }),
    onSuccess: () => {
      setVehPlate('');
      setVehModel('');
      void qc.invalidateQueries({ queryKey: ['staff-delivery-vehicles'] });
      void qc.invalidateQueries({ queryKey: ['branch-drivers'] });
      showToast('Vehicle registered');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to save vehicle', 'error');
    }
  });

  const [docDriverId, setDocDriverId] = useState('');
  const [docType, setDocType] = useState<DriverDocumentType>('drivers_license');
  const [docMasked, setDocMasked] = useState('');
  const [docExpiry, setDocExpiry] = useState('');

  const createDocMutation = useMutation({
    mutationFn: () =>
      api.staffDelivery.createDocument({
        membershipId: docDriverId,
        branchId: fleetDriversBranchId,
        documentType: docType,
        documentNumberMasked: docMasked.trim(),
        expiresAt: docExpiry ? `${docExpiry}T23:59:59.000Z` : null,
        imageDataUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
        verifyImmediately: true
      }),
    onSuccess: () => {
      setDocMasked('');
      void qc.invalidateQueries({ queryKey: ['staff-delivery-documents'] });
      void qc.invalidateQueries({ queryKey: ['branch-drivers'] });
      showToast('Private driver document stored');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to save document', 'error');
    }
  });

  const reviewExpenseMutation = useMutation({
    mutationFn: ({
      expenseId,
      decision
    }: {
      expenseId: string;
      decision: 'approved' | 'rejected';
    }) =>
      api.staffDelivery.reviewExpense(expenseId, {
        decision,
        reviewNote: decision === 'approved' ? 'Approved for external reimbursement payout' : 'Rejected by manager'
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-delivery-expenses'] });
      showToast('Expense review recorded');
    }
  });

  if (!canDispatchRead && !canConfigManage && !canFleetRead) {
    return (
      <ErrorBanner
        title="Delivery Portal Restricted"
        message="You need delivery dispatch, configuration, or fleet permissions to view this area."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
            {t('dispatch.title')}
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {t('dispatch.subtitle')}
          </p>
        </div>

        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <option value="">All Managed Branches ({branches.length})</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { key: 'dispatch', label: t('dispatch.tab_dispatch'), show: canDispatchRead, Icon: Truck },
            { key: 'zones', label: t('dispatch.tab_zones'), show: canConfigManage || canDispatchRead, Icon: MapPin },
            { key: 'fleet', label: t('dispatch.tab_fleet'), show: canFleetRead || canApproveExpenses, Icon: Smartphone }
          ] as const
        )
          .filter((tItem) => tItem.show)
          .map(({ key, label, Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-[0.875rem] font-bold cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-surface)',
                  borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  color: active ? 'var(--on-accent)' : 'var(--text-primary)'
                }}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
      </div>

      {/* TAB 1: DISPATCH & LIVE FLEET */}
      {tab === 'dispatch' ? (
        dispatchQuery.isLoading ? (
          <StaffDashboardSkeleton />
        ) : (
          <div className="space-y-5">
            <section className="surface-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-[1.125rem] font-bold">
                  {t('dispatch.live_fleet_map')}
                </h2>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void dispatchQuery.refetch()}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Refresh</span>
                </Button>
              </div>
              <FleetMap fleet={dispatchQuery.data?.activeFleet ?? []} />
              {(dispatchQuery.data?.activeFleet.length ?? 0) > 0 ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {dispatchQuery.data!.activeFleet.map((f) => (
                    <div
                      key={f.assignmentId}
                      className="rounded-xl border p-2.5 text-[0.8125rem] space-y-1"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    >
                      <div className="flex items-center justify-between gap-2 font-bold">
                        <span>
                          #{f.orderNumber} · {f.driverName ?? 'Unassigned'}
                        </span>
                        <span className="text-[0.6875rem] uppercase">{f.assignmentStatus.replace(/_/g, ' ')}</span>
                      </div>
                      <FreshnessBadge freshnessState={f.freshnessState} lastUpdatedAt={f.lastUpdatedAt} />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  No active on-road assignments across managed branches.
                </p>
              )}
            </section>

            <section className="space-y-3">
              <h2 className="font-display text-[1.125rem] font-bold">
                {t('dispatch.queue_title')} ({dispatchQuery.data?.orders.length ?? 0})
              </h2>
              {(dispatchQuery.data?.orders ?? []).length === 0 ? (
                <div className="surface-card rounded-2xl p-6 text-center text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  No delivery orders in queue.
                </div>
              ) : (
                dispatchQuery.data!.orders.map((ord) => (
                  <DispatchOrderRow
                    key={ord.id}
                    order={ord}
                    canManage={canDispatchManage}
                    onAssigned={(orderId, membershipId) =>
                      assignMutation.mutate({ orderId, membershipId })
                    }
                    onFailedAttempt={(assignmentId) => {
                      const reason = window.prompt('Failed delivery attempt reason:', 'Customer unreachable by phone');
                      if (reason) {
                        failedAttemptMutation.mutate({
                          assignmentId,
                          reason,
                          scheduleRedelivery: true
                        });
                      }
                    }}
                    onReturnToBranch={(assignmentId) => {
                      const reason = window.prompt('Return-to-branch reason:', 'Customer unreachable after attempt');
                      if (reason) {
                        returnMutation.mutate({ assignmentId, reason });
                      }
                    }}
                    onReissuePin={(orderId) => {
                      reissuePinMutation.mutate({
                        orderId,
                        reason: 'Customer requested fresh PIN from dispatcher'
                      });
                    }}
                  />
                ))
              )}
            </section>
          </div>
        )
      ) : null}

      {/* TAB 2: ZONES, FEES & 55-BRANCH READINESS */}
      {tab === 'zones' ? (
        <div className="space-y-6">
          {canConfigManage && configQuery.data ? (
            <>
              <section className="surface-card rounded-2xl p-5 space-y-4">
                <h2 className="font-display text-[1.125rem] font-bold">
                  Bulk Setup Across All {branches.length} Accessible Branches
                </h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Seed coverage radius zones and flat or straight-line distance-tiered fees safely while keeping live activation under separate control.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-[0.75rem] font-semibold">Default Straight-Line Radius (km)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={bulkRadiusKm}
                      onChange={(e) => setBulkRadiusKm(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[0.75rem] font-semibold">Flat Fee (USD)</label>
                    <input
                      type="number"
                      step="0.25"
                      value={bulkFlatFeeUsd}
                      onChange={(e) => setBulkFlatFeeUsd(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    />
                  </div>
                  <label className="flex min-h-[44px] items-center gap-2 text-[0.875rem] sm:pt-5">
                    <input
                      type="checkbox"
                      checked={bulkEnable}
                      onChange={(e) => setBulkEnable(e.target.checked)}
                    />
                    <span>Enable Delivery on Apply</span>
                  </label>
                  <div className="flex items-end">
                    <Button
                      loading={bulkSetupMutation.isPending}
                      onClick={() => bulkSetupMutation.mutate()}
                    >
                      Apply Bulk Setup
                    </Button>
                  </div>
                </div>
              </section>

              {selectedBranchConfig ? (
                <section className="surface-card rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-[1.125rem] font-bold">
                      Branch Zones &amp; Settings
                    </h2>
                    <select
                      value={selectedBranchConfig.branchId}
                      onChange={(e) => setSelectedEditBranchId(e.target.value)}
                      className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    >
                      {configQuery.data.branches.map((b) => (
                        <option key={b.branchId} value={b.branchId}>
                          {b.branchName} ({b.deliveryEnabled ? 'Enabled' : 'Disabled'})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      size="sm"
                      variant={selectedBranchConfig.deliveryEnabled ? 'destructive' : 'primary'}
                      onClick={() =>
                        toggleBranchMutation.mutate({
                          branchId: selectedBranchConfig.branchId,
                          deliveryEnabled: !selectedBranchConfig.deliveryEnabled
                        })
                      }
                    >
                      {selectedBranchConfig.deliveryEnabled ? 'Disable Branch Delivery' : 'Enable Branch Delivery'}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        toggleBranchMutation.mutate({
                          branchId: selectedBranchConfig.branchId,
                          markHandoffChecked: true
                        })
                      }
                    >
                      <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {selectedBranchConfig.readinessHandoffCheckedAt
                          ? 'Handoff Check Verified'
                          : 'Mark Handoff Check Complete'}
                      </span>
                    </Button>
                    <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      Fee rule: {selectedBranchConfig.effectiveFeeType} · Min order{' '}
                      {formatUsdCents(selectedBranchConfig.effectiveMinOrderCents)}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      value={zoneName}
                      onChange={(e) => setZoneName(e.target.value)}
                      placeholder="Zone name"
                      className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    />
                    <input
                      type="number"
                      step="0.5"
                      value={zoneRadiusKm}
                      onChange={(e) => setZoneRadiusKm(e.target.value)}
                      placeholder="Radius (km straight-line)"
                      className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    />
                    <Button onClick={() => createZoneMutation.mutate(selectedBranchConfig.branchId)}>
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Add Straight-Line Radius Zone</span>
                    </Button>
                  </div>

                  <div className="space-y-2">
                    {selectedBranchConfig.zones.map((z) => (
                      <div
                        key={z.id}
                        className="flex items-center justify-between gap-2 rounded-xl border p-3 text-[0.8125rem]"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                      >
                        <span>
                          <strong>{z.name}</strong> ({z.zoneType}
                          {z.radiusKm ? ` · ${z.radiusKm} km` : ''})
                        </span>
                        <button
                          type="button"
                          onClick={() => deleteZoneMutation.mutate(z.id)}
                          aria-label={`Delete zone ${z.name}`}
                          className="flex h-10 w-10 items-center justify-center rounded-lg cursor-pointer"
                          style={{ color: 'var(--signal-danger)' }}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          ) : null}

          <section className="surface-card rounded-2xl p-5 space-y-3">
            <h2 className="font-display text-[1.125rem] font-bold">
              Branch Delivery Readiness Matrix ({readinessQuery.data?.branches.length ?? 0} Branches)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[0.8125rem]">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                    <th className="py-2 pr-3">Branch</th>
                    <th className="py-2 pr-3">Enabled</th>
                    <th className="py-2 pr-3">Zones</th>
                    <th className="py-2 pr-3">Hours / Fees</th>
                    <th className="py-2 pr-3">Eligible Drivers</th>
                    <th className="py-2 pr-3">OwnTracks Paired</th>
                    <th className="py-2 pr-3">Handoff Check</th>
                    <th className="py-2">Ready</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {(readinessQuery.data?.branches ?? []).map((row) => (
                    <tr key={row.branchId}>
                      <td className="py-2 pr-3 font-semibold">{row.branchName}</td>
                      <td className="py-2 pr-3">{row.deliveryEnabled ? 'ON' : 'OFF'}</td>
                      <td className="py-2 pr-3">{row.zonesCount}</td>
                      <td className="py-2 pr-3">{row.hoursConfigured && row.feesConfigured ? 'Yes' : 'No'}</td>
                      <td className="py-2 pr-3 tabular-nums">{row.eligibleDriversCount}</td>
                      <td className="py-2 pr-3 tabular-nums">{row.pairedDevicesCount}</td>
                      <td className="py-2 pr-3">{row.handoffCheckCompleted ? 'Verified' : 'Pending'}</td>
                      <td className="py-2 font-bold" style={{ color: row.readyForActivation ? 'var(--accent-primary)' : 'var(--text-secondary)' }}>
                        {row.readyForActivation ? 'Ready' : 'Incomplete'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* TAB 3: DRIVERS, OWNTRACKS DEVICES, VEHICLES, PRIVATE DOCS & EXPENSES */}
      {tab === 'fleet' ? (
        <div className="space-y-6">
          {/* OwnTracks Device Pairing */}
          <section className="surface-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Smartphone className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <h2 className="font-display text-[1.125rem] font-bold">
                OwnTracks HTTP Mode Pairing
              </h2>
            </div>

            {canFleetManage ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <select
                  value={pairDriverId}
                  onChange={(e) => setPairDriverId(e.target.value)}
                  className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <option value="">Select Driver…</option>
                  {(fleetDriversQuery.data ?? []).map((d) => (
                    <option key={d.membershipId} value={d.membershipId}>
                      {d.displayName} ({d.pairedDeviceCount} paired)
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={pairDeviceLabel}
                  onChange={(e) => setPairDeviceLabel(e.target.value)}
                  placeholder="Phone label (e.g. Samsung A15)"
                  className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                />
                <select
                  value={pairPlatform}
                  onChange={(e) => setPairPlatform(e.target.value as 'android' | 'ios' | 'other')}
                  className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <option value="android">Android</option>
                  <option value="ios">iOS</option>
                  <option value="other">Other</option>
                </select>
                <Button
                  disabled={!pairDriverId}
                  loading={pairDeviceMutation.isPending}
                  onClick={() => pairDeviceMutation.mutate()}
                >
                  Pair OwnTracks Device
                </Button>
              </div>
            ) : null}

            <div className="space-y-2">
              {(devicesQuery.data?.devices ?? []).map((dev) => (
                <div
                  key={dev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div>
                    <strong>{dev.driverName}</strong> · {dev.deviceLabel} ({dev.platform}) · Code{' '}
                    <code>{dev.deviceCode}</code>
                    {dev.lastBatteryPct !== null ? ` · Battery ${dev.lastBatteryPct}%` : ''}
                  </div>
                  {dev.isActive && canFleetManage ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => revokeDeviceMutation.mutate(dev.id)}
                    >
                      Revoke
                    </Button>
                  ) : (
                    <span className="text-[0.75rem]" style={{ color: 'var(--signal-danger)' }}>
                      Revoked
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Vehicles & Private Documents */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="surface-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Wrench className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                <h2 className="font-display text-[1.125rem] font-bold">Fleet Vehicles</h2>
              </div>
              {canFleetManage && fleetDriversBranchId ? (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={vehPlate}
                    onChange={(e) => setVehPlate(e.target.value)}
                    placeholder="Plate e.g. PP-1234"
                    className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  />
                  <input
                    type="text"
                    value={vehModel}
                    onChange={(e) => setVehModel(e.target.value)}
                    placeholder="Model e.g. Honda Wave"
                    className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  />
                  <select
                    value={vehType}
                    onChange={(e) => setVehType(e.target.value as VehicleType)}
                    className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    {VEHICLE_TYPES.map((vt) => (
                      <option key={vt} value={vt}>
                        {vt}
                      </option>
                    ))}
                  </select>
                  <select
                    value={vehDriverId}
                    onChange={(e) => setVehDriverId(e.target.value)}
                    className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    <option value="">Unassigned</option>
                    {(fleetDriversQuery.data ?? []).map((d) => (
                      <option key={d.membershipId} value={d.membershipId}>
                        {d.displayName}
                      </option>
                    ))}
                  </select>
                  <Button
                    className="col-span-2"
                    disabled={!vehPlate.trim() || !vehModel.trim()}
                    onClick={() => createVehicleMutation.mutate()}
                  >
                    Add Vehicle
                  </Button>
                </div>
              ) : null}
              <div className="space-y-2">
                {(vehiclesQuery.data?.vehicles ?? []).map((v) => (
                  <div
                    key={v.id}
                    className="rounded-xl border p-2.5 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    <strong>{v.plateNumber}</strong> · {v.makeModel} ({v.vehicleType}) · Driver:{' '}
                    {v.assignedDriverName ?? 'Unassigned'}
                  </div>
                ))}
              </div>
            </section>

            <section className="surface-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <FileCheck2 className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                <h2 className="font-display text-[1.125rem] font-bold">
                  Private Driver Documents &amp; Expiry Alerts
                </h2>
              </div>
              {canFleetManage && fleetDriversBranchId ? (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={docDriverId}
                    onChange={(e) => setDocDriverId(e.target.value)}
                    className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    <option value="">Select Driver…</option>
                    {(fleetDriversQuery.data ?? []).map((d) => (
                      <option key={d.membershipId} value={d.membershipId}>
                        {d.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as DriverDocumentType)}
                    className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    {DRIVER_DOCUMENT_TYPES.map((dt) => (
                      <option key={dt} value={dt}>
                        {dt.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={docMasked}
                    onChange={(e) => setDocMasked(e.target.value)}
                    placeholder="Masked ID (DL-****-9911)"
                    className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  />
                  <input
                    type="date"
                    value={docExpiry}
                    onChange={(e) => setDocExpiry(e.target.value)}
                    className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  />
                  <Button
                    className="col-span-2"
                    disabled={!docDriverId || !docMasked.trim()}
                    onClick={() => createDocMutation.mutate()}
                  >
                    Store Verified Private Document
                  </Button>
                </div>
              ) : null}
              <div className="space-y-2">
                {(docsQuery.data?.documents ?? []).map((doc) => (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2.5 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    <div>
                      <strong>{doc.driverName}</strong> · {doc.documentType.replace(/_/g, ' ')} (
                      {doc.documentNumberMasked})
                    </div>
                    <div className="flex items-center gap-2">
                      {doc.isExpired ? (
                        <span className="text-[0.75rem] font-bold" style={{ color: 'var(--signal-danger)' }}>
                          Expired
                        </span>
                      ) : doc.isExpiringSoon ? (
                        <span className="text-[0.75rem] font-bold" style={{ color: 'var(--signal-preparing)' }}>
                          Expiring Soon
                        </span>
                      ) : (
                        <span className="text-[0.75rem] font-semibold" style={{ color: 'var(--accent-primary)' }}>
                          Valid
                        </span>
                      )}
                      {doc.privateMediaId ? (
                        <a
                          href={api.staffDelivery.privateMediaUrl(doc.privateMediaId)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[0.75rem] font-semibold underline"
                        >
                          View Media
                        </a>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Reimbursement Requests */}
          <section className="surface-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Wallet className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <h2 className="font-display text-[1.125rem] font-bold">
                Driver Reimbursement Requests (Settled Externally)
              </h2>
            </div>
            <div className="space-y-2">
              {(expensesQuery.data?.expenses ?? []).map((exp) => (
                <div
                  key={exp.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div>
                    <strong>{exp.driverName}</strong> · {exp.category} ·{' '}
                    {exp.currency === 'USD' ? formatUsdCents(exp.amountCents) : `${exp.amountCents} KHR`} ·{' '}
                    {exp.description}
                    <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {exp.expenseDate} · {exp.branchName} · Status: {exp.status}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {exp.receiptPrivateMediaId ? (
                      <a
                        href={api.staffDelivery.privateMediaUrl(exp.receiptPrivateMediaId)}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border px-2.5 py-1.5 text-[0.75rem] font-semibold"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Receipt
                      </a>
                    ) : null}
                    {exp.status === 'pending' && canApproveExpenses ? (
                      <>
                        <Button
                          size="sm"
                          onClick={() =>
                            reviewExpenseMutation.mutate({ expenseId: exp.id, decision: 'approved' })
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() =>
                            reviewExpenseMutation.mutate({ expenseId: exp.id, decision: 'rejected' })
                          }
                        >
                          Reject
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : null}

      {/* One-time OwnTracks Pairing Credential Modal */}
      <ModalDialog
        open={Boolean(pairedSecretDialog)}
        onOpenChange={(open) => {
          if (!open) setPairedSecretDialog(null);
        }}
        title="OwnTracks HTTP Pairing Credential (Shown Once)"
        description="Configure OwnTracks on the driver's phone in HTTP mode using these credentials. Enable tracking on active deliveries and pause tracking off-duty."
      >
        {pairedSecretDialog ? (
          <div className="space-y-3 text-[0.8125rem]">
            <div className="rounded-xl border p-3 space-y-1.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}>
              <div>
                <strong>Mode:</strong> HTTP (Private)
              </div>
              <div>
                <strong>Endpoint URL:</strong>{' '}
                <code>{`${window.location.origin}${pairedSecretDialog.endpointPath}`}</code>
              </div>
              <div>
                <strong>Username / Device ID:</strong> <code>{pairedSecretDialog.deviceCode}</code>
              </div>
              <div>
                <strong>Password (One-time Secret):</strong>{' '}
                <code className="font-bold">{pairedSecretDialog.secret}</code>
              </div>
            </div>
            <p style={{ color: 'var(--text-secondary)' }}>
              Privacy notice: Turn OwnTracks reporting OFF when ending your shift. Customer delivery PIN verification still works if GPS is unavailable.
            </p>
            <div className="flex justify-end">
              <Button onClick={() => setPairedSecretDialog(null)}>I Saved These Credentials</Button>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
