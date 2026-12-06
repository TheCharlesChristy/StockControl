import type { DailyCostPoint } from "@stockcontrol/contracts";

/**
 * How many finished days the forecast learns from. Two weeks is long enough to
 * contain a quiet weekend and a busy weekday of each, and short enough to follow
 * a change in how the system is used.
 */
export const HISTORY_DAYS = 14;
/** Below this a "likely range" would be drawn through almost nothing. */
export const MIN_HISTORY_DAYS = 5;
export const SIMULATIONS = 2000;
/** The band holds the middle 8 in 10 simulated months. */
const BAND_LOW = 0.1;
const BAND_HIGH = 0.9;

export interface DayCost {
  readonly date: string;
  readonly hostingUsd: number;
  readonly aiUsd: number;
  readonly partial: boolean;
}

/**
 * Hosting and AI arrive as two separate series. Pairing them by date is what
 * lets the forecast keep a day's hosting and AI together, and a day one side
 * has no figure for counts as nothing from that side: the page says when one
 * half could not be read, so this never has to guess.
 */
export function mergeDaily(
  hosting: readonly DailyCostPoint[],
  ai: readonly DailyCostPoint[],
): readonly DayCost[] {
  const byDate = new Map<string, { hostingUsd: number; aiUsd: number; partial: boolean }>();
  for (const point of hosting) {
    byDate.set(point.date, { hostingUsd: point.costUsd, aiUsd: 0, partial: point.partial });
  }
  for (const point of ai) {
    const existing = byDate.get(point.date);
    byDate.set(point.date, {
      hostingUsd: existing?.hostingUsd ?? 0,
      aiUsd: point.costUsd,
      partial: (existing?.partial ?? false) || point.partial,
    });
  }
  return [...byDate.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, value]) => ({ date, ...value }));
}

const DAY_MS = 86_400_000;

function addDays(day: string, count: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + count * DAY_MS).toISOString().slice(0, 10);
}

/** Every day of the calendar month that `day` falls in, in order. */
export function daysOfMonth(day: string): readonly string[] {
  const first = `${day.slice(0, 7)}-01`;
  const result: string[] = [];
  for (
    let current = first;
    current.slice(0, 7) === first.slice(0, 7);
    current = addDays(current, 1)
  ) {
    result.push(current);
  }
  return result;
}

/** A small seeded generator, so the same figures always draw the same band. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function seedFrom(history: readonly DayCost[], today: string): number {
  let seed = Number(today.replaceAll("-", ""));
  for (const day of history) {
    seed =
      (Math.imul(seed, 31) + Math.round((day.hostingUsd * 7 + day.aiUsd * 13) * 1_000_000)) | 0;
  }
  return seed;
}

export interface MonthProjection {
  /** Every day of the month, so the chart's axis is the whole month, not what has happened. */
  readonly days: readonly string[];
  /** Index in `days` of today. */
  readonly todayIndex: number;
  /** Cumulative spend at the end of each day up to and including today. */
  readonly actualHostingUsd: readonly number[];
  readonly actualAiUsd: readonly number[];
  readonly spentSoFarUsd: number;
  readonly hostingSoFarUsd: number;
  readonly aiSoFarUsd: number;
  /** How many finished days the forecast learned from. */
  readonly historyDays: number;
  /** Null when there is too little history to forecast honestly. */
  readonly forecast: MonthForecast | null;
}

export interface MonthForecast {
  /**
   * Cumulative spend for each day after today, as the average of the
   * simulated months. Hosting and AI are averaged separately so they add up
   * exactly to the expected total.
   */
  readonly expectedHostingUsd: readonly number[];
  readonly expectedAiUsd: readonly number[];
  readonly lowUsd: readonly number[];
  readonly highUsd: readonly number[];
  readonly expectedEndUsd: number;
  readonly lowEndUsd: number;
  readonly highEndUsd: number;
}

export interface ProjectionInput {
  readonly daily: readonly DayCost[];
  /** The UTC day it is, `YYYY-MM-DD`. */
  readonly today: string;
  /** How much of today has gone, 0 to 1: today's figure is a part-day. */
  readonly fractionOfTodayElapsed: number;
}

