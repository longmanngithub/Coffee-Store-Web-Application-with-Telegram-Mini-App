import Stripe from 'stripe';

export interface CreatePaymentIntentInput {
  amountCents: number;
  currency: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  idempotencyKey: string;
}

export interface StripePaymentIntentData {
  id: string;
  clientSecret: string | null;
  status: string;
  amount: number;
  currency: string;
}

export interface CreateCheckoutSessionInput {
  amountCents: number;
  currency: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerEmail?: string | null;
  returnUrl: string;
  idempotencyKey: string;
  checkoutSessionId?: string;
}

export interface StripeCheckoutSessionData {
  id: string;
  clientSecret: string | null;
  paymentIntentId: string | null;
  status: string;
  paymentStatus?: string;
  amountTotal: number;
  currency: string;
}

export interface StripeGateway {
  createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData>;
  retrievePaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData>;
  cancelPaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData>;
  createCheckoutSession?(input: CreateCheckoutSessionInput): Promise<StripeCheckoutSessionData>;
  retrieveCheckoutSession?(sessionId: string): Promise<StripeCheckoutSessionData>;
  constructWebhookEvent(
    rawBody: Buffer,
    signatureHeader: string,
    webhookSecret: string
  ): Stripe.Event;
}

export class RealStripeGateway implements StripeGateway {
  private readonly stripe: Stripe;

  constructor(stripeSecretKey: string) {
    if (!stripeSecretKey.startsWith('sk_test_')) {
      throw new Error('RealStripeGateway only permits Stripe Sandbox sk_test_ keys.');
    }
    this.stripe = new Stripe(stripeSecretKey);
  }

  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData> {
    const pi = await this.stripe.paymentIntents.create(
      {
        amount: input.amountCents,
        currency: input.currency.toLowerCase(),
        automatic_payment_methods: {
          enabled: true,
          allow_redirects: 'never'
        },
        description: `Kampot Coffee Pickup Order ${input.orderNumber} (Sandbox)`,
        metadata: {
          orderId: input.orderId,
          orderNumber: input.orderNumber,
          customerId: input.customerId,
          sandbox: 'true'
        }
      },
      { idempotencyKey: input.idempotencyKey }
    );

    return {
      id: pi.id,
      clientSecret: pi.client_secret,
      status: pi.status,
      amount: pi.amount,
      currency: pi.currency.toUpperCase()
    };
  }

  async retrievePaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData> {
    const pi = await this.stripe.paymentIntents.retrieve(paymentIntentId);
    return {
      id: pi.id,
      clientSecret: pi.client_secret,
      status: pi.status,
      amount: pi.amount,
      currency: pi.currency.toUpperCase()
    };
  }

  async cancelPaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData> {
    const pi = await this.stripe.paymentIntents.cancel(paymentIntentId);
    return {
      id: pi.id,
      clientSecret: pi.client_secret,
      status: pi.status,
      amount: pi.amount,
      currency: pi.currency.toUpperCase()
    };
  }

  async createCheckoutSession(input: CreateCheckoutSessionInput): Promise<StripeCheckoutSessionData> {
    const session = await this.stripe.checkout.sessions.create(
      {
        ui_mode: 'custom',
        mode: 'payment',
        return_url: input.returnUrl,
        ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
        line_items: [
          {
            price_data: {
              currency: input.currency.toLowerCase(),
              unit_amount: input.amountCents,
              product_data: {
                name: input.checkoutSessionId
                  ? 'Kampot Coffee Checkout (Sandbox)'
                  : `Kampot Coffee Order ${input.orderNumber} (Sandbox)`
              }
            },
            quantity: 1
          }
        ],
        metadata: {
          orderId: input.orderId,
          orderNumber: input.orderNumber,
          customerId: input.customerId,
          ...(input.checkoutSessionId ? { checkoutSessionId: input.checkoutSessionId } : {}),
          sandbox: 'true'
        },
        payment_intent_data: {
          description: input.checkoutSessionId
            ? 'Kampot Coffee Checkout (Sandbox)'
            : `Kampot Coffee Pickup Order ${input.orderNumber} (Sandbox)`,
          metadata: {
            orderId: input.orderId,
            orderNumber: input.orderNumber,
            customerId: input.customerId,
            ...(input.checkoutSessionId ? { checkoutSessionId: input.checkoutSessionId } : {}),
            sandbox: 'true'
          }
        }
      },
      { idempotencyKey: input.idempotencyKey }
    );

    return {
      id: session.id,
      clientSecret: session.client_secret,
      paymentIntentId:
        typeof session.payment_intent === 'string'
          ? session.payment_intent
          : (session.payment_intent?.id ?? null),
      status: session.status ?? 'open',
      paymentStatus: session.payment_status ?? undefined,
      amountTotal: session.amount_total ?? input.amountCents,
      currency: (session.currency ?? input.currency).toUpperCase()
    };
  }

  async retrieveCheckoutSession(sessionId: string): Promise<StripeCheckoutSessionData> {
    const session = await this.stripe.checkout.sessions.retrieve(sessionId);
    return {
      id: session.id,
      clientSecret: session.client_secret,
      paymentIntentId:
        typeof session.payment_intent === 'string'
          ? session.payment_intent
          : (session.payment_intent?.id ?? null),
      status: session.status ?? 'open',
      paymentStatus: session.payment_status ?? undefined,
      amountTotal: session.amount_total ?? 0,
      currency: (session.currency ?? 'usd').toUpperCase()
    };
  }

  constructWebhookEvent(
    rawBody: Buffer,
    signatureHeader: string,
    webhookSecret: string
  ): Stripe.Event {
    return this.stripe.webhooks.constructEvent(rawBody, signatureHeader, webhookSecret);
  }
}
