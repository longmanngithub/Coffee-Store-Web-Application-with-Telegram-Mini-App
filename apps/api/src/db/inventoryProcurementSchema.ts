import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';
import type {
  EquipmentOperationalStatus,
  EquipmentReadinessSource,
  InventoryCostStatus,
  InventoryCountStatus,
  InventoryItemType,
  InventoryLocationType,
  InventoryLotStatus,
  InventoryMovementType,
  InventoryValuationMethod,
  InventoryWasteReason,
  PurchaseOrderStatus,
  PurchaseReceiptQualityStatus,
  RecipeUnit,
  StockTransferStatus
} from '@coffee/shared';
import { KAMPOT_MERCHANT_ID, merchants } from './merchantsSchema.js';
import { orderItems, orders, pickupLocations, products } from './schema.js';

export const merchantInventoryPolicies = pgTable(
  'merchant_inventory_policies',
  {
    merchantId: uuid('merchant_id')
      .primaryKey()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    valuationMethod: text('valuation_method')
      .$type<InventoryValuationMethod>()
      .notNull()
      .default('fifo'),
    valuationPolicyStatus: text('valuation_policy_status')
      .notNull()
      .default('configured_staging_pending_finance_signoff'),
    unpaidOrderExpiryMinutes: integer('unpaid_order_expiry_minutes').default(30),
    defaultTelemetryStaleSeconds: integer('default_telemetry_stale_seconds').notNull().default(300),
    failClosedOnStaleTelemetry: boolean('fail_closed_on_stale_telemetry').notNull().default(true),
    updatedByUserId: text('updated_by_user_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    check('merchant_inventory_policies_val_check', sql`${t.valuationMethod} IN ('fifo', 'weighted_average')`),
    check(
      'merchant_inventory_policies_exp_check',
      sql`${t.unpaidOrderExpiryMinutes} IS NULL OR ${t.unpaidOrderExpiryMinutes} >= 1`
    )
  ]
).enableRLS();

export const inventoryItems = pgTable(
  'inventory_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    name: text('name').notNull(),
    nameKh: text('name_kh'),
    itemType: text('item_type').$type<InventoryItemType>().notNull().default('ingredient'),
    baseUnit: text('base_unit').$type<RecipeUnit>().notNull().default('g'),
    reorderPoint: doublePrecision('reorder_point').notNull().default(0),
    parLevel: doublePrecision('par_level').notNull().default(0),
    defaultUnitCostMicroCents: integer('default_unit_cost_micro_cents').notNull().default(0),
    weightedAvgCostMicroCents: integer('weighted_avg_cost_micro_cents').notNull().default(0),
    costStatus: text('cost_status')
      .$type<InventoryCostStatus>()
      .notNull()
      .default('unresolved_opening_cost'),
    imagePath: text('image_path'),
    notes: text('notes').notNull().default(''),
    allergenTagsJson: jsonb('allergen_tags_json').$type<string[]>().notNull().default([]),
    isLotTracked: boolean('is_lot_tracked').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_items_merchant_code_uq').on(t.merchantId, t.itemCode),
    index('inventory_items_merchant_type_idx').on(t.merchantId, t.itemType),
    check('inventory_items_type_check', sql`${t.itemType} IN ('ingredient', 'packaging', 'prepared_item')`)
  ]
).enableRLS();

export const inventoryLocations = pgTable(
  'inventory_locations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'cascade' }),
    locationCode: text('location_code').notNull(),
    name: text('name').notNull(),
    locationType: text('location_type').$type<InventoryLocationType>().notNull().default('branch_stockroom'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_locations_merchant_code_uq').on(t.merchantId, t.locationCode),
    uniqueIndex('inventory_locations_branch_uq').on(t.branchId),
    check(
      'inventory_locations_type_check',
      sql`${t.locationType} IN ('branch_stockroom', 'central_warehouse')`
    )
  ]
).enableRLS();

