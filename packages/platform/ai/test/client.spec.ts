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
  reasoningEffort: undefined,
};

const request: AiRequest = {
  feature: "item_suggest",
  actorUserId: "user-1",
  messages: [{ role: "user", content: "hello" }],
  maxOutputTokens: 100,
};

/*
 * Shaped like the sample response in OpenAI's published OpenAPI description of
 * `POST /v1/responses` (github.com/openai/openai-openapi, `Response` and
 * `ResponseUsage`): an `output` list of typed items and `input_tokens` /
 * `output_tokens` usage. A reasoning item comes first on purpose, since an
 * answer is not always `output[0]`.
 */
const okBody = {
  id: "resp_67ccd3a9da748190baa7f1570fe91ac604becb25c45c1d41",
  object: "response",
  status: "completed",
  incomplete_details: null,
  error: null,
  output: [
    { type: "reasoning", id: "rs_1", summary: [] },
    {
      type: "message",
      id: "msg_1",
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", text: "hi", annotations: [], logprobs: [] }],
    },
  ],
  usage: {
    input_tokens: 1_000,
    input_tokens_details: { cached_tokens: 400, cache_write_tokens: 0 },
    output_tokens: 200,
    output_tokens_details: { reasoning_tokens: 128 },
    total_tokens: 1_200,
  },
};

