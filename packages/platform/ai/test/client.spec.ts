import { describe, expect, it, vi, type Mock } from "vitest";

import { AiClient, AiError, type AiRequest } from "../src/client";
import type { AiConfiguration } from "../src/configuration";
import type { AiUsageLedger, AiUsageRecord } from "../src/ledger";

const configuration: AiConfiguration = {
  baseUrl: "https://api.example.com/v1",
  apiKey: "sk-secret",
  model: "gpt-6.1-terra",
  timeoutMilliseconds: 1_000,
  monthlyBudgetMicroUsd: undefined,
  rateOverride: undefined,
};

const request: AiRequest = {
  feature: "item_suggest",
  actorUserId: "user-1",
  messages: [{ role: "user", content: "hello" }],
  maxOutputTokens: 100,
};

const okBody = {
  choices: [{ finish_reason: "stop", message: { content: "hi" } }],
  usage: {
    prompt_tokens: 1_000,
    completion_tokens: 200,
    prompt_tokens_details: { cached_tokens: 400 },
  },
};

const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), { status: 200, ...init });

interface Harness {
  readonly client: AiClient;
  readonly records: AiUsageRecord[];
  readonly record: Mock<(entry: AiUsageRecord) => Promise<void>>;
  readonly monthToDate: Mock<() => Promise<number>>;
  readonly log: Mock<(entry: Readonly<Record<string, unknown>>) => void>;
}

const harness = (
  fetchImpl: (input: string, init: RequestInit) => Promise<Response>,
  overrides: Partial<AiConfiguration> = {},
  spent = 0,
): Harness => {
  const records: AiUsageRecord[] = [];
  const record = vi.fn((entry: AiUsageRecord) => {
    records.push(entry);
    return Promise.resolve();
  });
  const monthToDate = vi.fn(() => Promise.resolve(spent));
  const ledger: AiUsageLedger = { record, monthToDateMicroUsd: monthToDate };
  const log = vi.fn<(entry: Readonly<Record<string, unknown>>) => void>();
  const client = new AiClient({ ...configuration, ...overrides }, ledger, { log }, fetchImpl);
  return { client, records, record, monthToDate, log };
};

