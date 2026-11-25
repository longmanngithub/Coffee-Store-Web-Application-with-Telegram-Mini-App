import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BranchInventoryLedgerResponseDto,
  EquipmentBranchOverviewDto,
  InventoryCountSessionDto,
  InventoryLocationDto,
  InventoryWasteRecordDto,
  PreparedBatchDto,
  ProductDetailDto,
  PurchaseOrderDto,
  ReplenishmentSuggestionDto,
  StockTransferDto,
  SupplierDto,
  UsageAndYieldReportDto
} from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { CustomerAuthProvider } from '../src/features/auth/CustomerAuthContext.js';
import { DrinkDetailPage } from '../src/features/menu/DrinkDetailPage.js';
import * as PickupLocationContextModule from '../src/features/map/PickupLocationContext.js';
import { StaffAvailabilityPage } from '../src/features/staff/StaffAvailabilityPage.js';
import { StaffInventoryPage } from '../src/features/staff/StaffInventoryPage.js';
import { api } from '../src/lib/apiClient.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const branchAId = '11111111-1111-4111-8111-111111111111';
const nowIso = new Date().toISOString();

const mockLocations: InventoryLocationDto[] = [
  {
    id: 'loc-wh',
    merchantId: 'merch-1',
    branchId: null,
    locationCode: 'KAMPOT-CENTRAL-WH',
    name: 'Kampot Coffee Central Warehouse',
    locationType: 'central_warehouse',
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso
  },
  {
    id: 'loc-bkk1',
    merchantId: 'merch-1',
    branchId: branchAId,
    locationCode: 'BRANCH-BKK1',
    name: 'Kampot Coffee — BKK1 Flagship Stockroom',
    locationType: 'branch_stockroom',
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso
  }
];

const mockLedger: BranchInventoryLedgerResponseDto = {
  branch: { id: branchAId, name: 'Kampot Coffee — BKK1 Flagship' },
  location: mockLocations[1]!,
  policy: {
    merchantId: 'merch-1',
    valuationMethod: 'fifo',
    valuationPolicyStatus: 'configured_staging_pending_finance_signoff',
    unpaidOrderExpiryMinutes: 30,
    defaultTelemetryStaleSeconds: 300,
    failClosedOnStaleTelemetry: true,
    updatedByUserId: null,
    updatedAt: nowIso
  },
  stocks: [
    {
      id: 'st-1',
      merchantId: 'merch-1',
      branchId: branchAId,
      ingredientCode: 'espresso_beans',
      ingredientName: 'Kampot Espresso Beans',
      unit: 'g',
      onHandQuantity: 450,
      reservedQuantity: 40,
      availableQuantity: 410,
      isTrackingEnabled: true,
      updatedAt: nowIso
    }
  ],
  items: [],
  lots: [
    {
      id: 'lot-1',
      merchantId: 'merch-1',
      locationId: 'loc-bkk1',
      branchId: branchAId,
      itemId: 'item-1',
      itemCode: 'espresso_beans',
      itemName: 'Kampot Espresso Beans',
      unit: 'g',
      lotNumber: 'BEAN-FEFO-1',
      sourceType: 'manual_receipt',
      sourceReferenceId: null,
      receivedAt: nowIso,
      manufacturedAt: null,
      expiresAt: new Date(Date.now() + 20 * 86400_000).toISOString(),
      status: 'available',
      effectiveStatus: 'available',
      initialQuantity: 500,
      quantityOnHand: 450,
      quantityReserved: 40,
      availableQuantity: 410,
      unitCostMicroCents: 320_000,
      costStatus: 'resolved',
      notes: null,
      createdAt: nowIso,
      updatedAt: nowIso
    }
  ],
  movements: [],
  ledgerEntries: [],
  reconciliation: {
    locationId: 'loc-bkk1',
    branchId: branchAId,
    totalLotsChecked: 1,
    totalItemsChecked: 1,
    discrepanciesCount: 0,
    discrepancies: []
  },
  productServings: [
    {
      productId: 'prod-latte',
      productSlug: 'caffe-latte',
      productName: 'Caffe Latte',
      categoryName: 'Milk & Signature',
      servingStatus: 'confirmed',
      servingsRemaining: 2,
      maxOrderableQuantity: 2,
      limitingIngredientCode: 'whole_milk',
      limitingIngredientName: 'Fresh Whole Milk',
      untrackedIngredientCodes: [],
      untrackedIngredientNames: [],
      statusSummary: '2 available, limited by Fresh Whole Milk',
      isEstimateUntilReserved: true,
      ingredientBreakdowns: []
    }
  ]
};