export const inventoryLots = pgTable(
  'inventory_lots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    lotNumber: text('lot_number').notNull(),
    sourceType: text('source_type').notNull().default('manual_receipt'),
    sourceReferenceId: text('source_reference_id'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    manufacturedAt: timestamp('manufactured_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    status: text('status').$type<InventoryLotStatus>().notNull().default('available'),
    initialQuantity: doublePrecision('initial_quantity').notNull().default(0),
    quantityOnHand: doublePrecision('quantity_on_hand').notNull().default(0),
    quantityReserved: doublePrecision('quantity_reserved').notNull().default(0),
    unitCostMicroCents: integer('unit_cost_micro_cents').notNull().default(0),
    costStatus: text('cost_status')
      .$type<InventoryCostStatus>()
      .notNull()
      .default('unresolved_opening_cost'),
    notes: text('notes'),
    createdByUserId: text('created_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_lots_loc_item_lot_uq').on(t.locationId, t.itemId, t.lotNumber),
    index('inventory_lots_fefo_idx').on(
      t.merchantId,
      t.locationId,
      t.itemCode,
      t.status,
      t.expiresAt,
      t.receivedAt
    ),
    check('inventory_lots_status_check', sql`${t.status} IN ('available', 'quarantined', 'expired', 'depleted')`),
    check('inventory_lots_on_hand_non_neg', sql`${t.quantityOnHand} >= 0`),
    check('inventory_lots_reserved_non_neg', sql`${t.quantityReserved} >= 0`)
  ]
).enableRLS();

export const orderInventoryRequirements = pgTable(
  'order_inventory_requirements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    orderItemId: uuid('order_item_id').references(() => orderItems.id, { onDelete: 'set null' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    recipeItemId: uuid('recipe_item_id'),
    optionValueId: uuid('option_value_id'),
    itemId: uuid('item_id').references(() => inventoryItems.id, { onDelete: 'set null' }),
    itemCode: text('item_code').notNull(),
    itemNameSnapshot: text('item_name_snapshot').notNull(),
    sourceKind: text('source_kind').$type<'ingredient' | 'packaging'>().notNull(),
    unit: text('unit').$type<RecipeUnit>().notNull().default('g'),
    requiredQuantity: doublePrecision('required_quantity').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('order_inv_req_order_kind_code_uq').on(t.orderId, t.sourceKind, t.itemCode),
    index('order_inv_req_order_idx').on(t.orderId)
  ]
).enableRLS();

export const orderInventoryAllocations = pgTable(
  'order_inventory_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    requirementId: uuid('requirement_id').references(() => orderInventoryRequirements.id, {
      onDelete: 'set null'
    }),
    itemCode: text('item_code').notNull(),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    sourceKind: text('source_kind').$type<'ingredient' | 'packaging'>().notNull(),
    reservedQuantity: doublePrecision('reserved_quantity').notNull().default(0),
    consumedQuantity: doublePrecision('consumed_quantity').notNull().default(0),
    wastedQuantity: doublePrecision('wasted_quantity').notNull().default(0),
    unitCostMicroCentsSnapshot: integer('unit_cost_micro_cents_snapshot').notNull().default(0),
    valuationMethodSnapshot: text('valuation_method_snapshot')
      .$type<InventoryValuationMethod>()
      .notNull()
      .default('fifo'),
    reconciledFromPrototype: boolean('reconciled_from_prototype').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('order_inv_alloc_order_idx').on(t.orderId, t.itemCode),
    index('order_inv_alloc_lot_idx').on(t.lotId)
  ]
).enableRLS();

