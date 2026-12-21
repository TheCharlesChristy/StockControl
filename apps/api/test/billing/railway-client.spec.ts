import { describe, expect, it, vi } from "vitest";

import type { SettledDayStore } from "../../src/billing/railway-cache-store";
import type { DailyUsage } from "../../src/billing/railway-analysis";

import {
  RAILWAY_GRAPHQL_URL,
  RailwayClient,
  RailwayRequestError,
  type FetchFunction,
} from "../../src/billing/railway-client";

const configuration = { token: "secret-token-value", projectId: "project-1", workspaceId: null };

const answer = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify({ data }), {
    status,
    headers: { "content-type": "application/json" },
  });

const answerWithError = (message: string): Response =>
  new Response(JSON.stringify({ errors: [{ message, extensions: { code: "BAD_USER_INPUT" } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const days = ["2026-12-03", "2026-12-04"];
const now = new Date("2026-12-04T10:00:00.000Z");

function routed(handlers: {
  readonly project?: () => Response;
  readonly usage?: () => Response;
  readonly period?: () => Response;
  readonly estimate?: () => Response;
  readonly customer?: () => Response;
}): { fetch: FetchFunction; bodies: { query: string; variables: Record<string, unknown> }[] } {
  const bodies: { query: string; variables: Record<string, unknown> }[] = [];
  const fetch: FetchFunction = (_url, init) => {
    const body = JSON.parse(init.body as string) as {
      query: string;
      variables: Record<string, unknown>;
    };
    bodies.push(body);
    if (body.query.includes("ProjectServices")) {
      return Promise.resolve(
        handlers.project?.() ??
          answer({
            project: {
              name: "Plumbing",
              workspaceId: "ws-1",
              services: { edges: [{ node: { id: "svc-1", name: "api" } }] },
            },
          }),
      );
    }
    if (body.query.includes("BillingPeriodUsage")) {
      return Promise.resolve(
        handlers.period?.() ??
          answer({
            usage: [{ measurement: "CPU_USAGE", value: 100, tags: { serviceId: "svc-1" } }],
          }),
      );
    }
    if (body.query.includes("BillingEstimate")) {
      return Promise.resolve(
        handlers.estimate?.() ??
          answer({ estimatedUsage: [{ measurement: "CPU_USAGE", estimatedValue: 5000 }] }),
      );
    }
    if (body.query.includes("BillingCustomer")) {
      return Promise.resolve(
        handlers.customer?.() ??
          answer({
            workspace: {
              customer: {
                currentUsage: 3.2,
                billingPeriod: { start: "2026-12-01T00:00:00Z", end: "2027-01-01T00:00:00Z" },
                usageLimit: { softLimit: 20, hardLimit: 50 },
              },
            },
          }),
      );
    }
    return Promise.resolve(
      handlers.usage?.() ??
        answer({
          d0: [{ measurement: "CPU_USAGE", value: 40, tags: { serviceId: "svc-1" } }],
          d1: [{ measurement: "MEMORY_USAGE_GB", value: 60, tags: { serviceId: "svc-1" } }],
        }),
    );
  };
  return { fetch, bodies };
}

describe("reading usage from Railway", () => {
  it("collects services, each day's usage, the period, the estimate and the customer in a handful of calls", async () => {
    const { fetch, bodies } = routed({});
    const data = await new RailwayClient(configuration, fetch).load(days, now);

    expect(data.projectName).toBe("Plumbing");
    expect(data.services).toEqual([{ id: "svc-1", name: "api" }]);
    expect(data.days[0]?.rows[0]).toMatchObject({
      measurement: "CPU_USAGE",
      serviceId: "svc-1",
      value: 40,
    });
    expect(data.days[1]?.rows[0]?.measurement).toBe("MEMORY_USAGE_GB");
    expect(data.periodUsage).toHaveLength(1);
    expect(data.estimate).toEqual([{ measurement: "CPU_USAGE", serviceId: null, value: 5000 }]);
    expect(data.customer).toMatchObject({
      currentUsageUsd: 3.2,
      softLimitUsd: 20,
      hardLimitUsd: 50,
    });
    // Project, customer, one batch of days, period, estimate.
    expect(bodies).toHaveLength(5);
  });

  it("sends the token only to Railway's own address, as a bearer credential", async () => {
    const calls: { url: string; headers: unknown }[] = [];
    const base = routed({});
    const fetch: FetchFunction = (url, init) => {
      calls.push({ url, headers: init.headers });
      return base.fetch(url, init);
    };
    await new RailwayClient(configuration, fetch).load(days, now);

    for (const call of calls) {
      expect(call.url).toBe(RAILWAY_GRAPHQL_URL);
      expect(call.headers).toMatchObject({ authorization: "Bearer secret-token-value" });
    }
  });

  it("never lets the token or Railway's error text into the failure it throws", async () => {
    // GraphQL errors can echo the query, and the request carries a credential.
    const { fetch } = routed({
      project: () =>
        new Response(
          JSON.stringify({ errors: [{ message: "Not Authorized: secret-token-value rejected" }] }),
          { status: 200 },
        ),
    });

    const failure = await new RailwayClient(configuration, fetch)
      .load(days, now)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RailwayRequestError);
    expect((failure as RailwayRequestError).kind).toBe("unauthorised");
    expect(String((failure as RailwayRequestError).message)).not.toContain("secret");
  });

  // Staging answered BAD_USER_INPUT and nothing else, so what Railway objected
  // to could not be read without another round trip.
  it("keeps Railway's own words for a refused request, so the cause can be read", async () => {
    const { fetch } = routed({
      usage: () =>
        new Response(
          JSON.stringify({
            errors: [
              {
                message: 'Cannot query field "usage" on type "Query".',
                extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
              },
            ],
          }),
          { status: 400 },
        ),
    });

    const failure = (await new RailwayClient(configuration, fetch)
      .load(days, now)
      .catch((error: unknown) => error)) as RailwayRequestError;

    expect(failure).toMatchObject({
      kind: "rejected",
      step: "usage",
      providerMessage: 'Cannot query field "usage" on type "Query".',
    });
  });

  it("blanks the token out of Railway's words and keeps them to one short line", async () => {
    const { fetch } = routed({
      usage: () =>
        new Response(
          JSON.stringify({
            errors: [
              {
                message: `Bad value for secret-token-value\n\tnear ${"x".repeat(1_000)}`,
              },
            ],
          }),
          { status: 200 },
        ),
    });

    const failure = (await new RailwayClient(configuration, fetch)
      .load(days, now)
      .catch((error: unknown) => error)) as RailwayRequestError;

    expect(failure.providerMessage).toContain("Bad value for [token] near xxx");
    expect(failure.providerMessage).not.toContain("secret");
    expect(failure.providerMessage).not.toMatch(/[\n\t]/u);
    expect(failure.providerMessage?.length).toBeLessThanOrEqual(300);
  });

  // The refusal that says "Not Authorized" is about the token, and its words
  // add nothing the page does not already say.
  it("does not keep Railway's words for an authorisation failure", async () => {
    const { fetch } = routed({
      project: () =>
        new Response(JSON.stringify({ errors: [{ message: "Not Authorized" }] }), { status: 200 }),
    });
    const failure = (await new RailwayClient(configuration, fetch)
      .load(days, now)
      .catch((error: unknown) => error)) as RailwayRequestError;
    expect(failure).toMatchObject({ kind: "unauthorised" });
    expect(failure.providerMessage).toBeUndefined();
  });

  // Every example in Railway's docs writes a DateTime as 2024-01-01T00:00:00Z.
  it("sends dates in Railway's documented form, without fractional seconds", async () => {
    const { fetch, bodies } = routed({});
    await new RailwayClient(configuration, fetch).load(days, new Date("2026-12-04T10:00:00.789Z"));
    const sent = bodies
      .flatMap((body) => Object.values(body.variables))
      .filter((value): value is string => typeof value === "string" && /^\d{4}-/u.test(value));
    expect(sent.length).toBeGreaterThan(0);
    for (const value of sent) {
      expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u);
    }
  });

  it.each([
    ["a 401", () => new Response("{}", { status: 401 }), "unauthorised"],
    ["a 429", () => new Response("{}", { status: 429 }), "rate-limited"],
    ["a 500 with no body", () => new Response("oops", { status: 500 }), "unreachable"],
    ["an answer that is not JSON", () => new Response("<html>", { status: 200 }), "rejected"],
    [
      "GraphQL errors",
      () => new Response(JSON.stringify({ errors: [{ message: "bad field" }] })),
      "rejected",
    ],
  ])("reports %s as %s", async (_label, respond, kind) => {
    const { fetch } = routed({ project: respond });

    await expect(new RailwayClient(configuration, fetch).load(days, now)).rejects.toMatchObject({
      kind,
    });
  });

  it("reports an unreachable network as unreachable", async () => {
    const fetch = vi.fn<FetchFunction>().mockRejectedValue(new TypeError("fetch failed"));

    await expect(new RailwayClient(configuration, fetch).load(days, now)).rejects.toMatchObject({
      kind: "unreachable",
    });
  });

  it("keeps the usage when only the end-of-period estimate fails, and says it did", async () => {
    const { fetch } = routed({ estimate: () => new Response("{}", { status: 429 }) });
    const data = await new RailwayClient(configuration, fetch).load(days, now);

    expect(data.estimate).toBeNull();
    expect(data.days).toHaveLength(2);
    expect(data.degraded).toEqual([
      { step: "estimate", kind: "rate-limited", errorCode: undefined },
    ]);
  });

  it("keeps the usage when billing-period details cannot be read", async () => {
    const { fetch } = routed({ customer: () => new Response("{}", { status: 403 }) });
    const data = await new RailwayClient(configuration, fetch).load(days, now);

    expect(data.customer).toBeNull();
    expect(data.days).toHaveLength(2);
    expect(data.degraded.map((entry) => entry.step)).toEqual(["customer"]);
  });

  // The period total used to ride in the same query as the days, so one refusal
  // took the whole page with it.
  it("falls back to summing the days when Railway's period total is refused", async () => {
    const { fetch } = routed({
      period: () =>
        new Response(
          JSON.stringify({
            errors: [{ message: "x", extensions: { code: "BAD_USER_INPUT" } }],
          }),
          { status: 400 },
        ),
    });
    const data = await new RailwayClient(configuration, fetch).load(days, now);

    expect(data.periodUsage).toEqual([]);
    expect(data.degraded).toEqual([
      { step: "period", kind: "rejected", errorCode: "BAD_USER_INPUT" },
    ]);
  });

  it("asks for the period from the billing cycle's start, not from a default the server picks", async () => {
    const { fetch, bodies } = routed({});
    await new RailwayClient(configuration, fetch).load(days, now);
    const period = bodies.find((body) => body.query.includes("BillingPeriodUsage"));
    expect(period?.variables["start"]).toBe("2026-12-01T00:00:00Z");

    const noCustomer = routed({ customer: () => new Response("{}", { status: 403 }) });
    await new RailwayClient(configuration, noCustomer.fetch).load(days, now);
    const fallback = noCustomer.bodies.find((body) => body.query.includes("BillingPeriodUsage"));
    expect(fallback?.variables["start"]).toBe("2026-12-01T00:00:00Z");
  });

  it("reads a month in small batches, so no single request carries 31 aliased queries", async () => {
    const month = Array.from({ length: 31 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 10, 4 + index));
      return date.toISOString().slice(0, 10);
    });
    const base = routed({});
    const fetch: FetchFunction = (url, init) => base.fetch(url, init);
    const data = await new RailwayClient(configuration, fetch).load(month, now);

    const usageCalls = base.bodies.filter((body) => body.query.includes("BillingUsage"));
    expect(usageCalls).toHaveLength(16);
    for (const call of usageCalls) {
      expect(call.query.match(/\bd\d+: usage/gu)?.length ?? 0).toBeLessThanOrEqual(2);
    }
    expect(data.days.map((day) => day.date)).toEqual(month);
  });

  // Staging: "Too many usage queries are running at once. Please retry in 120
  // seconds. Limit: 16 concurrent usage queries per client." Counting aliased
  // fields (at most nine in flight) was still refused, so what is held down now
  // is fields times measurements, the larger reading of what Railway counts.
  it("never has more than eight measurements of usage in flight, however long the window", async () => {
    const month = Array.from({ length: 31 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 10, 4 + index));
      return date.toISOString().slice(0, 10);
    });
    let inFlight = 0;
    let peak = 0;
    const base = routed({});
    const fetch: FetchFunction = async (url, init) => {
      const { query, variables } = JSON.parse(init.body as string) as {
        query: string;
        variables: { measurements?: readonly string[] };
      };
      const units =
        (query.match(/\busage\(/gu)?.length ?? 0) * (variables.measurements?.length ?? 0);
      inFlight += units;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= units;
      return base.fetch(url, init);
    };

    const data = await new RailwayClient(configuration, fetch).load(month, now);

    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(8);
    expect(data.days).toHaveLength(31);
    expect(data.degraded).toEqual([]);
  });

  describe("days that are finished", () => {
    const month = Array.from({ length: 31 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 10, 4 + index));
      return date.toISOString().slice(0, 10);
    });

    const daysAsked = (bodies: { query: string; variables: Record<string, unknown> }[]): string[] =>
      bodies
        .filter((body) => body.query.includes("BillingUsage"))
        .flatMap((body) =>
          Object.entries(body.variables)
            .filter(([key]) => /^s\d+$/u.test(key))
            .map(([, value]) => String(value).slice(0, 10)),
        );

    // The point of the cache: a page that asks for thirty days every ten
    // minutes is what ran into Railway's limit, and past days never change.
    it("are read once, so a later read asks only for the days still moving", async () => {
      const base = routed({});
      const client = new RailwayClient(configuration, base.fetch);
      await client.load(month, now);
      const firstRead = daysAsked(base.bodies);
      expect(firstRead).toHaveLength(31);

      base.bodies.length = 0;
      const later = new Date(now.getTime() + 10 * 60_000);
      const data = await client.load(month, later);

      expect(daysAsked(base.bodies)).toEqual(["2026-12-04"]);
      expect(data.days.map((day) => day.date)).toEqual(month);
    });

    it("leaves yesterday to be read again until Railway has had an hour to finish it", async () => {
      const base = routed({});
      const client = new RailwayClient(configuration, base.fetch);
      const justAfterMidnight = new Date("2026-12-04T00:20:00.000Z");
      await client.load(month, justAfterMidnight);

      base.bodies.length = 0;
      await client.load(month, new Date("2026-12-04T00:40:00.000Z"));
      expect(daysAsked(base.bodies)).toEqual(["2026-12-03", "2026-12-04"]);

      // Read at 00:40 it was still too fresh to keep; read again at 01:30 it is.
      base.bodies.length = 0;
      await client.load(month, new Date("2026-12-04T01:30:00.000Z"));
      expect(daysAsked(base.bodies)).toEqual(["2026-12-03", "2026-12-04"]);

      base.bodies.length = 0;
      await client.load(month, new Date("2026-12-04T01:40:00.000Z"));
      expect(daysAsked(base.bodies)).toEqual(["2026-12-04"]);
    });

    // Staging's first read was refused part-way; asking for the whole month
    // again would have been refused at the same point.
    it("are kept when Railway refuses part-way, so the next read carries on from there", async () => {
      const base = routed({});
      let usageCalls = 0;
      const fetch: FetchFunction = (url, init) => {
        const { query } = JSON.parse(init.body as string) as { query: string };
        if (query.includes("BillingUsage")) {
          usageCalls += 1;
          if (usageCalls === 6) {
            return Promise.resolve(
              answerWithError(
                "Too many usage queries are running at once. Please retry in 120 seconds. Limit: 16 concurrent usage queries per client.",
              ),
            );
          }
        }
        return base.fetch(url, init);
      };
      const client = new RailwayClient(configuration, fetch);

      await expect(client.load(month, now)).rejects.toMatchObject({ kind: "rate-limited" });
      base.bodies.length = 0;
      const data = await client.load(month, now);

      // The five requests that were answered, ten days, are not asked for again.
      const asked = daysAsked(base.bodies);
      expect(asked.length).toBeLessThanOrEqual(21);
      for (const kept of month.slice(0, 10)) {
        expect(asked).not.toContain(kept);
      }
      expect(data.days.map((day) => day.date)).toEqual(month);
    });

    // The cause of the slow Costs page: every restart began with thirty days
    // to fetch two at a time, which outlasted the web server's patience.
    it("outlive a restart when a store is given, so a fresh process asks only for what is still moving", async () => {
      const kept = new Map<string, DailyUsage>();
      const store: SettledDayStore = {
        load: (first) => Promise.resolve([...kept.values()].filter((day) => day.date >= first)),
        save: (usage) => {
          kept.set(usage.date, usage);
          return Promise.resolve();
        },
        pruneBefore: () => Promise.resolve(),
      };
      await new RailwayClient(configuration, routed({}).fetch, store).load(month, now);
      await vi.waitFor(() => {
        expect(kept.size).toBe(30);
      });

      const afterRestart = routed({});
      const data = await new RailwayClient(configuration, afterRestart.fetch, store).load(
        month,
        now,
      );

      expect(daysAsked(afterRestart.bodies)).toEqual(["2026-12-04"]);
      expect(data.days.map((day) => day.date)).toEqual(month);
    });

    it("are asked of Railway again when the store cannot be read", async () => {
      const store: SettledDayStore = {
        load: () => Promise.reject(new Error("connection refused")),
        save: () => Promise.reject(new Error("connection refused")),
        pruneBefore: () => Promise.resolve(),
      };
      const base = routed({});

      const data = await new RailwayClient(configuration, base.fetch, store).load(month, now);

      expect(daysAsked(base.bodies)).toHaveLength(31);
      expect(data.days).toHaveLength(31);
    });

    it("are forgotten once the window has moved past them", async () => {
      const base = routed({});
      const client = new RailwayClient(configuration, base.fetch);
      await client.load(["2026-12-01", "2026-12-02"], now);
      base.bodies.length = 0;
      await client.load(["2026-12-02", "2026-12-03"], now);
      base.bodies.length = 0;
      await client.load(["2026-12-01", "2026-12-02"], now);

      expect(daysAsked(base.bodies)).toEqual(["2026-12-01"]);
    });
  });

  it("stops waiting for a turn when the overall deadline passes", async () => {
    const month = Array.from({ length: 31 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 10, 4 + index));
      return date.toISOString().slice(0, 10);
    });
    const base = routed({});
    const controller = new AbortController();
    let held = 0;
    const fetch: FetchFunction = (url, init) => {
      if (!(JSON.parse(init.body as string) as { query: string }).query.includes("BillingUsage")) {
        return base.fetch(url, init);
      }
      held += 1;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    };

    const loading = new RailwayClient(configuration, fetch).load(month, now, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();

    await expect(loading).rejects.toBeInstanceOf(RailwayRequestError);
    // One request had its turn; the rest never sent anything.
    expect(held).toBe(1);
  });

  it("reads Railway's concurrency refusal as a rate limit and keeps how long to wait", async () => {
    const { fetch } = routed({
      usage: () =>
        new Response(
          JSON.stringify({
            errors: [
              {
                message:
                  "Too many usage queries are running at once. Please retry in 120 seconds. Limit: 16 concurrent usage queries per client.",
                extensions: { code: "BAD_USER_INPUT" },
                traceId: "trace-1",
              },
            ],
          }),
          { status: 200 },
        ),
    });

    const failure = (await new RailwayClient(configuration, fetch)
      .load(days, now)
      .catch((error: unknown) => error)) as RailwayRequestError;

    expect(failure).toMatchObject({
      kind: "rate-limited",
      step: "usage",
      errorCode: "BAD_USER_INPUT",
      retryAfterSeconds: 120,
    });
    expect(failure.providerMessage).toContain("Too many usage queries");
  });

  it("keeps a Retry-After header from an HTTP 429, within sane bounds", async () => {
    const respond = (retryAfter: string) => () =>
      new Response("{}", { status: 429, headers: { "retry-after": retryAfter } });
    const wait = async (retryAfter: string): Promise<number | undefined> => {
      const { fetch } = routed({ project: respond(retryAfter) });
      const failure = (await new RailwayClient(configuration, fetch)
        .load(days, now)
        .catch((error: unknown) => error)) as RailwayRequestError;
      return failure.retryAfterSeconds;
    };

    expect(await wait("30")).toBe(30);
    expect(await wait("100000")).toBe(900);
    expect(await wait("Wed, 21 Oct 2026 07:28:00 GMT")).toBeUndefined();
    expect(await wait("0")).toBeUndefined();
  });

  // Railway's documented error object is { message, extensions: { code },
  // traceId }. The code and trace id say what kind of refusal it was without
  // carrying any of its text.
  it("keeps the error class, HTTP status and trace id, but not the message", async () => {
    const { fetch } = routed({
      usage: () =>
        new Response(
          JSON.stringify({
            errors: [
              {
                message: "Problem processing request for secret-token-value",
                extensions: { code: "INTERNAL_SERVER_ERROR" },
                traceId: "trace-123",
              },
            ],
          }),
          { status: 200 },
        ),
    });

    const failure = (await new RailwayClient(configuration, fetch)
      .load(days, now)
      .catch((error: unknown) => error)) as RailwayRequestError;

    expect(failure).toMatchObject({
      kind: "rejected",
      step: "usage",
      errorCode: "INTERNAL_SERVER_ERROR",
      httpStatus: 200,
      traceId: "trace-123",
    });
    expect(failure.providerMessage).toBe("Problem processing request for [token]");
    expect(JSON.stringify(failure)).not.toContain("secret");
  });

  it("stops each day's window at the present, so today is not billed for hours that have not happened", async () => {
    const { fetch, bodies } = routed({});
    await new RailwayClient(configuration, fetch).load(days, now);

    const usageCall = bodies.find((body) => body.query.includes("BillingUsage"));
    expect(usageCall?.variables["e1"]).toBe("2026-12-04T10:00:00Z");
    expect(usageCall?.variables["e0"]).toBe("2026-12-04T00:00:00Z");
  });

  // The page waited for these one after another: eight round trips in a row
  // before anything was shown. Only the project (which names the workspace)
  // and the customer (which gives the period) genuinely have to come first.
  describe("how the requests are scheduled", () => {
    const month = Array.from({ length: 31 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 10, 4 + index));
      return date.toISOString().slice(0, 10);
    });

    /** Answers every request after `latencyMs`, recording how many were in flight at once. */
    function slow(latencyMs: number): {
      fetch: FetchFunction;
      peak: () => number;
      order: () => string[];
    } {
      const base = routed({});
      let inFlight = 0;
      let peak = 0;
      const order: string[] = [];
      const fetch: FetchFunction = async (url, init) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        const name = /query (\w+)/u.exec(JSON.parse(init.body as string).query as string)?.[1];
        order.push(`start ${name ?? "?"}`);
        await new Promise((resolve) => setTimeout(resolve, latencyMs));
        inFlight -= 1;
        order.push(`end ${name ?? "?"}`);
        return base.fetch(url, init);
      };
      return { fetch, peak: () => peak, order: () => order };
    }

    // Slower than the old four-at-a-time reading, on purpose: Railway refused
    // that one. The first read after a restart takes about a dozen round trips,
    // and every read after it asks for a day or two.
    it("sends one usage request at a time, with the customer read alongside", async () => {
      const base = routed({});
      let usageInFlight = 0;
      let usagePeak = 0;
      let allInFlight = 0;
      let allPeak = 0;
      const fetch: FetchFunction = async (url, init) => {
        const { query } = JSON.parse(init.body as string) as { query: string };
        const isUsage = /\busage\(/u.test(query);
        allInFlight += 1;
        allPeak = Math.max(allPeak, allInFlight);
        if (isUsage) {
          usageInFlight += 1;
          usagePeak = Math.max(usagePeak, usageInFlight);
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
        allInFlight -= 1;
        if (isUsage) {
          usageInFlight -= 1;
        }
        return base.fetch(url, init);
      };
      await new RailwayClient(configuration, fetch).load(month, now);

      expect(usagePeak).toBe(1);
      expect(allPeak).toBeGreaterThan(1);
    });

    it("still reads the project first and the billing period after the customer", async () => {
      const { fetch, order } = slow(10);
      await new RailwayClient(configuration, fetch).load(month, now);

      const log = order();
      expect(log[0]).toBe("start ProjectServices");
      expect(log.indexOf("end ProjectServices")).toBeLessThan(log.indexOf("start BillingCustomer"));
      expect(log.indexOf("end BillingCustomer")).toBeLessThan(
        log.indexOf("start BillingPeriodUsage"),
      );
    });

    it("returns the days in order even though the batches finish in any order", async () => {
      const base = routed({});
      let calls = 0;
      const fetch: FetchFunction = async (url, init) => {
        const body = JSON.parse(init.body as string) as { query: string };
        if (body.query.includes("BillingUsage")) {
          calls += 1;
          // The first batch is the slowest, so it finishes last.
          await new Promise((resolve) => setTimeout(resolve, calls === 1 ? 40 : 1));
        }
        return base.fetch(url, init);
      };
      const data = await new RailwayClient(configuration, fetch).load(month, now);

      expect(data.days.map((day) => day.date)).toEqual(month);
    });

    it("calls off the other requests when the days cannot be read", async () => {
      const sent: string[] = [];
      const base = routed({ usage: () => new Response("{}", { status: 429 }) });
      const fetch: FetchFunction = (url, init) => {
        sent.push(/query (\w+)/u.exec(JSON.parse(init.body as string).query as string)?.[1] ?? "?");
        return base.fetch(url, init);
      };

      await expect(new RailwayClient(configuration, fetch).load(month, now)).rejects.toMatchObject({
        kind: "rate-limited",
      });
      // The estimate was queued behind the day batches, and was dropped from the
      // queue when they failed rather than sent to a service that is saying no.
      expect(sent).not.toContain("BillingEstimate");
    });

    it("reports a request that ran out of time as timed out, not as a broken network", async () => {
      const fetch: FetchFunction = (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason as Error);
          });
        });

      await expect(
        new RailwayClient(configuration, fetch).load(days, now, AbortSignal.timeout(20)),
      ).rejects.toMatchObject({ kind: "timed-out" });
    });
  });
});
