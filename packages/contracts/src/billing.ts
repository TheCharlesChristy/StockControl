/**
 * What the Admin billing page shows: what the hosting and the AI provider cost
 * over the last month, where it went, where it is heading, and what could be
 * trimmed.
 *
 * Money is carried as US dollars in plain numbers, to the millionth of a
 * dollar, because one AI request can cost a fraction of a cent. Every figure here is an estimate computed from usage and published
 * unit prices, not an invoice, and the view says so rather than leaving the
 * screen to guess.
 */

export const railwayResources = ["cpu", "memory", "network", "volume"] as const;
export type RailwayResource = (typeof railwayResources)[number];

export interface BillingWindow {
  /** First day shown, as `YYYY-MM-DD` in UTC. */
  readonly from: string;
  /** Last day shown, as `YYYY-MM-DD` in UTC. Today, which is still in progress. */
  readonly to: string;
  readonly days: number;
}

/** A forecast is a range, because a single number would overstate what is known. */
export interface CostForecast {
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly daysRemaining: number;
  readonly spentSoFarUsd: number;
  readonly expectedUsd: number;
  readonly lowUsd: number;
  readonly highUsd: number;
  /** How the daily rate was chosen, in a sentence a person can check. */
  readonly basis: string;
  /** Few days of history make a forecast a guess; the screen says so. */
  readonly confidence: "low" | "medium" | "high";
}

export interface DailyCostPoint {
  /** `YYYY-MM-DD`, UTC. */
  readonly date: string;
  readonly costUsd: number;
  /** True for today, which is still accumulating. */
  readonly partial: boolean;
}

export interface RailwayResourceCost {
  readonly resource: RailwayResource;
  readonly costUsd: number;
  /** Raw amount in `unit`, so a person can sanity-check it against Railway. */
  readonly quantity: number;
  readonly unit: string;
}

export interface RailwayServiceCost {
  readonly serviceId: string;
  readonly name: string;
  readonly costUsd: number;
  readonly byResource: readonly RailwayResourceCost[];
  readonly dailyCostUsd: readonly number[];
  /** Average memory held over the window, in GB. */
  readonly averageMemoryGb: number;
}

export interface RailwayReconciliation {
  /** Railway's own figure for the current billing period, as it reports it. */
  readonly reportedUsd: number;
  /** The same period, as worked out here from usage and unit prices. */
  readonly calculatedUsd: number;
  /** `calculated / reported`; close to 1 means the unit assumptions hold. */
  readonly ratio: number;
  readonly agrees: boolean;
}

export interface RailwayUsageLimits {
  readonly softLimitUsd: number | null;
  readonly hardLimitUsd: number | null;
}

export interface RailwayBillingReady {
  readonly state: "ready";
  readonly projectName: string;
  readonly totalUsd: number;
  readonly byResource: readonly RailwayResourceCost[];
  readonly byService: readonly RailwayServiceCost[];
  readonly daily: readonly DailyCostPoint[];
  readonly forecast: CostForecast;
  /** Railway's own end-of-period estimate, converted the same way, when it gave one. */
  readonly railwayEstimateUsd: number | null;
  readonly reconciliation: RailwayReconciliation | null;
  readonly usageLimits: RailwayUsageLimits | null;
}

export interface BillingSetupStep {
  readonly title: string;
  readonly detail: string;
}

/** Nothing has been configured yet, so there is nothing to ask Railway. */
export interface RailwayBillingNotConfigured {
  readonly state: "not-configured";
  readonly steps: readonly BillingSetupStep[];
}

/** Configured, but Railway would not answer; `reason` is written for the Admin. */
export interface RailwayBillingUnavailable {
  readonly state: "unavailable";
  readonly reason: string;
}

/**
 * Nothing saved to show yet and the first read is still going, which only
 * happens before the very first one has finished. The page waits and asks again.
 */
export interface RailwayBillingLoading {
  readonly state: "loading";
}

export type RailwayBillingView =
  | RailwayBillingReady
  | RailwayBillingNotConfigured
  | RailwayBillingUnavailable
  | RailwayBillingLoading;

