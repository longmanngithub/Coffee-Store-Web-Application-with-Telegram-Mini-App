import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import {
  RealCutluyGateway,
  parseCutluyWebhookPayload,
  verifyCutluyWebhookSignature
} from '../src/modules/payments/cutluyGateway.js';

function signCutluyPayload(rawBody: string | Buffer, secret: string, timestamp: number): string {
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const signed = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), bodyBuf]);
  const v1 = crypto.createHmac('sha256', secret).update(signed).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

describe('RealCutluyGateway & webhook cryptographic verification', () => {
  it('sends Bearer auth, decimal USD amount, reference_id, metadata, and idempotency_key on POST /v1/payments', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'PUETcMUOKStjZsCb123',
          status: 'pending',
          amount: '1.50',
          currency: 'USD',
          checkout_url: 'https://cutluy.com/pay/PUETcMUOKStjZsCb123',
          qr_string: '00020101021229...6304AB12'
        }),
        { status: 201, headers: { 'content-type': 'application/json' } }
      )
    );

    const gateway = new RealCutluyGateway({
      apiKey: 'ck_live_test_key',
      webhookSecret: 'whsec_cutluy_test',
      baseUrl: 'https://cutluy.com',
      fetchImpl: fetchMock
    });

    const created = await gateway.createPayment({
      amountCents: 150,
      orderId: 'order-uuid-1',
      orderNumber: 'KC-1024',
      customerId: 'cust-uuid-1',
      idempotencyKey: 'order:order-uuid-1:cutluy:attempt:1'
    });

    expect(created).toMatchObject({
      id: 'PUETcMUOKStjZsCb123',
      status: 'pending',
      amount: '1.50',
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/PUETcMUOKStjZsCb123',
      qrString: '00020101021229...6304AB12'
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://cutluy.com/v1/payments');
    expect(init?.method).toBe('POST');
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer ck_live_test_key');
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({
      amount: 1.5,
      reference_id: 'KC-1024',
      metadata: {
        orderId: 'order-uuid-1',
        orderNumber: 'KC-1024',
        customerId: 'cust-uuid-1'
      },
      idempotency_key: 'order:order-uuid-1:cutluy:attempt:1'
    });
  });

  it('reads single payment, payment list, and 30-day usage quota', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'pay_1',
            status: 'paid',
            amount: '4.75',
            currency: 'USD',
            checkout_url: 'https://cutluy.com/pay/pay_1',
            qr_string: '000201...'
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: 'pay_1',
              status: 'paid',
              amount: '4.75',
              currency: 'USD',
              checkout_url: 'https://cutluy.com/pay/pay_1',
              qr_string: '000201...'
            }
          ]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            plan: 'free',
            limit: 50,
            used: 14,
            remaining: 36,
            period_start: '2026-11-01T00:00:00Z',
            period_end: '2026-12-01T00:00:00Z'
          }),
          { status: 200 }
        )
      );

    const gateway = new RealCutluyGateway({
      apiKey: 'ck_live_test_key',
      webhookSecret: 'whsec_cutluy_test',
      fetchImpl: fetchMock
    });

    const single = await gateway.retrievePayment('pay_1');
    expect(single.status).toBe('paid');

    const list = await gateway.listPayments();
    expect(list).toHaveLength(1);

    const usage = await gateway.getUsage();
    expect(usage).toEqual({
      plan: 'free',
      limit: 50,
      used: 14,
      remaining: 36,
      periodStart: '2026-11-01T00:00:00Z',
      periodEnd: '2026-12-01T00:00:00Z'
    });
  });

  it('handles 402 quota_exceeded, 401 unauthorized, 403 account_suspended, and 429 rate_limited explicitly', async () => {
    const createGateway = (responseFactory: () => Response) =>
      new RealCutluyGateway({
        apiKey: 'ck_live_test_key',
        webhookSecret: 'whsec_cutluy_test',
        fetchImpl: vi.fn<typeof fetch>().mockImplementation(async () => responseFactory())
      });

    await expect(
      createGateway(
        () =>
          new Response(
            JSON.stringify({ error: 'quota_exceeded', message: 'Free tier limit reached' }),
            { status: 402 }
          )
      ).createPayment({
        amountCents: 150,
        orderId: 'o1',
        orderNumber: 'KC-1',
        customerId: 'c1',
        idempotencyKey: 'k1'
      })
    ).rejects.toMatchObject({
      statusCode: 402,
      code: 'CUTLUY_QUOTA_EXCEEDED',
      details: { fallbackProvider: 'stripe' }
    });

    await expect(
      createGateway(
        () =>
          new Response(JSON.stringify({ error: 'unauthorized', message: 'Invalid API key' }), {
            status: 401
          })
      ).getUsage()
    ).rejects.toMatchObject({
      statusCode: 502,
      code: 'CUTLUY_UNAUTHORIZED'
    });

    await expect(
      createGateway(
        () =>
          new Response(
            JSON.stringify({ error: 'account_suspended', message: 'Account suspended' }),
            { status: 403 }
          )
      ).getUsage()
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'CUTLUY_ACCOUNT_SUSPENDED'
    });

    const rateLimitFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'rate_limited', message: 'Too many requests' }), {
        status: 429,
        headers: { 'Retry-After': '45' }
      })
    );
    const rateLimitedGateway = new RealCutluyGateway({
      apiKey: 'ck_live_test_key',
      webhookSecret: 'whsec_cutluy_test',
      fetchImpl: rateLimitFetch
    });

    await expect(rateLimitedGateway.getUsage()).rejects.toMatchObject({
      statusCode: 429,
      code: 'CUTLUY_RATE_LIMITED',
      details: { retryAfterSeconds: 45 }
    });
    // Must not retry in a tight loop when Retry-After is large.
    expect(rateLimitFetch).toHaveBeenCalledTimes(1);
  });

  it('verifies raw-body HMAC signatures in constant time and rejects stale timestamps or re-serialized JSON', () => {
    const secret = 'cutluy_whsec_test_123';
    const rawJson = '{"id":"evt_1","type":"payment.completed","data":{"payment":{"id":"pay_99","status":"paid","amount":"2.50","currency":"USD"}}}';
    const rawBuffer = Buffer.from(rawJson, 'utf8');
    const now = 1_795_300_000;
    const validHeader = signCutluyPayload(rawBuffer, secret, now - 30);

    expect(
      verifyCutluyWebhookSignature({
        rawBody: rawBuffer,
        signatureHeader: validHeader,
        webhookSecret: secret,
        nowUnixSeconds: now
      })
    ).toBe(now - 30);

    const parsedEvent = parseCutluyWebhookPayload(rawBuffer, 'payment.completed');
    expect(parsedEvent.type).toBe('payment.completed');
    expect(parsedEvent.payment.id).toBe('pay_99');

    // Re-serializing with added whitespace breaks raw-body signature verification.
    const reserializedBuffer = Buffer.from(JSON.stringify(JSON.parse(rawJson), null, 2), 'utf8');
    expect(() =>
      verifyCutluyWebhookSignature({
        rawBody: reserializedBuffer,
        signatureHeader: validHeader,
        webhookSecret: secret,
        nowUnixSeconds: now
      })
    ).toThrowError(AppError);

    // Timestamp older than 5 minutes (301s) is rejected to prevent replays.
    const staleHeader = signCutluyPayload(rawBuffer, secret, now - 301);
    expect(() =>
      verifyCutluyWebhookSignature({
        rawBody: rawBuffer,
        signatureHeader: staleHeader,
        webhookSecret: secret,
        nowUnixSeconds: now
      })
    ).toThrow(/5-minute/i);

    // Wrong signature of identical 64-hex length fails timingSafeEqual.
    const wrongSig = `t=${now},v1=${'a'.repeat(64)}`;
    expect(() =>
      verifyCutluyWebhookSignature({
        rawBody: rawBuffer,
        signatureHeader: wrongSig,
        webhookSecret: secret,
        nowUnixSeconds: now
      })
    ).toThrow(/Invalid CutLuy webhook signature/i);
  });
});