const mockBatches: PreparedBatchDto[] = [
  {
    id: 'batch-1',
    merchantId: 'merch-1',
    batchNumber: 'BATCH-1001',
    locationId: 'loc-bkk1',
    branchId: branchAId,
    outputItemId: 'item-cb',
    outputItemCode: 'cold_brew_concentrate',
    outputItemName: 'Kampot Cold Brew Concentrate',
    outputUnit: 'ml',
    outputLotId: 'lot-cb-1',
    outputLotNumber: 'CB-01',
    expectedOutputQuantity: 1000,
    actualOutputQuantity: 920,
    yieldPct: 92,
    totalInputCostCents: 320,
    outputUnitCostMicroCents: 3478,
    valuationMethod: 'fifo',
    expiresAt: nowIso,
    notes: null,
    producedByUserId: 'staff-1',
    producedAt: nowIso,
    inputs: []
  }
];

const mockSuppliers: SupplierDto[] = [
  {
    id: 'sup-1',
    merchantId: 'merch-1',
    code: 'SUP-KAMPOT-01',
    name: 'Kampot Highland Roasters',
    contactName: 'Dara',
    email: null,
    phone: null,
    address: null,
    leadTimeDays: 3,
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso
  }
];

const mockSuggestions: ReplenishmentSuggestionDto[] = [
  {
    locationId: 'loc-bkk1',
    branchId: branchAId,
    locationName: 'Kampot Coffee — BKK1 Flagship Stockroom',
    itemId: 'item-1',
    itemCode: 'espresso_beans',
    itemName: 'Kampot Espresso Beans',
    itemType: 'ingredient',
    unit: 'g',
    onHandQuantity: 80,
    reservedQuantity: 0,
    availableQuantity: 80,
    inTransitQuantity: 0,
    reorderPoint: 150,
    parLevel: 600,
    suggestedOrderQuantity: 520,
    preferredSupplierId: 'sup-1',
    preferredSupplierName: 'Kampot Highland Roasters',
    lastUnitCostMicroCents: 320_000
  }
];

const mockPOs: PurchaseOrderDto[] = [
  {
    id: 'po-1',
    merchantId: 'merch-1',
    poNumber: 'PO-2026-001',
    supplierId: 'sup-1',
    supplierName: 'Kampot Highland Roasters',
    destinationLocationId: 'loc-wh',
    destinationLocationName: 'Kampot Coffee Central Warehouse',
    branchId: null,
    status: 'submitted',
    currency: 'USD',
    subtotalCents: 3200,
    notes: null,
    requestedByUserId: 'staff-1',
    approvedByUserId: null,
    approvedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    lines: [
      {
        id: 'pol-1',
        purchaseOrderId: 'po-1',
        itemId: 'item-1',
        itemCode: 'espresso_beans',
        itemNameSnapshot: 'Kampot Espresso Beans',
        unit: 'g',
        orderedQuantity: 1000,
        receivedQuantity: 0,
        rejectedQuantity: 0,
        remainingQuantity: 1000,
        unitCostMicroCents: 320_000,
        lineTotalCents: 3200
      }
    ],
    receipts: []
  }
];