const bodyOf = (fetchImpl: Mock): Record<string, unknown> =>
  JSON.parse(
    (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
  ) as Record<string, unknown>;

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
    expect(url).toBe("https://api.example.com/v1/responses");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-secret");
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: "gpt-6.1-terra",
      input: [{ role: "user", content: "hello" }],
      max_output_tokens: 100,
      store: false,
    });
    expect(answer).toMatchObject({ text: "hi", finishReason: "completed" });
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

  // Staging answered every question with a 400 on `reasoning_effort`: Chat
  // Completions refuses function tools on reasoning models. None of the
  // Chat Completions fields may come back, whichever feature is calling.
  it("speaks the Responses format and none of the Chat Completions one", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(okBody)));
    const { client } = harness(fetchImpl);

    await client.complete({
      ...request,
      responseSchema: { name: "thing", schema: { type: "object" } },
      tools: [{ name: "lookup", description: "d", parameters: { type: "object" } }],
    });

    const body = bodyOf(fetchImpl);
    expect(body.text).toEqual({
      format: { type: "json_schema", name: "thing", strict: true, schema: { type: "object" } },
    });
    expect(body.tools).toEqual([
      {
        type: "function",
        name: "lookup",
        description: "d",
        parameters: { type: "object" },
        strict: false,
      },
    ]);
    for (const retired of [
      "messages",
      "max_tokens",
      "max_completion_tokens",
      "response_format",
      "reasoning_effort",
    ]) {
      expect(body).not.toHaveProperty(retired);
    }
  });

  it("sends the reasoning effort only when the operator chose one", async () => {
    const without = vi.fn(() => Promise.resolve(json(okBody)));
    await harness(without).client.complete(request);
    expect(bodyOf(without)).not.toHaveProperty("reasoning");

    const withEffort = vi.fn(() => Promise.resolve(json(okBody)));
    await harness(withEffort, { reasoningEffort: "low" }).client.complete(request);
    expect(bodyOf(withEffort).reasoning).toEqual({ effort: "low" });
  });

  it("never asks for fewer output tokens than the provider accepts", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(okBody)));
    await harness(fetchImpl).client.complete({ ...request, maxOutputTokens: 4 });
    expect(bodyOf(fetchImpl).max_output_tokens).toBe(16);
  });

  it("turns images, an assistant tool call and its result into Responses items", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(okBody)));
    await harness(fetchImpl).client.complete({
      ...request,
      messages: [
        { role: "system", content: "rules" },
        {
          role: "user",
          content: [
            { type: "text", text: "Photograph 1:" },
            {
              type: "image_url",
              image_url: { url: "data:image/jpeg;base64,AAAA", detail: "high" },
            },
          ],
        },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "call_1", type: "function", function: { name: "lookup", arguments: "{}" } },
          ],
        },
        { role: "tool", tool_call_id: "call_1", content: '{"ok":true}' },
      ],
    });

    expect(bodyOf(fetchImpl).input).toEqual([
      { role: "system", content: "rules" },
      {
        role: "user",
        content: [
          { type: "input_text", text: "Photograph 1:" },
          { type: "input_image", image_url: "data:image/jpeg;base64,AAAA", detail: "high" },
        ],
      },
      { type: "function_call", call_id: "call_1", name: "lookup", arguments: "{}" },
      { type: "function_call_output", call_id: "call_1", output: '{"ok":true}' },
    ]);
  });

  /*
   * Checked against OpenAI's file-input guide: a PDF goes in as an `input_file`
   * item whose `file_data` is a data URL, not as an image.
   */
  it("sends a PDF as an input_file item carrying a data URL", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(okBody)));
    await harness(fetchImpl).client.complete({
      ...request,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Read this." },
            {
              type: "file",
              file: { filename: "invoice.pdf", mediaType: "application/pdf", base64: "JVBERi0=" },
            },
          ],
        },
      ],
    });

    expect(bodyOf(fetchImpl).input).toEqual([
      {
        role: "user",
        content: [
          { type: "input_text", text: "Read this." },
          {
            type: "input_file",
            filename: "invoice.pdf",
            file_data: "data:application/pdf;base64,JVBERi0=",
          },
        ],
      },
    ]);
  });

  it("reads the answer past a reasoning item, joining its text parts", async () => {
    const { client } = harness(() =>
      Promise.resolve(
        json({
          ...okBody,
          output: [
            { type: "reasoning", id: "rs_1", summary: [] },
            {
              type: "message",
              role: "assistant",
              content: [
                { type: "output_text", text: "Two " },
                { type: "refusal", refusal: "ignored" },
                { type: "output_text", text: "boxes." },
              ],
            },
          ],
        }),
      ),
    );
    expect((await client.complete(request)).text).toBe("Two boxes.");
  });

  it("returns well-formed tool calls and ignores malformed ones", async () => {
    const { client } = harness(() =>
      Promise.resolve(
        json({
          status: "completed",
          output: [
            { type: "function_call", id: "fc_1", call_id: "c1", name: "lookup", arguments: "{}" },
            { type: "function_call", id: "fc_2", call_id: "c2", name: "lookup" },
            "junk",
          ],
        }),
      ),
    );

    const answer = await client.complete(request);

    expect(answer.text).toBeNull();
    expect(answer.toolCalls).toEqual([
      { id: "c1", type: "function", function: { name: "lookup", arguments: "{}" } },
    ]);
  });

  // Reasoning tokens count against the cap, so a small cap can be spent before
  // any answer appears. The caller needs to be able to tell that from silence.
  it("says when the answer was cut short by the output cap", async () => {
    const { client } = harness(() =>
      Promise.resolve(
        json({
          ...okBody,
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
          output: [{ type: "reasoning", id: "rs_1", summary: [] }],
        }),
      ),
    );
    expect(await client.complete(request)).toMatchObject({
      text: null,
      finishReason: "max_output_tokens",
    });
  });

  it("records a response the provider marked failed, keeping only its error code", async () => {
    const { client, records, log } = harness(() =>
      Promise.resolve(
        json({
          ...okBody,
          status: "failed",
          error: { code: "server_error", message: "echoes 'secret stock note'" },
          output: [],
        }),
      ),
    );

    const error = await client.complete(request).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: "ai.provider_rejected", providerReason: "server_error" });
    expect(records[0]?.outcome).toBe("failed");
    expect(JSON.stringify([error, log.mock.calls])).not.toContain("secret stock note");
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
        param: "reasoning_effort",
        code: "unsupported_parameter",
      },
    });
    const { client, log } = harness(() => Promise.resolve(new Response(body, { status: 400 })));

    const error = await client.complete(request).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      status: 400,
      providerReason: "unsupported_parameter, invalid_request_error, param reasoning_effort",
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

  /*
   * A photograph read is not streamed, so nothing comes back until the model
   * has finished and a timeout is the usual way a billed call ends. It used to
   * be recorded at nothing, so the monthly cap read lower than the real bill.
   */
  it("counts a call that timed out waiting for the answer at its estimated input cost", async () => {
    const { client, records } = harness(respectingAbort, { timeoutMilliseconds: 5 });

    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.timed_out" });

    expect(records[0]?.inputTokens).toBeGreaterThan(0);
    expect(records[0]?.estimatedCostMicroUsd).toBeGreaterThan(0);
  });

  it("does not count a provider that could not be reached, or a stop before anything was sent", async () => {
    const unreachable = harness(() => Promise.reject(new Error("connect ECONNREFUSED")));
    await expect(unreachable.client.complete(request)).rejects.toMatchObject({
      code: "ai.unreachable",
    });
    expect(unreachable.records[0]?.inputTokens).toBe(0);

    const controller = new AbortController();
    controller.abort();
    const stopped = harness(respectingAbort);
    await expect(
      stopped.client.complete({ ...request, signal: controller.signal }),
    ).rejects.toMatchObject({ code: "ai.cancelled" });
    expect(stopped.records[0]?.inputTokens).toBe(0);
  });

  it("rejects an answer that is not JSON", async () => {
    const { client, records } = harness(() =>
      Promise.resolve(new Response("<html>", { status: 200 })),
    );
    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.invalid_response" });
    expect(records[0]?.outcome).toBe("failed");
  });

  it("keeps the tokens it was billed for when the answer has no output list", async () => {
    const { client, records } = harness(() =>
      Promise.resolve(json({ usage: { input_tokens: 50, output_tokens: 5 } })),
    );
    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.invalid_response" });
    expect(records[0]).toMatchObject({ outcome: "failed", inputTokens: 50, outputTokens: 5 });
  });

  it("treats a missing usage block as zero rather than inventing one", async () => {
    const { client, records } = harness(() =>
      Promise.resolve(
        json({
          status: "completed",
          output: [{ type: "message", content: [{ type: "output_text", text: "x" }] }],
        }),
      ),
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

/*
 * The streamed shape is the documented Responses server-sent events: each
 * event is a `data:` line holding JSON with a `type`, text arrives in
 * `response.output_text.delta`, and the finished `response` object (the same
 * thing the non-streaming call returns, with usage) closes the stream.
 */
const sse = (...events: unknown[]): string =>
  events.map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`).join("");

/** A fetch that, like the real one, fails at once if already aborted and otherwise when aborted. */
const respectingAbort = (_url: string, init: RequestInit): Promise<Response> =>
  new Promise((_resolve, reject) => {
    if (init.signal?.aborted === true) {
      reject(new Error("aborted"));
      return;
    }
    init.signal?.addEventListener("abort", () => {
      reject(new Error("aborted"));
    });
  });

const streamResponse = (text: string): Response =>
  new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });

describe("the AI client, streaming", () => {
  const completed = { type: "response.completed", response: okBody };

  it("hands text to the caller as it arrives, and still returns the whole answer with its usage", async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        streamResponse(
          sse(
            { type: "response.created", response: { id: "resp_1" } },
            { type: "response.output_text.delta", delta: "h" },
            { type: "response.output_text.delta", delta: "i" },
            completed,
          ),
        ),
      ),
    );
    const { client, records } = harness(fetchImpl);
    const deltas: string[] = [];

    const answer = await client.complete({ ...request, onTextDelta: (d) => deltas.push(d) });

    expect(bodyOf(fetchImpl)).toMatchObject({ stream: true, store: false });
    expect(deltas).toEqual(["h", "i"]);
    expect(answer).toMatchObject({ text: "hi", priced: true });
    expect(records).toEqual([
      expect.objectContaining({ outcome: "succeeded", inputTokens: 1_000 }),
    ]);
  });

  it("does not ask for a stream when nobody is listening for one", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(okBody)));
    await harness(fetchImpl).client.complete(request);

    expect(bodyOf(fetchImpl)).not.toHaveProperty("stream");
  });

  it("copes with an event split across chunks and with events it does not know", async () => {
    const whole = sse(
      { type: "response.reasoning_summary_text.delta", delta: "ignored" },
      { type: "response.output_text.delta", delta: "a" },
      completed,
    );
    const encoder = new TextEncoder();
    const bytes = encoder.encode(whole);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 40));
        controller.enqueue(bytes.slice(40, 90));
        controller.enqueue(bytes.slice(90));
        controller.close();
      },
    });
    const { client } = harness(() => Promise.resolve(new Response(body, { status: 200 })));
    const deltas: string[] = [];

    await client.complete({ ...request, onTextDelta: (d) => deltas.push(d) });

    expect(deltas).toEqual(["a"]);
  });

  it("records a stream that ends in an error event as failed, keeping only the code", async () => {
    const { client, records } = harness(() =>
      Promise.resolve(
        streamResponse(
          sse({
            type: "error",
            code: "server_error",
            message: "secret detail that must not travel",
          }),
        ),
      ),
    );

    await expect(
      client.complete({ ...request, onTextDelta: () => undefined }),
    ).rejects.toMatchObject({
      code: "ai.provider_rejected",
      providerReason: "server_error",
    });
    expect(records).toEqual([expect.objectContaining({ outcome: "failed" })]);
    expect(JSON.stringify(records)).not.toContain("secret detail");
  });

  it("records a stream that stops without a final event as failed rather than inventing an answer", async () => {
    const { client, records } = harness(() =>
      Promise.resolve(streamResponse(sse({ type: "response.output_text.delta", delta: "half" }))),
    );

    await expect(
      client.complete({ ...request, onTextDelta: () => undefined }),
    ).rejects.toMatchObject({
      code: "ai.invalid_response",
    });
    expect(records).toEqual([expect.objectContaining({ outcome: "failed" })]);
  });

  // Failure mode: a cut-off call was recorded at zero, so repeated stops never
  // moved the number the monthly cap reads, though the provider billed the input.
  it("charges a cut-off stream for the input the provider already received", async () => {
    const { client, records } = harness(() =>
      Promise.resolve(streamResponse(sse({ type: "response.output_text.delta", delta: "half" }))),
    );

    await expect(
      client.complete({
        ...request,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "x".repeat(400) },
              { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } },
            ],
          },
        ],
        onTextDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: "ai.invalid_response" });

    expect(records).toEqual([
      expect.objectContaining({ outcome: "failed", inputTokens: 100 + 1_600 }),
    ]);
    expect(records[0]?.estimatedCostMicroUsd).toBeGreaterThan(0);
  });

  // Stop button: closing the browser connection must stop paying for the answer.
  it("stops when the caller aborts, and says it was cancelled rather than timed out", async () => {
    const controller = new AbortController();
    const { client, records } = harness(respectingAbort);

    const pending = client.complete({ ...request, signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ code: "ai.cancelled" });
    expect(records).toEqual([expect.objectContaining({ outcome: "failed" })]);
  });

  it("gives up at once when the caller had already stopped", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      harness(respectingAbort).client.complete({ ...request, signal: controller.signal }),
    ).rejects.toMatchObject({ code: "ai.cancelled" });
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

  // Failure mode: an unpriced model records every call at zero, so a cap that
  // looked switched on could never trip.
  it("refuses, before sending anything, when a limit is set but the model has no known price", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(okBody)));
    const { client } = harness(fetchImpl, {
      monthlyBudgetMicroUsd: 1_000,
      model: "some-model-nobody-priced",
    });

    await expect(client.complete(request)).rejects.toMatchObject({ code: "ai.budget_exhausted" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("allows an unlisted model when the operator supplied its prices", async () => {
    const { client } = harness(() => Promise.resolve(json(okBody)), {
      monthlyBudgetMicroUsd: 1_000_000,
      model: "some-model-nobody-priced",
      rateOverride: {
        inputUsdPerMillion: 1,
        cachedInputUsdPerMillion: 0.1,
        outputUsdPerMillion: 2,
      },
    });
    await expect(client.complete(request)).resolves.toBeDefined();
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
