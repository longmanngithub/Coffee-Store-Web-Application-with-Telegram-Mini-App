import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type Stripe from 'stripe';
import { z } from 'zod';
import type {
  CheckoutCutluySessionResponseDto,
  CheckoutSessionStatusDto,
  CheckoutStripeSessionResponseDto,
  CutluyPaymentResponseDto,
  CutluyUsageDto,
  PaymentIntentResponseDto,
  PaymentProvidersConfigDto,
  PaymentStatus,
  StripeCheckoutSessionResponseDto
} from '@coffee/shared';
import {
  confirmCodOrderSchema,
  correctOrderPaymentSchema,
  createOrderSchema,
  recordManualPaymentSchema,
  verifyOrderPaymentSchema
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  authUsers,
  cartItems,
  carts,
  checkoutPaymentSessions,
  customers,
  cutluyWebhookEvents,
  orders,
  orderStatusEvents,
  payments,
  stripeWebhookEvents
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { kdsOrderItemTickets } from '../../db/operationsPosSchema.js';
import { paymentVerifications } from '../../db/platformTenancySchema.js';
import { createPendingAssignmentForOrder } from '../delivery/dispatchService.js';
import { enqueueOrderStatusNotifications } from '../notifications/orderNotificationOutbox.js';
import {
  insertOrderFromPreparedData,
  materializeCheckoutSessionOrderInTx,
  prepareValidatedCheckoutSnapshot
} from '../orders/checkoutService.js';
import { ensureOrderOperationalArtifacts, ensureOrderReceiptSnapshot } from '../orders/operations.js';
import { loadOrderDtoById, type DbOrTx } from '../orders/queries.js';
import { syncOrderBranchStockLifecycle } from '../orders/stockLedger.js';
import { finalizePassAndLoyaltyForOrderMilestone, releaseOrderLoyaltyAndPass } from '../loyalty/service.js';
import type { OrderRealtimeEvent, OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import type { DynamicCutluyGateway, DynamicStripeGateway } from '../integrations/adapters.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';
import { requireActiveMerchant } from '../tenancy/resolver.js';
import { RealCutluyGateway, type CutluyGateway } from './cutluyGateway.js';
import type { StripeGateway } from './gateway.js';
import {
  PaymentVerificationError,
  correctOrderPaymentVerification,
  listOrderPaymentVerifications,
  recordManualOrderPayment,
  verifyOrderPayment
} from './verification.js';

function mapStripeIntentStatus(stripeStatus: string): PaymentStatus {
  switch (stripeStatus) {
    case 'requires_action':
      return 'requires_action';
    case 'processing':
      return 'processing';
    case 'succeeded':
      return 'succeeded';
    case 'canceled':
      return 'canceled';
    default:
      return 'created';
  }
}

function mapCutluyPaymentStatus(cutluyStatus: string): PaymentStatus {
  switch (cutluyStatus) {
    case 'scanned':
      return 'scanned';
    case 'paid':
      return 'succeeded';
    case 'expired':
      return 'expired';
    case 'failed':
      return 'failed';
    case 'pending':
    default:
      return 'created';
  }
}

const REUSABLE_PI_STATUSES = new Set([
  'requires_payment_method',
  'requires_confirmation',
  'requires_action'
]);

const ACTIVE_LOCAL_PAYMENT_STATUSES = new Set<PaymentStatus>([
  'created',
  'requires_action',
  'processing'
]);

const ORDER_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const confirmCheckoutCodSchema = createOrderSchema.extend({
  note: z.string().trim().max(240).optional()
});

async function findStripePaymentRowForIntent(
  tx: DbOrTx,
  pi: Stripe.PaymentIntent
): Promise<typeof payments.$inferSelect | undefined> {
  const [byIntentId] = await tx
    .select()
    .from(payments)
    .where(eq(payments.stripePaymentIntentId, pi.id))
    .limit(1);
  if (byIntentId) {
    return byIntentId;
  }

  const metadataOrderId = pi.metadata?.orderId?.trim();
  if (metadataOrderId && ORDER_UUID_RE.test(metadataOrderId)) {
    const [byOrderId] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, metadataOrderId), eq(payments.provider, 'stripe')))
      .orderBy(desc(payments.createdAt))
      .limit(1);
    return byOrderId;
  }

  return undefined;
}

async function findStripeCheckoutSessionRowForIntent(
  tx: DbOrTx,
  pi: Stripe.PaymentIntent
): Promise<typeof checkoutPaymentSessions.$inferSelect | undefined> {
  const [byIntentId] = await tx
    .select()
    .from(checkoutPaymentSessions)
    .where(eq(checkoutPaymentSessions.stripePaymentIntentId, pi.id))
    .limit(1);
  if (byIntentId) {
    return byIntentId;
  }

  const metadataCheckoutSessionId = pi.metadata?.checkoutSessionId?.trim();
  if (metadataCheckoutSessionId && ORDER_UUID_RE.test(metadataCheckoutSessionId)) {
    const [bySessionId] = await tx
      .select()
      .from(checkoutPaymentSessions)
      .where(eq(checkoutPaymentSessions.id, metadataCheckoutSessionId))
      .limit(1);
    return bySessionId;
  }

  return undefined;
}

async function findStripeCheckoutSessionRowForCheckoutSession(
  tx: DbOrTx,
  session: Stripe.Checkout.Session,
  piId: string | null
): Promise<typeof checkoutPaymentSessions.$inferSelect | undefined> {
  const [byStripeSession] = await tx
    .select()
    .from(checkoutPaymentSessions)
    .where(eq(checkoutPaymentSessions.stripeSessionId, session.id))
    .limit(1);
  if (byStripeSession) {
    return byStripeSession;
  }

  if (piId) {
    const [byIntent] = await tx
      .select()
      .from(checkoutPaymentSessions)
      .where(eq(checkoutPaymentSessions.stripePaymentIntentId, piId))
      .limit(1);
    if (byIntent) {
      return byIntent;
    }
  }

  const metadataCheckoutSessionId = session.metadata?.checkoutSessionId?.trim();
  if (metadataCheckoutSessionId && ORDER_UUID_RE.test(metadataCheckoutSessionId)) {
    const [byCheckoutId] = await tx
      .select()
      .from(checkoutPaymentSessions)
      .where(eq(checkoutPaymentSessions.id, metadataCheckoutSessionId))
      .limit(1);
    return byCheckoutId;
  }

  return undefined;
}

const REUSABLE_CUTLUY_STATUSES = new Set<PaymentStatus>(['created', 'scanned']);

async function finalizeStripePaidOrderInTx(
  tx: DbOrTx,
  params: {
    eventId: string;
    paymentRow: typeof payments.$inferSelect;
    lockedOrder: typeof orders.$inferSelect | undefined;
    sourceLabel: string;
    now: Date;
    appBaseUrl?: string;
    allowStagingLoyaltyRules?: boolean;
  }
) {
  const { eventId, paymentRow, lockedOrder, sourceLabel, now, appBaseUrl, allowStagingLoyaltyRules } =
    params;

  await tx
    .update(payments)
    .set({
      status: 'succeeded',
      lastErrorCode: null,
      lastErrorMessage: null,
      paymentClassification: 'real_external',
      verificationStatus: 'staff_verified',
      verifiedAt: paymentRow.verifiedAt ?? now,
      providerEvidenceStatus: 'webhook_completed',
      providerEvidenceAt: now,
      externalReference:
        paymentRow.externalReference ?? paymentRow.stripePaymentIntentId ?? eventId,
      updatedAt: now
    })
    .where(eq(payments.id, paymentRow.id));

  if (lockedOrder && lockedOrder.status !== 'pending_payment') {
    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: lockedOrder.merchantId,
      branchId: lockedOrder.pickupLocationId,
      actorType: 'system',
      action: 'payment.received_after_expiry_cancel',
      targetType: 'order',
      targetId: lockedOrder.id,
      metadata: {
        provider: 'stripe',
        eventId,
        orderStatus: lockedOrder.status
      }
    });
  }

  const [updatedOrder] =
    lockedOrder && lockedOrder.status === 'pending_payment'
      ? await tx
          .update(orders)
          .set({
            status: 'paid',
            paidAt: now,
            paymentClassification: 'real_external',
            verificationStatus: 'staff_verified',
            verifiedAt: lockedOrder.verifiedAt ?? now,
            providerEvidenceStatus: 'webhook_completed',
            providerEvidenceAt: now,
            updatedAt: now
          })
          .where(and(eq(orders.id, paymentRow.orderId), eq(orders.status, 'pending_payment')))
          .returning()
      : [];

  if (!updatedOrder) {
    return null;
  }

  await tx.insert(orderStatusEvents).values({
    merchantId: updatedOrder.merchantId,
    orderId: updatedOrder.id,
    fromStatus: 'pending_payment',
    toStatus: 'paid',
    actorType: 'stripe_webhook',
    actorId: eventId,
    note: `${sourceLabel} payment confirmed & verified in accounting`
  });

  await tx.insert(paymentVerifications).values({
    merchantId: updatedOrder.merchantId,
    orderId: updatedOrder.id,
    paymentId: paymentRow.id,
    action: 'verify_real',
    method: 'stripe',
    classification: 'real_external',
    verificationStatus: 'staff_verified',
    amountCents: updatedOrder.totalCents,
    currency: updatedOrder.currency,
    externalReference: paymentRow.stripePaymentIntentId ?? eventId,
    note: `${sourceLabel} payment settled (webhook ${eventId})`
  });

  const [customerCart] = await tx
    .select({ id: carts.id })
    .from(carts)
    .where(
      and(eq(carts.merchantId, updatedOrder.merchantId), eq(carts.customerId, updatedOrder.customerId))
    )
    .limit(1);

  if (customerCart) {
    await tx.delete(cartItems).where(eq(cartItems.cartId, customerCart.id));
  }

  await ensureOrderOperationalArtifacts(tx, {
    merchantId: updatedOrder.merchantId,
    orderId: updatedOrder.id
  });

  await ensureOrderReceiptSnapshot(tx, {
    merchantId: updatedOrder.merchantId,
    orderId: updatedOrder.id,
    documentType: 'receipt',
    issuedByUserId: null
  });

  if (updatedOrder.fulfillmentMode === 'delivery' && updatedOrder.pickupLocationId) {
    await createPendingAssignmentForOrder(tx, {
      merchantId: updatedOrder.merchantId,
      orderId: updatedOrder.id,
      branchId: updatedOrder.pickupLocationId,
      actorUserId: null
    });
  }

  await finalizePassAndLoyaltyForOrderMilestone(tx, {
    merchantId: updatedOrder.merchantId,
    orderId: updatedOrder.id,
    milestone: 'paid',
    actorUserId: null,
    allowStagingLoyaltyRules,
    now
  });

  await enqueueOrderStatusNotifications(tx, {
    merchantId: updatedOrder.merchantId,
    orderId: updatedOrder.id,
    status: 'paid',
    dedupeKey: `stripe:${eventId}:paid`,
    appBaseUrl
  });

  return {
    orderId: updatedOrder.id,
    merchantId: updatedOrder.merchantId,
    pickupLocationId: updatedOrder.pickupLocationId,
    orderNumber: updatedOrder.orderNumber,
    customerId: updatedOrder.customerId,
    sourcePlatform: updatedOrder.sourcePlatform
  };
}

