import type {
  AiBillingReady,
  AiBudgetView,
  AiFeatureCost,
  AiModelCost,
  DailyCostPoint,
} from "@stockcontrol/contracts";

import { monthStart, nextMonthStart, roundUsd, utcDay } from "./dates";
import { forecastPeriodEnd } from "./forecast";

/** One group of recorded calls: a day, a feature and a model. */
export interface AiUsageRow {
  readonly date: string;
  readonly feature: string;
  readonly model: string;
  readonly calls: number;
  readonly failedCalls: number;
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly outputTokens: number;
  /** Millionths of a dollar, summed over the calls that had a known price. */
  readonly costMicroUsd: number;
  readonly failedCostMicroUsd: number;
  /** Calls with no known price. Their cost is missing, which is not zero. */
  readonly unpricedCalls: number;
}

const MICRO = 1_000_000;

export const toUsd = (micro: number): number => roundUsd(micro / MICRO);

function sum(rows: readonly AiUsageRow[], pick: (row: AiUsageRow) => number): number {
  return rows.reduce((total, row) => total + pick(row), 0);
}

export interface AiAnalysisInput {
  readonly rows: readonly AiUsageRow[];
  readonly days: readonly string[];
  readonly now: Date;
  readonly monthlyBudgetUsd: number | null;
}

export function budgetView(
  monthToDateUsd: number,
  monthlyBudgetUsd: number | null,
): AiBudgetView | null {
  if (monthlyBudgetUsd === null || monthlyBudgetUsd <= 0) {
    return null;
  }
  return {
    monthlyBudgetUsd,
    monthToDateUsd: roundUsd(monthToDateUsd),
    fractionUsed: Math.round((monthToDateUsd / monthlyBudgetUsd) * 1000) / 1000,
  };
}

export function monthToDateUsd(rows: readonly AiUsageRow[], now: Date): number {
  const start = monthStart(utcDay(now));
  return toUsd(
    sum(
      rows.filter((row) => row.date >= start),
      (row) => row.costMicroUsd,
    ),
  );
}

/** Returns null when nothing was recorded, which the page shows as "not used yet". */
export function analyseAiUsage(input: AiAnalysisInput): AiBillingReady | null {
  const { rows } = input;
  const calls = sum(rows, (row) => row.calls);
  if (calls === 0) {
    return null;
  }

  const totalMicro = sum(rows, (row) => row.costMicroUsd);
  const today = utcDay(input.now);

  const byFeature = new Map<string, AiUsageRow[]>();
  const byModel = new Map<string, AiUsageRow[]>();
  for (const row of rows) {
    byFeature.set(row.feature, [...(byFeature.get(row.feature) ?? []), row]);
    byModel.set(row.model, [...(byModel.get(row.model) ?? []), row]);
  }

  const share = (micro: number): number =>
    totalMicro === 0 ? 0 : Math.round((micro / totalMicro) * 1000) / 1000;

  const features: AiFeatureCost[] = [...byFeature.entries()]
    .map(([feature, group]) => ({
      feature,
      calls: sum(group, (row) => row.calls),
      failedCalls: sum(group, (row) => row.failedCalls),
      inputTokens: sum(group, (row) => row.inputTokens),
      outputTokens: sum(group, (row) => row.outputTokens),
      costUsd: toUsd(sum(group, (row) => row.costMicroUsd)),
      share: share(sum(group, (row) => row.costMicroUsd)),
    }))
    .sort((left, right) => right.costUsd - left.costUsd || right.calls - left.calls);

  const models: AiModelCost[] = [...byModel.entries()]
    .map(([model, group]) => ({
      model,
      calls: sum(group, (row) => row.calls),
      costUsd: toUsd(sum(group, (row) => row.costMicroUsd)),
      share: share(sum(group, (row) => row.costMicroUsd)),
    }))
    .sort((left, right) => right.costUsd - left.costUsd || right.calls - left.calls);

  const daily: DailyCostPoint[] = input.days.map((date) => ({
    date,
    costUsd: toUsd(
      sum(
        rows.filter((row) => row.date === date),
        (row) => row.costMicroUsd,
      ),
    ),
    partial: date === today,
  }));

  const spentThisMonth = monthToDateUsd(rows, input.now);

  return {
    state: "ready",
    totalUsd: toUsd(totalMicro),
    calls,
    failedCalls: sum(rows, (row) => row.failedCalls),
    failedCostUsd: toUsd(sum(rows, (row) => row.failedCostMicroUsd)),
    unpricedCalls: sum(rows, (row) => row.unpricedCalls),
    inputTokens: sum(rows, (row) => row.inputTokens),
    cachedInputTokens: sum(rows, (row) => row.cachedInputTokens),
    outputTokens: sum(rows, (row) => row.outputTokens),
    byFeature: features,
    byModel: models,
    daily,
    forecast: forecastPeriodEnd({
      daily,
      periodStart: monthStart(today),
      periodEnd: nextMonthStart(today),
      spentSoFarUsd: spentThisMonth,
      now: input.now,
    }),
    budget: budgetView(spentThisMonth, input.monthlyBudgetUsd),
  };
}
