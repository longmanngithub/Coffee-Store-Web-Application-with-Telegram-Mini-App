export const TEMPERATURE_MODES = ['hot_only', 'iced_only', 'hot_and_iced'] as const;
export type TemperatureMode = (typeof TEMPERATURE_MODES)[number];

export const OPTION_SELECTION_TYPES = ['single', 'multi'] as const;
export type OptionSelectionType = (typeof OPTION_SELECTION_TYPES)[number];

export const ALLERGEN_CLAIM_STATUSES = ['unreviewed', 'merchant_verified'] as const;
export type AllergenClaimStatus = (typeof ALLERGEN_CLAIM_STATUSES)[number];

export const TAX_TREATMENTS = ['inclusive', 'exclusive'] as const;
export type TaxTreatment = (typeof TAX_TREATMENTS)[number];

export const BUNDLE_TYPES = ['fixed', 'configurable'] as const;
export type BundleType = (typeof BUNDLE_TYPES)[number];

export const AVAILABILITY_REASON_CODES = [
  'PRODUCT_UNAVAILABLE',
  'BRANCH_CLOSED',
  'HIDDEN_AT_BRANCH',
  'MANUAL_RESTRICTION',
  'OUTSIDE_WINDOW',
  'EQUIPMENT_UNAVAILABLE',
  'INGREDIENT_OUT_OF_STOCK',
  'BUNDLE_CONFIGURATION_CHANGED'
] as const;
export type AvailabilityReasonCode = (typeof AVAILABILITY_REASON_CODES)[number];

export const CMS_PUBLISH_STATUSES = ['draft', 'scheduled', 'published'] as const;
export type CmsPublishStatus = (typeof CMS_PUBLISH_STATUSES)[number];

export const MEDIA_FOLDERS = ['drinks', 'foods', 'banners', 'logos', 'gallery'] as const;
export type MediaFolder = (typeof MEDIA_FOLDERS)[number];

export const CUSTOM_DOMAIN_VERIFICATION_STATUSES = ['pending_dns', 'verified', 'failed'] as const;
export type CustomDomainVerificationStatus = (typeof CUSTOM_DOMAIN_VERIFICATION_STATUSES)[number];

export const ALLERGEN_TAGS = [
  'dairy',
  'nuts',
  'peanuts',
  'gluten',
  'soy',
  'eggs',
  'sesame'
] as const;
export type AllergenTag = (typeof ALLERGEN_TAGS)[number];

export const DIETARY_TAGS = [
  'vegan',
  'vegetarian',
  'gluten_free',
  'dairy_free',
  'nut_free',
  'halal',
  'caffeine_free',
  'low_sugar'
] as const;
export type DietaryTag = (typeof DIETARY_TAGS)[number];

export const RECIPE_UNITS = ['g', 'ml', 'shot', 'pump', 'pc', 'oz', 'tbsp', 'tsp'] as const;
export type RecipeUnit = (typeof RECIPE_UNITS)[number];

export const ALLERGEN_TAG_LABELS: Record<AllergenTag, { en: string; km: string }> = {
  dairy: { en: 'Dairy', km: 'ទឹកដោះគោ' },
  nuts: { en: 'Tree Nuts', km: 'គ្រាប់ធញ្ញជាតិ' },
  peanuts: { en: 'Peanuts', km: 'សណ្តែកដី' },
  gluten: { en: 'Gluten', km: 'ក្លូតែន' },
  soy: { en: 'Soy', km: 'សណ្តែកសៀង' },
  eggs: { en: 'Eggs', km: 'ស៊ុត' },
  sesame: { en: 'Sesame', km: 'ល្ង' }
};