export function registerPaymentRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  stripeGateway: StripeGateway,
  telegramNotifier: TelegramNotifier,
  realtimeHub?: OrderRealtimeHub,
  emailSender?: EmailSender,
  appBaseUrl?: string,
  cutluyGatewayArg?: CutluyGateway,
  integrationResolver?: IntegrationRuntimeResolver
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);
  const cutluyGateway =
    cutluyGatewayArg ??
    new RealCutluyGateway({
      apiKey: env.CUTLUY_API_KEY,
      webhookSecret: env.CUTLUY_WEBHOOK_SECRET,
      baseUrl: env.CUTLUY_BASE_URL
    });

  fastify.get('/api/payments/providers', async (request, reply): Promise<PaymentProvidersConfigDto> => {
    reply.header('Cache-Control', 'no-store');
    let stripeSandbox = true;
    let stripePublishableKey: string | null = null;
    let cutluy = cutluyGateway.isConfigured();

    if (integrationResolver) {
      const merchant = await requireActiveMerchant(db, request, reply, {
        allowInactiveForStaffOrPlatform: true
      }).catch(() => null);
      const merchantId = merchant?.merchantId;
      const stripeCfg = await integrationResolver.resolveProvider('stripe', merchantId);
      const dynStripe = stripeGateway as Partial<DynamicStripeGateway>;
      if (typeof dynStripe.resolveRuntime === 'function') {
        const rt = await dynStripe.resolveRuntime(merchantId);
        stripeSandbox = rt.enabled;
        stripePublishableKey = rt.publishableKey;
      } else {
        stripeSandbox = stripeCfg.source === 'vault' ? stripeCfg.enabled : true;
        const pk = stripeCfg.publicConfig.publishable_key?.trim() || null;
        stripePublishableKey = stripeSandbox && pk && pk.startsWith('pk_test_') ? pk : null;
      }

      const dynCutluy = cutluyGateway as Partial<DynamicCutluyGateway>;
      if (typeof dynCutluy.isConfiguredAsync === 'function') {
        cutluy = await dynCutluy.isConfiguredAsync(merchantId);
      }
    }

    return {
      stripeSandbox,
      stripePublishableKey,
      cutluy,
      cod: true
    };
  });

  fastify.post('/api/payments/cod/confirm', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(confirmCodOrderSchema, request.body);

    let realtimeNotice: {
      merchantId: string;
      pickupLocationId: string | null;
      orderId: string;
      orderNumber: string;
      customerId: string;
      updatedAt: string;
    } | null = null;

    const updated = await db.transaction(async (tx) => {
      const [lockedOrder] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, body.orderId), eq(orders.merchantId, merchant.merchantId)))
        .for('update')
        .limit(1);

      if (!lockedOrder || lockedOrder.customerId !== auth.customerId) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }
      if (lockedOrder.fulfillmentMode !== 'delivery') {
        throw badRequest(
          'COD_DELIVERY_ONLY',
          'Cash on Delivery is only available for delivery orders.'
        );
      }
      if (lockedOrder.isCod && lockedOrder.status !== 'pending_payment') {
        // Idempotent replay
        return lockedOrder;
      }
      if (lockedOrder.status !== 'pending_payment') {
        throw conflict(
          'ORDER_NOT_PAYABLE',
          `Order ${lockedOrder.orderNumber} is currently ${lockedOrder.status} and cannot confirm COD.`
        );
      }

      const now = new Date();
      await tx.insert(payments).values({
        merchantId: lockedOrder.merchantId,
        orderId: lockedOrder.id,
        provider: 'cod',
        idempotencyKey: `order:${lockedOrder.id}:cod`,
        amountCents: lockedOrder.totalCents,
        currency: lockedOrder.currency.trim() || 'USD',
        status: 'processing',
        paymentClassification: 'real_external',
        verificationStatus: 'unverified',
        providerEvidenceStatus: 'none',
        externalReference: `COD-${lockedOrder.orderNumber}`
      });

      const [nextOrder] = await tx
        .update(orders)
        .set({
          status: 'paid',
          paidAt: null,
          unpaidExpiresAt: null,
          isCod: true,
          codAmountCents: lockedOrder.totalCents,
          codStatus: 'pending_collection',
          codNotes: body.note ?? null,
          paymentClassification: 'real_external',
          verificationStatus: 'unverified',
          providerEvidenceStatus: 'none',
          updatedAt: now
        })
        .where(eq(orders.id, lockedOrder.id))
        .returning();

      await tx.insert(orderStatusEvents).values({
        merchantId: lockedOrder.merchantId,
        orderId: lockedOrder.id,
        fromStatus: 'pending_payment',
        toStatus: 'paid',
        actorType: 'customer',
        actorId: auth.customerId,
        note: `Cash on Delivery confirmed ($${(lockedOrder.totalCents / 100).toFixed(2)} to collect on delivery)`
      });

      const [customerCart] = await tx
        .select({ id: carts.id })
        .from(carts)
        .where(
          and(
            eq(carts.merchantId, lockedOrder.merchantId),
            eq(carts.customerId, lockedOrder.customerId)
          )
        )
        .limit(1);

      if (customerCart) {
        await tx.delete(cartItems).where(eq(cartItems.cartId, customerCart.id));
      }

      await ensureOrderOperationalArtifacts(tx, {
        merchantId: lockedOrder.merchantId,
        orderId: lockedOrder.id
      });

      await ensureOrderReceiptSnapshot(tx, {
        merchantId: lockedOrder.merchantId,
        orderId: lockedOrder.id,
        documentType: 'receipt',
        issuedByUserId: null
      });

      if (lockedOrder.pickupLocationId) {
        await createPendingAssignmentForOrder(tx, {
          merchantId: lockedOrder.merchantId,
          orderId: lockedOrder.id,
          branchId: lockedOrder.pickupLocationId,
          actorUserId: null
        });
      }

      await enqueueOrderStatusNotifications(tx, {
        merchantId: lockedOrder.merchantId,
        orderId: lockedOrder.id,
        status: 'paid',
        dedupeKey: `cod:${lockedOrder.id}:confirmed`,
        appBaseUrl
      });

      realtimeNotice = {
        merchantId: lockedOrder.merchantId,
        pickupLocationId: lockedOrder.pickupLocationId,
        orderId: lockedOrder.id,
        orderNumber: lockedOrder.orderNumber,
        customerId: lockedOrder.customerId,
        updatedAt: now.toISOString()
      };

      return nextOrder!;
    });

    if (realtimeNotice) {
      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        ...(realtimeNotice as {
          merchantId: string;
          pickupLocationId: string | null;
          orderId: string;
          orderNumber: string;
          customerId: string;
          updatedAt: string;
        }),
        status: 'paid'
      });
    }

    const dto = await loadOrderDtoById(db, updated.id, true, merchant.merchantId, true);
    return { order: dto };
  });

  fastify.post('/api/checkout/cod', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(confirmCheckoutCodSchema, request.body);

    const { note, ...orderInput } = body;
    let realtimeNotice: {
      merchantId: string;
      pickupLocationId: string | null;
      orderId: string;
      orderNumber: string;
      customerId: string;
      updatedAt: string;
    } | null = null;

    const created = await db.transaction(async (tx) => {
      const now = new Date();
      const snapshot = await prepareValidatedCheckoutSnapshot(tx, {
        merchant,
        auth,
        body: orderInput,
        env,
        now
      });

      if (snapshot.fulfillmentMode !== 'delivery') {
        throw badRequest(
          'COD_DELIVERY_ONLY',
          'Cash on Delivery is only available for delivery orders.'
        );
      }

      const insertedOrder = await insertOrderFromPreparedData(tx, {
        snapshot,
        status: 'paid',
        verificationStatus: 'unverified',
        providerEvidenceStatus: 'none',
        paidAt: null,
        verifiedAt: null,
        isCod: true,
        codNote: note ?? null,
        statusEventActorType: 'customer',
        statusEventActorId: auth.customerId,
        statusEventNote: `Cash on Delivery confirmed ($${(snapshot.totalCents / 100).toFixed(2)} to collect on delivery)`,
        allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
        createOperationalArtifacts: true,
        finalizePaidLoyaltyMilestone: false,
        now
      });

      if (insertedOrder.totalCents > 0) {
        await tx.insert(payments).values({
          merchantId: insertedOrder.merchantId,
          orderId: insertedOrder.id,
          provider: 'cod',
          idempotencyKey: `order:${insertedOrder.id}:cod`,
          amountCents: insertedOrder.totalCents,
          currency: insertedOrder.currency.trim() || 'USD',
          status: 'processing',
          paymentClassification: 'real_external',
          verificationStatus: 'unverified',
          providerEvidenceStatus: 'none',
          externalReference: `COD-${insertedOrder.orderNumber}`
        });
      }

      await enqueueOrderStatusNotifications(tx, {
        merchantId: insertedOrder.merchantId,
        orderId: insertedOrder.id,
        status: 'paid',
        dedupeKey: `cod:${insertedOrder.id}:confirmed`,
        appBaseUrl
      });

      realtimeNotice = {
        merchantId: insertedOrder.merchantId,
        pickupLocationId: insertedOrder.pickupLocationId,
        orderId: insertedOrder.id,
        orderNumber: insertedOrder.orderNumber,
        customerId: insertedOrder.customerId,
        updatedAt: now.toISOString()
      };

      return insertedOrder;
    });

    if (realtimeNotice) {
      realtimeHub?.publishOrderEvent({
        type: 'order.created',
        ...(realtimeNotice as {
          merchantId: string;
          pickupLocationId: string | null;
          orderId: string;
          orderNumber: string;
          customerId: string;
          updatedAt: string;
        }),
        status: 'paid'
      });
    }

    const dto = await loadOrderDtoById(db, created.id, true, merchant.merchantId, true);
    return reply.status(201).send({ order: dto });
  });

  fastify.post('/api/checkout/stripe-session', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(createOrderSchema, request.body);

    const now = new Date();
    const snapshot = await db.transaction((tx) =>
      prepareValidatedCheckoutSnapshot(tx, {
        merchant,
        auth,
        body,
        env,
        now
      })
    );

    if (snapshot.totalCents < 50) {
      throw badRequest(
        'AMOUNT_BELOW_STRIPE_MINIMUM',
        'Order total must be at least $0.50 USD for Stripe Sandbox processing.'
      );
    }

    if (!stripeGateway.createCheckoutSession) {
      throw badRequest(
        'STRIPE_CHECKOUT_SESSIONS_UNSUPPORTED',
        'Stripe Checkout Sessions API is not configured on this gateway.'
      );
    }

    const [customerRow] = await db
      .select({ email: authUsers.email })
      .from(customers)
      .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
      .where(eq(customers.id, auth.customerId))
      .limit(1);
    const rawCustomerEmail = customerRow?.email?.trim() ?? '';
    const resolvedCustomerEmail =
      rawCustomerEmail.includes('@') && rawCustomerEmail.includes('.')
        ? rawCustomerEmail
        : `guest+${auth.customerId.slice(0, 8)}@kampotcoffee.com`;

    const checkoutSessionId = randomUUID();
    const sessionOrderRef = `CHK-${checkoutSessionId.slice(0, 8).toUpperCase()}`;
    const idempotencyKey = `checkout-session:${checkoutSessionId}:stripe`;
    const baseOrigin = (
      appBaseUrl ||
      env.FRONTEND_ORIGINS[0] ||
      'http://localhost:5173'
    ).replace(/\/$/, '');
    const returnUrl = `${baseOrigin}/checkout?checkoutSessionId=${checkoutSessionId}&stripeReturn=1`;

    const session = await stripeGateway.createCheckoutSession({
      amountCents: snapshot.totalCents,
      currency: 'USD',
      orderId: checkoutSessionId,
      orderNumber: sessionOrderRef,
      checkoutSessionId,
      customerId: auth.customerId,
      customerEmail: resolvedCustomerEmail,
      idempotencyKey,
      returnUrl
    });

    if (!session.clientSecret) {
      throw new Error('Stripe Checkout Session did not return a client_secret.');
    }

    await db.insert(checkoutPaymentSessions).values({
      id: checkoutSessionId,
      merchantId: merchant.merchantId,
      customerId: auth.customerId,
      sourcePlatform: auth.platform,
      provider: 'stripe',
      status: 'requires_action',
      amountCents: snapshot.totalCents,
      currency: 'USD',
      stripeSessionId: session.id,
      stripePaymentIntentId: session.paymentIntentId ?? null,
      clientSecret: session.clientSecret,
      snapshotJson: snapshot as unknown as Record<string, unknown>,
      expiresAt: new Date(now.getTime() + 30 * 60_000)
    });

    const response: CheckoutStripeSessionResponseDto = {
      checkoutSessionId,
      paymentId: checkoutSessionId,
      sessionId: session.id,
      clientSecret: session.clientSecret,
      amountCents: snapshot.totalCents,
      currency: 'USD',
      sandbox: true
    };
    return response;
  });

  fastify.post<{ Params: { sessionId: string } }>(
    '/api/checkout/sessions/:sessionId/stripe-confirm',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const sessionId = parseUuid(request.params.sessionId, 'sessionId');

      const [sessionRow] = await db
        .select()
        .from(checkoutPaymentSessions)
        .where(
          and(
            eq(checkoutPaymentSessions.id, sessionId),
            eq(checkoutPaymentSessions.merchantId, merchant.merchantId),
            eq(checkoutPaymentSessions.customerId, auth.customerId),
            eq(checkoutPaymentSessions.provider, 'stripe')
          )
        )
        .limit(1);

      if (!sessionRow) {
        throw notFound('CHECKOUT_SESSION_NOT_FOUND', 'Checkout session not found.');
      }

      if (sessionRow.orderId) {
        const dto = await loadOrderDtoById(
          db,
          sessionRow.orderId,
          true,
          merchant.merchantId,
          true,
          true
        );
        return {
          confirmed: Boolean(
            dto && ['paid', 'preparing', 'ready_for_pickup', 'completed'].includes(dto.status)
          ),
          order: dto
        };
      }

      let verifiedPayment: {
        verifiedRef: string;
        stripePaymentIntentId: string | null;
        sourceLabel: string;
      } | null = null;

      if (sessionRow.stripeSessionId && stripeGateway.retrieveCheckoutSession) {
        const remoteSession = await stripeGateway.retrieveCheckoutSession(sessionRow.stripeSessionId);
        if (remoteSession.status === 'complete' && remoteSession.paymentStatus === 'paid') {
          if (remoteSession.amountTotal !== sessionRow.amountCents) {
            request.log.error(
              {
                expectedCents: sessionRow.amountCents,
                receivedCents: remoteSession.amountTotal,
                sessionId: remoteSession.id
              },
              'Stripe CheckoutSession amount mismatch during checkout stripe-confirm'
            );
            throw badRequest('AMOUNT_MISMATCH', 'Payment amount mismatch.');
          }
          verifiedPayment = {
            verifiedRef: remoteSession.paymentIntentId ?? remoteSession.id,
            stripePaymentIntentId: remoteSession.paymentIntentId,
            sourceLabel: 'Stripe Checkout Session'
          };
        }
      }

      if (!verifiedPayment && sessionRow.stripePaymentIntentId) {
        const pi = await stripeGateway.retrievePaymentIntent(sessionRow.stripePaymentIntentId);
        if (pi.status === 'succeeded') {
          if (pi.amount !== sessionRow.amountCents) {
            request.log.error(
              {
                expectedCents: sessionRow.amountCents,
                receivedCents: pi.amount,
                paymentIntentId: pi.id
              },
              'Stripe PaymentIntent amount mismatch during checkout stripe-confirm'
            );
            throw badRequest('AMOUNT_MISMATCH', 'Payment amount mismatch.');
          }
          verifiedPayment = {
            verifiedRef: pi.id,
            stripePaymentIntentId: pi.id,
            sourceLabel: 'Stripe PaymentIntent'
          };
        }
      }

      if (!verifiedPayment) {
        return { confirmed: false, order: null };
      }

      const confirmedAt = new Date();
      const materialized = await db.transaction((tx) =>
        materializeCheckoutSessionOrderInTx(tx, {
          checkoutSessionId: sessionRow.id,
          provider: 'stripe',
          externalRef: verifiedPayment!.verifiedRef,
          stripePaymentIntentId: verifiedPayment!.stripePaymentIntentId,
          sourceLabel: verifiedPayment!.sourceLabel,
          now: confirmedAt,
          appBaseUrl,
          allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
        })
      );

      if (!materialized) {
        return { confirmed: false, order: null };
      }

      if (!materialized.alreadyMaterialized) {
        realtimeHub?.publishOrderEvent({
          type: 'order.created',
          merchantId: materialized.merchantId,
          pickupLocationId: materialized.pickupLocationId,
          orderId: materialized.orderId,
          orderNumber: materialized.orderNumber,
          customerId: materialized.customerId,
          status: 'paid',
          updatedAt: confirmedAt.toISOString()
        });
      }

      const updatedDto = await loadOrderDtoById(
        db,
        materialized.orderId,
        true,
        merchant.merchantId,
        true,
        true
      );
      return {
        confirmed: Boolean(
          updatedDto &&
            ['paid', 'preparing', 'ready_for_pickup', 'completed'].includes(updatedDto.status)
        ),
        order: updatedDto
      };
    }
  );

  fastify.post('/api/checkout/cutluy-session', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(createOrderSchema, request.body);

    const now = new Date();
    const snapshot = await db.transaction((tx) =>
      prepareValidatedCheckoutSnapshot(tx, {
        merchant,
        auth,
        body,
        env,
        now
      })
    );

    if (snapshot.totalCents < 1) {
      throw badRequest(
        'AMOUNT_BELOW_CUTLUY_MINIMUM',
        'Order total must be at least $0.01 USD for CutLuy KHQR payment.'
      );
    }

    if (!cutluyGateway.isConfigured()) {
      throw new AppError(
        503,
        'CUTLUY_NOT_CONFIGURED',
        'CutLuy KHQR payment is not configured on this server. Please use Stripe Sandbox.',
        { fallbackProvider: 'stripe' }
      );
    }

    const checkoutSessionId = randomUUID();
    const sessionOrderRef = `CHK-${checkoutSessionId.slice(0, 8).toUpperCase()}`;
    const idempotencyKey = `checkout-session:${checkoutSessionId}:cutluy`;

    const created = await cutluyGateway.createPayment({
      amountCents: snapshot.totalCents,
      orderId: checkoutSessionId,
      orderNumber: sessionOrderRef,
      customerId: auth.customerId,
      idempotencyKey
    });

    const mappedStatus = mapCutluyPaymentStatus(created.status);

    await db.insert(checkoutPaymentSessions).values({
      id: checkoutSessionId,
      merchantId: merchant.merchantId,
      customerId: auth.customerId,
      sourcePlatform: auth.platform,
      provider: 'cutluy',
      status: mappedStatus,
      amountCents: snapshot.totalCents,
      currency: created.currency || 'USD',
      cutluyPaymentId: created.id,
      checkoutUrl: created.checkoutUrl,
      qrString: created.qrString,
      snapshotJson: snapshot as unknown as Record<string, unknown>,
      expiresAt: new Date(now.getTime() + 30 * 60_000)
    });

    const cutluyRes: CheckoutCutluySessionResponseDto = {
      checkoutSessionId,
      paymentId: checkoutSessionId,
      cutluyPaymentId: created.id,
      status: mappedStatus,
      amountCents: snapshot.totalCents,
      currency: created.currency || 'USD',
      checkoutUrl: created.checkoutUrl,
      qrString: created.qrString
    };
    return cutluyRes;
  });

  fastify.get<{ Params: { sessionId: string } }>(
    '/api/checkout/sessions/:sessionId',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const sessionId = parseUuid(request.params.sessionId, 'sessionId');

      const [sessionRow] = await db
        .select()
        .from(checkoutPaymentSessions)
        .where(
          and(
            eq(checkoutPaymentSessions.id, sessionId),
            eq(checkoutPaymentSessions.merchantId, merchant.merchantId),
            eq(checkoutPaymentSessions.customerId, auth.customerId)
          )
        )
        .limit(1);

      if (!sessionRow) {
        throw notFound('CHECKOUT_SESSION_NOT_FOUND', 'Checkout session not found.');
      }

      const orderDto = sessionRow.orderId
        ? await loadOrderDtoById(db, sessionRow.orderId, true, merchant.merchantId, true, true)
        : null;

      const res: CheckoutSessionStatusDto = {
        session: {
          id: sessionRow.id,
          provider: sessionRow.provider as 'stripe' | 'cutluy',
          status: sessionRow.status as PaymentStatus | 'completed',
          amountCents: sessionRow.amountCents,
          currency: sessionRow.currency.trim() || 'USD',
          checkoutUrl: sessionRow.checkoutUrl,
          qrString: sessionRow.qrString,
          lastErrorCode: sessionRow.lastErrorCode,
          lastErrorMessage: sessionRow.lastErrorMessage,
          orderId: sessionRow.orderId
        },
        order: orderDto
      };
      return res;
    }
  );

  fastify.post<{ Params: { sessionId: string } }>(
    '/api/checkout/sessions/:sessionId/cancel',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const sessionId = parseUuid(request.params.sessionId, 'sessionId');

      const [sessionRow] = await db
        .select()
        .from(checkoutPaymentSessions)
        .where(
          and(
            eq(checkoutPaymentSessions.id, sessionId),
            eq(checkoutPaymentSessions.merchantId, merchant.merchantId),
            eq(checkoutPaymentSessions.customerId, auth.customerId)
          )
        )
        .limit(1);

      if (!sessionRow) {
        throw notFound('CHECKOUT_SESSION_NOT_FOUND', 'Checkout session not found.');
      }

      if (sessionRow.orderId) {
        throw conflict('ORDER_ALREADY_CREATED', 'Payment was already completed for this order.');
      }

      if (
        sessionRow.provider === 'stripe' &&
        sessionRow.stripePaymentIntentId &&
        ACTIVE_LOCAL_PAYMENT_STATUSES.has(sessionRow.status as PaymentStatus)
      ) {
        try {
          await stripeGateway.cancelPaymentIntent(sessionRow.stripePaymentIntentId);
        } catch (err) {
          request.log.warn(
            { err, paymentIntentId: sessionRow.stripePaymentIntentId },
            'Best-effort checkout session PaymentIntent cancel failed or was already terminal'
          );
        }
      }

      const [canceledRow] = await db
        .update(checkoutPaymentSessions)
        .set({
          status: 'canceled',
          updatedAt: new Date()
        })
        .where(and(eq(checkoutPaymentSessions.id, sessionRow.id), isNull(checkoutPaymentSessions.orderId)))
        .returning({ id: checkoutPaymentSessions.id });

      if (!canceledRow) {
        throw conflict('ORDER_ALREADY_CREATED', 'Payment was already completed for this order.');
      }

      return { ok: true };
    }
  );

  fastify.get('/api/staff/payments/cutluy-usage', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['orders.read', 'payments.read', 'merchant.integrations.read', 'merchant.settings.read']
    });
    if (!scoped) return;
    if (!cutluyGateway.isConfigured()) {
      const empty: CutluyUsageDto = {
        configured: false,
        plan: null,
        limit: null,
        used: null,
        remaining: null,
        periodStart: null,
        periodEnd: null
      };
      return empty;
    }

    const usage = await cutluyGateway.getUsage();
    const res: CutluyUsageDto = {
      configured: true,
      plan: usage.plan,
      limit: usage.limit,
      used: usage.used,
      remaining: usage.remaining,
      periodStart: usage.periodStart,
      periodEnd: usage.periodEnd
    };
    return res;
  });

  fastify.get<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/payment-verifications',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.read', 'orders.read']
      });
      if (!scoped) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');

      const [order] = await db
        .select({ id: orders.id, pickupLocationId: orders.pickupLocationId })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!order || !canAccessBranch(scoped.access, order.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      const verifications = await listOrderPaymentVerifications(
        db,
        scoped.merchant.merchantId,
        orderId
      );
      return { verifications };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/verify-payment',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'payments.verify'
      });
      if (!scoped) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const body = parseBody(verifyOrderPaymentSchema, request.body ?? {});

      const [existing] = await db
        .select({
          id: orders.id,
          pickupLocationId: orders.pickupLocationId
        })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      let outcome;
      try {
        outcome = await verifyOrderPayment(db, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          actorUserId: scoped.staff.staffUserId,
          externalReference: body.externalReference,
          note: body.note,
          allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
          appBaseUrl
        });
      } catch (err) {
        if (err instanceof PaymentVerificationError) {
          throw new AppError(err.statusCode, err.code, err.message);
        }
        throw err;
      }

      const updatedOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId);
      if (updatedOrder && outcome.statusChanged) {
        const [customerCart] = await db
          .select({ id: carts.id })
          .from(carts)
          .where(
            and(
              eq(carts.merchantId, scoped.merchant.merchantId),
              eq(carts.customerId, updatedOrder.customerId)
            )
          )
          .limit(1);
        if (customerCart) {
          await db.delete(cartItems).where(eq(cartItems.cartId, customerCart.id));
        }

        realtimeHub?.publishOrderEvent({
          type: 'order.updated',
          merchantId: scoped.merchant.merchantId,
          pickupLocationId: updatedOrder.pickupLocationId,
          orderId: updatedOrder.id,
          orderNumber: updatedOrder.orderNumber,
          customerId: updatedOrder.customerId,
          status: updatedOrder.status,
          updatedAt: updatedOrder.updatedAt
        });
      }

      return { verification: outcome.verification, order: updatedOrder };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/record-manual-payment',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'payments.record_manual'
      });
      if (!scoped) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const body = parseBody(recordManualPaymentSchema, request.body);

      const [existing] = await db
        .select({
          id: orders.id,
          pickupLocationId: orders.pickupLocationId
        })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      let outcome;
      try {
        outcome = await recordManualOrderPayment(db, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          actorUserId: scoped.staff.staffUserId,
          method: body.method,
          amountCents: body.amountCents,
          externalReference: body.externalReference,
          note: body.note,
          allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
          appBaseUrl
        });
      } catch (err) {
        if (err instanceof PaymentVerificationError) {
          throw new AppError(err.statusCode, err.code, err.message);
        }
        throw err;
      }

      const updatedOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId);
      if (updatedOrder && outcome.statusChanged) {
        const [customerCart] = await db
          .select({ id: carts.id })
          .from(carts)
          .where(
            and(
              eq(carts.merchantId, scoped.merchant.merchantId),
              eq(carts.customerId, updatedOrder.customerId)
            )
          )
          .limit(1);
        if (customerCart) {
          await db.delete(cartItems).where(eq(cartItems.cartId, customerCart.id));
        }

        realtimeHub?.publishOrderEvent({
          type: 'order.updated',
          merchantId: scoped.merchant.merchantId,
          pickupLocationId: updatedOrder.pickupLocationId,
          orderId: updatedOrder.id,
          orderNumber: updatedOrder.orderNumber,
          customerId: updatedOrder.customerId,
          status: updatedOrder.status,
          updatedAt: updatedOrder.updatedAt
        });
      }

      return reply.status(201).send({
        verification: outcome.verification,
        order: updatedOrder
      });
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/correct-payment',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'payments.correct'
      });
      if (!scoped) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const body = parseBody(correctOrderPaymentSchema, request.body);

      const [existing] = await db
        .select({
          id: orders.id,
          pickupLocationId: orders.pickupLocationId
        })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      let verification;
      try {
        verification = await correctOrderPaymentVerification(db, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          actorUserId: scoped.staff.staffUserId,
          action: body.action,
          note: body.note
        });
      } catch (err) {
        if (err instanceof PaymentVerificationError) {
          throw new AppError(err.statusCode, err.code, err.message);
        }
        throw err;
      }

      const updatedOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId);
      if (updatedOrder) {
        realtimeHub?.publishOrderEvent({
          type: 'order.updated',
          merchantId: scoped.merchant.merchantId,
          pickupLocationId: updatedOrder.pickupLocationId,
          orderId: updatedOrder.id,
          orderNumber: updatedOrder.orderNumber,
          customerId: updatedOrder.customerId,
          status: updatedOrder.status,
          updatedAt: updatedOrder.updatedAt
        });
      }

      return { verification, order: updatedOrder };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/payment-intent',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');

      const [order] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchant.merchantId)))
        .limit(1);

      if (!order || order.customerId !== auth.customerId) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      if (order.status !== 'pending_payment') {
        throw conflict(
          'ORDER_NOT_PAYABLE',
          `Order ${order.orderNumber} is currently ${order.status} and cannot accept payment.`
        );
      }

      if (order.totalCents < 50) {
        throw badRequest(
          'AMOUNT_BELOW_STRIPE_MINIMUM',
          'Order total must be at least $0.50 USD for Stripe Sandbox processing.'
        );
      }

      const existingPayments = await db
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt));

      if (existingPayments.some((p) => p.status === 'succeeded')) {
        throw conflict(
          'PAYMENT_ALREADY_SUCCEEDED',
          'Payment already succeeded and is awaiting webhook confirmation.'
        );
      }

      const latestStripe = existingPayments.find(
        (p) => p.provider === 'stripe' && p.stripePaymentIntentId !== null
      );
      if (
        latestStripe &&
        latestStripe.stripePaymentIntentId &&
        ACTIVE_LOCAL_PAYMENT_STATUSES.has(latestStripe.status as PaymentStatus) &&
        latestStripe.amountCents === order.totalCents
      ) {
        const remotePi = await stripeGateway.retrievePaymentIntent(
          latestStripe.stripePaymentIntentId
        );
        if (remotePi.status === 'succeeded') {
          throw conflict(
            'PAYMENT_ALREADY_SUCCEEDED',
            'Payment already succeeded and is awaiting webhook confirmation.'
          );
        }
        if (REUSABLE_PI_STATUSES.has(remotePi.status) && remotePi.clientSecret) {
          const mappedStatus = mapStripeIntentStatus(remotePi.status);
          if (mappedStatus !== latestStripe.status) {
            await db
              .update(payments)
              .set({ status: mappedStatus, updatedAt: new Date() })
              .where(eq(payments.id, latestStripe.id));
          }
          return {
            paymentId: latestStripe.id,
            paymentIntentId: remotePi.id,
            clientSecret: remotePi.clientSecret,
            amountCents: order.totalCents,
            currency: order.currency.trim(),
            sandbox: true
          };
        }
      }

      const attemptNum = existingPayments.length + 1;
      const idempotencyKey = `order:${order.id}:attempt:${attemptNum}`;

      const pi = await stripeGateway.createPaymentIntent({
        amountCents: order.totalCents,
        currency: order.currency.trim(),
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerId: order.customerId,
        idempotencyKey
      });

      if (!pi.clientSecret) {
        throw new Error('Stripe PaymentIntent did not return a client_secret.');
      }

      const [insertedPayment] = await db
        .insert(payments)
        .values({
          merchantId: order.merchantId,
          orderId: order.id,
          provider: 'stripe',
          stripePaymentIntentId: pi.id,
          idempotencyKey,
          amountCents: order.totalCents,
          currency: order.currency.trim(),
          status: mapStripeIntentStatus(pi.status),
          paymentClassification: 'real_external',
          verificationStatus: 'unverified',
          providerEvidenceStatus: 'none'
        })
        .returning({ id: payments.id });

      if (!insertedPayment) {
        throw new Error('Failed to persist payment attempt.');
      }

      const response: PaymentIntentResponseDto = {
        paymentId: insertedPayment.id,
        paymentIntentId: pi.id,
        clientSecret: pi.clientSecret,
        amountCents: order.totalCents,
        currency: order.currency.trim(),
        sandbox: true
      };
      return response;
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/stripe-checkout-session',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');

      const [order] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchant.merchantId)))
        .limit(1);

      if (!order || order.customerId !== auth.customerId) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      if (order.status !== 'pending_payment') {
        throw conflict(
          'ORDER_NOT_PAYABLE',
          `Order ${order.orderNumber} is currently ${order.status} and cannot accept payment.`
        );
      }

      if (order.totalCents < 50) {
        throw badRequest(
          'AMOUNT_BELOW_STRIPE_MINIMUM',
          'Order total must be at least $0.50 USD for Stripe Sandbox processing.'
        );
      }

      const existingPayments = await db
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt));

      if (existingPayments.some((p) => p.status === 'succeeded')) {
        throw conflict(
          'PAYMENT_ALREADY_SUCCEEDED',
          'Payment already succeeded and is awaiting webhook confirmation.'
        );
      }

      if (!stripeGateway.createCheckoutSession) {
        throw badRequest(
          'STRIPE_CHECKOUT_SESSIONS_UNSUPPORTED',
          'Stripe Checkout Sessions API is not configured on this gateway.'
        );
      }

      const latestCheckoutSessionPayment = existingPayments.find(
        (p) => p.provider === 'stripe' && p.stripePaymentIntentId?.startsWith('cs_')
      );
      if (
        latestCheckoutSessionPayment?.stripePaymentIntentId &&
        ACTIVE_LOCAL_PAYMENT_STATUSES.has(latestCheckoutSessionPayment.status as PaymentStatus) &&
        latestCheckoutSessionPayment.amountCents === order.totalCents &&
        stripeGateway.retrieveCheckoutSession
      ) {
        const remoteSession = await stripeGateway.retrieveCheckoutSession(
          latestCheckoutSessionPayment.stripePaymentIntentId
        );
        if (remoteSession.status === 'complete' && remoteSession.paymentStatus === 'paid') {
          throw conflict(
            'PAYMENT_ALREADY_SUCCEEDED',
            'Payment already succeeded and is awaiting webhook confirmation.'
          );
        }
        if (
          remoteSession.status === 'open' &&
          remoteSession.clientSecret &&
          remoteSession.amountTotal === order.totalCents
        ) {
          const response: StripeCheckoutSessionResponseDto = {
            paymentId: latestCheckoutSessionPayment.id,
            sessionId: remoteSession.id,
            clientSecret: remoteSession.clientSecret,
            amountCents: order.totalCents,
            currency: order.currency.trim(),
            sandbox: true
          };
          return response;
        }
      }

      const [customerRow] = await db
        .select({ email: authUsers.email })
        .from(customers)
        .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
        .where(eq(customers.id, auth.customerId))
        .limit(1);
      const rawCustomerEmail = customerRow?.email?.trim() ?? '';
      const resolvedCustomerEmail =
        rawCustomerEmail.includes('@') && rawCustomerEmail.includes('.')
          ? rawCustomerEmail
          : `guest+${order.customerId.slice(0, 8)}@kampotcoffee.com`;

      const attemptNum = existingPayments.length + 1;
      const idempotencyKey = `order:${order.id}:session:${attemptNum}`;
      const baseOrigin = (
        appBaseUrl ||
        env.FRONTEND_ORIGINS[0] ||
        'http://localhost:5173'
      ).replace(/\/$/, '');
      const returnUrl = `${baseOrigin}/orders/${order.id}?placed=1`;

      const session = await stripeGateway.createCheckoutSession({
        amountCents: order.totalCents,
        currency: order.currency.trim(),
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerId: order.customerId,
        customerEmail: resolvedCustomerEmail,
        idempotencyKey,
        returnUrl
      });

      if (!session.clientSecret) {
        throw new Error('Stripe Checkout Session did not return a client_secret.');
      }

      const [insertedPayment] = await db
        .insert(payments)
        .values({
          merchantId: order.merchantId,
          orderId: order.id,
          provider: 'stripe',
          stripePaymentIntentId: session.paymentIntentId ?? session.id,
          idempotencyKey,
          amountCents: order.totalCents,
          currency: order.currency.trim(),
          status: 'requires_action',
          paymentClassification: 'real_external',
          verificationStatus: 'unverified',
          providerEvidenceStatus: 'none'
        })
        .returning({ id: payments.id });

      if (!insertedPayment) {
        throw new Error('Failed to persist payment attempt.');
      }

      const response: StripeCheckoutSessionResponseDto = {
        paymentId: insertedPayment.id,
        sessionId: session.id,
        clientSecret: session.clientSecret,
        amountCents: order.totalCents,
        currency: order.currency.trim(),
        sandbox: true
      };
      return response;
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/stripe-confirm',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');

      const [order] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchant.merchantId)))
        .limit(1);

      if (!order || order.customerId !== auth.customerId) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      if (order.status !== 'pending_payment') {
        const dto = await loadOrderDtoById(db, order.id, true, merchant.merchantId, true, true);
        return {
          confirmed: ['paid', 'preparing', 'ready_for_pickup', 'completed'].includes(order.status),
          order: dto
        };
      }

      const stripePayments = await db
        .select()
        .from(payments)
        .where(and(eq(payments.orderId, order.id), eq(payments.provider, 'stripe')))
        .orderBy(desc(payments.createdAt));

      let verifiedPayment:
        | {
            paymentRow: typeof payments.$inferSelect;
            verifiedRef: string;
            sourceLabel: string;
          }
        | null = null;

      for (const candidate of stripePayments.slice(0, 3)) {
        const ref = candidate.stripePaymentIntentId;
        if (!ref) continue;

        if (ref.startsWith('cs_')) {
          if (!stripeGateway.retrieveCheckoutSession) continue;
          const session = await stripeGateway.retrieveCheckoutSession(ref);
          if (session.status === 'complete' && session.paymentStatus === 'paid') {
            if (session.amountTotal !== candidate.amountCents) {
              request.log.error(
                {
                  expectedCents: candidate.amountCents,
                  receivedCents: session.amountTotal,
                  sessionId: session.id
                },
                'Stripe CheckoutSession amount mismatch during stripe-confirm'
              );
              throw badRequest('AMOUNT_MISMATCH', 'Payment amount mismatch.');
            }
            verifiedPayment = {
              paymentRow: candidate,
              verifiedRef: session.paymentIntentId ?? session.id,
              sourceLabel: 'Stripe Checkout Session'
            };
            break;
          }
        } else {
          const pi = await stripeGateway.retrievePaymentIntent(ref);
          if (pi.status === 'succeeded') {
            if (pi.amount !== candidate.amountCents) {
              request.log.error(
                {
                  expectedCents: candidate.amountCents,
                  receivedCents: pi.amount,
                  paymentIntentId: pi.id
                },
                'Stripe PaymentIntent amount mismatch during stripe-confirm'
              );
              throw badRequest('AMOUNT_MISMATCH', 'Payment amount mismatch.');
            }
            verifiedPayment = {
              paymentRow: candidate,
              verifiedRef: pi.id,
              sourceLabel: 'Stripe PaymentIntent'
            };
            break;
          }
        }
      }

      if (!verifiedPayment) {
        const dto = await loadOrderDtoById(db, order.id, true, merchant.merchantId, true, true);
        return { confirmed: false, order: dto };
      }

      const confirmedAt = new Date();
      let postCommitPaidNotification:
        | {
            orderId: string;
            merchantId: string;
            pickupLocationId: string | null;
            orderNumber: string;
            customerId: string;
            sourcePlatform: string;
          }
        | null = null;

      await db.transaction(async (tx) => {
        const [lockedOrder] = await tx
          .select()
          .from(orders)
          .where(eq(orders.id, order.id))
          .for('update')
          .limit(1);

        if (!lockedOrder || lockedOrder.status !== 'pending_payment') {
          return;
        }

        const [freshPayment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.id, verifiedPayment!.paymentRow.id))
          .limit(1);

        postCommitPaidNotification = await finalizeStripePaidOrderInTx(tx, {
          eventId: verifiedPayment!.verifiedRef,
          paymentRow: freshPayment ?? verifiedPayment!.paymentRow,
          lockedOrder,
          sourceLabel: verifiedPayment!.sourceLabel,
          now: confirmedAt,
          appBaseUrl,
          allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
        });
      });

      const paidNotice = postCommitPaidNotification as
        | {
            orderId: string;
            merchantId: string;
            pickupLocationId: string | null;
            orderNumber: string;
            customerId: string;
            sourcePlatform: string;
          }
        | null;

      if (paidNotice) {
        realtimeHub?.publishOrderEvent({
          type: 'order.updated',
          merchantId: paidNotice.merchantId,
          pickupLocationId: paidNotice.pickupLocationId,
          orderId: paidNotice.orderId,
          orderNumber: paidNotice.orderNumber,
          customerId: paidNotice.customerId,
          status: 'paid',
          updatedAt: confirmedAt.toISOString()
        });
      }

      const updatedDto = await loadOrderDtoById(db, order.id, true, merchant.merchantId, true, true);
      return {
        confirmed: Boolean(
          updatedDto && ['paid', 'preparing', 'ready_for_pickup', 'completed'].includes(updatedDto.status)
        ),
        order: updatedDto
      };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/cutluy-payment',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');

      const [order] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchant.merchantId)))
        .limit(1);

      if (!order || order.customerId !== auth.customerId) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      if (order.status !== 'pending_payment') {
        throw conflict(
          'ORDER_NOT_PAYABLE',
          `Order ${order.orderNumber} is currently ${order.status} and cannot accept payment.`
        );
      }

      if (order.totalCents < 1) {
        throw badRequest(
          'AMOUNT_BELOW_CUTLUY_MINIMUM',
          'Order total must be at least $0.01 USD for CutLuy KHQR payment.'
        );
      }

      if (!cutluyGateway.isConfigured()) {
        throw new AppError(
          503,
          'CUTLUY_NOT_CONFIGURED',
          'CutLuy KHQR payment is not configured on this server. Please use Stripe Sandbox.',
          { fallbackProvider: 'stripe' }
        );
      }

      const existingPayments = await db
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt));

      if (existingPayments.some((p) => p.status === 'succeeded')) {
        throw conflict(
          'PAYMENT_ALREADY_SUCCEEDED',
          'Payment already succeeded and is awaiting webhook confirmation.'
        );
      }

      // Reuse active local CutLuy QR payment instead of polling GET /v1/payments/:id.
      const latestCutluy = existingPayments.find((p) => p.provider === 'cutluy');
      if (
        latestCutluy &&
        REUSABLE_CUTLUY_STATUSES.has(latestCutluy.status as PaymentStatus) &&
        latestCutluy.amountCents === order.totalCents &&
        latestCutluy.cutluyPaymentId &&
        latestCutluy.qrString &&
        latestCutluy.checkoutUrl
      ) {
        return {
          paymentId: latestCutluy.id,
          cutluyPaymentId: latestCutluy.cutluyPaymentId,
          status: latestCutluy.status as PaymentStatus,
          amountCents: latestCutluy.amountCents,
          currency: latestCutluy.currency.trim(),
          checkoutUrl: latestCutluy.checkoutUrl,
          qrString: latestCutluy.qrString
        };
      }

      const attemptNum = existingPayments.length + 1;
      const idempotencyKey = `order:${order.id}:cutluy:attempt:${attemptNum}`;

      const created = await cutluyGateway.createPayment({
        amountCents: order.totalCents,
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerId: order.customerId,
        idempotencyKey
      });

      const mappedStatus = mapCutluyPaymentStatus(created.status);

      const [insertedPayment] = await db
        .insert(payments)
        .values({
          merchantId: order.merchantId,
          orderId: order.id,
          provider: 'cutluy',
          stripePaymentIntentId: null,
          cutluyPaymentId: created.id,
          checkoutUrl: created.checkoutUrl,
          qrString: created.qrString,
          idempotencyKey,
          amountCents: order.totalCents,
          currency: created.currency || 'USD',
          status: mappedStatus,
          paymentClassification: 'real_external',
          verificationStatus: 'unverified',
          providerEvidenceStatus: 'webhook_pending'
        })
        .returning({ id: payments.id });

      if (!insertedPayment) {
        throw new Error('Failed to persist CutLuy payment attempt.');
      }

      const cutluyRes: CutluyPaymentResponseDto = {
        paymentId: insertedPayment.id,
        cutluyPaymentId: created.id,
        status: mappedStatus,
        amountCents: order.totalCents,
        currency: created.currency || 'USD',
        checkoutUrl: created.checkoutUrl,
        qrString: created.qrString
      };
      return cutluyRes;
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/cancel-unpaid',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');

      const [order] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchant.merchantId)))
        .limit(1);

      if (!order || order.customerId !== auth.customerId) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      if (order.status !== 'pending_payment') {
        throw conflict(
          'ORDER_CANNOT_BE_CANCELED',
          'Only unpaid pending orders can be canceled by the customer.'
        );
      }

      const [latestPayment] = await db
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt))
        .limit(1);

      if (
        latestPayment &&
        latestPayment.provider === 'stripe' &&
        latestPayment.stripePaymentIntentId &&
        ACTIVE_LOCAL_PAYMENT_STATUSES.has(latestPayment.status as PaymentStatus)
      ) {
        try {
          await stripeGateway.cancelPaymentIntent(latestPayment.stripePaymentIntentId);
        } catch (err) {
          request.log.warn(
            { err, paymentIntentId: latestPayment.stripePaymentIntentId },
            'Best-effort PaymentIntent cancel failed or was already terminal'
          );
        }
      }

      await db.transaction(async (tx) => {
        const now = new Date();
        const [updated] = await tx
          .update(orders)
          .set({
            status: 'canceled',
            preparationStatus: 'canceled',
            cancelReason: 'Canceled by customer prior to payment',
            updatedAt: now
          })
          .where(and(eq(orders.id, order.id), eq(orders.status, 'pending_payment')))
          .returning({ id: orders.id });

        if (!updated) {
          throw conflict('ORDER_STATUS_CHANGED', 'Order status changed concurrently.');
        }

        if (latestPayment && latestPayment.status !== 'succeeded') {
          await tx
            .update(payments)
            .set({ status: 'canceled', updatedAt: now })
            .where(eq(payments.id, latestPayment.id));
        }

        await tx
          .update(kdsOrderItemTickets)
          .set({ status: 'canceled', updatedAt: now })
          .where(eq(kdsOrderItemTickets.orderId, order.id));

        await syncOrderBranchStockLifecycle(tx, {
          merchantId: order.merchantId,
          orderId: order.id,
          phase: 'release_all',
          actorUserId: null
        });

        await releaseOrderLoyaltyAndPass(tx, {
          merchantId: order.merchantId,
          orderId: order.id,
          reason: 'Canceled by customer prior to payment',
          now
        });

        await tx.insert(orderStatusEvents).values({
          merchantId: order.merchantId,
          orderId: order.id,
          fromStatus: 'pending_payment',
          toStatus: 'canceled',
          actorType: 'customer',
          actorId: auth.customerId,
          note: 'Canceled by customer prior to payment'
        });
      });

      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: order.merchantId,
        pickupLocationId: order.pickupLocationId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerId: auth.customerId,
        status: 'canceled',
        updatedAt: new Date().toISOString()
      });
      if (order.pickupLocationId) {
        realtimeHub?.publishBranchAvailability({
          merchantId: order.merchantId,
          branchId: order.pickupLocationId,
          reason: 'order.unpaid_canceled'
        });
      }

      return { ok: true };
    }
  );

  // Encapsulated plugin so ONLY /api/webhooks/* receives unmodified raw Buffer body.
  fastify.register(async (webhookApp) => {
    webhookApp.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      (_req, body, done) => {
        done(null, body);
      }
    );

    webhookApp.post('/api/webhooks/stripe', async (request, reply) => {
      const signature = request.headers['stripe-signature'];
      if (typeof signature !== 'string' || signature.length === 0) {
        throw badRequest('MISSING_STRIPE_SIGNATURE', 'Missing Stripe-Signature header.');
      }

      if (!Buffer.isBuffer(request.body)) {
        throw badRequest('INVALID_WEBHOOK_BODY', 'Expected raw JSON payload buffer.');
      }

      let stripeWebhookSecret = env.STRIPE_WEBHOOK_SECRET;
      if (integrationResolver) {
        const stripeCfg = await integrationResolver.resolveProvider('stripe');
        if (stripeCfg.enabled && stripeCfg.secrets.webhook_secret?.trim()) {
          stripeWebhookSecret = stripeCfg.secrets.webhook_secret.trim();
        }
      }
      if (!stripeWebhookSecret) {
        throw badRequest(
          'STRIPE_WEBHOOK_SECRET_MISSING',
          'Stripe webhook signing secret is not configured.'
        );
      }

      let event: Stripe.Event;
      try {
        event = stripeGateway.constructWebhookEvent(
          request.body,
          signature,
          stripeWebhookSecret
        );
      } catch (err) {
        request.log.warn({ err }, 'Invalid Stripe webhook signature');
        return reply.status(400).send({
          error: {
            code: 'INVALID_STRIPE_SIGNATURE',
            message: 'Invalid Stripe webhook signature.',
            requestId: request.id
          }
        });
      }

      let postCommitPaidNotification:
        | {
            orderId: string;
            merchantId: string;
            pickupLocationId: string | null;
            orderNumber: string;
            customerId: string;
            sourcePlatform: string;
            eventType?: 'order.created' | 'order.updated';
          }
        | null = null;

      const outcome = await db.transaction(async (tx) => {
        const insertedEvent = await tx
          .insert(stripeWebhookEvents)
          .values({
            stripeEventId: event.id,
            eventType: event.type
          })
          .onConflictDoNothing({ target: stripeWebhookEvents.stripeEventId })
          .returning({ stripeEventId: stripeWebhookEvents.stripeEventId });

        if (insertedEvent.length === 0) {
          return 'duplicate' as const;
        }

          if (event.type === 'payment_intent.succeeded') {
            const pi = event.data.object as Stripe.PaymentIntent;
            const paymentRow = await findStripePaymentRowForIntent(tx, pi);

            if (!paymentRow) {
              const checkoutSession = await findStripeCheckoutSessionRowForIntent(tx, pi);
              if (!checkoutSession) {
                return 'ignored' as const;
              }
              if (pi.amount !== checkoutSession.amountCents) {
                request.log.error(
                  {
                    expectedCents: checkoutSession.amountCents,
                    receivedCents: pi.amount,
                    paymentIntentId: pi.id
                  },
                  'Stripe webhook PaymentIntent amount mismatch for checkout session'
                );
                throw badRequest('AMOUNT_MISMATCH', 'Payment amount mismatch.');
              }

              const now = new Date();
              const materialized = await materializeCheckoutSessionOrderInTx(tx, {
                checkoutSessionId: checkoutSession.id,
                provider: 'stripe',
                externalRef: pi.id,
                stripePaymentIntentId: pi.id,
                sourceLabel: 'Stripe PaymentIntent',
                now,
                appBaseUrl,
                allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
              });

              if (materialized && !materialized.alreadyMaterialized) {
                postCommitPaidNotification = {
                  orderId: materialized.orderId,
                  merchantId: materialized.merchantId,
                  pickupLocationId: materialized.pickupLocationId,
                  orderNumber: materialized.orderNumber,
                  customerId: materialized.customerId,
                  sourcePlatform: checkoutSession.sourcePlatform,
                  eventType: 'order.created'
                };
              }
              return 'processed' as const;
            }

            if (pi.amount !== paymentRow.amountCents) {
              request.log.error(
                {
                  expectedCents: paymentRow.amountCents,
                  receivedCents: pi.amount,
                  paymentIntentId: pi.id
                },
                'Stripe webhook PaymentIntent amount mismatch'
              );
              throw badRequest('AMOUNT_MISMATCH', 'Payment amount mismatch.');
            }

            const now = new Date();
            const [lockedOrder] = await tx
              .select()
              .from(orders)
              .where(eq(orders.id, paymentRow.orderId))
              .for('update')
              .limit(1);

            postCommitPaidNotification = await finalizeStripePaidOrderInTx(tx, {
              eventId: event.id,
              paymentRow,
              lockedOrder,
              sourceLabel: 'Stripe PaymentIntent',
              now,
              appBaseUrl,
              allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
            });
          } else if (event.type === 'checkout.session.completed') {
            const session = event.data.object as Stripe.Checkout.Session;
            const piId =
              typeof session.payment_intent === 'string'
                ? session.payment_intent
                : session.payment_intent?.id ?? null;

            let [paymentRow] = piId
              ? await tx
                  .select()
                  .from(payments)
                  .where(eq(payments.stripePaymentIntentId, piId))
                  .limit(1)
              : [];

            if (!paymentRow) {
              [paymentRow] = await tx
                .select()
                .from(payments)
                .where(eq(payments.stripePaymentIntentId, session.id))
                .limit(1);
            }

            if (!paymentRow && session.metadata?.orderId) {
              [paymentRow] = await tx
                .select()
                .from(payments)
                .where(eq(payments.orderId, session.metadata.orderId))
                .orderBy(desc(payments.createdAt))
                .limit(1);
            }

            if (!paymentRow) {
              const checkoutSession = await findStripeCheckoutSessionRowForCheckoutSession(
                tx,
                session,
                piId
              );
              if (!checkoutSession) {
                return 'ignored' as const;
              }
              if (
                typeof session.amount_total === 'number' &&
                session.amount_total !== checkoutSession.amountCents
              ) {
                request.log.error(
                  {
                    expectedCents: checkoutSession.amountCents,
                    receivedCents: session.amount_total,
                    sessionId: session.id
                  },
                  'Stripe webhook CheckoutSession amount mismatch for checkout session'
                );
                throw badRequest('AMOUNT_MISMATCH', 'Payment amount mismatch.');
              }
              if (piId && !checkoutSession.stripePaymentIntentId) {
                await tx
                  .update(checkoutPaymentSessions)
                  .set({ stripePaymentIntentId: piId, updatedAt: new Date() })
                  .where(eq(checkoutPaymentSessions.id, checkoutSession.id));
              }

              const now = new Date();
              const materialized = await materializeCheckoutSessionOrderInTx(tx, {
                checkoutSessionId: checkoutSession.id,
                provider: 'stripe',
                externalRef: piId ?? session.id,
                stripePaymentIntentId: piId ?? session.id,
                sourceLabel: 'Stripe Checkout Session',
                now,
                appBaseUrl,
                allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
              });

              if (materialized && !materialized.alreadyMaterialized) {
                postCommitPaidNotification = {
                  orderId: materialized.orderId,
                  merchantId: materialized.merchantId,
                  pickupLocationId: materialized.pickupLocationId,
                  orderNumber: materialized.orderNumber,
                  customerId: materialized.customerId,
                  sourcePlatform: checkoutSession.sourcePlatform,
                  eventType: 'order.created'
                };
              }
              return 'processed' as const;
            }

            if (
              typeof session.amount_total === 'number' &&
              session.amount_total !== paymentRow.amountCents
            ) {
              request.log.error(
                {
                  expectedCents: paymentRow.amountCents,
                  receivedCents: session.amount_total,
                  sessionId: session.id
                },
                'Stripe webhook CheckoutSession amount mismatch'
              );
              throw badRequest('AMOUNT_MISMATCH', 'Payment amount mismatch.');
            }

            const now = new Date();
            const [lockedOrder] = await tx
              .select()
              .from(orders)
              .where(eq(orders.id, paymentRow.orderId))
              .for('update')
              .limit(1);

            postCommitPaidNotification = await finalizeStripePaidOrderInTx(tx, {
              eventId: event.id,
              paymentRow,
              lockedOrder,
              sourceLabel: 'Stripe Checkout Session',
              now,
              appBaseUrl,
              allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
            });
        } else if (event.type === 'payment_intent.payment_failed') {
          const pi = event.data.object as Stripe.PaymentIntent;
          const paymentRow = await findStripePaymentRowForIntent(tx, pi);
          if (paymentRow && paymentRow.status !== 'succeeded') {
            await tx
              .update(payments)
              .set({
                status: 'failed',
                lastErrorCode: pi.last_payment_error?.code ?? 'payment_failed',
                lastErrorMessage:
                  pi.last_payment_error?.message ?? 'Simulated Stripe Sandbox payment failed.',
                updatedAt: new Date()
              })
              .where(eq(payments.id, paymentRow.id));
          } else if (!paymentRow) {
            const checkoutSession = await findStripeCheckoutSessionRowForIntent(tx, pi);
            if (checkoutSession && !checkoutSession.orderId && checkoutSession.status !== 'completed') {
              await tx
                .update(checkoutPaymentSessions)
                .set({
                  status: 'failed',
                  stripePaymentIntentId: checkoutSession.stripePaymentIntentId ?? pi.id,
                  lastErrorCode: pi.last_payment_error?.code ?? 'payment_failed',
                  lastErrorMessage:
                    pi.last_payment_error?.message ?? 'Simulated Stripe Sandbox payment failed.',
                  updatedAt: new Date()
                })
                .where(eq(checkoutPaymentSessions.id, checkoutSession.id));
            }
          }
        } else if (event.type === 'payment_intent.canceled') {
          const pi = event.data.object as Stripe.PaymentIntent;
          const paymentRow = await findStripePaymentRowForIntent(tx, pi);
          if (paymentRow && paymentRow.status !== 'succeeded') {
            await tx
              .update(payments)
              .set({
                status: 'canceled',
                updatedAt: new Date()
              })
              .where(eq(payments.id, paymentRow.id));
          } else if (!paymentRow) {
            const checkoutSession = await findStripeCheckoutSessionRowForIntent(tx, pi);
            if (checkoutSession && !checkoutSession.orderId && checkoutSession.status !== 'completed') {
              await tx
                .update(checkoutPaymentSessions)
                .set({
                  status: 'canceled',
                  stripePaymentIntentId: checkoutSession.stripePaymentIntentId ?? pi.id,
                  updatedAt: new Date()
                })
                .where(eq(checkoutPaymentSessions.id, checkoutSession.id));
            }
          }
        }

        return 'processed' as const;
      });

      const paidNotice = postCommitPaidNotification as
        | {
            orderId: string;
            merchantId: string;
            pickupLocationId: string | null;
            orderNumber: string;
            customerId: string;
            sourcePlatform: string;
            eventType?: 'order.created' | 'order.updated';
          }
        | null;

      if (paidNotice) {
        realtimeHub?.publishOrderEvent({
          type: paidNotice.eventType ?? 'order.updated',
          merchantId: paidNotice.merchantId,
          pickupLocationId: paidNotice.pickupLocationId,
          orderId: paidNotice.orderId,
          orderNumber: paidNotice.orderNumber,
          customerId: paidNotice.customerId,
          status: 'paid',
          updatedAt: new Date().toISOString()
        });
      }

      if (outcome === 'duplicate') {
        return { received: true, duplicate: true };
      }
      return { received: true };
    });

    webhookApp.post('/api/webhooks/cutluy', async (request, reply) => {
      const signature = request.headers['x-cutluy-signature'];
      if (typeof signature !== 'string' || signature.trim().length === 0) {
        return reply.status(400).send({
          error: {
            code: 'MISSING_CUTLUY_SIGNATURE',
            message: 'Missing X-CutLuy-Signature header.',
            requestId: request.id
          }
        });
      }

      if (!Buffer.isBuffer(request.body)) {
        return reply.status(400).send({
          error: {
            code: 'INVALID_WEBHOOK_BODY',
            message: 'Expected raw JSON payload buffer.',
            requestId: request.id
          }
        });
      }

      const eventHeader =
        typeof request.headers['x-cutluy-event'] === 'string'
          ? request.headers['x-cutluy-event']
          : undefined;

      let cutluyWebhookSecret = env.CUTLUY_WEBHOOK_SECRET;
      if (integrationResolver) {
        const cutluyCfg = await integrationResolver.resolveProvider('cutluy');
        if (cutluyCfg.enabled && cutluyCfg.secrets.webhook_secret?.trim()) {
          cutluyWebhookSecret = cutluyCfg.secrets.webhook_secret.trim();
        }
      }

      let event;
      try {
        event = cutluyGateway.verifyAndParseWebhook({
          rawBody: request.body,
          signatureHeader: signature,
          eventHeader,
          webhookSecret: cutluyWebhookSecret
        });
      } catch (err) {
        request.log.warn({ err }, 'CutLuy webhook verification failed');
        if (err instanceof AppError) {
          return reply.status(err.statusCode).send({
            error: {
              code: err.code,
              message: err.message,
              requestId: request.id
            }
          });
        }
        return reply.status(400).send({
          error: {
            code: 'INVALID_CUTLUY_WEBHOOK',
            message: 'Invalid CutLuy webhook signature or payload.',
            requestId: request.id
          }
        });
      }

      let postCommitPaidNotification: { orderId: string } | null = null;
      let postCommitRealtimeEvent: OrderRealtimeEvent | null = null;

      const outcome = await db.transaction(async (tx) => {
        const insertedEvent = await tx
          .insert(cutluyWebhookEvents)
          .values({
            cutluyPaymentId: event.payment.id,
            eventType: event.type,
            eventId: event.id
          })
          .onConflictDoNothing({
            target: [cutluyWebhookEvents.cutluyPaymentId, cutluyWebhookEvents.eventType]
          })
          .returning({ id: cutluyWebhookEvents.id });

        if (insertedEvent.length === 0) {
          return 'duplicate' as const;
        }

        const [paymentRow] = await tx
          .select()
          .from(payments)
          .where(eq(payments.cutluyPaymentId, event.payment.id))
          .limit(1);

        if (!paymentRow) {
          const [checkoutSession] = await tx
            .select()
            .from(checkoutPaymentSessions)
            .where(eq(checkoutPaymentSessions.cutluyPaymentId, event.payment.id))
            .for('update')
            .limit(1);

          if (!checkoutSession) {
            return 'ignored' as const;
          }

          const now = new Date();
          if (event.type === 'payment.scanned') {
            // Never create or fulfill an order on payment.scanned.
            if (checkoutSession.status === 'created') {
              await tx
                .update(checkoutPaymentSessions)
                .set({ status: 'scanned', updatedAt: now })
                .where(eq(checkoutPaymentSessions.id, checkoutSession.id));
            }
            return 'processed' as const;
          }

          if (event.type === 'payment.expired') {
            if (!checkoutSession.orderId && checkoutSession.status !== 'completed') {
              await tx
                .update(checkoutPaymentSessions)
                .set({
                  status: 'expired',
                  lastErrorCode: 'payment_expired',
                  lastErrorMessage: 'CutLuy KHQR code expired before payment was completed.',
                  updatedAt: now
                })
                .where(eq(checkoutPaymentSessions.id, checkoutSession.id));
            }
            return 'processed' as const;
          }

          if (event.type === 'payment.failed') {
            if (!checkoutSession.orderId && checkoutSession.status !== 'completed') {
              await tx
                .update(checkoutPaymentSessions)
                .set({
                  status: 'failed',
                  lastErrorCode: 'payment_failed',
                  lastErrorMessage: 'CutLuy KHQR payment failed.',
                  updatedAt: now
                })
                .where(eq(checkoutPaymentSessions.id, checkoutSession.id));
            }
            return 'processed' as const;
          }

          if (event.type === 'payment.completed') {
            if (event.payment.status.trim().toLowerCase() !== 'paid') {
              throw badRequest(
                'INVALID_CUTLUY_PAYMENT_STATUS',
                `CutLuy completion webhook expected status "paid", received "${event.payment.status}".`
              );
            }
            const parsedAmount = Number(event.payment.amount);
            const receivedCents = Math.round(parsedAmount * 100);
            if (
              !Number.isFinite(parsedAmount) ||
              receivedCents <= 0 ||
              receivedCents !== checkoutSession.amountCents
            ) {
              request.log.error(
                {
                  expectedCents: checkoutSession.amountCents,
                  receivedCents,
                  cutluyPaymentId: event.payment.id
                },
                'CutLuy webhook payment amount mismatch for checkout session'
              );
              throw badRequest('AMOUNT_MISMATCH', 'CutLuy payment amount mismatch.');
            }

            const materialized = await materializeCheckoutSessionOrderInTx(tx, {
              checkoutSessionId: checkoutSession.id,
              provider: 'cutluy',
              externalRef: event.payment.id,
              cutluyPaymentId: event.payment.id,
              sourceLabel: 'CutLuy KHQR',
              now,
              appBaseUrl,
              allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
            });

            if (materialized && !materialized.alreadyMaterialized) {
              postCommitPaidNotification = { orderId: materialized.orderId };
              postCommitRealtimeEvent = {
                type: 'order.created',
                merchantId: materialized.merchantId,
                pickupLocationId: materialized.pickupLocationId,
                orderId: materialized.orderId,
                orderNumber: materialized.orderNumber,
                customerId: materialized.customerId,
                status: 'paid',
                updatedAt: now.toISOString()
              };
            }
            return 'processed' as const;
          }

          return 'ignored' as const;
        }

        const [orderRow] = await tx
          .select()
          .from(orders)
          .where(eq(orders.id, paymentRow.orderId))
          .for('update')
          .limit(1);

        if (!orderRow) {
          return 'ignored' as const;
        }

        const now = new Date();

        if (event.type === 'payment.scanned') {
          // Never fulfil on payment.scanned: customer opened KHQR in banking app but has not paid yet.
          if (paymentRow.status === 'created') {
            await tx
              .update(payments)
              .set({
                status: 'scanned',
                updatedAt: now
              })
              .where(eq(payments.id, paymentRow.id));
          }

          if (orderRow.status === 'pending_payment') {
            postCommitRealtimeEvent = {
              type: 'order.updated',
              merchantId: orderRow.merchantId,
              pickupLocationId: orderRow.pickupLocationId,
              orderId: orderRow.id,
              orderNumber: orderRow.orderNumber,
              customerId: orderRow.customerId,
              status: 'pending_payment',
              updatedAt: now.toISOString()
            };
          }
        } else if (event.type === 'payment.expired') {
          if (paymentRow.status !== 'succeeded') {
            await tx
              .update(payments)
              .set({
                status: 'expired',
                lastErrorCode: 'payment_expired',
                lastErrorMessage: 'CutLuy KHQR code expired before payment was completed.',
                updatedAt: now
              })
              .where(eq(payments.id, paymentRow.id));

            if (orderRow.status === 'pending_payment') {
              postCommitRealtimeEvent = {
                type: 'order.updated',
                merchantId: orderRow.merchantId,
                pickupLocationId: orderRow.pickupLocationId,
                orderId: orderRow.id,
                orderNumber: orderRow.orderNumber,
                customerId: orderRow.customerId,
                status: 'pending_payment',
                updatedAt: now.toISOString()
              };
            }
          }
        } else if (event.type === 'payment.failed') {
          if (paymentRow.status !== 'succeeded') {
            await tx
              .update(payments)
              .set({
                status: 'failed',
                lastErrorCode: 'payment_failed',
                lastErrorMessage: 'CutLuy KHQR payment failed.',
                providerEvidenceStatus: 'webhook_failed',
                providerEvidenceAt: now,
                updatedAt: now
              })
              .where(eq(payments.id, paymentRow.id));

            if (orderRow.status === 'pending_payment') {
              postCommitRealtimeEvent = {
                type: 'order.updated',
                merchantId: orderRow.merchantId,
                pickupLocationId: orderRow.pickupLocationId,
                orderId: orderRow.id,
                orderNumber: orderRow.orderNumber,
                customerId: orderRow.customerId,
                status: 'pending_payment',
                updatedAt: now.toISOString()
              };
            }
          }
        } else if (event.type === 'payment.completed') {
          if (event.payment.status.trim().toLowerCase() !== 'paid') {
            throw badRequest(
              'INVALID_CUTLUY_PAYMENT_STATUS',
              `CutLuy completion webhook expected status "paid", received "${event.payment.status}".`
            );
          }
          const parsedAmount = Number(event.payment.amount);
          const receivedCents = Math.round(parsedAmount * 100);
          if (
            !Number.isFinite(parsedAmount) ||
            receivedCents <= 0 ||
            receivedCents !== paymentRow.amountCents
          ) {
            request.log.error(
              {
                expectedCents: paymentRow.amountCents,
                receivedCents,
                cutluyPaymentId: event.payment.id
              },
              'CutLuy webhook payment amount mismatch'
            );
            throw badRequest('AMOUNT_MISMATCH', 'CutLuy payment amount mismatch.');
          }

          const preservedPaymentVerify =
            paymentRow.verificationStatus === 'staff_verified'
              ? 'staff_verified'
              : 'provider_evidence_received';

          await tx
            .update(payments)
            .set({
              status: 'succeeded',
              lastErrorCode: null,
              lastErrorMessage: null,
              paymentClassification: 'real_external',
              providerEvidenceStatus: 'webhook_completed',
              providerEvidenceAt: now,
              verificationStatus: preservedPaymentVerify,
              updatedAt: now
            })
            .where(eq(payments.id, paymentRow.id));

          const preservedOrderVerify =
            orderRow.verificationStatus === 'staff_verified'
              ? 'staff_verified'
              : 'provider_evidence_received';

          if (orderRow.status !== 'pending_payment') {
            await recordAuditLog(tx as unknown as AppDb, {
              merchantId: orderRow.merchantId,
              branchId: orderRow.pickupLocationId,
              actorType: 'system',
              action: 'payment.received_after_expiry_cancel',
              targetType: 'order',
              targetId: orderRow.id,
              metadata: {
                provider: 'cutluy',
                cutluyPaymentId: event.payment.id,
                orderStatus: orderRow.status
              }
            });
          }

          const [updatedOrder] =
            orderRow.status === 'pending_payment'
              ? await tx
                  .update(orders)
                  .set({
                    status: 'paid',
                    paidAt: orderRow.paidAt ?? now,
                    paymentClassification: 'real_external',
                    providerEvidenceStatus: 'webhook_completed',
                    providerEvidenceAt: now,
                    verificationStatus: preservedOrderVerify,
                    updatedAt: now
                  })
                  .where(and(eq(orders.id, paymentRow.orderId), eq(orders.status, 'pending_payment')))
                  .returning()
              : [];

          if (updatedOrder && orderRow.status === 'pending_payment') {
            await tx.insert(orderStatusEvents).values({
              merchantId: updatedOrder.merchantId,
              orderId: updatedOrder.id,
              fromStatus: 'pending_payment',
              toStatus: 'paid',
              actorType: 'cutluy_webhook',
              actorId: event.payment.id,
              note: 'CutLuy KHQR provider evidence received (awaiting staff verification)'
            });

            const [customerCart] = await tx
              .select({ id: carts.id })
              .from(carts)
              .where(
                and(
                  eq(carts.merchantId, updatedOrder.merchantId),
                  eq(carts.customerId, updatedOrder.customerId)
                )
              )
              .limit(1);

            if (customerCart) {
              await tx.delete(cartItems).where(eq(cartItems.cartId, customerCart.id));
            }

            await ensureOrderOperationalArtifacts(tx, {
              merchantId: updatedOrder.merchantId,
              orderId: updatedOrder.id
            });

            await ensureOrderReceiptSnapshot(tx, {
              merchantId: updatedOrder.merchantId,
              orderId: updatedOrder.id,
              documentType: 'receipt',
              issuedByUserId: null
            });

            if (updatedOrder.fulfillmentMode === 'delivery' && updatedOrder.pickupLocationId) {
              await createPendingAssignmentForOrder(tx, {
                merchantId: updatedOrder.merchantId,
                orderId: updatedOrder.id,
                branchId: updatedOrder.pickupLocationId,
                actorUserId: null
              });
            }

            await finalizePassAndLoyaltyForOrderMilestone(tx, {
              merchantId: updatedOrder.merchantId,
              orderId: updatedOrder.id,
              milestone: 'paid',
              actorUserId: null,
              allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
              now
            });

            await enqueueOrderStatusNotifications(tx, {
              merchantId: updatedOrder.merchantId,
              orderId: updatedOrder.id,
              status: 'paid',
              dedupeKey: `cutluy:${event.payment.id}:paid`,
              appBaseUrl
            });

            postCommitRealtimeEvent = {
              type: 'order.updated',
              merchantId: updatedOrder.merchantId,
              pickupLocationId: updatedOrder.pickupLocationId,
              orderId: updatedOrder.id,
              orderNumber: updatedOrder.orderNumber,
              customerId: updatedOrder.customerId,
              status: 'paid',
              updatedAt: now.toISOString()
            };
          }
        }

        return 'processed' as const;
      });

      if (postCommitRealtimeEvent) {
        realtimeHub?.publishOrderEvent(postCommitRealtimeEvent);
      }

      if (outcome === 'duplicate') {
        return { received: true, duplicate: true };
      }
      return { received: true };
    });
  });
}
