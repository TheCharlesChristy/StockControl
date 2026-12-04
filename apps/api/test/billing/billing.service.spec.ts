import { describe, expect, it, vi } from "vitest";

import type { AiUsageRow } from "../../src/billing/ai-analysis";
import type { BillingConfiguration } from "../../src/billing/billing-configuration";
import {
  BillingService,
  type AiUsageSource,
  type RailwayUsageSource,
} from "../../src/billing/billing.service";
import { RailwayRequestError, type RailwayRawData } from "../../src/billing/railway-client";

const configuration: BillingConfiguration = {
  railway: { token: "t", projectId: "p", workspaceId: null },
  missingRailwaySettings: [],
  aiMonthlyBudgetUsd: null,
};

const noLogging = { warn: vi.fn() };

const usageRaw = (): RailwayRawData => ({
  projectName: "Plumbing",
  services: [{ id: "svc", name: "api" }],
  days: [
    { date: "2026-12-04", rows: [{ measurement: "CPU_USAGE", serviceId: "svc", value: 1000 }] },
  ],
  periodUsage: [{ measurement: "CPU_USAGE", serviceId: "svc", value: 1000 }],
  estimate: null,
  customer: {
    currentUsageUsd: 0.46,
    periodStart: "2026-12-01T00:00:00Z",
    periodEnd: "2027-01-01T00:00:00Z",
    softLimitUsd: null,
    hardLimitUsd: null,
  },
  degraded: [],
});

const aiRow = (overrides: Partial<AiUsageRow> = {}): AiUsageRow => ({
  date: "2026-12-03",
  feature: "ask_stock",
  model: "gpt-5-mini",
  calls: 4,
  failedCalls: 0,
  inputTokens: 4000,
  cachedInputTokens: 0,
  outputTokens: 400,
  costMicroUsd: 8000,
  failedCostMicroUsd: 0,
  unpricedCalls: 0,
  ...overrides,
});

const clock = (): (() => Date) => {
  let at = Date.parse("2026-12-04T12:00:00.000Z");
  return () => new Date(at++);
};

const service = (
  railway: RailwayUsageSource | null,
  ai: AiUsageSource,
  config: BillingConfiguration = configuration,
  now: () => Date = clock(),
): BillingService => new BillingService(config, railway, ai, noLogging, now);