export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    movementType: text('movement_type').$type<InventoryMovementType>().notNull(),
    quantityDelta: doublePrecision('quantity_delta').notNull().default(0),
    reservedDelta: doublePrecision('reserved_delta').notNull().default(0),
    resultingOnHand: doublePrecision('resulting_on_hand').notNull().default(0),
    resultingReserved: doublePrecision('resulting_reserved').notNull().default(0),
    unitCostMicroCents: integer('unit_cost_micro_cents').notNull().default(0),
    totalCostCents: integer('total_cost_cents').notNull().default(0),
    valuationMethod: text('valuation_method')
      .$type<InventoryValuationMethod>()
      .notNull()
      .default('fifo'),
    referenceType: text('reference_type').notNull(),
    referenceId: text('reference_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    reason: text('reason'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    actorUserId: text('actor_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_movements_merchant_idem_uq').on(t.merchantId, t.idempotencyKey),
    index('inventory_movements_loc_item_idx').on(t.locationId, t.itemCode, t.createdAt),
    index('inventory_movements_order_idx').on(t.orderId),
    index('inventory_movements_lot_idx').on(t.lotId)
  ]
).enableRLS();

export const inventorySuppliers = pgTable(
  'inventory_suppliers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    contactName: text('contact_name'),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    leadTimeDays: integer('lead_time_days').notNull().default(2),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('inventory_suppliers_merchant_code_uq').on(t.merchantId, t.code)]
).enableRLS();

export const inventorySupplierPriceHistory = pgTable(
  'inventory_supplier_price_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => inventorySuppliers.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    unit: text('unit').$type<RecipeUnit>().notNull().default('g'),
    unitCostMicroCents: integer('unit_cost_micro_cents').notNull().default(0),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    minOrderQty: doublePrecision('min_order_qty').notNull().default(1),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull().defaultNow(),
    recordedByUserId: text('recorded_by_user_id'),
    sourcePoId: uuid('source_po_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('inventory_supplier_prices_lookup_idx').on(t.merchantId, t.supplierId, t.itemId, t.effectiveFrom)
  ]
).enableRLS();

export const inventoryPurchaseOrders = pgTable(
  'inventory_purchase_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    poNumber: text('po_number').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => inventorySuppliers.id, { onDelete: 'restrict' }),
    destinationLocationId: uuid('destination_location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    status: text('status').$type<PurchaseOrderStatus>().notNull().default('draft'),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    notes: text('notes'),
    requestedByUserId: text('requested_by_user_id'),
    approvedByUserId: text('approved_by_user_id'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_po_merchant_number_uq').on(t.merchantId, t.poNumber),
    index('inventory_po_merchant_status_idx').on(t.merchantId, t.status, t.createdAt),
    check(
      'inventory_po_status_check',
      sql`${t.status} IN ('draft', 'submitted', 'approved', 'partially_received', 'received', 'canceled')`
    )
  ]
).enableRLS();

export const inventoryPurchaseOrderLines = pgTable(
  'inventory_purchase_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => inventoryPurchaseOrders.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'restrict' }),
    itemCode: text('item_code').notNull(),
    itemNameSnapshot: text('item_name_snapshot').notNull(),
    unit: text('unit').$type<RecipeUnit>().notNull().default('g'),
    orderedQuantity: doublePrecision('ordered_quantity').notNull(),
    receivedQuantity: doublePrecision('received_quantity').notNull().default(0),
    rejectedQuantity: doublePrecision('rejected_quantity').notNull().default(0),
    unitCostMicroCents: integer('unit_cost_micro_cents').notNull().default(0),
    lineTotalCents: integer('line_total_cents').notNull().default(0)
  },
  (t) => [index('inventory_po_lines_po_idx').on(t.purchaseOrderId)]
).enableRLS();

export const inventoryPurchaseReceipts = pgTable(
  'inventory_purchase_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => inventoryPurchaseOrders.id, { onDelete: 'cascade' }),
    receiptNumber: text('receipt_number').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    supplierInvoiceRef: text('supplier_invoice_ref'),
    notes: text('notes'),
    receivedByUserId: text('received_by_user_id'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_po_receipts_idem_uq').on(t.purchaseOrderId, t.idempotencyKey),
    index('inventory_po_receipts_po_idx').on(t.purchaseOrderId)
  ]
).enableRLS();

