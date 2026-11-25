import {
  DEFAULT_BRANCH_TIMEZONE,
  toBranchLocalDate,
  type DemandForecastDayDto,
  type DemandForecastHourlyShareDto,
  type DemandForecastReportDto
} from '@coffee/shared';

const ICT_OFFSET = '+07:00';

const WEEKDAY_LABELS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_LABELS_KM = ['អាទិត្យ', 'ច័ន្ទ', 'អង្គារ', 'ពុធ', 'ព្រហស្បតិ៍', 'សុក្រ', 'សៅរ៍'] as const;

export function addIctDays(localDate: string, deltaDays: number): string {
  const [y, m, d] = localDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays, 0, 0, 0));
  return dt.toISOString().slice(0, 10);
}

export function ictLocalDateToUtcStart(localDate: string): Date {
  return new Date(`${localDate}T00:00:00${ICT_OFFSET}`);
}

export function getIctWeekday(localDate: string): number {
  const [y, m, d] = localDate.split('-').map((n) => Number.parseInt(n, 10));
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

export function getIctHour(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: DEFAULT_BRANCH_TIMEZONE,
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const hh = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
  return Number.isFinite(hh) ? hh % 24 : 0;
}

export interface ReportingWindowBounds {
  fromDate: string;
  toDate: string;
  previousFromDate: string;
  previousToDate: string;
  daysCount: number;
  startUtc: Date;
  endUtcExclusive: Date;
  prevStartUtc: Date;
  prevEndUtcExclusive: Date;
  localDates: string[];
}

export function resolveReportingWindow(input: {
  fromDate?: string;
  toDate?: string;
  defaultDays?: number;
  now?: Date;
}): ReportingWindowBounds {
  const now = input.now ?? new Date();
  const todayIct = toBranchLocalDate(now, DEFAULT_BRANCH_TIMEZONE);
  const defaultDays = Math.max(1, input.defaultDays ?? 7);

  const rawTo = input.toDate ?? todayIct;
  const rawFrom = input.fromDate ?? addIctDays(rawTo, -(defaultDays - 1));
  const fromDate = rawFrom <= rawTo ? rawFrom : rawTo;
  const toDate = rawFrom <= rawTo ? rawTo : rawFrom;

  const startUtc = ictLocalDateToUtcStart(fromDate);
  const endUtcExclusive = ictLocalDateToUtcStart(addIctDays(toDate, 1));
  const daysCount = Math.max(
    1,
    Math.round((endUtcExclusive.getTime() - startUtc.getTime()) / 86_400_000)
  );

  const previousToDate = addIctDays(fromDate, -1);
  const previousFromDate = addIctDays(fromDate, -daysCount);
  const prevStartUtc = ictLocalDateToUtcStart(previousFromDate);
  const prevEndUtcExclusive = startUtc;

  const localDates: string[] = [];
  for (let i = 0; i < daysCount; i += 1) {
    localDates.push(addIctDays(fromDate, i));
  }

  return {
    fromDate,
    toDate,
    previousFromDate,
    previousToDate,
    daysCount,
    startUtc,
    endUtcExclusive,
    prevStartUtc,
    prevEndUtcExclusive,
    localDates
  };
}

export interface ForecastObservation {
  localDate: string;
  hour: number;
  itemCount: number;
}

export function buildDemandForecast(input: {
  branchId: string | null;
  branchName: string;
  observations: ForecastObservation[];
  targetStartDate: string;
  horizonDays: number;
  lookbackDays: number;
  windowStartDate: string;
  windowEndDate: string;
  minimumRequiredDays?: number;
}): DemandForecastReportDto {
  const minimumRequiredDays = input.minimumRequiredDays ?? 3;

  const dayTotals = new Map<string, { orders: number; items: number }>();
  const hourCounts = new Array<number>(24).fill(0);
  let totalSampleOrdersCount = 0;

  for (const obs of input.observations) {
    const cur = dayTotals.get(obs.localDate) ?? { orders: 0, items: 0 };
    cur.orders += 1;
    cur.items += Math.max(1, obs.itemCount);
    dayTotals.set(obs.localDate, cur);
    const h = Math.max(0, Math.min(23, obs.hour));
    hourCounts[h] = (hourCounts[h] ?? 0) + 1;
    totalSampleOrdersCount += 1;
  }

  const sampleDaysCount = dayTotals.size;
  const methodSummaryEn = `Comparable-weekday mean across the trailing ${input.lookbackDays} ICT days (${input.windowStartDate} to ${input.windowEndDate}), falling back to overall active-day mean when a specific weekday lacks samples.`;
  const methodSummaryKh = `មធ្យមភាគតាមថ្ងៃប្រហាក់ប្រហែលក្នុងរយៈពេល ${input.lookbackDays} ថ្ងៃចុងក្រោយ (${input.windowStartDate} ដល់ ${input.windowEndDate}) តាមម៉ោងភ្នំពេញ (ICT)។`;

  if (sampleDaysCount < minimumRequiredDays) {
    return {
      status: 'insufficient_history',
      isAdvisory: true,
      timezone: 'Asia/Phnom_Penh',
      branchId: input.branchId,
      branchName: input.branchName,
      horizonDays: input.horizonDays,
      lookbackDays: input.lookbackDays,
      windowStartDate: input.windowStartDate,
      windowEndDate: input.windowEndDate,
      sampleDaysCount,
      totalSampleOrdersCount,
      minimumRequiredDays,
      methodSummaryEn,
      methodSummaryKh,
      dailyForecasts: [],
      hourlyDistribution: [],
      advisoryNotesEn: `Advisory only: found ${sampleDaysCount} active business day(s) in the lookback window; at least ${minimumRequiredDays} comparable business days of verified/non-sandbox orders are required to estimate demand.`,
      advisoryNotesKh: `សម្រាប់តែការណែនាំ៖ មានទិន្នន័យសកម្មតែ ${sampleDaysCount} ថ្ងៃប៉ុណ្ណោះ។ ត្រូវការយ៉ាងតិច ${minimumRequiredDays} ថ្ងៃប្រវត្តិដើម្បីព្យាករណ៍តម្រូវការ។`
    };
  }

  const byWeekday = new Map<number, Array<{ orders: number; items: number }>>();
  const allDayValues: Array<{ orders: number; items: number }> = [];
  for (const [localDate, val] of dayTotals.entries()) {
    allDayValues.push(val);
    const wd = getIctWeekday(localDate);
    const list = byWeekday.get(wd) ?? [];
    list.push(val);
    byWeekday.set(wd, list);
  }

  const dailyForecasts: DemandForecastDayDto[] = [];
  for (let i = 0; i < input.horizonDays; i += 1) {
    const localDate = addIctDays(input.targetStartDate, i);
    const wd = getIctWeekday(localDate);
    const wdSamples = byWeekday.get(wd) ?? [];
    const usedFallbackAllDays = wdSamples.length === 0;
    const pool = usedFallbackAllDays ? allDayValues : wdSamples;

    const orderVals = pool.map((p) => p.orders);
    const itemVals = pool.map((p) => p.items);
    const expectedOrders = Math.round(orderVals.reduce((a, b) => a + b, 0) / pool.length);
    const expectedItems = Math.round(itemVals.reduce((a, b) => a + b, 0) / pool.length);
    const minOrders = Math.min(...orderVals);
    const maxOrders = Math.max(...orderVals);
    const suggestedBaristas = Math.max(1, Math.ceil(expectedOrders / 25));

    dailyForecasts.push({
      localDate,
      weekdayLabelEn: WEEKDAY_LABELS_EN[wd] ?? 'Day',
      weekdayLabelKh: WEEKDAY_LABELS_KM[wd] ?? 'ថ្ងៃ',
      comparableSampleDays: wdSamples.length,
      usedFallbackAllDays,
      expectedOrders,
      minOrders,
      maxOrders,
      expectedItems,
      suggestedBaristas,
      confidenceNoteEn: usedFallbackAllDays
        ? `No prior ${WEEKDAY_LABELS_EN[wd]} samples; estimated from ${sampleDaysCount} active days overall.`
        : `Based on ${wdSamples.length} prior ${WEEKDAY_LABELS_EN[wd]} business day(s).`,
      confidenceNoteKh: usedFallbackAllDays
        ? `មិនទាន់មានទិន្នន័យថ្ងៃ${WEEKDAY_LABELS_KM[wd]}មុនទេ; ប៉ាន់ស្មានពី ${sampleDaysCount} ថ្ងៃសកម្មសរុប។`
        : `ផ្អែកលើទិន្នន័យថ្ងៃ${WEEKDAY_LABELS_KM[wd]}មុនចំនួន ${wdSamples.length} ថ្ងៃ។`
    });
  }

  const hourlyDistribution: DemandForecastHourlyShareDto[] = hourCounts.map((count, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    avgOrders: Number((count / sampleDaysCount).toFixed(2)),
    sharePct:
      totalSampleOrdersCount > 0
        ? Number(((count / totalSampleOrdersCount) * 100).toFixed(1))
        : 0
  }));

  const peakHours = [...hourlyDistribution]
    .filter((h) => h.avgOrders > 0)
    .sort((a, b) => b.avgOrders - a.avgOrders)
    .slice(0, 3)
    .map((h) => h.label);

  return {
    status: 'ready',
    isAdvisory: true,
    timezone: 'Asia/Phnom_Penh',
    branchId: input.branchId,
    branchName: input.branchName,
    horizonDays: input.horizonDays,
    lookbackDays: input.lookbackDays,
    windowStartDate: input.windowStartDate,
    windowEndDate: input.windowEndDate,
    sampleDaysCount,
    totalSampleOrdersCount,
    minimumRequiredDays,
    methodSummaryEn,
    methodSummaryKh,
    dailyForecasts,
    hourlyDistribution,
    advisoryNotesEn: `Advisory staffing & prep guide based on ${sampleDaysCount} active ICT business day(s) (${totalSampleOrdersCount} non-sandbox orders). Peak ICT hours: ${peakHours.length > 0 ? peakHours.join(', ') : 'N/A'}.`,
    advisoryNotesKh: `ការណែនាំសម្រាប់រៀបចំបុគ្គលិក និងវត្ថុធាតុដើម ផ្អែកលើ ${sampleDaysCount} ថ្ងៃសកម្ម (${totalSampleOrdersCount} កម្ម៉ង់)។ ម៉ោងមមាញឹក (ICT): ${peakHours.length > 0 ? peakHours.join(', ') : 'គ្មាន'}។`
  };
}
