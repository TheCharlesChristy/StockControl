import type {
  AiBillingView,
  BillingAdvice,
  RailwayBillingReady,
  RailwayBillingView,
} from "@stockcontrol/contracts";

import { roundUsd } from "./dates";

/**
 * Cost-saving advice, worked out from the figures on the page.
 *
 * Two rules keep it honest. A saving is only quoted when it can be computed
 * from recorded usage (the cost of failed AI calls, say); everything else is
 * advice without a number, because a made-up saving is worse than none. And
 * nothing here suggests a third-party service: the product promises the
 * browser reaches nobody else, so "put a CDN in front of it" is off the table.
 */

const THIN_BILL_USD = 1;

const severityRank = { saving: 0, watch: 1, info: 2 } as const;

const percent = (fraction: number): string => `${String(Math.round(fraction * 100))}%`;
const dollars = (value: number): string => `$${value.toFixed(value < 10 ? 2 : 0)}`;

/** Models whose names say they are the small, cheap tier of their family. */
const SMALL_MODEL = /(?:mini|nano|small|lite|haiku|flash)/iu;

export interface AdviceInput {
  readonly railway: RailwayBillingView;
  readonly ai: AiBillingView;
  readonly windowDays: number;
}

function median(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

function railwayAdvice(railway: RailwayBillingReady): BillingAdvice[] {
  const advice: BillingAdvice[] = [];
  const total = railway.totalUsd;
  const cost = (resource: string): number =>
    railway.byResource.find((entry) => entry.resource === resource)?.costUsd ?? 0;

  if (total >= THIN_BILL_USD) {
    const memoryShare = cost("memory") / total;
    const heavy = railway.byService.filter((service) => service.averageMemoryGb >= 0.5);
    if (memoryShare >= 0.4 && heavy.length > 0) {
      advice.push({
        id: "railway-memory-heavy",
        area: "railway",
        severity: "watch",
        title: "Memory is the biggest part of the hosting bill",
        detail:
          `Memory is ${percent(memoryShare)} of the hosting cost, and ${heavy
            .map(
              (service) =>
                `${service.name} (about ${service.averageMemoryGb.toFixed(1)} GB held on average)`,
            )
            .join(
              ", ",
            )} hold the most. Memory is billed for every minute it is held, busy or not. ` +
          "For a service that is only used now and then, turn on Serverless (Railway's sleep-when-idle setting under Settings, Deploy), " +
          "so it stops costing anything while nobody is using it. For one that must stay up, lower its memory limit under Replica Limits, " +
          "but only after checking its peak use, because setting it too low makes the service crash.",
        estimatedMonthlySavingUsd: null,
      });
    }

    const top = railway.byService[0];
    if (top !== undefined && top.costUsd / total >= 0.5 && railway.byService.length > 1) {
      advice.push({
        id: "railway-one-service-dominates",
        area: "railway",
        severity: "info",
        title: `${top.name} is most of the hosting bill`,
        detail:
          `${top.name} accounts for ${percent(top.costUsd / total)} of the last month's hosting cost (${dollars(top.costUsd)}). ` +
          "Savings elsewhere will barely register, so look here first: its memory and CPU lines in the service table show which resource drives it.",
        estimatedMonthlySavingUsd: null,
      });
    }

    const networkShare = cost("network") / total;
    if (networkShare >= 0.15 && cost("network") >= 0.5) {
      advice.push({
        id: "railway-network",
        area: "railway",
        severity: "watch",
        title: "Outbound traffic is a noticeable cost",
        detail:
          `Traffic leaving Railway is ${percent(networkShare)} of the bill. Services that talk to each other should use their private ` +
          "`.railway.internal` addresses, and the database should be reached through its private URL rather than the public one, because only traffic " +
          "leaving Railway is charged. Item photos are the other likely source: make sure they are served with caching headers so a browser does not download the same picture again and again.",
        estimatedMonthlySavingUsd: null,
      });
    }

    const volumeShare = cost("volume") / total;
    if (volumeShare >= 0.1 || cost("volume") >= THIN_BILL_USD) {
      advice.push({
        id: "railway-volumes",
        area: "railway",
        severity: "info",
        title: "Check for storage you are not using",
        detail:
          `Volumes cost ${dollars(cost("volume"))} over the last month and are charged whether or not a service is attached. ` +
          "In the Railway dashboard, look for a volume that is not mounted on any service (an old database is the usual cause) and delete it once you are sure nothing on it is needed.",
        estimatedMonthlySavingUsd: null,
      });
    }
  }

  const limits = railway.usageLimits;
  if (
    limits !== null &&
    limits.hardLimitUsd !== null &&
    railway.forecast.highUsd >= limits.hardLimitUsd
  ) {
    advice.push({
      id: "railway-hard-limit-risk",
      area: "railway",
      severity: "saving",
      title: "This period could reach your hard spending limit",
      detail:
        `The upper end of the forecast (${dollars(railway.forecast.highUsd)}) is at or above the ${dollars(limits.hardLimitUsd)} hard limit. ` +
        "Railway takes services offline when a hard limit is reached, so either raise the limit or reduce usage before it does.",
      estimatedMonthlySavingUsd: null,
    });
  } else if (limits === null || (limits.softLimitUsd === null && limits.hardLimitUsd === null)) {
    advice.push({
      id: "railway-set-limits",
      area: "railway",
      severity: "info",
      title: "Set a spending alert on Railway",
      detail:
        "No usage limit is set. A soft limit emails you when spend reaches the figure you choose, and a hard limit stops services at it. " +
        "Set them under Workspace, Usage in Railway so a runaway service cannot run up a bill unnoticed.",
      estimatedMonthlySavingUsd: null,
    });
  }

  const complete = railway.daily.filter((day) => !day.partial);
  if (complete.length >= 14) {
    const lastWeek = complete.slice(-7).reduce((sum, day) => sum + day.costUsd, 0);
    const weekBefore = complete.slice(-14, -7).reduce((sum, day) => sum + day.costUsd, 0);
    if (weekBefore > 0.25 && lastWeek > weekBefore * 1.3) {
      advice.push({
        id: "railway-rising",
        area: "railway",
        severity: "watch",
        title: "Hosting cost is climbing",
        detail:
          `The last seven days cost ${dollars(lastWeek)}, ${percent(lastWeek / weekBefore - 1)} more than the seven before. ` +
          "Check the service table for the one that grew, and whether a recent deployment changed how much memory or CPU it uses.",
        estimatedMonthlySavingUsd: null,
      });
    }
  }

  const typical = median(complete.map((day) => day.costUsd));
  const spike = complete.reduce<(typeof complete)[number] | null>(
    (worst, day) => (worst === null || day.costUsd > worst.costUsd ? day : worst),
    null,
  );
  if (spike !== null && typical > 0 && spike.costUsd >= typical * 2.5 && spike.costUsd >= 0.25) {
    advice.push({
      id: "railway-spike",
      area: "railway",
      severity: "watch",
      title: `Spend spiked on ${spike.date}`,
      detail:
        `That day cost ${dollars(spike.costUsd)}, about ${(spike.costUsd / typical).toFixed(1)} times a typical day. ` +
        "A one-off like a data import is fine; a service stuck restarting, or a burst of traffic from a scanner, is worth chasing.",
      estimatedMonthlySavingUsd: null,
    });
  }

  if (railway.reconciliation !== null && !railway.reconciliation.agrees) {
    advice.push({
      id: "railway-figures-differ",
      area: "railway",
      severity: "info",
      title: "These figures differ from Railway's own total",
      detail:
        `For the current period Railway reports ${dollars(railway.reconciliation.reportedUsd)} while the usage here works out to ${dollars(railway.reconciliation.calculatedUsd)}. ` +
        "Treat the per-service split as a guide to proportions rather than exact dollars until they line up, and check Railway's Usage page for the authoritative number.",
      estimatedMonthlySavingUsd: null,
    });
  }

  return advice;
}

function aiAdvice(ai: AiBillingView, windowDays: number): BillingAdvice[] {
  const advice: BillingAdvice[] = [];

  if (ai.state === "unavailable") {
    return advice;
  }

  const budget = ai.budget;

  if (ai.state === "idle") {
    return advice;
  }

  const perMonth = (value: number): number => roundUsd((value * 30) / Math.max(1, windowDays));

  if (budget !== null) {
    if (ai.forecast.expectedUsd > budget.monthlyBudgetUsd) {
      advice.push({
        id: "ai-over-budget",
        area: "ai",
        severity: "saving",
        title: "AI spend is on course to pass this month's budget",
        detail:
          `${dollars(budget.monthToDateUsd)} is spent so far and the month is forecast to end at about ${dollars(ai.forecast.expectedUsd)}, ` +
          `against a budget of ${dollars(budget.monthlyBudgetUsd)}. The features that cost the most are listed in the table above; ` +
          "the cheapest fix is usually a smaller model for the busiest one.",
        estimatedMonthlySavingUsd: roundUsd(ai.forecast.expectedUsd - budget.monthlyBudgetUsd),
      });
    } else if (budget.fractionUsed >= 0.8) {
      advice.push({
        id: "ai-near-budget",
        area: "ai",
        severity: "watch",
        title: "AI spend has used most of this month's budget",
        detail: `${percent(budget.fractionUsed)} of the ${dollars(budget.monthlyBudgetUsd)} budget is gone with part of the month left.`,
        estimatedMonthlySavingUsd: null,
      });
    }
  } else if (ai.totalUsd > 0) {
    advice.push({
      id: "ai-set-budget",
      area: "ai",
      severity: "info",
      title: "Set a monthly AI budget",
      detail:
        "No monthly AI budget is configured, so nothing stops spend growing. Set AI_MONTHLY_BUDGET_USD on the API service and the page, and the AI features themselves, will measure against it.",
      estimatedMonthlySavingUsd: null,
    });
  }

  if (ai.calls >= 10 && ai.failedCalls / ai.calls >= 0.05) {
    advice.push({
      id: "ai-failures",
      area: "ai",
      severity: ai.failedCostUsd > 0 ? "saving" : "watch",
      title: "Failed AI requests are wasting money",
      detail:
        `${String(ai.failedCalls)} of ${String(ai.calls)} requests (${percent(ai.failedCalls / ai.calls)}) failed` +
        (ai.failedCostUsd > 0
          ? `, and they still cost ${dollars(ai.failedCostUsd)}, because a provider can bill a request that errors after it has started. `
          : ". ") +
        "Look at which feature fails most and fix the cause (an oversized photo, a timeout shorter than the model needs) rather than letting people press the button again.",
      estimatedMonthlySavingUsd: ai.failedCostUsd > 0 ? perMonth(ai.failedCostUsd) : null,
    });
  }

  const topFeature = ai.byFeature[0];
  if (
    topFeature !== undefined &&
    ai.byFeature.length > 1 &&
    topFeature.share >= 0.6 &&
    ai.totalUsd >= 0.25
  ) {
    advice.push({
      id: "ai-one-feature",
      area: "ai",
      severity: "info",
      title: `${topFeature.feature} is most of the AI cost`,
      detail: `It is ${percent(topFeature.share)} of AI spend (${dollars(topFeature.costUsd)} over ${String(topFeature.calls)} requests). Any saving on it matters more than on every other feature put together.`,
      estimatedMonthlySavingUsd: null,
    });
  }

  const topModel = ai.byModel[0];
  if (
    topModel !== undefined &&
    !SMALL_MODEL.test(topModel.model) &&
    topModel.share >= 0.5 &&
    ai.totalUsd >= 0.25
  ) {
    advice.push({
      id: "ai-smaller-model",
      area: "ai",
      severity: "watch",
      title: "Try a smaller model for routine requests",
      detail:
        `${topModel.model} is ${percent(topModel.share)} of AI spend. Most providers' small models cost a fraction as much and handle plain tasks such as tidying a description or summarising reorder needs. ` +
        "Try the small tier on the cheapest-to-get-wrong feature first and compare the results before switching the rest.",
      estimatedMonthlySavingUsd: null,
    });
  }

  const averageInput = ai.calls === 0 ? 0 : ai.inputTokens / ai.calls;
  if (ai.calls >= 10 && averageInput >= 4000) {
    advice.push({
      id: "ai-large-prompts",
      area: "ai",
      severity: "watch",
      title: "Each AI request sends a lot of text or image data",
      detail: `Requests average ${String(Math.round(averageInput))} input tokens. Photos are the usual cause: resizing them before sending, and sending fewer per request, cuts input cost directly without changing results much.`,
      estimatedMonthlySavingUsd: null,
    });
  }

  if (ai.inputTokens >= 100_000 && ai.cachedInputTokens / ai.inputTokens < 0.1) {
    advice.push({
      id: "ai-caching",
      area: "ai",
      severity: "info",
      title: "Prompt caching is barely being used",
      detail:
        `Only ${percent(ai.cachedInputTokens / ai.inputTokens)} of input was served from the provider's cache, which is billed at a discount. ` +
        "Keeping the fixed instructions at the very start of every request, with the changing details after them, lets the provider reuse them.",
      estimatedMonthlySavingUsd: null,
    });
  }

  if (ai.unpricedCalls > 0) {
    advice.push({
      id: "ai-unpriced",
      area: "ai",
      severity: "watch",
      title: "Some AI requests have no price on record",
      detail: `${String(ai.unpricedCalls)} requests used a model with no known price, so the AI total here is lower than the true figure. Check the provider's own usage page for the real number.`,
      estimatedMonthlySavingUsd: null,
    });
  }

  return advice;
}

export function buildAdvice(input: AdviceInput): readonly BillingAdvice[] {
  const advice = [
    ...(input.railway.state === "ready" ? railwayAdvice(input.railway) : []),
    ...aiAdvice(input.ai, input.windowDays),
  ];

  return advice.sort(
    (left, right) =>
      severityRank[left.severity] - severityRank[right.severity] ||
      (right.estimatedMonthlySavingUsd ?? 0) - (left.estimatedMonthlySavingUsd ?? 0),
  );
}
