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

export interface StripeGateway {
  createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData>;
  retrievePaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData>;
  cancelPaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData>;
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

  constructWebhookEvent(
    rawBody: Buffer,
    signatureHeader: string,
    webhookSecret: string
  ): Stripe.Event {
    return this.stripe.webhooks.constructEvent(rawBody, signatureHeader, webhookSecret);
  }
}
