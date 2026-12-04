import type {
  AiBillingReady,
  DailyCostPoint,
  RailwayBillingReady,
  RailwayResource,
} from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import { buildAdvice } from "../../src/billing/advice";

const forecast = {
  periodStart: "2026-12-01",
  periodEnd: "2027-01-01",
  daysRemaining: 20,
  spentSoFarUsd: 5,
  expectedUsd: 12,
  lowUsd: 9,
  highUsd: 15,
  basis: "test",
  confidence: "high",
} as const;

const days = (costs: readonly number[]): DailyCostPoint[] =>
  costs.map((costUsd, index) => ({
    date: `2026-11-${String(index + 1).padStart(2, "0")}`,
    costUsd,
    partial: false,
  }));

const resource = (
  name: RailwayResource,
  costUsd: number,
): RailwayBillingReady["byResource"][number] => ({
  resource: name,
  costUsd,
  quantity: 0,
  unit: "",
});

const railway = (overrides: Partial<RailwayBillingReady> = {}): RailwayBillingReady => ({
  state: "ready",
  projectName: "Test",
  totalUsd: 10,
  byResource: [
    resource("cpu", 2),
    resource("memory", 6),
    resource("network", 1),
    resource("volume", 1),
  ],
  byService: [
    {
      serviceId: "a",
      name: "recognition-fusion",
      costUsd: 7,
      byResource: [],
      dailyCostUsd: [],
      averageMemoryGb: 2.4,
    },
    {
      serviceId: "b",
      name: "api",
      costUsd: 3,
      byResource: [],
      dailyCostUsd: [],
      averageMemoryGb: 0.2,
    },
  ],
  daily: days(Array.from({ length: 14 }, () => 0.3)),
  forecast,
  railwayEstimateUsd: null,
  reconciliation: null,
  usageLimits: { softLimitUsd: 20, hardLimitUsd: 40 },
  ...overrides,
});

const ai = (overrides: Partial<AiBillingReady> = {}): AiBillingReady => ({
  state: "ready",
  totalUsd: 4,
  calls: 100,
  failedCalls: 0,
  failedCostUsd: 0,
  unpricedCalls: 0,
  inputTokens: 100_000,
  cachedInputTokens: 50_000,
  outputTokens: 10_000,
  byFeature: [
    {
      feature: "ask_stock",
      calls: 60,
      failedCalls: 0,
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 2,
      share: 0.5,
    },
    {
      feature: "item_suggest",
      calls: 40,
      failedCalls: 0,
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 2,
      share: 0.5,
    },
  ],
  byModel: [{ model: "gpt-5-mini", calls: 100, costUsd: 4, share: 1 }],
  daily: [],
  forecast: { ...forecast, expectedUsd: 6 },
  budget: { monthlyBudgetUsd: 50, monthToDateUsd: 4, fractionUsed: 0.08 },
  ...overrides,
});

const idsFor = (...args: Parameters<typeof buildAdvice>): string[] =>
  buildAdvice(...args).map((advice) => advice.id);

describe("cost-saving advice", () => {
  it("points at memory when it dominates the hosting bill, and names the services holding it", () => {
    const advice = buildAdvice({
      railway: railway(),
      ai: { state: "idle", budget: null },
      windowDays: 31,
    });
    const memory = advice.find((entry) => entry.id === "railway-memory-heavy");

    expect(memory?.detail).toContain("recognition-fusion");
    expect(memory?.detail).toContain("Serverless");
  });

  it("does not invent a saving it cannot compute", () => {
    const advice = buildAdvice({ railway: railway(), ai: ai(), windowDays: 31 });

    expect(advice.every((entry) => entry.estimatedMonthlySavingUsd === null)).toBe(true);
  });

  it("quotes the real cost of failed AI calls, scaled to a month, as the saving", () => {
    const advice = buildAdvice({
      railway: { state: "unavailable", reason: "x" },
      ai: ai({ failedCalls: 20, failedCostUsd: 0.62 }),
      windowDays: 31,
    });
    const failures = advice.find((entry) => entry.id === "ai-failures");

    expect(failures?.severity).toBe("saving");
    expect(failures?.estimatedMonthlySavingUsd).toBeCloseTo(0.6, 1);
  });

  it("warns before a forecast reaches the hard limit that would take services offline", () => {
    const ids = idsFor({
      railway: railway({ usageLimits: { softLimitUsd: null, hardLimitUsd: 14 } }),
      ai: { state: "idle", budget: null },
      windowDays: 31,
    });

    expect(ids).toContain("railway-hard-limit-risk");
  });

  it("suggests setting a spending alert when none exists", () => {
    const ids = idsFor({
      railway: railway({ usageLimits: null }),
      ai: { state: "idle", budget: null },
      windowDays: 31,
    });

    expect(ids).toContain("railway-set-limits");
  });

  it("flags a day that cost far more than usual", () => {
    const costs = [...Array.from({ length: 13 }, () => 0.3), 2];
    const ids = idsFor({
      railway: railway({ daily: days(costs) }),
      ai: { state: "idle", budget: null },
      windowDays: 31,
    });

    expect(ids).toContain("railway-spike");
  });

  it("says the AI month will pass its budget, with the overshoot as the saving", () => {
    const advice = buildAdvice({
      railway: { state: "unavailable", reason: "x" },
      ai: ai({
        budget: { monthlyBudgetUsd: 5, monthToDateUsd: 4, fractionUsed: 0.8 },
        forecast: { ...forecast, expectedUsd: 8 },
      }),
      windowDays: 31,
    });

    expect(advice.find((entry) => entry.id === "ai-over-budget")?.estimatedMonthlySavingUsd).toBe(
      3,
    );
  });

  it("suggests a smaller model only when a full-size one carries the spend", () => {
    const big = idsFor({
      railway: { state: "unavailable", reason: "x" },
      ai: ai({ byModel: [{ model: "gpt-5", calls: 100, costUsd: 4, share: 1 }] }),
      windowDays: 31,
    });
    const small = idsFor({
      railway: { state: "unavailable", reason: "x" },
      ai: ai(),
      windowDays: 31,
    });

    expect(big).toContain("ai-smaller-model");
    expect(small).not.toContain("ai-smaller-model");
  });

  it("warns that unpriced requests make the AI total too low", () => {
    const ids = idsFor({
      railway: { state: "unavailable", reason: "x" },
      ai: ai({ unpricedCalls: 3 }),
      windowDays: 31,
    });

    expect(ids).toContain("ai-unpriced");
  });

  it("puts things that save money ahead of things that are merely worth knowing", () => {
    const advice = buildAdvice({
      railway: railway({ usageLimits: null }),
      ai: ai({ failedCalls: 20, failedCostUsd: 1 }),
      windowDays: 31,
    });

    expect(advice[0]?.severity).toBe("saving");
    expect(advice.at(-1)?.severity).toBe("info");
  });
});
