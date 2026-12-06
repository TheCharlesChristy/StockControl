import type { CostForecast, DailyCostPoint } from "@stockcontrol/contracts";

import { daysBetween, fractionOfDayElapsed, roundUsd, utcDay } from "./dates";

/**
 * How many finished days feed the daily rate. A week is long enough to smooth
 * out a quiet weekend and short enough to follow a change in how the system is
 * used; anything longer would forecast last month's habits.
 */
const RATE_WINDOW_DAYS = 7;

export interface ForecastInput {
  readonly daily: readonly DailyCostPoint[];
  /** First day of the period being forecast, `YYYY-MM-DD`. */
  readonly periodStart: string;
  /** First day after the period, `YYYY-MM-DD`. */
  readonly periodEnd: string;
  readonly spentSoFarUsd: number;
  readonly now: Date;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values: readonly number[]): number {
  const centre = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - centre) ** 2)));
}

/**
 * A run-rate forecast: what has been spent plus the recent daily rate for the
 * days still to come, with a band of one standard deviation either side.
 *
 * It deliberately does not model growth or weekly cycles. Seven finished days
 * cannot support that, and a confident curve through that little data would be
 * more misleading than an honest range.
 */
export function forecastPeriodEnd(input: ForecastInput): CostForecast {
  const today = utcDay(input.now);
  const finished = input.daily.filter((point) => !point.partial && point.date < today);
  const recent = finished.slice(-RATE_WINDOW_DAYS).map((point) => point.costUsd);

  const elapsedToday = fractionOfDayElapsed(input.now);
  const wholeDaysAfterToday = Math.max(0, daysBetween(today, input.periodEnd) - 1);
  const todayStillToCome = today < input.periodEnd ? 1 - elapsedToday : 0;
  const daysToCome = wholeDaysAfterToday + todayStillToCome;

  const todayPoint = input.daily.find((point) => point.date === today);
  let rate: number;
  let spread: number;
  let basis: string;

  if (recent.length > 0) {
    rate = mean(recent);
    spread = recent.length > 1 ? standardDeviation(recent) : rate * 0.5;
    basis = `Average of the last ${String(recent.length)} finished ${
      recent.length === 1 ? "day" : "days"
    }, projected over the days left in the period.`;
  } else if (todayPoint !== undefined && elapsedToday >= 0.1) {
    rate = todayPoint.costUsd / elapsedToday;
    spread = rate * 0.5;
    basis = "Only today's usage so far, scaled up to a full day.";
  } else {
    rate = 0;
    spread = 0;
    basis = "There is not enough history yet to project spend.";
  }

  const spent = Math.max(0, input.spentSoFarUsd);
  const confidence: CostForecast["confidence"] =
    recent.length < 3
      ? "low"
      : recent.length < RATE_WINDOW_DAYS || spread > rate * 0.5
        ? "medium"
        : "high";

  return {
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    daysRemaining: Math.ceil(daysToCome),
    spentSoFarUsd: roundUsd(spent),
    expectedUsd: roundUsd(spent + rate * daysToCome),
    lowUsd: roundUsd(spent + Math.max(0, rate - spread) * daysToCome),
    highUsd: roundUsd(spent + (rate + spread) * daysToCome),
    basis,
    confidence,
  };
}