export const DIETARY_TAG_LABELS: Record<DietaryTag, { en: string; km: string }> = {
  vegan: { en: 'Vegan', km: 'បួសសុទ្ធ' },
  vegetarian: { en: 'Vegetarian', km: 'បួស' },
  gluten_free: { en: 'Gluten-Free', km: 'គ្មានក្លូតែន' },
  dairy_free: { en: 'Dairy-Free', km: 'គ្មានទឹកដោះគោ' },
  nut_free: { en: 'Nut-Free', km: 'គ្មានគ្រាប់ធញ្ញជាតិ' },
  halal: { en: 'Halal', km: 'ហាឡាល់' },
  caffeine_free: { en: 'Caffeine-Free', km: 'គ្មានកាហ្វេអ៊ីន' },
  low_sugar: { en: 'Low Sugar', km: 'ស្ករតិច' }
};

function parseDaypartMinutes(hhmm: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return null;
  return Number.parseInt(match[1]!, 10) * 60 + Number.parseInt(match[2]!, 10);
}

function toValidDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function evaluateProductWindowAvailability(
  window: {
    availableFromTime?: string | null;
    availableUntilTime?: string | null;
    startsAt?: Date | string | null;
    endsAt?: Date | string | null;
  },
  now: Date = new Date()
): { activeNow: boolean; windowLabel: string | null; unavailableReason: string | null } {
  const fromTime = window.availableFromTime?.trim() || null;
  const untilTime = window.availableUntilTime?.trim() || null;
  const startDate = toValidDate(window.startsAt);
  const endDate = toValidDate(window.endsAt);

  const daypartLabel = fromTime && untilTime ? `${fromTime}–${untilTime}` : null;
  const seasonalLabel =
    startDate && endDate
      ? `${startDate.toISOString().slice(0, 10)}–${endDate.toISOString().slice(0, 10)}`
      : startDate
        ? `From ${startDate.toISOString().slice(0, 10)}`
        : endDate
          ? `Until ${endDate.toISOString().slice(0, 10)}`
          : null;
  const windowLabel = daypartLabel ?? seasonalLabel;

  if (startDate && now.getTime() < startDate.getTime()) {
    return {
      activeNow: false,
      windowLabel,
      unavailableReason: `Available starting ${startDate.toISOString().slice(0, 10)}.`
    };
  }

  if (endDate && now.getTime() > endDate.getTime()) {
    return {
      activeNow: false,
      windowLabel,
      unavailableReason: `Seasonal availability ended ${endDate.toISOString().slice(0, 10)}.`
    };
  }

  if (fromTime && untilTime) {
    const fromMin = parseDaypartMinutes(fromTime);
    const untilMin = parseDaypartMinutes(untilTime);
    if (fromMin !== null && untilMin !== null) {
      const cambodiaMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 420) % 1440;
      const inWindow =
        fromMin < untilMin
          ? cambodiaMinutes >= fromMin && cambodiaMinutes <= untilMin
          : fromMin > untilMin
            ? cambodiaMinutes >= fromMin || cambodiaMinutes <= untilMin
            : false;
      if (!inWindow) {
        return {
          activeNow: false,
          windowLabel,
          unavailableReason: `Available daily ${fromTime}–${untilTime} (ICT).`
        };
      }
    }
  }

  return {
    activeNow: true,
    windowLabel,
    unavailableReason: null
  };
}

