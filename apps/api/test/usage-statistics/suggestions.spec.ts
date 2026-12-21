import { describe, expect, it } from "vitest";

import {
  buildSuggestions,
  formatSeconds,
  type UsageAggregates,
} from "../../src/usage-statistics/suggestions";

const quiet: UsageAggregates = {
  days: 30,
  visits: 20,
  tasks: [],
  repeatTaps: [],
  errors: [],
  searches: [],
  screenViews: new Map(),
  controlTaps: new Map(),
};

const task = (
  overrides: Partial<UsageAggregates["tasks"][number]>,
): UsageAggregates["tasks"][number] => ({
  task: "take-to-site",
  started: 0,
  done: 0,
  abandoned: 0,
  medianMs: null,
  phoneDone: 0,
  phoneMedianMs: null,
  desktopDone: 0,
  desktopMedianMs: null,
  ...overrides,
});

describe("suggestions from usage counts", () => {
  it("says nothing when there is nothing to say", () => {
    expect(buildSuggestions(quiet)).toEqual([]);
  });

  /*
   * A rule built on a handful of presses could be built on one colleague, which
   * would turn an anonymous count into a remark about a person.
   */
  it.each([
    [
      "a task left often but started fewer than ten times",
      { tasks: [task({ started: 9, abandoned: 9 })] },
    ],
    [
      "repeat presses fewer than ten times",
      {
        repeatTaps: [
          { screen: "/jobs/:jobId", control: "job.finish", count: 9, phoneCount: 9 },
        ] as UsageAggregates["repeatTaps"],
      },
    ],
    [
      "an error fewer than ten times",
      {
        errors: [
          { screen: "/jobs/:jobId", errorKind: "refused", count: 9 },
        ] as UsageAggregates["errors"],
      },
    ],
    [
      "searches that found nothing, fewer than ten in all",
      { searches: [{ control: "find.search", found: 0, empty: 9 }] as UsageAggregates["searches"] },
    ],
  ])("stays quiet about %s", (_name, patch) => {
    expect(buildSuggestions({ ...quiet, ...patch })).toEqual([]);
  });

  it("flags a task people leave, hardest when it is nearly a third", () => {
    const [mild, severe] = [
      buildSuggestions({ ...quiet, tasks: [task({ started: 100, abandoned: 22 })] }),
      buildSuggestions({ ...quiet, tasks: [task({ started: 100, abandoned: 35 })] }),
    ];

    expect(mild[0]).toMatchObject({ id: "leave-take-to-site", severity: "medium" });
    expect(severe[0]).toMatchObject({ id: "leave-take-to-site", severity: "high" });
    expect(severe[0]?.title).toContain("35%");
    expect(severe[0]?.brief).toContain("Suggested change:");
  });

  it("does not flag a task people mostly finish", () => {
    expect(buildSuggestions({ ...quiet, tasks: [task({ started: 100, abandoned: 10 })] })).toEqual(
      [],
    );
  });

  it("flags a slow task against its aim, and a phone much slower than a computer", () => {
    const found = buildSuggestions({
      ...quiet,
      tasks: [
        task({
          done: 40,
          medianMs: 120_000,
          phoneDone: 20,
          phoneMedianMs: 150_000,
          desktopDone: 20,
          desktopMedianMs: 60_000,
        }),
      ],
    });

    expect(found.map((entry) => entry.id)).toEqual(["slow-take-to-site", "phone-take-to-site"]);
    expect(found[0]?.seen).toBe("The usual time is 2m 0s; the aim is 45s.");
  });

  it("flags a button pressed again and again", () => {
    const found = buildSuggestions({
      ...quiet,
      repeatTaps: [
        { screen: "/inventory/:itemId", control: "items.add-stock", count: 40, phoneCount: 30 },
      ],
    });

    expect(found[0]).toMatchObject({ id: "repeat-items.add-stock", severity: "high" });
    expect(found[0]?.seen).toContain("75% on phones");
  });

  it("rates an error by how often it meets a visit to the screen", () => {
    const common = buildSuggestions({
      ...quiet,
      errors: [{ screen: "/jobs/:jobId", errorKind: "refused", count: 20 }],
      screenViews: new Map([["/jobs/:jobId", 100]]),
    });
    const rare = buildSuggestions({
      ...quiet,
      errors: [{ screen: "/jobs/:jobId", errorKind: "server", count: 12 }],
      screenViews: new Map([["/jobs/:jobId", 1000]]),
    });
    const unknownViews = buildSuggestions({
      ...quiet,
      errors: [{ screen: "/jobs/:jobId", errorKind: "offline", count: 12 }],
    });

    expect(common[0]?.severity).toBe("medium");
    expect(rare[0]?.severity).toBe("low");
    expect(unknownViews[0]?.seen).toBe("12 times in 30 days.");
  });

  it("flags a search that finds nothing too often, without saying what was typed", () => {
    const found = buildSuggestions({
      ...quiet,
      searches: [
        { control: "find.search", found: 70, empty: 30 },
        { control: "items.search", found: 95, empty: 5 },
      ],
    });

    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: "search-find.search", severity: "high" });
    expect(found[0]?.seen).toContain("never recorded");
  });

  it("only calls a button quiet once there have been enough visits to judge", () => {
    expect(buildSuggestions({ ...quiet, visits: 99 })).toEqual([]);

    const found = buildSuggestions({
      ...quiet,
      visits: 150,
      controlTaps: new Map([["job.finish", 500]]),
    });
    const ids = found.map((entry) => entry.id);

    expect(ids).not.toContain("quiet-job.finish");
    expect(ids).toContain("quiet-scan.open");
    expect(found.every((entry) => entry.severity === "low")).toBe(true);
    expect(found[0]?.seen).toContain("Fewer than 10");
  });

  it("puts the most urgent first", () => {
    const found = buildSuggestions({
      ...quiet,
      tasks: [task({ started: 100, abandoned: 25 })],
      repeatTaps: [{ screen: "/jobs/:jobId", control: "job.finish", count: 50, phoneCount: 0 }],
    });

    expect(found.map((entry) => entry.severity)).toEqual(["high", "medium"]);
  });

  it("writes times a person can read", () => {
    expect(formatSeconds(45_000)).toBe("45s");
    expect(formatSeconds(61_000)).toBe("1m 1s");
  });
});