export interface AiFeatureCost {
  readonly feature: string;
  readonly calls: number;
  readonly failedCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly share: number;
}

export interface AiModelCost {
  readonly model: string;
  readonly calls: number;
  readonly costUsd: number;
  readonly share: number;
}

export interface AiBudgetView {
  readonly monthlyBudgetUsd: number;
  readonly monthToDateUsd: number;
  readonly fractionUsed: number;
}

export interface AiBillingReady {
  readonly state: "ready";
  readonly totalUsd: number;
  readonly calls: number;
  readonly failedCalls: number;
  /** What the failed calls cost anyway: providers can bill a request that errors. */
  readonly failedCostUsd: number;
  /** Calls whose model had no known price, so their cost is missing, not zero. */
  readonly unpricedCalls: number;
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly outputTokens: number;
  readonly byFeature: readonly AiFeatureCost[];
  readonly byModel: readonly AiModelCost[];
  readonly daily: readonly DailyCostPoint[];
  /** Calendar month, because the provider invoices by calendar month. */
  readonly forecast: CostForecast;
  readonly budget: AiBudgetView | null;
}

/** The AI features have not been used in the window, which is a fine state to be in. */
export interface AiBillingIdle {
  readonly state: "idle";
  readonly budget: AiBudgetView | null;
}

export interface AiBillingUnavailable {
  readonly state: "unavailable";
  readonly reason: string;
}

export type AiBillingView = AiBillingReady | AiBillingIdle | AiBillingUnavailable;

export type BillingAdviceArea = "railway" | "ai";
export type BillingAdviceSeverity = "saving" | "watch" | "info";

export interface BillingAdvice {
  readonly id: string;
  readonly area: BillingAdviceArea;
  readonly severity: BillingAdviceSeverity;
  readonly title: string;
  readonly detail: string;
  /**
   * What acting on it would save in a month, when that can be worked out from
   * recorded usage. Left out rather than invented when it cannot.
   */
  readonly estimatedMonthlySavingUsd: number | null;
}

const severityRank: Readonly<Record<BillingAdviceSeverity, number>> = {
  saving: 0,
  watch: 1,
  info: 2,
};

/**
 * Money-saving advice first, then the biggest saving. Shared so that the two
 * halves of the page, which arrive separately, merge into the same order the
 * server would have produced for one list.
 */
export function compareAdvice(left: BillingAdvice, right: BillingAdvice): number {
  return (
    severityRank[left.severity] - severityRank[right.severity] ||
    (right.estimatedMonthlySavingUsd ?? 0) - (left.estimatedMonthlySavingUsd ?? 0)
  );
}

/**
 * The page asks for its two halves separately, because they have very
 * different costs: the AI half is one read of our own ledger and answers in a
 * fraction of a second, while the hosting half is several calls to Railway.
 * Joined into one request, the fast half waited for the slow one and the page
 * sat blank. Each half carries the advice that belongs to it, and the page adds
 * the two totals together once both are known.
 */
export interface BillingAiResponse {
  readonly generatedAt: string;
  readonly window: BillingWindow;
  readonly currency: "USD";
  readonly ai: AiBillingView;
  readonly advice: readonly BillingAdvice[];
}

export interface BillingRailwayResponse {
  /** When these figures were read from Railway; for an error, when it happened. */
  readonly generatedAt: string;
  readonly window: BillingWindow;
  readonly currency: "USD";
  readonly railway: RailwayBillingView;
  readonly advice: readonly BillingAdvice[];
  /**
   * True when these are the last known figures and a fresh read is under way,
   * so the page can show them at once and say they are being updated.
   */
  readonly refreshing: boolean;
  /** True when a refresh was asked for but the figures were too recent to read again. */
  readonly refreshDeclined: boolean;
  /**
   * Set when a refresh was attempted and Railway would not answer, so these
   * are older figures kept rather than lost; says why, in plain words.
   */
  readonly refreshFailure: string | null;
}