export const ORDER_STATUSES = [
  'pending_payment',
  'paid',
  'preparing',
  'ready_for_pickup',
  'completed',
  'canceled'
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_PROVIDERS = ['stripe', 'cutluy', 'cash', 'external_khqr'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const PAYMENT_STATUSES = [
  'created',
  'requires_action',
  'processing',
  'scanned',
  'succeeded',
  'failed',
  'expired',
  'canceled'
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const STAFF_ROLES = ['staff', 'admin'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const USER_ROLES = ['customer', 'staff', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const AUTH_METHOD_TYPES = ['email', 'google', 'facebook', 'telegram'] as const;
export type AuthMethodType = (typeof AUTH_METHOD_TYPES)[number];

export const ADMIN_CUSTOMER_PLATFORM_FILTERS = ['all', 'web', 'telegram', 'linked'] as const;
export type AdminCustomerPlatformFilter = (typeof ADMIN_CUSTOMER_PLATFORM_FILTERS)[number];

export const PLATFORMS = ['web', 'telegram'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const ORDER_SOURCE_PLATFORMS = ['web', 'telegram', 'pos'] as const;
export type OrderSourcePlatform = (typeof ORDER_SOURCE_PLATFORMS)[number];

export const AUTH_PROVIDERS = ['email_password', 'telegram'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export const ORDER_ACTOR_TYPES = [
  'customer',
  'staff',
  'stripe_webhook',
  'cutluy_webhook',
  'system'
] as const;
export type OrderActorType = (typeof ORDER_ACTOR_TYPES)[number];

export const MERCHANT_STATUSES = [
  'pending_review',
  'approved',
  'active',
  'suspended',
  'rejected'
] as const;
export type MerchantStatus = (typeof MERCHANT_STATUSES)[number];

export const MERCHANT_APPLICATION_STATUSES = [
  'pending',
  'under_review',
  'approved',
  'rejected'
] as const;
export type MerchantApplicationStatus = (typeof MERCHANT_APPLICATION_STATUSES)[number];

export const SAAS_SUBSCRIPTION_STATUSES = [
  'trial',
  'active',
  'grace_period',
  'expired',
  'suspended',
  'cancelled'
] as const;
export type SaasSubscriptionStatus = (typeof SAAS_SUBSCRIPTION_STATUSES)[number];

export const PLATFORM_ROLES = ['platform_super_admin', 'platform_support'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const MERCHANT_ROLE_KEYS = [
  'merchant_owner',
  'branch_manager',
  'cashier',
  'barista',
  'accountant'
] as const;
export type MerchantRoleKey = (typeof MERCHANT_ROLE_KEYS)[number];

export const BRANCH_SCOPE_MODES = ['all_branches', 'selected_branches'] as const;
export type BranchScopeMode = (typeof BRANCH_SCOPE_MODES)[number];

export const PAYMENT_CLASSIFICATIONS = ['simulated_sandbox', 'real_external'] as const;
export type PaymentClassification = (typeof PAYMENT_CLASSIFICATIONS)[number];

export const PAYMENT_VERIFICATION_STATUSES = [
  'simulated_not_real',
  'unverified',
  'provider_evidence_received',
  'staff_verified',
  'rejected',
  'reversed'
] as const;
export type PaymentVerificationStatus = (typeof PAYMENT_VERIFICATION_STATUSES)[number];

export const PROVIDER_EVIDENCE_STATUSES = [
  'none',
  'sandbox_succeeded',
  'webhook_pending',
  'webhook_completed',
  'webhook_failed'
] as const;
export type ProviderEvidenceStatus = (typeof PROVIDER_EVIDENCE_STATUSES)[number];

export const MANUAL_PAYMENT_METHODS = ['cash', 'external_khqr', 'bank_transfer'] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

export const PAYMENT_VERIFICATION_ACTIONS = [
  'verify_real',
  'record_manual',
  'reject',
  'reverse'
] as const;
export type PaymentVerificationAction = (typeof PAYMENT_VERIFICATION_ACTIONS)[number];

export const MARKETING_CONSENT_STATUSES = ['not_asked', 'opted_in', 'opted_out'] as const;
export type MarketingConsentStatus = (typeof MARKETING_CONSENT_STATUSES)[number];

export const SUPPORTED_LOCALES = ['km', 'en'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const SUPPORTED_CURRENCIES = ['USD', 'KHR'] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export const PRIVACY_REQUEST_TYPES = ['export', 'deletion'] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];

export const PRIVACY_REQUEST_STATUSES = [
  'requested',
  'processing',
  'completed',
  'rejected'
] as const;
export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number];

export const NOTIFICATION_CHANNELS = ['in_app', 'email', 'telegram'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_STATUSES = [
  'pending',
  'sent',
  'failed',
  'skipped_consent'
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const DOMAIN1_PERMISSIONS = [
  'platform.merchants.review',
  'platform.merchants.manage',
  'platform.plans.manage',
  'platform.audit.read',
  'merchant.settings.read',
  'merchant.settings.write',
  'merchant.branches.read',
  'merchant.branches.manage',
  'merchant.branches.overrides',
  'merchant.integrations.read',
  'merchant.exchange_rates.manage',
  'merchant.team.read',
  'merchant.team.manage',
  'merchant.roles.read',
  'merchant.roles.manage',
  'catalog.read',
  'catalog.write',
  'catalog.modifiers.write',
  'catalog.availability.toggle',
  'catalog.import_export',
  'catalog.promotions.manage',
  'orders.read',
  'orders.fulfill',
  'orders.cancel',
  'orders.issue_alert',
  'orders.notes.write',
  'orders.export',
  'payments.read',
  'payments.verify',
  'payments.record_manual',
  'payments.correct',
  'reports.revenue.read',
  'customers.read',
  'customers.privacy.manage',
  'audit.read',
  'notifications.read'
] as const;
export type Domain1Permission = (typeof DOMAIN1_PERMISSIONS)[number];

export const ALLOWED_STAFF_ORDER_TRANSITIONS: Readonly<
  Partial<Record<OrderStatus, readonly OrderStatus[]>>
> = {
  paid: ['preparing', 'canceled'],
  preparing: ['ready_for_pickup', 'canceled'],
  ready_for_pickup: ['completed', 'canceled']
};

// ---------------------------------------------------------------------------
// Domain 3 — Orders, Payments & Store Operations Enums
// ---------------------------------------------------------------------------

export const ORDER_ACCEPTANCE_STATUSES = ['pending_acceptance', 'accepted', 'rejected'] as const;
export type OrderAcceptanceStatus = (typeof ORDER_ACCEPTANCE_STATUSES)[number];

export const ORDER_PREPARATION_STATUSES = [
  'queued',
  'accepted',
  'preparing',
  'ready_for_pickup',
  'completed',
  'canceled'
] as const;
export type OrderPreparationStatus = (typeof ORDER_PREPARATION_STATUSES)[number];

export const ORDER_HANDOFF_STATUSES = [
  'not_ready',
  'awaiting_verification',
  'customer_acknowledged',
  'handed_off',
  'expired',
  'no_show'
] as const;
export type OrderHandoffStatus = (typeof ORDER_HANDOFF_STATUSES)[number];

export const ORDER_EXCEPTION_STATUSES = [
  'none',
  'modified',
  'disruption_flagged',
  'cancel_requested',
  'refund_pending',
  'refunded',
  'resolved'
] as const;
export type OrderExceptionStatus = (typeof ORDER_EXCEPTION_STATUSES)[number];

export const KDS_STATION_CODES = [
  'espresso_bar',
  'cold_bar',
  'bakery_kitchen',
  'pack_handoff'
] as const;
export type KdsStationCode = (typeof KDS_STATION_CODES)[number];

export const KDS_TICKET_STATUSES = [
  'queued',
  'in_progress',
  'ready',
  'packed',
  'canceled'
] as const;
export type KdsTicketStatus = (typeof KDS_TICKET_STATUSES)[number];

export const ORDER_PRIORITY_LEVELS = ['standard', 'rush', 'vip_recovery'] as const;
export type OrderPriorityLevel = (typeof ORDER_PRIORITY_LEVELS)[number];

export const PACKAGING_ITEM_STATUSES = ['pending', 'packed', 'shortage', 'substituted'] as const;
export type PackagingItemStatus = (typeof PACKAGING_ITEM_STATUSES)[number];

export const PICKUP_CREDENTIAL_STATUSES = [
  'active',
  'acknowledged',
  'consumed',
  'expired',
  'superseded'
] as const;
export type PickupCredentialStatus = (typeof PICKUP_CREDENTIAL_STATUSES)[number];

export const REGISTER_SESSION_STATUSES = [
  'open',
  'closed_balanced',
  'closed_discrepancy_pending',
  'closed_approved'
] as const;
export type RegisterSessionStatus = (typeof REGISTER_SESSION_STATUSES)[number];

export const CASH_MOVEMENT_TYPES = [
  'opening_float',
  'cash_sale',
  'cash_refund',
  'paid_in',
  'paid_out',
  'drop_to_safe'
] as const;
export type CashMovementType = (typeof CASH_MOVEMENT_TYPES)[number];

export const ORDER_EXCEPTION_TYPES = [
  'modification',
  'cancellation',
  'no_show',
  'branch_disruption',
  'pickup_extension'
] as const;
export type OrderExceptionType = (typeof ORDER_EXCEPTION_TYPES)[number];

export const ORDER_EXCEPTION_RECORD_STATUSES = [
  'open',
  'approved',
  'resolved',
  'rejected'
] as const;
export type OrderExceptionRecordStatus = (typeof ORDER_EXCEPTION_RECORD_STATUSES)[number];

export const ORDER_REFUND_STATUSES = ['pending_approval', 'completed', 'rejected'] as const;
export type OrderRefundStatus = (typeof ORDER_REFUND_STATUSES)[number];

export const ORDER_REFUND_METHODS = [
  'cash',
  'external_khqr',
  'cutluy_khqr',
  'sandbox_reversal'
] as const;
export type OrderRefundMethod = (typeof ORDER_REFUND_METHODS)[number];

export const BRANCH_DISRUPTION_MODES = [
  'none',
  'weather',
  'equipment',
  'power',
  'staffing'
] as const;
export type BranchDisruptionMode = (typeof BRANCH_DISRUPTION_MODES)[number];

export const BRANCH_THROTTLE_STATUSES = [
  'normal',
  'throttled',
  'at_capacity',
  'paused',
  'closed'
] as const;
export type BranchThrottleStatus = (typeof BRANCH_THROTTLE_STATUSES)[number];

// ---------------------------------------------------------------------------
// Domain 4 — Inventory, Procurement & Equipment Enums
// ---------------------------------------------------------------------------

export const INVENTORY_ITEM_TYPES = ['ingredient', 'packaging', 'prepared_item'] as const;
export type InventoryItemType = (typeof INVENTORY_ITEM_TYPES)[number];

export const INVENTORY_LOCATION_TYPES = ['branch_stockroom', 'central_warehouse'] as const;
export type InventoryLocationType = (typeof INVENTORY_LOCATION_TYPES)[number];

export const INVENTORY_LOT_STATUSES = ['available', 'quarantined', 'expired', 'depleted'] as const;
export type InventoryLotStatus = (typeof INVENTORY_LOT_STATUSES)[number];

export const INVENTORY_VALUATION_METHODS = ['fifo', 'weighted_average'] as const;
export type InventoryValuationMethod = (typeof INVENTORY_VALUATION_METHODS)[number];

export const INVENTORY_COST_STATUSES = ['resolved', 'unresolved_opening_cost'] as const;
export type InventoryCostStatus = (typeof INVENTORY_COST_STATUSES)[number];

export const INVENTORY_MOVEMENT_TYPES = [
  'opening_balance_reconciliation',
  'purchase_receipt',
  'order_reserve',
  'order_release',
  'order_consume',
  'order_packaging_substitute',
  'batch_consume',
  'batch_produce',
  'transfer_dispatch',
  'transfer_receive',
  'transfer_discrepancy',
  'waste_deduction',
  'waste_already_consumed_log',
  'count_adjustment',
  'manual_adjustment',
  'cost_correction'
] as const;
export type InventoryMovementType = (typeof INVENTORY_MOVEMENT_TYPES)[number];

export const PURCHASE_ORDER_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'partially_received',
  'received',
  'canceled'
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const PURCHASE_RECEIPT_QUALITY_STATUSES = [
  'accepted',
  'quarantined',
  'rejected'
] as const;
export type PurchaseReceiptQualityStatus = (typeof PURCHASE_RECEIPT_QUALITY_STATUSES)[number];

export const STOCK_TRANSFER_STATUSES = [
  'requested',
  'approved',
  'in_transit',
  'partially_received',
  'received',
  'canceled'
] as const;
export type StockTransferStatus = (typeof STOCK_TRANSFER_STATUSES)[number];

export const INVENTORY_WASTE_REASONS = [
  'expired',
  'damaged',
  'preparation_waste',
  'spoilage',
  'count_variance',
  'transit_discrepancy'
] as const;
export type InventoryWasteReason = (typeof INVENTORY_WASTE_REASONS)[number];

export const INVENTORY_COUNT_STATUSES = ['draft', 'submitted', 'approved', 'rejected'] as const;
export type InventoryCountStatus = (typeof INVENTORY_COUNT_STATUSES)[number];

export const EQUIPMENT_OPERATIONAL_STATUSES = [
  'operational',
  'degraded',
  'offline',
  'maintenance_override'
] as const;
export type EquipmentOperationalStatus = (typeof EQUIPMENT_OPERATIONAL_STATUSES)[number];

export const EQUIPMENT_READINESS_SOURCES = [
  'manual_override',
  'telemetry',
  'simulator'
] as const;
export type EquipmentReadinessSource = (typeof EQUIPMENT_READINESS_SOURCES)[number];

export const EQUIPMENT_SIMULATION_SCENARIOS = [
  'outage',
  'degraded',
  'stale',
  'duplicate',
  'out_of_order',
  'recovery'
] as const;
export type EquipmentSimulationScenario = (typeof EQUIPMENT_SIMULATION_SCENARIOS)[number];

export const PRODUCT_SERVING_AVAILABILITY_STATUSES = [
  'confirmed',
  'missing_recipe',
  'untracked_ingredients',
  'out_of_stock',
  'branch_not_selected'
] as const;
export type ProductServingAvailabilityStatus = (typeof PRODUCT_SERVING_AVAILABILITY_STATUSES)[number];

export const LOYALTY_EARN_MILESTONES = ['verified_pickup', 'paid'] as const;
export type LoyaltyEarnMilestone = (typeof LOYALTY_EARN_MILESTONES)[number];

export const PASS_FINALIZE_MILESTONES = ['preparing', 'verified_pickup'] as const;
export type PassFinalizeMilestone = (typeof PASS_FINALIZE_MILESTONES)[number];

export const PASS_NOSHOW_POLICIES = ['forfeit', 'release'] as const;
export type PassNoShowPolicy = (typeof PASS_NOSHOW_POLICIES)[number];

export const ALREADY_REDEEMED_PASS_REFUND_POLICIES = [
  'block_pending_approval',
  'pro_rata_credit',
  'full_refund_revoke'
] as const;
export type AlreadyRedeemedPassRefundPolicy =
  (typeof ALREADY_REDEEMED_PASS_REFUND_POLICIES)[number];

export const LOYALTY_LEDGER_ENTRY_TYPES = [
  'earn_order',
  'redeem_reserve',
  'redeem_finalize',
  'redeem_release',
  'stamp_reward_claim',
  'refund_clawback',
  'expire',
  'staff_adjustment'
] as const;
export type LoyaltyLedgerEntryType = (typeof LOYALTY_LEDGER_ENTRY_TYPES)[number];

export const PASS_PLAN_TYPES = ['drink_pass', 'membership'] as const;
export type PassPlanType = (typeof PASS_PLAN_TYPES)[number];

export const STAMP_REWARD_TYPES = ['single_drink_pass', 'bonus_points'] as const;
export type StampRewardType = (typeof STAMP_REWARD_TYPES)[number];

export const PASS_SOURCE_TYPES = ['pass_purchase', 'stamp_reward'] as const;
export type PassSourceType = (typeof PASS_SOURCE_TYPES)[number];

export const CUSTOMER_PASS_STATUSES = [
  'active',
  'exhausted',
  'expired',
  'revoked_refunded',
  'carried_over'
] as const;
export type CustomerPassStatus = (typeof CUSTOMER_PASS_STATUSES)[number];

export const PASS_REDEMPTION_STATUSES = [
  'reserved',
  'finalized',
  'released',
  'forfeited',
  'reversed'
] as const;
export type PassRedemptionStatus = (typeof PASS_REDEMPTION_STATUSES)[number];
