import type { DailyCostPoint } from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import { forecastPeriodEnd } from "../../src/billing/forecast";

const series = (start: number, costs: readonly number[]): DailyCostPoint[] =>
  costs.map((costUsd, index) => ({
    date: `2026-12-${String(start + index).padStart(2, "0")}`,
    costUsd,
    partial: false,
  }));

describe("forecasting spend to the end of a period", () => {
  it("adds the recent daily rate for each remaining day to what is already spent", () => {
    const daily = [
      ...series(1, [1, 1, 1, 1, 1, 1, 1]),
      { date: "2026-12-08", costUsd: 0.5, partial: true },
    ];
    const forecast = forecastPeriodEnd({
      daily,
      periodStart: "2026-12-01",
      periodEnd: "2027-01-01",
      spentSoFarUsd: 7.5,
      now: new Date("2026-12-08T12:00:00.000Z"),
    });

    // 7.5 spent, plus $1 a day for the half of today and 23 days still to come.
    expect(forecast.expectedUsd).toBeCloseTo(7.5 + 23.5, 2);
    expect(forecast.daysRemaining).toBe(24);
    expect(forecast.confidence).toBe("high");
  });

  it("widens into a range when the days vary, rather than giving one confident number", () => {
    const forecast = forecastPeriodEnd({
      daily: series(1, [0.2, 2, 0.4, 1.8, 0.2, 2.2, 0.2]),
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      spentSoFarUsd: 7,
      now: new Date("2026-12-08T00:00:00.000Z"),
    });

    expect(forecast.lowUsd).toBeLessThan(forecast.expectedUsd);
    expect(forecast.highUsd).toBeGreaterThan(forecast.expectedUsd);
    expect(forecast.confidence).toBe("medium");
  });

  it("admits it is guessing when there is hardly any history", () => {
    const forecast = forecastPeriodEnd({
      daily: [{ date: "2026-12-04", costUsd: 0.3, partial: true }],
      periodStart: "2026-12-01",
      periodEnd: "2027-01-01",
      spentSoFarUsd: 0.3,
      now: new Date("2026-12-04T12:00:00.000Z"),
    });

    expect(forecast.confidence).toBe("low");
    expect(forecast.basis).toMatch(/only today/iu);
  });

  it("projects nothing, and says why, when there is no usage at all", () => {
    const forecast = forecastPeriodEnd({
      daily: [],
      periodStart: "2026-12-01",
      periodEnd: "2027-01-01",
      spentSoFarUsd: 0,
      now: new Date("2026-12-04T00:30:00.000Z"),
    });

    expect(forecast.expectedUsd).toBe(0);
    expect(forecast.basis).toMatch(/not enough history/iu);
  });

  it("never forecasts below what has already been spent", () => {
    const forecast = forecastPeriodEnd({
      daily: series(1, [0, 0, 0, 0, 0, 0, 0]),
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      spentSoFarUsd: 4,
      now: new Date("2026-12-08T00:00:00.000Z"),
    });

    expect(forecast.lowUsd).toBeGreaterThanOrEqual(4);
    expect(forecast.expectedUsd).toBe(4);
  });
});
