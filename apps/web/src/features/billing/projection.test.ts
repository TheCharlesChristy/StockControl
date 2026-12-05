import { describe, expect, it } from "vitest";

import { daysOfMonth, mergeDaily, projectMonth, type DayCost } from "./projection";

const day = (date: string, hostingUsd: number, aiUsd = 0, partial = false): DayCost => ({
  date,
  hostingUsd,
  aiUsd,
  partial,
});

const steady = (from: number, to: number, hosting: number, ai = 0): DayCost[] =>
  Array.from({ length: to - from + 1 }, (_, index) =>
    day(`2026-12-${String(from + index).padStart(2, "0")}`, hosting, ai),
  );

describe("mergeDaily", () => {
  it("pairs hosting and AI by date and counts a missing side as nothing", () => {
    const merged = mergeDaily(
      [
        { date: "2026-12-01", costUsd: 1, partial: false },
        { date: "2026-12-02", costUsd: 2, partial: true },
      ],
      [{ date: "2026-12-02", costUsd: 0.5, partial: true }],
    );

    expect(merged).toEqual([day("2026-12-01", 1), day("2026-12-02", 2, 0.5, true)]);
  });
});

describe("daysOfMonth", () => {
  it("covers a whole month, including a leap February", () => {
    expect(daysOfMonth("2026-12-10")).toHaveLength(31);
    expect(daysOfMonth("2028-02-10")).toHaveLength(29);
  });
});

describe("projectMonth", () => {
  const input = {
    daily: [...steady(1, 9, 1, 0.5), day("2026-12-10", 0.5, 0.25, true)],
    today: "2026-12-10",
    fractionOfTodayElapsed: 0.5,
  };

  it("adds up what has been spent this month so far, hosting and AI apart", () => {
    const projection = projectMonth(input);

    expect(projection.hostingSoFarUsd).toBeCloseTo(9.5);
    expect(projection.aiSoFarUsd).toBeCloseTo(4.75);
    expect(projection.actualHostingUsd).toHaveLength(10);
  });

  // With every past day identical there is nothing to be uncertain about, so
  // the expectation must be exactly the run rate and the band must collapse.
  it("expects the steady daily rate for the days left, with no spread", () => {
    const forecast = projectMonth(input).forecast;

    // Half of today left plus 21 whole days, at $1.50 a day, on top of $14.25.
    expect(forecast?.expectedEndUsd).toBeCloseTo(14.25 + 21.5 * 1.5, 5);
    expect(forecast?.lowEndUsd).toBeCloseTo(forecast?.highEndUsd ?? 0, 5);
    expect(forecast?.expectedHostingUsd).toHaveLength(21);
  });

  it("keeps hosting and AI adding up to the expected total at every step", () => {
    const forecast = projectMonth(input).forecast;

    expect(
      (forecast?.expectedHostingUsd.at(-1) ?? 0) + (forecast?.expectedAiUsd.at(-1) ?? 0),
    ).toBeCloseTo(forecast?.expectedEndUsd ?? 0);
  });

  // Uneven AI use is the reason for resampling real days: the band must open up.
  it("widens the band when days differ, and keeps the expectation inside it", () => {
    const lumpy = [
      ...Array.from({ length: 9 }, (_, index) =>
        day(`2026-12-0${String(index + 1)}`, 1, index % 3 === 0 ? 3 : 0),
      ),
      day("2026-12-10", 0.5, 0, true),
    ];
    const forecast = projectMonth({ ...input, daily: lumpy }).forecast;

    expect(forecast).not.toBeNull();
    expect(forecast?.highEndUsd ?? 0).toBeGreaterThan(forecast?.lowEndUsd ?? 0);
    expect(forecast?.lowEndUsd ?? 0).toBeLessThanOrEqual(forecast?.expectedEndUsd ?? 0);
    expect(forecast?.expectedEndUsd ?? 0).toBeLessThanOrEqual(forecast?.highEndUsd ?? 0);
  });

  it("draws the same band for the same figures, so it does not flicker on a refresh", () => {
    expect(projectMonth(input).forecast).toEqual(projectMonth(input).forecast);
  });

  it("refuses to forecast from fewer than five finished days", () => {
    const projection = projectMonth({
      ...input,
      daily: [...steady(1, 3, 1), day("2026-12-04", 1, 0, true)],
      today: "2026-12-04",
    });

    expect(projection.forecast).toBeNull();
    expect(projection.historyDays).toBe(3);
  });

  it("learns from the previous month's days early in a new month", () => {
    const projection = projectMonth({
      daily: [
        ...Array.from({ length: 10 }, (_, index) => day(`2026-11-${String(21 + index)}`, 1)),
        day("2026-12-01", 1, 0, true),
      ],
      today: "2026-12-01",
      fractionOfTodayElapsed: 0.1,
    });

    expect(projection.spentSoFarUsd).toBe(1);
    expect(projection.forecast).not.toBeNull();
  });

  it("finishes the month with a better guess at today when there is no tomorrow", () => {
    const projection = projectMonth({
      daily: [...steady(20, 30, 1), day("2026-12-31", 0.5, 0, true)],
      today: "2026-12-31",
      fractionOfTodayElapsed: 0.5,
    });

    expect(projection.forecast?.expectedHostingUsd).toHaveLength(1);
    expect(projection.forecast?.expectedEndUsd).toBeCloseTo(11.5 + 0.5, 5);
  });
});