export const inventoryPurchaseReceiptLines = pgTable(
  'inventory_purchase_receipt_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => inventoryPurchaseReceipts.id, { onDelete: 'cascade' }),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => inventoryPurchaseOrderLines.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    receivedQuantity: doublePrecision('received_quantity').notNull(),
    rejectedQuantity: doublePrecision('rejected_quantity').notNull().default(0),
    qualityStatus: text('quality_status').$type<PurchaseReceiptQualityStatus>().notNull().default('accepted'),
    discrepancyReason: text('discrepancy_reason'),
    lotNumber: text('lot_number').notNull(),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    unitCostMicroCents: integer('unit_cost_micro_cents').notNull().default(0)
  },
  (t) => [index('inventory_po_receipt_lines_rcpt_idx').on(t.receiptId)]
).enableRLS();

export const inventoryTransfers = pgTable(
  'inventory_transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    transferNumber: text('transfer_number').notNull(),
    sourceLocationId: uuid('source_location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'restrict' }),
    sourceBranchId: uuid('source_branch_id').references(() => pickupLocations.id, {
      onDelete: 'set null'
    }),
    destinationLocationId: uuid('destination_location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'restrict' }),
    destinationBranchId: uuid('destination_branch_id').references(() => pickupLocations.id, {
      onDelete: 'set null'
    }),
    status: text('status').$type<StockTransferStatus>().notNull().default('requested'),
    notes: text('notes'),
    requestedByUserId: text('requested_by_user_id'),
    approvedByUserId: text('approved_by_user_id'),
    dispatchedByUserId: text('dispatched_by_user_id'),
    receivedByUserId: text('received_by_user_id'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_transfers_merchant_number_uq').on(t.merchantId, t.transferNumber),
    index('inventory_transfers_status_idx').on(t.merchantId, t.status, t.createdAt),
    check(
      'inventory_transfers_status_check',
      sql`${t.status} IN ('requested', 'approved', 'in_transit', 'partially_received', 'received', 'canceled')`
    )
  ]
).enableRLS();

export const inventoryTransferLines = pgTable(
  'inventory_transfer_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => inventoryTransfers.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'restrict' }),
    itemCode: text('item_code').notNull(),
    itemNameSnapshot: text('item_name_snapshot').notNull(),
    unit: text('unit').$type<RecipeUnit>().notNull().default('g'),
    sourceLotId: uuid('source_lot_id')
      .notNull()
      .references(() => inventoryLots.id, { onDelete: 'restrict' }),
    lotNumberSnapshot: text('lot_number_snapshot').notNull(),
    expiresAtSnapshot: timestamp('expires_at_snapshot', { withTimezone: true }),
    unitCostMicroCentsSnapshot: integer('unit_cost_micro_cents_snapshot').notNull().default(0),
    requestedQuantity: doublePrecision('requested_quantity').notNull(),
    approvedQuantity: doublePrecision('approved_quantity').notNull().default(0),
    dispatchedQuantity: doublePrecision('dispatched_quantity').notNull().default(0),
    inTransitQuantity: doublePrecision('in_transit_quantity').notNull().default(0),
    receivedQuantity: doublePrecision('received_quantity').notNull().default(0),
    discrepancyQuantity: doublePrecision('discrepancy_quantity').notNull().default(0),
    discrepancyReason: text('discrepancy_reason'),
    destinationLotId: uuid('destination_lot_id').references(() => inventoryLots.id, {
      onDelete: 'set null'
    })
  },
  (t) => [index('inventory_transfer_lines_tr_idx').on(t.transferId)]
).enableRLS();

export const inventoryBatches = pgTable(
  'inventory_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    batchNumber: text('batch_number').notNull(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    outputItemId: uuid('output_item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'restrict' }),
    outputItemCode: text('output_item_code').notNull(),
    outputItemName: text('output_item_name').notNull(),
    outputUnit: text('output_unit').$type<RecipeUnit>().notNull().default('ml'),
    outputLotId: uuid('output_lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    outputLotNumber: text('output_lot_number').notNull(),
    expectedOutputQuantity: doublePrecision('expected_output_quantity').notNull(),
    actualOutputQuantity: doublePrecision('actual_output_quantity').notNull(),
    yieldPct: doublePrecision('yield_pct').notNull().default(100),
    totalInputCostCents: integer('total_input_cost_cents').notNull().default(0),
    outputUnitCostMicroCents: integer('output_unit_cost_micro_cents').notNull().default(0),
    valuationMethod: text('valuation_method')
      .$type<InventoryValuationMethod>()
      .notNull()
      .default('fifo'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    notes: text('notes'),
    producedByUserId: text('produced_by_user_id'),
    producedAt: timestamp('produced_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_batches_merchant_number_uq').on(t.merchantId, t.batchNumber),
    index('inventory_batches_loc_idx').on(t.merchantId, t.locationId, t.producedAt)
  ]
).enableRLS();

