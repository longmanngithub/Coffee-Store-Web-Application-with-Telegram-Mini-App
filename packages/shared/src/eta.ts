export function estimateOrderPrepMinutes(totalDrinks: number, activeOrdersAhead = 0): number {
  const safeDrinks = Math.max(1, Math.round(totalDrinks));
  const safeAhead = Math.max(0, Math.round(activeOrdersAhead));
  const raw = 3 + safeDrinks * 2 + Math.min(10, safeAhead * 2);
  return Math.min(25, Math.max(4, raw));
}

export function formatEtaMinutesRange(minutes: number): string {
  const low = Math.max(1, Math.round(minutes));
  return `${low}–${low + 2} min`;
}
