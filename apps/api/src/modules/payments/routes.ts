import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type Stripe from 'stripe';
import type { PaymentIntentResponseDto, PaymentStatus } from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  cartItems,
  carts,
  orders,
  orderStatusEvents,
  payments,
  stripeWebhookEvents
} from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { loadStoreSettings } from '../catalog/queries.js';
import { loadOrderDtoById, loadTelegramRecipient } from '../orders/queries.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import type { StripeGateway } from './gateway.js';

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

export function registerPaymentRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  stripeGateway: StripeGateway,
  telegramNotifier: TelegramNotifier,
  realtimeHub?: OrderRealtimeHub
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env);

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/payment-intent',
    async (request): Promise<PaymentIntentResponseDto> => {
      const auth = await authenticateCustomer(request);
      const orderId = parseUuid(request.params.orderId, 'orderId');

      const [order] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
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

      const latest = existingPayments[0];
      if (
        latest &&
        ACTIVE_LOCAL_PAYMENT_STATUSES.has(latest.status as PaymentStatus) &&
        latest.amountCents === order.totalCents
      ) {
        const remotePi = await stripeGateway.retrievePaymentIntent(latest.stripePaymentIntentId);
        if (remotePi.status === 'succeeded') {
          throw conflict(
            'PAYMENT_ALREADY_SUCCEEDED',
            'Payment already succeeded and is awaiting webhook confirmation.'
          );
        }
        if (REUSABLE_PI_STATUSES.has(remotePi.status) && remotePi.clientSecret) {
          const mappedStatus = mapStripeIntentStatus(remotePi.status);
          if (mappedStatus !== latest.status) {
            await db
              .update(payments)
              .set({ status: mappedStatus, updatedAt: new Date() })
              .where(eq(payments.id, latest.id));
          }
          return {
            paymentId: latest.id,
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
          orderId: order.id,
          stripePaymentIntentId: pi.id,
          idempotencyKey,
          amountCents: order.totalCents,
          currency: order.currency.trim(),
          status: mapStripeIntentStatus(pi.status)
        })
        .returning({ id: payments.id });

      if (!insertedPayment) {
        throw new Error('Failed to persist payment attempt.');
      }

      return {
        paymentId: insertedPayment.id,
        paymentIntentId: pi.id,
        clientSecret: pi.clientSecret,
        amountCents: order.totalCents,
        currency: order.currency.trim(),
        sandbox: true
      };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/cancel-unpaid',
    async (request) => {
      const auth = await authenticateCustomer(request);
      const orderId = parseUuid(request.params.orderId, 'orderId');

      const [order] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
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

      if (latestPayment && ACTIVE_LOCAL_PAYMENT_STATUSES.has(latestPayment.status as PaymentStatus)) {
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
        const [updated] = await tx
          .update(orders)
          .set({
            status: 'canceled',
            cancelReason: 'Canceled by customer prior to payment',
            updatedAt: new Date()
          })
          .where(and(eq(orders.id, order.id), eq(orders.status, 'pending_payment')))
          .returning({ id: orders.id });

        if (!updated) {
          throw conflict('ORDER_STATUS_CHANGED', 'Order status changed concurrently.');
        }

        if (latestPayment && latestPayment.status !== 'succeeded') {
          await tx
            .update(payments)
            .set({ status: 'canceled', updatedAt: new Date() })
            .where(eq(payments.id, latestPayment.id));
        }

        await tx.insert(orderStatusEvents).values({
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
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerId: auth.customerId,
        status: 'canceled',
        updatedAt: new Date().toISOString()
      });

      return { ok: true };
    }
  );

  // Encapsulated plugin so ONLY /api/webhooks/stripe receives unmodified raw Buffer body.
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

      let event: Stripe.Event;
      try {
        event = stripeGateway.constructWebhookEvent(
          request.body,
          signature,
          env.STRIPE_WEBHOOK_SECRET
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
        | { orderId: string; orderNumber: string; customerId: string; sourcePlatform: string }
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
          const [paymentRow] = await tx
            .select()
            .from(payments)
            .where(eq(payments.stripePaymentIntentId, pi.id))
            .limit(1);

          if (!paymentRow) {
            return 'ignored' as const;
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

          await tx
            .update(payments)
            .set({
              status: 'succeeded',
              lastErrorCode: null,
              lastErrorMessage: null,
              updatedAt: new Date()
            })
            .where(eq(payments.id, paymentRow.id));

          const now = new Date();
          const [updatedOrder] = await tx
            .update(orders)
            .set({
              status: 'paid',
              paidAt: now,
              updatedAt: now
            })
            .where(and(eq(orders.id, paymentRow.orderId), eq(orders.status, 'pending_payment')))
            .returning();

          if (updatedOrder) {
            await tx.insert(orderStatusEvents).values({
              orderId: updatedOrder.id,
              fromStatus: 'pending_payment',
              toStatus: 'paid',
              actorType: 'stripe_webhook',
              actorId: event.id,
              note: 'Stripe Sandbox payment confirmed'
            });

            const [customerCart] = await tx
              .select({ id: carts.id })
              .from(carts)
              .where(eq(carts.customerId, updatedOrder.customerId))
              .limit(1);

            if (customerCart) {
              await tx.delete(cartItems).where(eq(cartItems.cartId, customerCart.id));
            }

            postCommitPaidNotification = {
              orderId: updatedOrder.id,
              orderNumber: updatedOrder.orderNumber,
              customerId: updatedOrder.customerId,
              sourcePlatform: updatedOrder.sourcePlatform
            };
          }
        } else if (event.type === 'payment_intent.payment_failed') {
          const pi = event.data.object as Stripe.PaymentIntent;
          await tx
            .update(payments)
            .set({
              status: 'failed',
              lastErrorCode: pi.last_payment_error?.code ?? 'payment_failed',
              lastErrorMessage:
                pi.last_payment_error?.message ?? 'Simulated Stripe Sandbox payment failed.',
              updatedAt: new Date()
            })
            .where(eq(payments.stripePaymentIntentId, pi.id));
        } else if (event.type === 'payment_intent.canceled') {
          const pi = event.data.object as Stripe.PaymentIntent;
          await tx
            .update(payments)
            .set({
              status: 'canceled',
              updatedAt: new Date()
            })
            .where(eq(payments.stripePaymentIntentId, pi.id));
        }

        return 'processed' as const;
      });

      const paidNotice = postCommitPaidNotification as
        | { orderId: string; orderNumber: string; customerId: string; sourcePlatform: string }
        | null;

      if (paidNotice) {
        realtimeHub?.publishOrderEvent({
          type: 'order.updated',
          orderId: paidNotice.orderId,
          orderNumber: paidNotice.orderNumber,
          customerId: paidNotice.customerId,
          status: 'paid',
          updatedAt: new Date().toISOString()
        });
      }

      if (paidNotice && paidNotice.sourcePlatform === 'telegram') {
        const [recipient, fullOrder, store] = await Promise.all([
          loadTelegramRecipient(db, paidNotice.customerId),
          loadOrderDtoById(db, paidNotice.orderId, false),
          loadStoreSettings(db)
        ]);
        if (recipient) {
          await telegramNotifier.notifyOrderStatus({
            telegramUserId: recipient.telegramUserId,
            allowsWriteToPm: recipient.allowsWriteToPm,
            orderId: paidNotice.orderId,
            orderNumber: paidNotice.orderNumber,
            status: 'paid',
            pickupName: fullOrder?.pickupName,
            storeName: store.storeName,
            pickupAddress: store.pickupAddress,
            pickupInstructions: store.pickupInstructions,
            operatingHoursText: store.operatingHoursText,
            subtotalCents: fullOrder?.subtotalCents,
            totalCents: fullOrder?.totalCents,
            currency: fullOrder?.currency,
            createdAt: fullOrder?.createdAt,
            paidAt: fullOrder?.paidAt,
            items: fullOrder?.items.map((item) => ({
              productName: item.productName,
              quantity: item.quantity,
              lineTotalCents: item.lineTotalCents,
              modifiers: item.options.map((o) => o.optionLabel),
              specialInstructions: item.specialInstructions
            }))
          });
        }
      }

      if (outcome === 'duplicate') {
        return { received: true, duplicate: true };
      }
      return { received: true };
    });
  });
}
