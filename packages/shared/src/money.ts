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