describe("the AI client", () => {
  it("sends one authorised request and records what it cost", async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(json(okBody, { headers: { "x-request-id": "req_1" } })),
    );
    const { client, records } = harness(fetchImpl);

    const answer = await client.complete(request);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-secret");
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: "gpt-6.1-terra",
      max_completion_tokens: 100,
    });
    expect(answer).toMatchObject({ text: "hi", finishReason: "stop" });
    expect(records).toEqual([
      expect.objectContaining({
        feature: "item_suggest",
        providerHost: "api.example.com",
        inputTokens: 1_000,
        cachedInputTokens: 400,
        outputTokens: 200,
        outcome: "succeeded",
        requestId: "req_1",
        actorUserId: "user-1",
        pricingBasis: "openai-2026-12-04",
      }),
    ]);
    expect(answer.estimatedCostMicroUsd).toBe(records[0]?.estimatedCostMicroUsd);
    expect(answer.priced).toBe(true);
  });

  it("asks for a strict JSON schema and passes tools when given them", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(okBody)));
    const { client } = harness(fetchImpl);

    await client.complete({
      ...request,
      responseSchema: { name: "thing", schema: { type: "object" } },
      tools: [{ name: "lookup", description: "d", parameters: { type: "object" } }],
    });

    const body = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    ) as Record<string, unknown>;
    expect(body.response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "thing", strict: true, schema: { type: "object" } },
    });
    expect(body.tools).toEqual([
      {
        type: "function",
        function: { name: "lookup", description: "d", parameters: { type: "object" } },
      },
    ]);
  });

  it("returns well-formed tool calls and ignores malformed ones", async () => {
    const { client } = harness(() =>
      Promise.resolve(
        json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  { id: "c1", function: { name: "lookup", arguments: "{}" } },
                  { id: "c2", function: { name: "lookup" } },
                  "junk",
                ],
              },
            },
          ],
        }),
      ),
    );

    const answer = await client.complete(request);

    expect(answer.text).toBeNull();
    expect(answer.finishReason).toBeNull();
    expect(answer.toolCalls).toEqual([
      { id: "c1", type: "function", function: { name: "lookup", arguments: "{}" } },
    ]);
  });

  // A call can be billed even when its answer is unusable, and the person who
  // pressed the button must still be able to see that on the bill.
  it("records a refused call as failed, and never repeats it on its own", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response("{}", { status: 500 })));
    const { client, records } = harness(fetchImpl);

    await expect(client.complete(request)).rejects.toMatchObject({
      code: "ai.provider_rejected",
      status: 500,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(records).toEqual([
      expect.objectContaining({ outcome: "failed", inputTokens: 0, estimatedCostMicroUsd: 0 }),
    ]);
  });

  // Staging answered every question with "refused the request" and no clue
  // whether the model, the key or a setting was wrong. The provider's short
  // identifiers say which; its message is skipped because it can echo the
  // request, which holds the stockroom's data.
  it("keeps the provider's error identifiers and drops its message", async () => {
    const body = JSON.stringify({
      error: {
        message: "Unsupported value: 'secret stock note'",
        type: "invalid_request_error",
        param: "max_completion_tokens",
        code: "unsupported_parameter",
      },
    });
    const { client, log } = harness(() => Promise.resolve(new Response(body, { status: 400 })));

    const error = await client.complete(request).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      status: 400,
      providerReason: "unsupported_parameter, invalid_request_error, param max_completion_tokens",
    });
    expect(JSON.stringify([error, log.mock.calls])).not.toContain("secret stock note");
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: "ai.provider_refused", status: 400 }),
    );
  });

  it("reports a rate limit as its own failure", async () => {
    const { client } = harness(() => Promise.resolve(new Response("{}", { status: 429 })));
    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.rate_limited" });
  });

  it("records an unreachable provider as failed", async () => {
    const { client, records } = harness(() => Promise.reject(new Error("connect ECONNREFUSED")));
    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.unreachable" });
    expect(records[0]?.outcome).toBe("failed");
  });

  it("gives up at the deadline", async () => {
    const { client, records } = harness(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
      { timeoutMilliseconds: 5 },
    );
    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.timed_out" });
    expect(records[0]?.outcome).toBe("failed");
  });

  it("rejects an answer that is not JSON", async () => {
    const { client, records } = harness(() =>
      Promise.resolve(new Response("<html>", { status: 200 })),
    );
    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.invalid_response" });
    expect(records[0]?.outcome).toBe("failed");
  });

  it("keeps the tokens it was billed for when the answer has no message", async () => {
    const { client, records } = harness(() =>
      Promise.resolve(json({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 5 } })),
    );
    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.invalid_response" });
    expect(records[0]).toMatchObject({ outcome: "failed", inputTokens: 50, outputTokens: 5 });
  });

  it("treats a missing usage block as zero rather than inventing one", async () => {
    const { client, records } = harness(() =>
      Promise.resolve(json({ choices: [{ message: { content: "x" } }] })),
    );
    await client.complete(request);
    expect(records[0]).toMatchObject({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 });
  });

  it("says when the model had no known price", async () => {
    const { client } = harness(() => Promise.resolve(json(okBody)), { model: "mystery-model" });
    expect(await client.complete(request)).toMatchObject({
      estimatedCostMicroUsd: 0,
      priced: false,
    });
  });

  it("uses the operator's prices over the card", async () => {
    const { client, records } = harness(() => Promise.resolve(json(okBody)), {
      rateOverride: { inputUsdPerMillion: 1, cachedInputUsdPerMillion: 1, outputUsdPerMillion: 1 },
    });
    await client.complete(request);
    expect(records[0]).toMatchObject({ estimatedCostMicroUsd: 1_200, pricingBasis: "configured" });
  });

  it("returns the answer even when the usage row cannot be written, and says so in the log", async () => {
    const { client, record, log } = harness(() => Promise.resolve(json(okBody)));
    record.mockRejectedValueOnce(new Error("postgres://user:pw@host failed"));

    await expect(client.complete(request)).resolves.toMatchObject({ text: "hi" });

    expect(log).toHaveBeenCalledWith({
      event: "ai.usage_not_recorded",
      feature: "item_suggest",
      errorName: "Error",
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("postgres://");
  });

  it("names a non-Error ledger failure without leaking it", async () => {
    const { client, record, log } = harness(() => Promise.resolve(json(okBody)));
    record.mockRejectedValueOnce("secret");
    await client.complete(request);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ errorName: "unknown" }));
  });
});

describe("the monthly limit", () => {
  it("refuses before sending anything once the limit is reached", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(okBody)));
    const { client, records } = harness(fetchImpl, { monthlyBudgetMicroUsd: 1_000 }, 1_000);

    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.budget_exhausted" });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(records).toEqual([]);
  });

  it("allows a call while there is room", async () => {
    const { client } = harness(
      () => Promise.resolve(json(okBody)),
      { monthlyBudgetMicroUsd: 1_000 },
      999,
    );
    await expect(client.complete(request)).resolves.toBeDefined();
  });

  // Not knowing what has been spent is not the same as having room.
  it("refuses when spend cannot be checked", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(okBody)));
    const { client, monthToDate } = harness(fetchImpl, { monthlyBudgetMicroUsd: 1_000 });
    monthToDate.mockRejectedValueOnce(new Error("down"));

    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.ledger_unavailable" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not look at spend when there is no limit", async () => {
    const { client, monthToDate } = harness(() => Promise.resolve(json(okBody)));
    await client.complete(request);
    expect(monthToDate).not.toHaveBeenCalled();
  });

  it("reports the cap and the month's spend for the buttons to show", async () => {
    const { client } = harness(
      () => Promise.resolve(json(okBody)),
      { monthlyBudgetMicroUsd: 5_000 },
      1_200,
    );
    expect(await client.budget()).toEqual({ capMicroUsd: 5_000, spentMicroUsd: 1_200 });
    expect(client.model).toBe("gpt-6.1-terra");
  });
});

describe("AiError", () => {
  it("carries a code and no provider text", () => {
    const error = new AiError("ai.provider_rejected", "refused", 400);
    expect(error).toMatchObject({ name: "AiError", code: "ai.provider_rejected", status: 400 });
  });
});