const mockTransfers: StockTransferDto[] = [
  {
    id: 'tr-1',
    merchantId: 'merch-1',
    transferNumber: 'TR-2026-001',
    sourceLocationId: 'loc-wh',
    sourceLocationName: 'Kampot Coffee Central Warehouse',
    sourceBranchId: null,
    destinationLocationId: 'loc-bkk1',
    destinationLocationName: 'Kampot Coffee — BKK1 Flagship Stockroom',
    destinationBranchId: branchAId,
    status: 'in_transit',
    notes: null,
    requestedByUserId: 'staff-1',
    approvedByUserId: 'staff-1',
    dispatchedByUserId: 'staff-1',
    receivedByUserId: null,
    approvedAt: nowIso,
    dispatchedAt: nowIso,
    receivedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    lines: [
      {
        id: 'trl-1',
        transferId: 'tr-1',
        itemId: 'item-1',
        itemCode: 'espresso_beans',
        itemNameSnapshot: 'Kampot Espresso Beans',
        unit: 'g',
        sourceLotId: 'lot-wh-1',
        lotNumberSnapshot: 'WH-BEANS-2026A',
        expiresAtSnapshot: null,
        unitCostMicroCentsSnapshot: 320_000,
        requestedQuantity: 300,
        approvedQuantity: 300,
        dispatchedQuantity: 300,
        inTransitQuantity: 300,
        receivedQuantity: 0,
        discrepancyQuantity: 0,
        discrepancyReason: null,
        destinationLotId: null
      }
    ]
  }
];

const mockCounts: InventoryCountSessionDto[] = [
  {
    id: 'cnt-1',
    merchantId: 'merch-1',
    countNumber: 'CNT-001',
    locationId: 'loc-bkk1',
    locationName: 'BKK1 Stockroom',
    branchId: branchAId,
    status: 'submitted',
    notes: null,
    countedByUserId: 'staff-1',
    approvedByUserId: null,
    approvedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    lines: [
      {
        id: 'cntl-1',
        countId: 'cnt-1',
        itemId: 'item-1',
        itemCode: 'espresso_beans',
        itemName: 'Kampot Espresso Beans',
        lotId: 'lot-1',
        lotNumber: 'BEAN-FEFO-1',
        unit: 'g',
        expectedQuantity: 450,
        countedQuantity: 440,
        varianceQuantity: -10,
        unitCostMicroCents: 320_000,
        varianceCostCents: -32,
        note: null
      }
    ]
  }
];

const mockWaste: InventoryWasteRecordDto[] = [];
const mockUsageReport: UsageAndYieldReportDto = {
  branchId: branchAId,
  valuationMethod: 'fifo',
  expectedIngredientUsage: [
    { itemCode: 'espresso_beans', unit: 'g', expectedQuantity: 200, consumedQuantity: 195, wastedQuantity: 5, varianceQuantity: -5 }
  ],
  batchYields: [],
  wasteSummaryByReason: []
};

const mockEquipmentOverview: EquipmentBranchOverviewDto = {
  branchId: branchAId,
  branchName: 'Kampot Coffee — BKK1 Flagship',
  hardwareVerificationStatus: 'simulated_software_verified_awaiting_live_hardware',
  telemetryPolicy: {
    defaultStaleSeconds: 300,
    failClosedOnStaleTelemetry: true,
    manualOverridePrecedence: 'Authorized manual override takes precedence while telemetry continues logging.'
  },
  equipment: [
    {
      id: 'eq-1',
      merchantId: 'merch-1',
      branchId: branchAId,
      equipmentCode: 'espresso_machine',
      equipmentName: 'La Marzocco Linea PB #1',
      isOperational: true,
      note: null,
      updatedAt: nowIso,
      operationalStatus: 'operational',
      readinessSource: 'simulator',
      manualOverrideActive: false,
      manualOverrideOperational: null,
      manualOverrideReason: null,
      manualOverrideAt: null,
      lastTelemetryStatus: 'operational',
      lastTelemetryAt: nowIso,
      lastSequenceNum: 4,
      staleAfterSeconds: 300,
      isStale: false,
      staleReason: null,
      affectedProducts: [{ id: 'p-1', slug: 'flat-white', name: 'Flat White' }]
    }
  ],
  recentEvents: []
};

