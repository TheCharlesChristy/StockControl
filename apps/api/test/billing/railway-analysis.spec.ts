import { describe, expect, it } from "vitest";

import { analyseRailwayUsage, UNATTRIBUTED_SERVICE_ID } from "../../src/billing/railway-analysis";

const services = [
  { id: "api", name: "api" },
  { id: "idle", name: "recognition-core" },
];

describe("working out Railway costs from usage", () => {
  it("prices each resource at Railway's published rate", () => {
    const result = analyseRailwayUsage(
      [
        {
          date: "2026-12-03",
          rows: [
            { measurement: "CPU_USAGE", serviceId: "api", value: 1000 },
            { measurement: "MEMORY_USAGE_GB", serviceId: "api", value: 2000 },
            { measurement: "NETWORK_TX_GB", serviceId: "api", value: 4 },
          ],
        },
      ],
      services,
      "2026-12-04",
    );

    // 1000 * 0.000463 + 2000 * 0.000231 + 4 * 0.05
    expect(result.totalUsd).toBeCloseTo(0.463 + 0.462 + 0.2, 3);
    expect(result.byResource.find((entry) => entry.resource === "memory")?.costUsd).toBeCloseTo(
      0.462,
      3,
    );
  });

  it("keeps a service that cost nothing in the list, so a sleeping service is visible", () => {
    const result = analyseRailwayUsage(
      [{ date: "2026-12-03", rows: [{ measurement: "CPU_USAGE", serviceId: "api", value: 10 }] }],
      services,
      "2026-12-04",
    );

    expect(result.byService.map((service) => service.name)).toEqual(["api", "recognition-core"]);
    expect(result.byService[1]?.costUsd).toBe(0);
  });

  it("shows a deleted service by its own row instead of folding it into something else", () => {
    // A removed service that was expensive is exactly what an Admin wants to see.
    const result = analyseRailwayUsage(
      [
        {
          date: "2026-12-03",
          rows: [{ measurement: "CPU_USAGE", serviceId: "gone-1234-abcd", value: 500 }],
        },
      ],
      services,
      "2026-12-04",
    );

    expect(result.byService[0]?.name).toBe("Removed service (gone-123)");
  });

  it("gives storage that Railway cannot tie to a service its own row", () => {
    const result = analyseRailwayUsage(
      [
        {
          date: "2026-12-03",
          rows: [{ measurement: "DISK_USAGE_GB", serviceId: null, value: 100_000 }],
        },
      ],
      services,
      "2026-12-04",
    );

    expect(result.byService[0]?.serviceId).toBe(UNATTRIBUTED_SERVICE_ID);
    expect(result.byResource.find((entry) => entry.resource === "volume")?.costUsd).toBeGreaterThan(
      0,
    );
  });

  it("ignores measurements it does not bill and values that are not sensible numbers", () => {
    const result = analyseRailwayUsage(
      [
        {
          date: "2026-12-03",
          rows: [
            { measurement: "CPU_LIMIT", serviceId: "api", value: 99 },
            { measurement: "CPU_USAGE", serviceId: "api", value: Number.NaN },
            { measurement: "CPU_USAGE", serviceId: "api", value: -5 },
          ],
        },
      ],
      services,
      "2026-12-04",
    );

    expect(result.totalUsd).toBe(0);
  });

  it("marks only today as still accumulating", () => {
    const result = analyseRailwayUsage(
      [
        { date: "2026-12-03", rows: [] },
        { date: "2026-12-04", rows: [] },
      ],
      services,
      "2026-12-04",
    );

    expect(result.daily.map((day) => day.partial)).toEqual([false, true]);
  });
});
