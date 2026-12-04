import { readFileSync } from "node:fs";
import { join } from "node:path";

import { buildSchema, graphql } from "graphql";
import { describe, expect, it } from "vitest";

import { RailwayClient, type FetchFunction } from "../../src/billing/railway-client";
import { RAILWAY_MEASUREMENT_NAMES } from "../../src/billing/railway-pricing";

/*
 * These tests run the real client against Railway's real schema. The fixture is
 * the slice of Railway's public GraphQL schema that the Costs page queries,
 * copied from the introspection result in Railway's own CLI repository (see the
 * header of the file). graphql-js validates every query document and coerces
 * every variable against it, then serialises the answer exactly as a GraphQL
 * server would, so a misspelt field, a wrong argument type or a measurement
 * name Railway does not have fails here instead of on staging.
 *
 * The first version of this integration was written from memory of the shape,
 * with only hand-written fakes to test against, which can only agree with
 * whatever the author already believed.
 */
const schema = buildSchema(
  readFileSync(join(__dirname, "fixtures", "railway-schema-subset.graphql"), "utf8"),
);

interface UsageArguments {
  readonly measurements: readonly string[];
  readonly startDate?: string;
  readonly projectId?: string;
}

const usageRows = (args: UsageArguments): unknown[] =>
  args.measurements.map((measurement, index) => ({
    measurement,
    value: 100 * (index + 1) + (args.startDate === undefined ? 0 : 1),
    tags: { serviceId: "svc-1" },
  }));

const rootValue = {
  project: ({ id }: { id: string }) => ({
    name: `Project ${id}`,
    workspaceId: "ws-1",
    services: { edges: [{ node: { id: "svc-1", name: "api" } }] },
  }),
  workspace: () => ({
    customer: {
      currentUsage: 3.2,
      billingPeriod: { start: "2026-12-01T00:00:00.000Z", end: "2027-01-01T00:00:00.000Z" },
      usageLimit: { softLimit: 20, hardLimit: 50 },
    },
  }),
  usage: usageRows,
  estimatedUsage: ({ measurements, projectId }: UsageArguments) =>
    measurements.map((measurement) => ({
      measurement,
      estimatedValue: 5_000,
      projectId: projectId ?? "p",
    })),
};

const requests: string[] = [];
const railwayDouble: FetchFunction = async (_url, init) => {
  const { query, variables } = JSON.parse(init.body as string) as {
    query: string;
    variables: Record<string, unknown>;
  };
  requests.push(query);
  const result = await graphql({ schema, source: query, variableValues: variables, rootValue });
  return new Response(JSON.stringify(result), {
    status: result.errors === undefined ? 200 : 400,
    headers: { "content-type": "application/json" },
  });
};

const days = ["2026-12-03", "2026-12-04"];
const now = new Date("2026-12-04T10:00:00.000Z");

describe("the Railway client against Railway's published schema", () => {
  it("sends only queries the schema accepts, and reads what the schema returns", async () => {
    const data = await new RailwayClient(
      { token: "t", projectId: "p-1", workspaceId: null },
      railwayDouble,
    ).load(days, now);

    // Any validation or coercion failure would have come back as a 400 with
    // errors, which the client turns into a thrown failure, so reaching here
    // already means every document and variable was valid.
    expect(data.degraded).toEqual([]);
    expect(data.projectName).toBe("Project p-1");
    expect(data.services).toEqual([{ id: "svc-1", name: "api" }]);
    expect(data.days).toHaveLength(2);
    expect(data.days[0]?.rows).toHaveLength(RAILWAY_MEASUREMENT_NAMES.length);
    expect(data.periodUsage.map((row) => row.measurement)).toEqual(RAILWAY_MEASUREMENT_NAMES);
    expect(data.estimate).toHaveLength(RAILWAY_MEASUREMENT_NAMES.length);
    expect(data.customer).toEqual({
      currentUsageUsd: 3.2,
      periodStart: "2026-12-01T00:00:00.000Z",
      periodEnd: "2027-01-01T00:00:00.000Z",
      softLimitUsd: 20,
      hardLimitUsd: 50,
    });
    expect(requests.length).toBeGreaterThanOrEqual(5);
  });

  it("only asks for measurements Railway's MetricMeasurement enum contains", () => {
    const enumType = schema.getType("MetricMeasurement");
    const known = enumType !== undefined && "getValues" in enumType ? enumType.getValues() : [];
    const names = known.map((value) => value.name);
    for (const measurement of RAILWAY_MEASUREMENT_NAMES) {
      expect(names).toContain(measurement);
    }
  });

  // The test above is only worth anything if the double really does refuse what
  // the schema does not contain.
  it("would catch a field Railway does not have", async () => {
    const result = await graphql({
      schema,
      source: "query { usage(measurements: [CPU_USAGE]) { measurement valeu } }",
    });
    expect(result.errors?.[0]?.message).toContain('Cannot query field "valeu"');
  });
});