function percentile(sorted: readonly number[], fraction: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
}

/**
 * Where the month is likely to end, by Monte Carlo resampling of real days.
 *
 * Each simulated month fills the days still to come by drawing past days at
 * random, hosting and AI of the same day together. Drawing real days rather
 * than fitting a curve matters here because AI cost is lumpy: it is nothing
 * on most days and a spike on a day someone presses its button, and an
 * average hides exactly the risk an Admin wants to see.
 *
 * It does not model growth or a weekly rhythm; two weeks of history cannot
 * support either, so the band is wider rather than the line cleverer.
 */
export function projectMonth(input: ProjectionInput): MonthProjection {
  const days = daysOfMonth(input.today);
  const todayIndex = days.indexOf(input.today);
  const inMonth = new Map(input.daily.map((day) => [day.date, day]));

  const actualHostingUsd: number[] = [];
  const actualAiUsd: number[] = [];
  let hosting = 0;
  let ai = 0;
  for (const day of days.slice(0, todayIndex + 1)) {
    hosting += inMonth.get(day)?.hostingUsd ?? 0;
    ai += inMonth.get(day)?.aiUsd ?? 0;
    actualHostingUsd.push(hosting);
    actualAiUsd.push(ai);
  }

  const history = input.daily
    .filter((day) => !day.partial && day.date < input.today)
    .slice(-HISTORY_DAYS);

  const base = {
    days,
    todayIndex,
    actualHostingUsd,
    actualAiUsd,
    spentSoFarUsd: hosting + ai,
    hostingSoFarUsd: hosting,
    aiSoFarUsd: ai,
    historyDays: history.length,
  };
  if (history.length < MIN_HISTORY_DAYS) {
    return { ...base, forecast: null };
  }

  const wholeDaysLeft = days.length - 1 - todayIndex;
  const remainderOfToday = Math.max(0, 1 - input.fractionOfTodayElapsed);
  // On the last day of the month there is no tomorrow, only the rest of today.
  const steps = Math.max(1, wholeDaysLeft);
  const random = mulberry32(seedFrom(history, input.today));

  const sumHosting = new Array<number>(steps).fill(0);
  const sumAi = new Array<number>(steps).fill(0);
  const totals: number[][] = Array.from({ length: steps }, () => []);

  for (let run = 0; run < SIMULATIONS; run += 1) {
    let runHosting = hosting;
    let runAi = ai;
    for (let step = 0; step < steps; step += 1) {
      // The first step also finishes off today, so the line carries on from
      // where today's partial figure stops without a gap.
      if (step === 0) {
        const rest = history[Math.floor(random() * history.length)];
        runHosting += (rest?.hostingUsd ?? 0) * remainderOfToday;
        runAi += (rest?.aiUsd ?? 0) * remainderOfToday;
      }
      if (wholeDaysLeft > 0) {
        const day = history[Math.floor(random() * history.length)];
        runHosting += day?.hostingUsd ?? 0;
        runAi += day?.aiUsd ?? 0;
      }
      sumHosting[step] = (sumHosting[step] ?? 0) + runHosting;
      sumAi[step] = (sumAi[step] ?? 0) + runAi;
      totals[step]?.push(runHosting + runAi);
    }
  }

  const expectedHostingUsd = sumHosting.map((value) => value / SIMULATIONS);
  const expectedAiUsd = sumAi.map((value) => value / SIMULATIONS);
  const lowUsd: number[] = [];
  const highUsd: number[] = [];
  for (const step of totals) {
    const sorted = [...step].sort((left, right) => left - right);
    lowUsd.push(percentile(sorted, BAND_LOW));
    highUsd.push(percentile(sorted, BAND_HIGH));
  }

  return {
    ...base,
    forecast: {
      expectedHostingUsd,
      expectedAiUsd,
      lowUsd,
      highUsd,
      expectedEndUsd: (expectedHostingUsd.at(-1) ?? 0) + (expectedAiUsd.at(-1) ?? 0),
      lowEndUsd: lowUsd.at(-1) ?? 0,
      highEndUsd: highUsd.at(-1) ?? 0,
    },
  };
}
