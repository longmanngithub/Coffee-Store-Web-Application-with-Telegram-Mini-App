import { CheckCircle2, MapPin, Printer, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  computeOrderReceiptSummary,
  formatUsdCents,
  type OrderDto,
  type StoreSettingsDto
} from '@coffee/shared';
import { buildMerchantPath, getActiveMerchantSlug } from '../lib/tenantPath.js';
import { Button } from './Button.js';

export function ReceiptPrinter({
  order,
  store,
  autoAnimate = false
}: {
  order: OrderDto;
  store?: StoreSettingsDto | null;
  autoAnimate?: boolean;
}) {
  const [printRun, setPrintRun] = useState(autoAnimate ? 1 : 0);
  const [isPrinting, setIsPrinting] = useState(autoAnimate);

  useEffect(() => {
    if (autoAnimate) {
      setPrintRun((n) => (n === 0 ? 1 : n));
      setIsPrinting(true);
    }
  }, [autoAnimate]);

  useEffect(() => {
    if (!isPrinting) return;
    const timer = window.setTimeout(() => {
      setIsPrinting(false);
    }, 1900);
    return () => window.clearTimeout(timer);
  }, [isPrinting, printRun]);

  function handleReplayPrint() {
    setIsPrinting(true);
    setPrintRun((n) => n + 1);
  }

  const placedDate = new Date(order.paidAt ?? order.createdAt).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  const totalDrinks = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const summary = computeOrderReceiptSummary(order);
  const isDeliveryOrder = order.fulfillmentMode === 'delivery';
  const recipientLabel =
    (isDeliveryOrder ? order.deliveryAddressSnapshot?.recipientName : null) || order.pickupName;

  return (
    <section className="space-y-4" aria-label="Order receipt">
      {/* Printer Housing Top */}
      <div className="mx-auto max-w-md">
        <div
          className="no-print relative z-10 rounded-t-2xl px-4 pb-3.5 pt-3 shadow-md"
          style={{
            background: 'linear-gradient(180deg, #1E2923 0%, #141C17 100%)',
            color: '#F2F6F3'
          }}
        >
          <div className="flex items-center justify-between gap-2 text-[0.75rem]">
            <div className="inline-flex items-center gap-2 font-medium">
              <span
                className={`h-2.5 w-2.5 rounded-full ${isPrinting ? 'printer-led-active' : ''}`}
                style={{
                  backgroundColor: isPrinting ? '#34D399' : '#1FA362'
                }}
                aria-hidden="true"
              />
              <span>{isPrinting ? 'Printing thermal receipt…' : 'Receipt printed'}</span>
            </div>
            <span className="font-mono-ticket text-[0.6875rem] uppercase tracking-wider opacity-70">
              POS · {order.orderNumber}
            </span>
          </div>

          {/* Paper Output Slot */}
          <div
            className="mt-2.5 h-2.5 w-full rounded-full"
            style={{
              backgroundColor: '#090D0A',
              boxShadow: 'inset 0 2px 4px rgba(0, 0, 0, 0.8)'
            }}
            aria-hidden="true"
          />
        </div>

        {/* Paper Chute (clips receipt while sliding out) */}
        <div className="receipt-chute relative -mt-1.5 overflow-hidden px-2.5 pb-3 pt-0.5">
          <div
            key={printRun}
            className={`receipt-print-area ${printRun > 0 ? 'receipt-paper-printing' : ''}`}
            style={{ ['--receipt-paper-bg' as string]: '#FFFFFF' }}
          >
            <div
              className="receipt-paper-card border-x border-t px-5 pb-5 pt-6 text-[#18201B] shadow-lg"
              style={{
                backgroundColor: '#FFFFFF',
                borderColor: '#E5E7EB'
              }}
            >
              {/* Receipt Header */}
              <div className="text-center">
                <div className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#E7F5ED] px-3 py-1 text-[0.75rem] font-semibold text-[#007A3D]">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{order.status === 'canceled' ? 'CANCELED RECEIPT' : 'ORDER CONFIRMED'}</span>
                </div>
                <h2 className="mt-2.5 text-[1.125rem] font-extrabold tracking-tight text-[#18201B]">
                  {order.pickupLocationName ?? store?.storeName ?? 'Kampot Coffee'}
                </h2>
                {order.pickupLocationAddress ?? store?.pickupAddress ? (
                  <p className="mt-0.5 text-[0.75rem] leading-snug text-[#5A665F]">
                    {order.pickupLocationAddress ?? store?.pickupAddress}
                  </p>
                ) : null}
                {store?.operatingHoursText ? (
                  <p className="text-[0.6875rem] text-[#7B8780]">{store.operatingHoursText}</p>
                ) : null}
              </div>

              <hr className="my-4 border-dashed border-[#D1D7D3]" />

              {/* Order Meta */}
              <div className="font-mono-ticket space-y-1.5 text-[0.75rem]">
                <div className="flex items-center justify-between">
                  <span className="text-[#626E66]">ORDER #</span>
                  <span className="text-[0.9375rem] font-bold text-[#007A3D]">
                    {order.orderNumber}
                  </span>
                </div>
                {order.receiptInvoice ? (
                  <div className="flex items-center justify-between">
                    <span className="text-[#626E66]">DOC #</span>
                    <span className="text-[#18201B]">
                      {order.receiptInvoice.invoiceNumber}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between">
                  <span className="text-[#626E66]">FULFILLMENT</span>
                  <span className="font-semibold text-[#18201B]">
                    {isDeliveryOrder ? 'Delivery' : 'Pickup'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#626E66]">
                    {isDeliveryOrder ? 'DELIVER TO' : 'PICKUP FOR'}
                  </span>
                  <span className="font-semibold text-[#18201B]">{recipientLabel}</span>
                </div>
                {isDeliveryOrder && order.deliveryAddressSnapshot ? (
                  <div className="flex items-start justify-between gap-3">
                    <span className="shrink-0 text-[#626E66]">DELIVERY ADDRESS</span>
                    <span className="text-right text-[#18201B]">
                      {order.deliveryAddressSnapshot.label} — {order.deliveryAddressSnapshot.addressLine}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between">
                  <span className="text-[#626E66]">DATE</span>
                  <span className="text-[#18201B]">{placedDate}</span>
                </div>
                {(order.status === 'paid' || order.status === 'preparing') && order.estimatedReadyAt ? (
                  <div className="flex items-center justify-between">
                    <span className="text-[#626E66]">
                      {isDeliveryOrder ? 'EST. DELIVERY' : 'EST. PICKUP'}
                    </span>
                    <span className="font-semibold text-[#007A3D]">
                      ~{order.estimatedPrepMinutes ?? 5} min ·{' '}
                      {new Date(order.estimatedReadyAt).toLocaleTimeString(undefined, {
                        hour: 'numeric',
                        minute: '2-digit'
                      })}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between">
                  <span className="text-[#626E66]">PAYMENT</span>
                  <span className="text-[#18201B]">{summary.receiptPaymentLabel}</span>
                </div>
              </div>

              <hr className="my-4 border-dashed border-[#D1D7D3]" />

              {/* Itemized Lines */}
              <div className="space-y-3">
                <div className="font-mono-ticket flex items-center justify-between text-[0.6875rem] font-semibold uppercase tracking-wider text-[#626E66]">
                  <span>ITEM ({totalDrinks})</span>
                  <span>AMOUNT</span>
                </div>
                {order.items.map((item) => (
                  <div key={item.id} className="space-y-0.5">
                    <div className="flex items-baseline justify-between gap-2 text-[0.875rem]">
                      <span className="font-semibold text-[#18201B]">
                        <span className="font-mono-ticket mr-1">{item.quantity}×</span>
                        {item.productName}
                        {item.bundleNameSnapshot ? (
                          <span className="ml-1.5 rounded bg-[#E7F5ED] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#007A3D]">
                            {item.bundleNameSnapshot}
                          </span>
                        ) : null}
                      </span>
                      <span className="font-mono-ticket shrink-0 font-semibold text-[#18201B]">
                        {formatUsdCents(item.lineTotalCents)}
                      </span>
                    </div>
                    {item.options.length > 0 ? (
                      <p className="pl-5 text-[0.75rem] leading-snug text-[#626E66]">
                        {item.options.map((o) => o.optionLabel).join(' · ')}
                      </p>
                    ) : null}
                    {item.specialInstructions ? (
                      <p className="ml-5 mt-1 rounded bg-[#F1F3EE] px-2 py-0.5 text-[0.75rem] italic text-[#39443D]">
                        Note: {item.specialInstructions}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>

              <hr className="my-4 border-dashed border-[#D1D7D3]" />

              {/* Totals */}
              <div className="font-mono-ticket space-y-1.5 text-[0.8125rem]">
                <div className="flex items-center justify-between text-[#626E66]">
                  <span>SUBTOTAL</span>
                  <span>{formatUsdCents(order.subtotalCents)}</span>
                </div>
                {(order.discountCents ?? 0) > 0 ? (
                  <div className="flex items-center justify-between text-[#007A3D]">
                    <span>ADJUSTMENT / DISCOUNT</span>
                    <span>-{formatUsdCents(order.discountCents ?? 0)}</span>
                  </div>
                ) : null}
                {(order.serviceChargeCents ?? 0) > 0 ? (
                  <div className="flex items-center justify-between text-[#626E66]">
                    <span>
                      {(order.pricingBreakdown?.serviceChargeLabel ?? 'SERVICE CHARGE').toUpperCase()}
                    </span>
                    <span>+{formatUsdCents(order.serviceChargeCents ?? 0)}</span>
                  </div>
                ) : null}
                {(order.exclusiveTaxCents ?? 0) > 0 ? (
                  <div className="flex items-center justify-between text-[#626E66]">
                    <span>TAX (EXCLUSIVE)</span>
                    <span>+{formatUsdCents(order.exclusiveTaxCents ?? 0)}</span>
                  </div>
                ) : null}
                {(order.inclusiveTaxCents ?? 0) > 0 ? (
                  <div className="flex items-center justify-between text-[#626E66]">
                    <span>INCL. TAX INCLUDED</span>
                    <span>{formatUsdCents(order.inclusiveTaxCents ?? 0)}</span>
                  </div>
                ) : null}
                {(order.tipCents ?? 0) > 0 ? (
                  <div className="flex items-center justify-between text-[#626E66]">
                    <span>BARISTA TIP</span>
                    <span>+{formatUsdCents(order.tipCents ?? 0)}</span>
                  </div>
                ) : null}
                {summary.passCoveredCents > 0 ? (
                  <div className="flex items-center justify-between text-[#007A3D]">
                    <span>
                      PASS COVERAGE
                      {summary.passDrinksCovered ? ` (${summary.passDrinksCovered} DRINK)` : ''}
                    </span>
                    <span>-{formatUsdCents(summary.passCoveredCents)}</span>
                  </div>
                ) : null}
                {summary.loyaltyDiscountCents > 0 ? (
                  <div className="flex items-center justify-between text-[#007A3D]">
                    <span>
                      LOYALTY DISCOUNT
                      {summary.redeemedPoints ? ` (${summary.redeemedPoints} PTS)` : ''}
                    </span>
                    <span>-{formatUsdCents(summary.loyaltyDiscountCents)}</span>
                  </div>
                ) : null}
                {summary.unattributedLegacyBenefitCents > 0 ? (
                  <div className="flex items-center justify-between text-[#007A3D]">
                    <span>PASS / REWARD CREDIT</span>
                    <span>-{formatUsdCents(summary.unattributedLegacyBenefitCents)}</span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between text-[#626E66]">
                  <span>{isDeliveryOrder ? 'DELIVERY FEE' : 'PICKUP FEE'}</span>
                  <span>
                    {isDeliveryOrder ? formatUsdCents(summary.deliveryFeeCents) : '$0.00'}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-dashed border-[#D1D7D3] pt-2 text-[1rem] font-bold text-[#18201B]">
                  <span>TOTAL</span>
                  <span style={{ color: '#D96B1B' }}>
                    {formatUsdCents(summary.netTotalCents)}
                    {summary.checkoutCurrency === 'KHR' && summary.khrTotalRiel !== null
                      ? ` (${summary.khrTotalRiel.toLocaleString('en-US')} ៛)`
                      : ''}
                  </span>
                </div>
                {(order.status === 'pending_payment' || summary.isZeroBalanceRedemption) ? (
                  <div className="flex items-center justify-between text-[0.75rem] text-[#626E66]">
                    <span>AMOUNT DUE</span>
                    <span className="font-semibold text-[#18201B]">
                      {formatUsdCents(summary.amountDueCents)}
                      {summary.checkoutCurrency === 'KHR'
                        ? ` (${(order.status === 'pending_payment' ? (summary.khrTotalRiel ?? 0) : 0).toLocaleString('en-US')} ៛)`
                        : ''}
                    </span>
                  </div>
                ) : null}
              </div>

              {/* Decorative Pickup Barcode (vector SVG so it prints cleanly in PDF/print mode) */}
              <div className="mt-5 flex flex-col items-center gap-1.5">
                <ReceiptBarcode />
                <span className="font-mono-ticket text-[0.6875rem] tracking-[0.22em] text-[#626E66]">
                  *{order.orderNumber}*
                </span>
                <p className="mt-1 text-center text-[0.75rem] text-[#626E66]">
                  {isDeliveryOrder
                    ? 'Share your delivery PIN with your courier at handoff.'
                    : 'Show this receipt at the pickup counter.'}
                </p>
              </div>
            </div>

            {/* Perforated Serrated Bottom Edge */}
            <div className="receipt-serrated-bottom" aria-hidden="true" />
          </div>
        </div>

        {/* Receipt Actions */}
        <div className="no-print mt-3 flex flex-wrap items-center justify-center gap-2.5">
          <Button variant="secondary" size="sm" onClick={handleReplayPrint}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>Replay Print</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Print / Save</span>
          </Button>
          {!isDeliveryOrder ? (
            <Link
              to={buildMerchantPath('/map', getActiveMerchantSlug())}
              className="inline-flex min-h-[40px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-full border px-3.5 py-2 text-[0.875rem] font-semibold transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--accent-tint)',
                borderColor: 'transparent',
                color: 'var(--accent-primary)'
              }}
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              <span>View Pickup Map</span>
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}

const BARCODE_WEIGHTS = [2, 1, 3, 1, 2, 1, 1, 3, 2, 1, 2, 3, 1, 2, 1, 3, 1, 2, 2, 1, 3, 1, 2];

function ReceiptBarcode() {
  const bars: Array<{ x: number; width: number }> = [];
  let cursor = 0;
  for (let i = 0; i < BARCODE_WEIGHTS.length; i++) {
    const w = BARCODE_WEIGHTS[i]! * 2.5;
    bars.push({ x: cursor, width: w });
    cursor += w + (i % 3 === 0 ? 3.5 : 2.5);
  }
  const totalWidth = Math.max(cursor - 2.5, 1);

  return (
    <svg
      viewBox={`0 0 ${totalWidth} 36`}
      className="h-9 w-full max-w-[210px] opacity-90"
      aria-hidden="true"
    >
      {bars.map((bar, idx) => (
        <rect key={idx} x={bar.x} y={0} width={bar.width} height={36} fill="#18201B" />
      ))}
    </svg>
  );
}