export const inventoryBatchInputs = pgTable(
  'inventory_batch_inputs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => inventoryBatches.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'restrict' }),
    itemCode: text('item_code').notNull(),
    itemNameSnapshot: text('item_name_snapshot').notNull(),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => inventoryLots.id, { onDelete: 'restrict' }),
    lotNumberSnapshot: text('lot_number_snapshot').notNull(),
    unit: text('unit').$type<RecipeUnit>().notNull().default('g'),
    quantityUsed: doublePrecision('quantity_used').notNull(),
    unitCostMicroCentsSnapshot: integer('unit_cost_micro_cents_snapshot').notNull().default(0),
    totalCostCents: integer('total_cost_cents').notNull().default(0)
  },
  (t) => [index('inventory_batch_inputs_batch_idx').on(t.batchId)]
).enableRLS();

export const inventoryWasteRecords = pgTable(
  'inventory_waste_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'restrict' }),
    itemCode: text('item_code').notNull(),
    itemName: text('item_name').notNull(),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    batchId: uuid('batch_id').references(() => inventoryBatches.id, { onDelete: 'set null' }),
    reason: text('reason').$type<InventoryWasteReason>().notNull(),
    quantity: doublePrecision('quantity').notNull(),
    unit: text('unit').$type<RecipeUnit>().notNull().default('g'),
    unitCostMicroCents: integer('unit_cost_micro_cents').notNull().default(0),
    totalCostCents: integer('total_cost_cents').notNull().default(0),
    alreadyDeductedFromStock: boolean('already_deducted_from_stock').notNull().default(false),
    notes: text('notes'),
    actorUserId: text('actor_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('inventory_waste_loc_idx').on(t.merchantId, t.locationId, t.createdAt),
    check(
      'inventory_waste_reason_check',
      sql`${t.reason} IN ('expired', 'damaged', 'preparation_waste', 'spoilage', 'count_variance', 'transit_discrepancy')`
    )
  ]
).enableRLS();

export const inventoryCounts = pgTable(
  'inventory_counts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    countNumber: text('count_number').notNull(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    status: text('status').$type<InventoryCountStatus>().notNull().default('submitted'),
    notes: text('notes'),
    countedByUserId: text('counted_by_user_id'),
    approvedByUserId: text('approved_by_user_id'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_counts_merchant_number_uq').on(t.merchantId, t.countNumber),
    index('inventory_counts_loc_idx').on(t.merchantId, t.locationId, t.createdAt)
  ]
).enableRLS();

export const inventoryCountLines = pgTable(
  'inventory_count_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    countId: uuid('count_id')
      .notNull()
      .references(() => inventoryCounts.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'restrict' }),
    itemCode: text('item_code').notNull(),
    itemName: text('item_name').notNull(),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    lotNumber: text('lot_number'),
    unit: text('unit').$type<RecipeUnit>().notNull().default('g'),
    expectedQuantity: doublePrecision('expected_quantity').notNull(),
    countedQuantity: doublePrecision('counted_quantity').notNull(),
    varianceQuantity: doublePrecision('variance_quantity').notNull(),
    unitCostMicroCents: integer('unit_cost_micro_cents').notNull().default(0),
    varianceCostCents: integer('variance_cost_cents').notNull().default(0),
    note: text('note')
  },
  (t) => [index('inventory_count_lines_count_idx').on(t.countId)]
).enableRLS();

