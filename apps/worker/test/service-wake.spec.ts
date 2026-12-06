import { describe, expect, it } from "vitest";

import { waitUntilServiceReady } from "../src/recognition/service-wake";

const refused = (): Promise<Response> =>
  Promise.reject(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }));

const clock = (): {
  readonly now: () => number;
  readonly sleep: (milliseconds: number) => Promise<void>;
  readonly slept: number[];
} => {
  let current = 0;
  const slept: number[] = [];
  return {
    now: () => current,
    sleep: (milliseconds) => {
      slept.push(milliseconds);
      current += milliseconds;
      return Promise.resolve();
    },
    slept,
  };
};

describe("waitUntilServiceReady", () => {
  it("returns at once when the service is already awake", async () => {
    const time = clock();
    const result = await waitUntilServiceReady("http://core/health/ready", {
      budgetMilliseconds: 60_000,
      fetchImpl: () => Promise.resolve(new Response(null, { status: 200 })),
      ...time,
    });

    expect(result).toEqual({ ready: true, attempts: 1, waitedMilliseconds: 0 });
    expect(time.slept).toEqual([]);
  });

  // Production, 4 December 2026: a sleeping recognition-core refused the
  // worker's call within 250 ms and only listened 11 s later.
  it("keeps trying while a sleeping service refuses connections, then reports it ready", async () => {
    const time = clock();
    const answers = [refused, refused, refused];
    const result = await waitUntilServiceReady("http://core/health/ready", {
      budgetMilliseconds: 60_000,
      fetchImpl: () => answers.shift()?.() ?? Promise.resolve(new Response(null, { status: 200 })),
      ...time,
    });

    expect(result).toEqual({ ready: true, attempts: 4, waitedMilliseconds: 3_500 });
    expect(time.slept).toEqual([500, 1_000, 2_000]);
  });

  it("treats a loading model's 503 as not ready yet", async () => {
    const time = clock();
    const statuses = [503, 503, 200];
    const result = await waitUntilServiceReady("http://fusion/health", {
      budgetMilliseconds: 60_000,
      fetchImpl: () => Promise.resolve(new Response(null, { status: statuses.shift() ?? 200 })),
      ...time,
    });

    expect(result.ready).toBe(true);
    expect(result.attempts).toBe(3);
  });

  it("caps the gap between attempts and gives up when the budget runs out", async () => {
    const time = clock();
    const result = await waitUntilServiceReady("http://core/health/ready", {
      budgetMilliseconds: 20_000,
      fetchImpl: refused,
      ...time,
    });

    expect(result.ready).toBe(false);
    expect(time.slept).toEqual([500, 1_000, 2_000, 4_000, 4_000, 4_000, 4_000]);
    expect(result.waitedMilliseconds).toBeLessThanOrEqual(20_000);
  });

  it("abandons a probe that hangs instead of waiting past the budget", async () => {
    const startedAt = Date.now();
    const result = await waitUntilServiceReady("http://core/health/ready", {
      budgetMilliseconds: 1,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "AbortError"));
          });
        }),
    });

    expect(result.ready).toBe(false);
    expect(result.attempts).toBe(1);
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it("uses the real clock and timer when none are supplied", async () => {
    const statuses = [503, 200];
    const result = await waitUntilServiceReady("http://core/health/ready", {
      budgetMilliseconds: 5_000,
      fetchImpl: () => Promise.resolve(new Response(null, { status: statuses.shift() ?? 200 })),
    });

    expect(result.ready).toBe(true);
    expect(result.waitedMilliseconds).toBeGreaterThanOrEqual(400);
  });
});