describe("the billing overview", () => {
  it("combines hosting and AI spend into one picture", async () => {
    const overview = await service(
      { load: () => Promise.resolve(usageRaw()) },
      { rows: () => Promise.resolve([aiRow()]) },
    ).overview(false);

    expect(overview.railway.state).toBe("ready");
    expect(overview.ai.state).toBe("ready");
    expect(overview.combinedLastWindowUsd).toBeCloseTo(0.463 + 0.008, 3);
    expect(overview.window.days).toBe(31);
  });

  it("explains how to set Railway up instead of failing when there is no token", async () => {
    const overview = await service(null, { rows: () => Promise.resolve([]) }).overview(false);

    expect(overview.railway.state).toBe("not-configured");
    expect(overview.ai.state).toBe("idle");
    // AI is zero and Railway is unknown, so no combined figure is claimed.
    expect(overview.combinedLastWindowUsd).toBeNull();
  });

  it("says plainly what went wrong when Railway refuses the token, without exposing its message", async () => {
    const overview = await service(
      { load: () => Promise.reject(new RailwayRequestError("unauthorised")) },
      { rows: () => Promise.resolve([]) },
    ).overview(false);

    expect(overview.railway).toMatchObject({ state: "unavailable" });
    expect(JSON.stringify(overview.railway)).toMatch(/did not accept the API token/u);
  });

  // Staff saw only "not in the shape this page expects" and could not say which
  // of Railway's queries had been refused, or why.
  it("names the refused request and Railway's error class on the page, and still hides its text", async () => {
    const overview = await service(
      {
        load: () =>
          Promise.reject(
            new RailwayRequestError(
              "rejected",
              "usage",
              undefined,
              "BAD_USER_INPUT",
              400,
              "trace-9",
            ),
          ),
      },
      { rows: () => Promise.resolve([]) },
    ).overview(false);

    const reason = overview.railway.state === "unavailable" ? overview.railway.reason : "";
    expect(reason).toContain('the "usage" request');
    expect(reason).toContain("BAD_USER_INPUT");
    expect(reason).toContain("HTTP 400");
    expect(reason).toContain("trace-9");
    expect(noLogging.warn).toHaveBeenCalledWith(
      expect.objectContaining({ step: "usage", errorCode: "BAD_USER_INPUT", traceId: "trace-9" }),
    );
  });

  it("logs which optional Railway queries failed while still showing the page", async () => {
    const overview = await service(
      {
        load: () =>
          Promise.resolve({
            ...usageRaw(),
            degraded: [
              { step: "estimate", kind: "rejected" as const, errorCode: "BAD_USER_INPUT" },
            ],
          }),
      },
      { rows: () => Promise.resolve([]) },
    ).overview(false);

    expect(overview.railway.state).toBe("ready");
    expect(noLogging.warn).toHaveBeenCalledWith({
      event: "billing.railway_partial",
      steps: ["estimate:rejected:BAD_USER_INPUT"],
    });
  });

  it("still shows AI spend when Railway is down, and the reverse", async () => {
    const railwayDown = await service(
      { load: () => Promise.reject(new RailwayRequestError("unreachable")) },
      { rows: () => Promise.resolve([aiRow()]) },
    ).overview(false);
    const aiDown = await service(
      { load: () => Promise.resolve(usageRaw()) },
      { rows: () => Promise.reject(new Error("password=hunter2")) },
    ).overview(false);

    expect(railwayDown.ai.state).toBe("ready");
    expect(aiDown.railway.state).toBe("ready");
    expect(aiDown.ai).toEqual({
      state: "unavailable",
      reason: "The AI usage record could not be read just now.",
    });
    expect(JSON.stringify(noLogging.warn.mock.calls)).not.toContain("hunter2");
  });

  it("flags when its own arithmetic disagrees with the total Railway reports", async () => {
    const raw = usageRaw();
    const overview = await service(
      {
        load: () =>
          Promise.resolve({ ...raw, customer: { ...raw.customer!, currentUsageUsd: 46 } }),
      },
      { rows: () => Promise.resolve([]) },
    ).overview(false);

    expect(overview.railway.state === "ready" && overview.railway.reconciliation?.agrees).toBe(
      false,
    );
  });

  it("measures AI spend against the monthly budget when one is set", async () => {
    const overview = await service(
      null,
      { rows: () => Promise.resolve([aiRow({ date: "2026-12-02", costMicroUsd: 2_000_000 })]) },
      { ...configuration, railway: null, aiMonthlyBudgetUsd: 10 },
    ).overview(false);

    expect(overview.ai.state === "ready" && overview.ai.budget).toMatchObject({
      monthlyBudgetUsd: 10,
      monthToDateUsd: 2,
      fractionUsed: 0.2,
    });
  });

  it("answers repeat visits from memory, so opening the page does not spend Railway's rate limit", async () => {
    const load = vi.fn(() => Promise.resolve(usageRaw()));
    const billing = service({ load }, { rows: () => Promise.resolve([]) });

    await billing.overview(false);
    await billing.overview(false);
    await billing.overview(true);

    expect(load).toHaveBeenCalledTimes(1);
  });

  it("shares one trip to Railway between two people opening the page together", async () => {
    const load = vi.fn(() => Promise.resolve(usageRaw()));
    const billing = service({ load }, { rows: () => Promise.resolve([]) });

    await Promise.all([billing.overview(false), billing.overview(false)]);

    expect(load).toHaveBeenCalledTimes(1);
  });

  it("lets a refresh through once the figures are a minute old", async () => {
    let at = Date.parse("2026-12-04T12:00:00.000Z");
    const load = vi.fn(() => Promise.resolve(usageRaw()));
    const billing = service(
      { load },
      { rows: () => Promise.resolve([]) },
      configuration,
      () => new Date(at),
    );

    await billing.overview(false);
    at += 61_000;
    await billing.overview(true);

    expect(load).toHaveBeenCalledTimes(2);
  });
});