export const inventoryCostAdjustments = pgTable(
  'inventory_cost_adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id').references(() => inventoryLocations.id, { onDelete: 'set null' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    previousUnitCostMicroCents: integer('previous_unit_cost_micro_cents').notNull().default(0),
    newUnitCostMicroCents: integer('new_unit_cost_micro_cents').notNull().default(0),
    reason: text('reason').notNull(),
    actorUserId: text('actor_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('inventory_cost_adjustments_item_idx').on(t.merchantId, t.itemCode, t.createdAt)]
).enableRLS();

export const equipmentTelemetryEvents = pgTable(
  'equipment_telemetry_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    equipmentCode: text('equipment_code').notNull(),
    eventId: text('event_id').notNull(),
    source: text('source').$type<EquipmentReadinessSource>().notNull().default('telemetry'),
    operationalStatus: text('operational_status')
      .$type<EquipmentOperationalStatus>()
      .notNull(),
    sequenceNum: integer('sequence_num').notNull().default(0),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processingOutcome: text('processing_outcome').notNull().default('applied'),
    metricsJson: jsonb('metrics_json').$type<Record<string, unknown>>().notNull().default({})
  },
  (t) => [
    uniqueIndex('equipment_telemetry_merchant_event_uq').on(t.merchantId, t.eventId),
    index('equipment_telemetry_branch_eq_idx').on(t.branchId, t.equipmentCode, t.receivedAt)
  ]
).enableRLS();

export const inventoryCostLayers = pgTable(
  'inventory_cost_layers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => inventoryItems.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    sourceMovementId: uuid('source_movement_id').references(() => inventoryMovements.id, {
      onDelete: 'set null'
    }),
    sourceType: text('source_type').notNull().default('manual_receipt'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    initialQuantity: doublePrecision('initial_quantity').notNull(),
    remainingQuantity: doublePrecision('remaining_quantity').notNull(),
    unitCostMicroCents: integer('unit_cost_micro_cents').notNull().default(0),
    costStatus: text('cost_status')
      .$type<InventoryCostStatus>()
      .notNull()
      .default('unresolved_opening_cost'),
    ambiguousOpeningBalance: boolean('ambiguous_opening_balance').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_cost_layers_source_move_uq')
      .on(t.sourceMovementId)
      .where(sql`${t.sourceMovementId} IS NOT NULL`),
    index('inventory_cost_layers_fifo_idx')
      .on(t.merchantId, t.locationId, t.itemCode, t.receivedAt, t.createdAt, t.id)
      .where(sql`${t.remainingQuantity} > 0`),
    check('inventory_cost_layers_init_non_neg', sql`${t.initialQuantity} >= 0`),
    check('inventory_cost_layers_rem_non_neg', sql`${t.remainingQuantity} >= 0`)
  ]
).enableRLS();

export const inventoryCostLayerConsumptions = pgTable(
  'inventory_cost_layer_consumptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    layerId: uuid('layer_id')
      .notNull()
      .references(() => inventoryCostLayers.id, { onDelete: 'cascade' }),
    movementId: uuid('movement_id').references(() => inventoryMovements.id, {
      onDelete: 'set null'
    }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    quantityConsumed: doublePrecision('quantity_consumed').notNull(),
    unitCostMicroCents: integer('unit_cost_micro_cents').notNull().default(0),
    totalCostCents: integer('total_cost_cents').notNull().default(0),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('inventory_cost_layer_consumptions_idem_uq').on(t.merchantId, t.idempotencyKey),
    index('inventory_cost_layer_consumptions_layer_idx').on(t.layerId),
    index('inventory_cost_layer_consumptions_move_idx').on(t.movementId)
  ]
).enableRLS();
