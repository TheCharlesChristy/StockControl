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

const noLogging = { warn: vi.fn(), log: vi.fn() };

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

const steppedClock = (): { now: () => Date; advance: (milliseconds: number) => void } => {
  let at = Date.parse("2026-12-04T12:00:00.000Z");
  return {
    now: () => new Date(at),
    advance: (milliseconds) => {
      at += milliseconds;
    },
  };
};

const never = (): Promise<never> => new Promise<never>(() => undefined);

const concurrencyRefusal = (): RailwayRequestError =>
  new RailwayRequestError(
    "rate-limited",
    "usage",
    "Too many usage queries are running at once. Please retry in 120 seconds.",
    "BAD_USER_INPUT",
    200,
    "trace-2",
    120,
  );

describe("when Railway says to wait", () => {
  it("tells the person how long, in plain words", async () => {
    const response = await service(
      { load: () => Promise.reject(concurrencyRefusal()) },
      { rows: () => Promise.resolve([]) },
    ).railway(false);

    const reason = response.railway.state === "unavailable" ? response.railway.reason : "";
    expect(reason).toContain("asked us to wait about 2 minutes");
    expect(reason).toContain("AI figures are not affected");
  });

  // Asking again while Railway is saying "too many queries" only makes it say
  // so again, and a page that polls would do that every few seconds.
  it("does not ask Railway again until the wait is over, however often the page is opened", async () => {
    const clock = steppedClock();
    const load = vi.fn(() => Promise.reject(concurrencyRefusal()));
    const costs = service({ load }, { rows: () => Promise.resolve([]) }, configuration, clock.now);

    await costs.railway(false);
    clock.advance(30_000);
    const second = await costs.railway(false);
    clock.advance(30_000);
    const refreshed = await costs.railway(true);

    expect(load).toHaveBeenCalledTimes(1);
    expect(second.railway.state).toBe("unavailable");
    expect(refreshed.refreshDeclined).toBe(true);

    clock.advance(61_000);
    await costs.railway(false);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps showing the last good figures during the wait", async () => {
    const clock = steppedClock();
    const load = vi
      .fn<() => Promise<RailwayRawData>>()
      .mockResolvedValueOnce(usageRaw())
      .mockRejectedValue(concurrencyRefusal());
    const costs = service({ load }, { rows: () => Promise.resolve([]) }, configuration, clock.now);

    await costs.railway(false);
    clock.advance(11 * 60_000);
    await costs.railway(true);
    const during = await costs.railway(false);

    expect(during.railway.state).toBe("ready");
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("the AI half of the costs page", () => {
  it("reports AI spend from the ledger", async () => {
    const response = await service(null, { rows: () => Promise.resolve([aiRow()]) }).ai();

    expect(response.ai.state).toBe("ready");
    expect(response.window.days).toBe(31);
  });

  // The page used to ask for hosting and AI together, so a slow Railway left
  // the whole page blank even though the AI half is one local query.
  it("answers without waiting for Railway", async () => {
    const load = vi.fn(never);
    const response = await service({ load }, { rows: () => Promise.resolve([aiRow()]) }).ai();

    expect(response.ai.state).toBe("ready");
    expect(load).not.toHaveBeenCalled();
  });

  it("says so, without the driver's message, when the ledger cannot be read", async () => {
    const response = await service(null, {
      rows: () => Promise.reject(new Error("password=hunter2")),
    }).ai();

    expect(response.ai).toEqual({
      state: "unavailable",
      reason: "The AI usage record could not be read just now.",
    });
    expect(JSON.stringify(noLogging.warn.mock.calls)).not.toContain("hunter2");
  });

  it("measures AI spend against the monthly budget when one is set", async () => {
    const response = await service(
      null,
      { rows: () => Promise.resolve([aiRow({ date: "2026-12-02", costMicroUsd: 2_000_000 })]) },
      { ...configuration, railway: null, aiMonthlyBudgetUsd: 10 },
    ).ai();

    expect(response.ai.state === "ready" && response.ai.budget).toMatchObject({
      monthlyBudgetUsd: 10,
      monthToDateUsd: 2,
      fractionUsed: 0.2,
    });
  });

  it("only carries advice about AI, because hosting arrives separately", async () => {
    const response = await service(
      { load: never },
      { rows: () => Promise.resolve([aiRow({ calls: 20, failedCalls: 10 })]) },
    ).ai();

    expect(response.advice.length).toBeGreaterThan(0);
    expect(response.advice.every((item) => item.area === "ai")).toBe(true);
  });
});

describe("the hosting half of the costs page", () => {
  const ai = { rows: () => Promise.resolve([]) };

  it("reads Railway's usage into costs", async () => {
    const response = await service({ load: () => Promise.resolve(usageRaw()) }, ai).railway(false);

    expect(response.railway.state).toBe("ready");
    expect(response.refreshing).toBe(false);
  });

  it("explains how to set Railway up instead of failing when there is no token", async () => {
    const response = await service(null, ai).railway(false);

    expect(response.railway.state).toBe("not-configured");
  });

  it("says plainly what went wrong when Railway refuses the token, without exposing its message", async () => {
    const response = await service(
      { load: () => Promise.reject(new RailwayRequestError("unauthorised")) },
      ai,
    ).railway(false);

    expect(response.railway).toMatchObject({ state: "unavailable" });
    expect(JSON.stringify(response.railway)).toMatch(/did not accept the API token/u);
  });

  // Staff saw only "not in the shape this page expects" and could not say which
  // of Railway's queries had been refused, or why.
  it("names the refused request, Railway's error class and its words on the page", async () => {
    const response = await service(
      {
        load: () =>
          Promise.reject(
            new RailwayRequestError(
              "rejected",
              "usage",
              "Invalid date range",
              "BAD_USER_INPUT",
              200,
              "trace-9",
            ),
          ),
      },
      ai,
    ).railway(false);

    const reason = response.railway.state === "unavailable" ? response.railway.reason : "";
    expect(reason).toContain('the "usage" request');
    expect(reason).toContain("BAD_USER_INPUT");
    expect(reason).toContain("HTTP 200");
    expect(reason).toContain('Railway said: "Invalid date range"');
    expect(reason).toContain("trace-9");
    expect(noLogging.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        step: "usage",
        errorCode: "BAD_USER_INPUT",
        traceId: "trace-9",
        providerMessage: "Invalid date range",
      }),
    );
  });

  it("logs which optional Railway queries failed while still showing the page", async () => {
    const response = await service(
      {
        load: () =>
          Promise.resolve({
            ...usageRaw(),
            degraded: [
              { step: "estimate", kind: "rejected" as const, errorCode: "BAD_USER_INPUT" },
            ],
          }),
      },
      ai,
    ).railway(false);

    expect(response.railway.state).toBe("ready");
    expect(noLogging.warn).toHaveBeenCalledWith({
      event: "billing.railway_partial",
      steps: ["estimate:rejected:BAD_USER_INPUT"],
    });
  });

  it("flags when its own arithmetic disagrees with the total Railway reports", async () => {
    const raw = usageRaw();
    const response = await service(
      {
        load: () =>
          Promise.resolve({ ...raw, customer: { ...raw.customer!, currentUsageUsd: 46 } }),
      },
      ai,
    ).railway(false);

    expect(response.railway.state === "ready" && response.railway.reconciliation?.agrees).toBe(
      false,
    );
  });

  it("only carries advice about hosting, because the AI half arrives separately", async () => {
    const raw = usageRaw();
    const response = await service(
      {
        load: () =>
          Promise.resolve({
            ...raw,
            customer: { ...raw.customer!, currentUsageUsd: 46 },
          }),
      },
      ai,
    ).railway(false);

    expect(response.advice.length).toBeGreaterThan(0);
    expect(response.advice.every((item) => item.area === "railway")).toBe(true);
  });

  it("answers repeat visits from memory, so opening the page does not spend Railway's rate limit", async () => {
    const load = vi.fn(() => Promise.resolve(usageRaw()));
    const billing = service({ load }, ai);

    await billing.railway(false);
    await billing.railway(false);
    await billing.railway(true);

    expect(load).toHaveBeenCalledTimes(1);
  });

  it("tells the page a refresh was too soon to be worth making, rather than seeming to ignore it", async () => {
    const billing = service({ load: () => Promise.resolve(usageRaw()) }, ai);

    await billing.railway(false);
    const second = await billing.railway(true);

    expect(second.refreshDeclined).toBe(true);
  });

  it("shares one trip to Railway between two people opening the page together", async () => {
    const load = vi.fn(() => Promise.resolve(usageRaw()));
    const billing = service({ load }, ai);

    await Promise.all([billing.railway(false), billing.railway(false)]);

    expect(load).toHaveBeenCalledTimes(1);
  });

  it("lets a refresh through once the figures are a minute old", async () => {
    let at = Date.parse("2026-12-04T12:00:00.000Z");
    const load = vi.fn(() => Promise.resolve(usageRaw()));
    const billing = service({ load }, ai, configuration, () => new Date(at));

    await billing.railway(false);
    at += 61_000;
    const refreshed = await billing.railway(true);

    expect(load).toHaveBeenCalledTimes(2);
    expect(refreshed.refreshDeclined).toBe(false);
  });

  // The point of the cache: after ten minutes a visit used to wait the whole
  // trip to Railway again, with nothing on screen.
  it("shows the last figures at once when they are old, and reads new ones behind them", async () => {
    let at = Date.parse("2026-12-04T12:00:00.000Z");
    let release: (raw: RailwayRawData) => void = () => undefined;
    const load = vi
      .fn<RailwayUsageSource["load"]>()
      .mockResolvedValueOnce(usageRaw())
      .mockImplementationOnce(
        () =>
          new Promise<RailwayRawData>((resolve) => {
            release = resolve;
          }),
      );
    const billing = service({ load }, ai, configuration, () => new Date(at));

    await billing.railway(false);
    at += 11 * 60_000;
    const stale = await billing.railway(false);

    expect(stale.railway.state).toBe("ready");
    expect(stale.refreshing).toBe(true);
    expect(stale.generatedAt).toBe("2026-12-04T12:00:00.000Z");
    expect(load).toHaveBeenCalledTimes(2);

    release(usageRaw());
    await vi.waitFor(async () => {
      const fresh = await billing.railway(false);
      expect(fresh.refreshing).toBe(false);
      expect(fresh.generatedAt).not.toBe("2026-12-04T12:00:00.000Z");
    });
  });

  // Without this the page, polling for the new figures every few seconds,
  // would start a fresh trip to a failing Railway each time.
  it("does not retry a failed background read on every visit", async () => {
    let at = Date.parse("2026-12-04T12:00:00.000Z");
    const load = vi
      .fn<RailwayUsageSource["load"]>()
      .mockResolvedValueOnce(usageRaw())
      .mockRejectedValue(new RailwayRequestError("unreachable"));
    const billing = service({ load }, ai, configuration, () => new Date(at));

    await billing.railway(false);
    at += 11 * 60_000;
    await billing.railway(false);
    await vi.waitFor(() => {
      expect(load).toHaveBeenCalledTimes(2);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    at += 3_000;
    const later = await billing.railway(false);
    await billing.railway(false);

    expect(load).toHaveBeenCalledTimes(2);
    expect(later.refreshing).toBe(false);
    expect(later.railway.state).toBe("ready");
  });

  it("keeps the last figures, and says why, when a refresh cannot reach Railway", async () => {
    let at = Date.parse("2026-12-04T12:00:00.000Z");
    const load = vi
      .fn<RailwayUsageSource["load"]>()
      .mockResolvedValueOnce(usageRaw())
      .mockRejectedValueOnce(new RailwayRequestError("timed-out", "usage"));
    const billing = service({ load }, ai, configuration, () => new Date(at));

    await billing.railway(false);
    at += 61_000;
    const refreshed = await billing.railway(true);

    expect(refreshed.railway.state).toBe("ready");
    expect(refreshed.refreshFailure).toMatch(/took too long/u);
  });

  it("gives Railway a deadline, and says it was too slow when the deadline is missed", async () => {
    const load = vi.fn<RailwayUsageSource["load"]>(
      (_days, _now, signal) =>
        new Promise<RailwayRawData>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            reject(new RailwayRequestError("timed-out", "usage"));
          });
        }),
    );
    const response = await new BillingService(
      configuration,
      { load },
      ai,
      noLogging,
      clock(),
      20,
    ).railway(false);

    expect(response.railway).toMatchObject({ state: "unavailable" });
    expect(JSON.stringify(response.railway)).toMatch(/took too long/u);
  });

  it("does not remember a failure, so the next visit tries Railway again", async () => {
    const load = vi
      .fn<RailwayUsageSource["load"]>()
      .mockRejectedValueOnce(new RailwayRequestError("unreachable"))
      .mockResolvedValueOnce(usageRaw());
    const billing = service({ load }, ai);

    const first = await billing.railway(false);
    const second = await billing.railway(false);

    expect(first.railway.state).toBe("unavailable");
    expect(second.railway.state).toBe("ready");
  });
});
