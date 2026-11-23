import type { SupportedCurrency, SupportedLocale } from './enums.js';

/** Format integer USD cents as a currency string (e.g., 475 -> "$4.75"). */
export function formatUsdCents(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100);
  const remainder = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}$${dollars}.${remainder}`;
}

/** Format integer USD cents delta (e.g., 75 -> "+$0.75", 0 -> "+$0.00"). */
export function formatUsdDelta(cents: number): string {
  if (cents < 0) {
    return formatUsdCents(cents);
  }
  return `+${formatUsdCents(cents)}`;
}

/** Format integer KHR Riel amount (no decimal minor units in Cambodia retail). */
export function formatKhrRiel(riel: number): string {
  const negative = riel < 0;
  const rounded = Math.round(Math.abs(riel));
  const formatted = rounded.toLocaleString('en-US');
  return `${negative ? '-' : ''}${formatted} ៛`;
}

/** Format an integer minor-unit money amount for the requested currency and locale. */
export function formatMoney(
  amountMinor: number,
  currency: SupportedCurrency | string = 'USD',
  _locale: SupportedLocale | string = 'en'
): string {
  if (currency.toUpperCase() === 'KHR') {
    return formatKhrRiel(amountMinor);
  }
  return formatUsdCents(amountMinor);
}

/**
 * Convert USD cents into KHR Riel using an explicit exchange rate and rounding step
 * (defaults to 100 KHR, standard Cambodian retail rounding).
 */
export function convertUsdCentsToKhrRiel(
  usdCents: number,
  rateKhrPerUsd: number,
  roundingStep = 100
): number {
  if (!Number.isFinite(usdCents) || !Number.isFinite(rateKhrPerUsd) || rateKhrPerUsd <= 0) {
    return 0;
  }
  const rawRiel = (usdCents * rateKhrPerUsd) / 100;
  const step = roundingStep > 1 ? Math.round(roundingStep) : 1;
  return Math.round(rawRiel / step) * step;
}