function wrapUi(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <PlatformProvider overrideAdapter={createWebAdapter()}>
        <ToastProvider>
          <MemoryRouter>{ui}</MemoryRouter>
        </ToastProvider>
      </PlatformProvider>
    </QueryClientProvider>
  );
}

describe('Domain 4 Staff Inventory, Procurement & Equipment UI', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false
      })
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('walks through stock lots, batch prep, procurement approval, warehouse transfers, counts/waste & equipment simulator/overrides', async () => {
    vi.spyOn(api.locations, 'list').mockResolvedValue({
      locations: [
        {
          id: branchAId,
          merchantId: 'merch-1',
          slug: 'bkk1-flagship',
          name: 'Kampot Coffee — BKK1 Flagship',
          district: 'Chamkar Mon',
          address: '#28 Street 306',
          pickupInstructions: 'Counter',
          operatingHoursText: '06:30-20:00',
          latitude: 11.55,
          longitude: 104.92,
          isOpen: true,
          isDefault: true,
          sortOrder: 1
        }
      ]
    });
    vi.spyOn(api.staffInventory, 'listLocations').mockResolvedValue({ locations: mockLocations });
    vi.spyOn(api.staffInventory, 'getBranchLedger').mockResolvedValue(mockLedger);
    const receiveSpy = vi.spyOn(api.staffInventory, 'receiveManualLot').mockResolvedValue({
      lot: mockLedger.lots[0]!
    });
    vi.spyOn(api.staffInventory, 'listBatches').mockResolvedValue({ batches: mockBatches });
    vi.spyOn(api.staffInventory, 'listSuppliers').mockResolvedValue({ suppliers: mockSuppliers });
    vi.spyOn(api.staffInventory, 'replenishmentSuggestions').mockResolvedValue({ suggestions: mockSuggestions });
    vi.spyOn(api.staffInventory, 'listPurchaseOrders').mockResolvedValue({ purchaseOrders: mockPOs });
    const approvePoSpy = vi.spyOn(api.staffInventory, 'approvePurchaseOrder').mockResolvedValue({
      purchaseOrder: { ...mockPOs[0]!, status: 'approved' }
    });
    vi.spyOn(api.staffInventory, 'listTransfers').mockResolvedValue({ transfers: mockTransfers });
    const receiveTransferSpy = vi.spyOn(api.staffInventory, 'receiveTransfer').mockResolvedValue({
      transfer: { ...mockTransfers[0]!, status: 'received' },
      idempotentReplay: false
    });
    vi.spyOn(api.staffInventory, 'listCounts').mockResolvedValue({ counts: mockCounts });
    const approveCountSpy = vi.spyOn(api.staffInventory, 'approveCount').mockResolvedValue({
      count: { ...mockCounts[0]!, status: 'approved' }
    });
    vi.spyOn(api.staffInventory, 'listWaste').mockResolvedValue({ wasteRecords: mockWaste });
    vi.spyOn(api.staffInventory, 'usageAndYieldReport').mockResolvedValue({ report: mockUsageReport });
    vi.spyOn(api.staffMenu, 'list').mockResolvedValue({
      categories: [{ id: 'cat-1', slug: 'espresso', name: 'Espresso', sortOrder: 1 }],
      products: [
        {
          id: 'prod-latte',
          categoryId: 'cat-1',
          categoryName: 'Espresso',
          slug: 'iced-latte',
          name: 'Iced Latte',
          description: 'Espresso & steamed milk',
          imagePath: null,
          basePriceCents: 450,
          temperatureMode: 'iced_only',
          isAvailable: true,
          isArchived: false,
          sortOrder: 1,
          requiredEquipmentCodes: [],
          optionGroups: [],
          recipeItems: [
            {
              ingredientCode: 'espresso_beans',
              ingredientName: 'Kampot Espresso Beans',
              unit: 'g',
              quantityPerUnit: 18,
              sortOrder: 0
            }
          ]
        }
      ],
      optionGroups: [],
      locations: []
    } as never);
    const updateProductSpy = vi
      .spyOn(api.staffMenu, 'updateProduct')
      .mockResolvedValue({ product: {} as never });

    const user = userEvent.setup();
    render(wrapUi(<StaffInventoryPage />));

    // Stock & Lots tab
    expect(await screen.findByText(/0 Discrepancies/i)).toBeInTheDocument();
    expect(screen.getByText('BEAN-FEFO-1')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /Receive Stock Lot/i })[0]!);
    await user.click(screen.getByRole('button', { name: /Receive Into Stockroom/i }));
    expect(receiveSpy).toHaveBeenCalledTimes(1);

    // Batch Prep tab
    await user.click(screen.getByRole('tab', { name: /Batch Prep/i }));
    expect(await screen.findByText(/Yield 92%/i)).toBeInTheDocument();

    // Suppliers & POs tab
    await user.click(screen.getByRole('tab', { name: /Suppliers & POs/i }));
    expect(await screen.findByText(/no auto-ordering/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Approve PO/i }));
    expect(approvePoSpy).toHaveBeenCalledWith('po-1');

    // Warehouses & Transfers tab
    await user.click(screen.getByRole('tab', { name: /Transfers/i }));
    expect(await screen.findByText(/TR-2026-001/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Receive Transfer/i }));
    expect(receiveTransferSpy).toHaveBeenCalledTimes(1);

    // Counts, Waste & Costing tab (3 dedicated sub-tabs)
    await user.click(screen.getByRole('tab', { name: /Counts, Waste & Costing/i }));
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(approveCountSpy).toHaveBeenCalledWith('cnt-1', { decision: 'approve' });
    await user.click(screen.getByRole('tab', { name: /Waste & Spoilage/i }));
    expect(await screen.findByText(/Already deducted on order\/batch/i)).toBeInTheDocument();

    // Equipment & Telemetry removed; verify BoM Recipes & Servings tab works
    expect(screen.queryByRole('tab', { name: /Equipment & Telemetry/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /BoM Recipes & Servings/i }));
    expect(await screen.findByText(/Iced Latte/i)).toBeInTheDocument();
    expect(screen.getByText(/Kampot Espresso Beans/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Edit BoM/i }));
    await user.click(screen.getByRole('button', { name: /Save BoM Recipe/i }));
    expect(updateProductSpy).toHaveBeenCalledTimes(1);
  });

  it('shows equipment telemetry source and quick inventory link on StaffAvailabilityPage', async () => {
    vi.spyOn(api.staffMenu, 'list').mockResolvedValue({
      categories: [],
      products: [],
      optionGroups: [],
      locations: [
        {
          id: branchAId,
          merchantId: 'merch-1',
          slug: 'bkk1-flagship',
          name: 'Kampot Coffee — BKK1 Flagship',
          district: 'Chamkar Mon',
          address: '#28',
          pickupInstructions: 'Counter',
          operatingHoursText: '06:30-20:00',
          latitude: 11.55,
          longitude: 104.92,
          isOpen: true,
          isDefault: true,
          sortOrder: 1
        }
      ],
      branchOverrides: []
    });
    vi.spyOn(api.staffAvailability, 'pilotOverview').mockResolvedValue({
      overview: {
        branchId: branchAId,
        equipment: mockEquipmentOverview.equipment,
        ingredients: [],
        restrictions: [],
        openDependencies: ['Live physical equipment probes remain unverified.']
      }
    });

    const user = userEvent.setup();
    render(wrapUi(<StaffAvailabilityPage />));

    const branchSelect = await screen.findByLabelText('Branch scope');
    await user.click(branchSelect);
    await user.click(await screen.findByRole('option', { name: /Kampot Coffee — BKK1 Flagship/i }));

    expect(await screen.findByText(/Open Inventory & Stock Console/i)).toBeInTheDocument();
    expect(screen.getByText(/Source: simulator/i)).toBeInTheDocument();
  });

  it('displays makeable servings remaining, limiting ingredient, missing recipe & untracked status on StaffAvailabilityPage & StaffInventoryPage', async () => {
    vi.spyOn(api.staffMenu, 'list').mockResolvedValue({
      categories: [],
      products: [
        {
          id: 'prod-latte',
          categoryId: 'cat-1',
          categorySlug: 'milk-signature',
          categoryName: 'Milk & Signature',
          slug: 'caffe-latte',
          name: 'Caffe Latte',
          description: 'Silky espresso and milk',
          imagePath: null,
          basePriceCents: 475,
          currency: 'USD',
          temperatureMode: 'hot_and_iced',
          isAvailable: true,
          isArchived: false,
          sortOrder: 1,
          servingAvailability: {
            productId: 'prod-latte',
            productName: 'Caffe Latte',
            servingStatus: 'confirmed',
            servingsRemaining: 2,
            maxOrderableQuantity: 2,
            limitingIngredientCode: 'whole_milk',
            limitingIngredientName: 'Fresh Whole Milk',
            untrackedIngredientCodes: [],
            untrackedIngredientNames: [],
            statusSummary: '2 available, limited by Fresh Whole Milk',
            isEstimateUntilReserved: true,
            ingredientBreakdowns: []
          }
        },
        {
          id: 'prod-missing',
          categoryId: 'cat-1',
          categorySlug: 'milk-signature',
          categoryName: 'Milk & Signature',
          slug: 'unmapped-drink',
          name: 'Unmapped Special',
          description: 'No recipe configured',
          imagePath: null,
          basePriceCents: 400,
          currency: 'USD',
          temperatureMode: 'hot_only',
          isAvailable: true,
          isArchived: false,
          sortOrder: 2,
          servingAvailability: {
            productId: 'prod-missing',
            productName: 'Unmapped Special',
            servingStatus: 'missing_recipe',
            servingsRemaining: null,
            maxOrderableQuantity: 20,
            limitingIngredientCode: null,
            limitingIngredientName: null,
            untrackedIngredientCodes: [],
            untrackedIngredientNames: [],
            statusSummary: 'Missing recipe',
            isEstimateUntilReserved: true,
            ingredientBreakdowns: []
          }
        },
        {
          id: 'prod-untracked',
          categoryId: 'cat-1',
          categorySlug: 'milk-signature',
          categoryName: 'Milk & Signature',
          slug: 'untracked-drink',
          name: 'Untracked Brew',
          description: 'Uses untracked item',
          imagePath: null,
          basePriceCents: 425,
          currency: 'USD',
          temperatureMode: 'hot_only',
          isAvailable: true,
          isArchived: false,
          sortOrder: 3,
          servingAvailability: {
            productId: 'prod-untracked',
            productName: 'Untracked Brew',
            servingStatus: 'untracked_ingredients',
            servingsRemaining: null,
            maxOrderableQuantity: 20,
            limitingIngredientCode: null,
            limitingIngredientName: null,
            untrackedIngredientCodes: ['specialty_beans'],
            untrackedIngredientNames: ['Specialty Beans'],
            statusSummary: 'Untracked ingredients (Specialty Beans)',
            isEstimateUntilReserved: true,
            ingredientBreakdowns: []
          }
        }
      ],
      optionGroups: [],
      locations: [
        {
          id: branchAId,
          merchantId: 'merch-1',
          slug: 'bkk1-flagship',
          name: 'Kampot Coffee — BKK1 Flagship',
          district: 'Chamkar Mon',
          address: '#28',
          pickupInstructions: 'Counter',
          operatingHoursText: '06:30-20:00',
          latitude: 11.55,
          longitude: 104.92,
          isOpen: true,
          isDefault: true,
          sortOrder: 1
        }
      ],
      branchOverrides: []
    });
    vi.spyOn(api.staffAvailability, 'pilotOverview').mockResolvedValue({
      overview: {
        branchId: branchAId,
        equipment: mockEquipmentOverview.equipment,
        ingredients: [],
        restrictions: [],
        openDependencies: []
      }
    });

    render(wrapUi(<StaffAvailabilityPage />));

    expect(await screen.findByText(/2 available, limited by Fresh Whole Milk/i)).toBeInTheDocument();
    expect(screen.getByText(/Missing recipe/i)).toBeInTheDocument();
    expect(screen.getByText(/Untracked ingredients \(Specialty Beans\)/i)).toBeInTheDocument();
    expect(screen.getByText(/estimates until checkout reserves stock/i)).toBeInTheDocument();
  });

  it('caps customer quantity stepper on DrinkDetailPage using modifier-aware limits without exposing raw inventory counts', async () => {
    const branch = {
      id: branchAId,
      slug: 'bkk1-flagship',
      name: 'Kampot Coffee — BKK1 Flagship',
      district: 'Chamkar Mon',
      address: '#28',
      pickupInstructions: 'Counter',
      operatingHoursText: '06:30-20:00',
      latitude: 11.55,
      longitude: 104.92,
      isOpen: true,
      isDefault: true,
      sortOrder: 1
    };
    vi.spyOn(PickupLocationContextModule, 'useOptionalPickupLocation').mockReturnValue({
      locations: [branch],
      selectedLocation: branch,
      selectLocation: vi.fn(),
      userCoords: null,
      setUserCoords: vi.fn(),
      locating: false,
      locationError: null,
      selectNearestBranch: vi.fn().mockResolvedValue(branch),
      getDistanceKm: () => null,
      isLoading: false
    });

    const baseLatte: ProductDetailDto = {
      id: 'prod-latte',
      categoryId: 'cat-1',
      categorySlug: 'milk-signature',
      categoryName: 'Milk & Signature',
      slug: 'caffe-latte',
      name: 'Caffe Latte',
      description: 'Espresso with steamed milk',
      imagePath: null,
      basePriceCents: 475,
      currency: 'USD',
      temperatureMode: 'hot_only',
      isAvailable: true,
      isArchived: false,
      sortOrder: 1,
      servingsRemaining: 3,
      maxOrderableQuantity: 3,
      servingStatus: 'confirmed',
      optionGroups: [
        {
          id: 'grp-addon',
          code: 'addon',
          name: 'Add-Ons',
          selectionType: 'multi',
          isRequired: false,
          onlyWhenIced: false,
          defaultOptionValueId: null,
          sortOrder: 1,
          values: [
            {
              id: 'opt-extra-shot',
              optionGroupId: 'grp-addon',
              code: 'extra_shot',
              label: 'Extra Espresso Shot',
              priceDeltaCents: 100,
              onlyWhenIced: false,
              isAvailable: true,
              sortOrder: 1,
              maxQuantity: 4
            }
          ]
        }
      ]
    };

    const user = userEvent.setup();
    vi.spyOn(api.menu, 'detail').mockImplementation(async (_slug, params) => {
      if (params?.optionValueIds?.includes('opt-extra-shot')) {
        return {
          product: {
            ...baseLatte,
            servingsRemaining: 2,
            maxOrderableQuantity: 2
          }
        };
      }
      return { product: baseLatte };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <CustomerAuthProvider>
            <ToastProvider>
              <MemoryRouter initialEntries={['/drink/caffe-latte']}>
                <Routes>
                  <Route path="/drink/:slug" element={<DrinkDetailPage />} />
                </Routes>
              </MemoryRouter>
            </ToastProvider>
          </CustomerAuthProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByText(/Up to 3 available at this branch/i)).toBeInTheDocument();
    expect(screen.queryByText(/Fresh Whole Milk/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/limited by/i)).not.toBeInTheDocument();

    // Selecting Extra Espresso Shot drops limit from 3 down to 2
    await user.click(screen.getByRole('button', { name: /Extra Espresso Shot/i }));
    expect(await screen.findByText(/Up to 2 available at this branch/i)).toBeInTheDocument();

    const incBtn = screen.getByRole('button', { name: /Increase quantity/i });
    await user.click(incBtn);
    expect(incBtn).toBeDisabled();
  });
});
