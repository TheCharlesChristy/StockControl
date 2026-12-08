import { describe, expect, it, vi } from "vitest";

import { ApplicationFailureException } from "@stockcontrol/platform";
import { AiError, type AiClient, type AiResponse } from "@stockcontrol/platform-ai";

import { AiGateway, aiFailureFor } from "../../src/ai/ai-gateway";

const answer = (microUsd: number, priced = true): AiResponse => ({
  text: "{}",
  toolCalls: [],
  finishReason: "stop",
  usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 },
  estimatedCostMicroUsd: microUsd,
  priced,
});

const fakeClient = (complete: AiClient["complete"]): AiClient =>
  ({
    complete,
    model: "gpt-test",
    providerHost: "api.example.com",
    budget: () => Promise.resolve({ capMicroUsd: 2_000_000, spentMicroUsd: 500_000 }),
  }) as unknown as AiClient;

const request = { messages: [], maxOutputTokens: 10 };

const failureCode = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error: unknown) {
    return error instanceof ApplicationFailureException ? error.failure.code : "other";
  }
  return undefined;
};

describe("the AI gateway", () => {
  it("reports AI as off when no provider is configured, and refuses every press", async () => {
    const gateway = new AiGateway(undefined);

    expect(await gateway.status()).toMatchObject({ enabled: false, model: null });
    expect(
      await failureCode(gateway.press({ id: "u" }, "item_suggest", () => Promise.resolve(1))),
    ).toBe("ai.not_configured");
  });

  it("reports the model, the host, the month's spend and whether the limit is reached", async () => {
    const gateway = new AiGateway(fakeClient(vi.fn()));

    expect(await gateway.status()).toEqual({
      enabled: true,
      model: "gpt-test",
      providerHost: "api.example.com",
      monthSpendUsd: 0.5,
      monthlyLimitUsd: 2,
      limitReached: false,
    });
  });

  it("reports no limit, and not reached, when none is set", async () => {
    const client = fakeClient(vi.fn());
    vi.spyOn(client, "budget").mockResolvedValue({
      capMicroUsd: undefined,
      spentMicroUsd: 9_000_000,
    });
    expect(await new AiGateway(client).status()).toMatchObject({
      monthlyLimitUsd: null,
      limitReached: false,
    });
  });

  it("adds up what one press cost across its calls, and says when a price was unknown", async () => {
    const complete = vi
      .fn<AiClient["complete"]>()
      .mockResolvedValueOnce(answer(1_500))
      .mockResolvedValueOnce(answer(0, false));
    const gateway = new AiGateway(fakeClient(complete));

    const cost = await gateway.press({ id: "u" }, "ask_stock", async (press) => {
      await press.call(request);
      await press.call(request);
      return press.cost();
    });

    expect(cost).toEqual({ estimatedCostUsd: 0.0015, priced: false, calls: 2 });
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ feature: "ask_stock", actorUserId: "u" }),
    );
  });

  // A double click, or a browser that retries a slow request, must not pay twice.
  it("lets a person have only one press running at a time", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gateway = new AiGateway(fakeClient(vi.fn()));

    const first = gateway.press({ id: "u" }, "reorder_summary", async () => {
      await gate;
      return "done";
    });
    expect(
      await failureCode(gateway.press({ id: "u" }, "reorder_summary", () => Promise.resolve(1))),
    ).toBe("ai.already_working");
    // Somebody else is not held up by it.
    await expect(
      gateway.press({ id: "other" }, "reorder_summary", () => Promise.resolve(2)),
    ).resolves.toBe(2);

    release();
    await expect(first).resolves.toBe("done");
    await expect(
      gateway.press({ id: "u" }, "reorder_summary", () => Promise.resolve(3)),
    ).resolves.toBe(3);
  });

  it("frees the person to press again after a press fails", async () => {
    const gateway = new AiGateway(fakeClient(vi.fn()));
    await expect(
      gateway.press({ id: "u" }, "item_suggest", () => Promise.reject(new Error("boom"))),
    ).rejects.toThrow("boom");
    await expect(
      gateway.press({ id: "u" }, "item_suggest", () => Promise.resolve(1)),
    ).resolves.toBe(1);
  });

  // A front-end bug that fires a request in a loop is stopped after a few rather
  // than running up the bill until somebody notices.
  it("stops a runaway loop after ten presses in a minute, then lets the window pass", async () => {
    let now = 1_000_000;
    const gateway = new AiGateway(fakeClient(vi.fn()), () => now);

    for (let i = 0; i < 10; i += 1) {
      await gateway.press({ id: "u" }, "item_suggest", () => Promise.resolve(i));
    }
    expect(
      await failureCode(gateway.press({ id: "u" }, "item_suggest", () => Promise.resolve(1))),
    ).toBe("ai.slow_down");

    now += 60_001;
    await expect(
      gateway.press({ id: "u" }, "item_suggest", () => Promise.resolve(1)),
    ).resolves.toBe(1);
  });

  /*
   * Failure mode: the monthly budget is the only thing that stops one person
   * spending everybody's credit, and by the time it trips the month is over for
   * the rest of the team. The per-minute brake above is too short to catch a
   * steady drip, so the hour and the day are counted too.
   */
  it("holds one person to their hourly and daily allowance, and nobody else", async () => {
    let now = 1_000_000;
    const gateway = new AiGateway(fakeClient(vi.fn()), () => now, { perHour: 3, perDay: 4 });
    const press = (id: string): Promise<number> =>
      gateway.press({ id }, "assistant_chat", () => Promise.resolve(1));

    for (let i = 0; i < 3; i += 1) {
      await press("u");
      now += 61_000;
    }
    expect(await failureCode(press("u"))).toBe("ai.person_limit_hour");
    await expect(press("someone-else")).resolves.toBe(1);

    // An hour on, the hourly count has cleared but the fourth press of the day is still allowed
    // only once: the fifth is the daily limit.
    now += 60 * 60 * 1_000;
    await expect(press("u")).resolves.toBe(1);
    now += 61_000;
    expect(await failureCode(press("u"))).toBe("ai.person_limit_day");

    now += 24 * 60 * 60 * 1_000;
    await expect(press("u")).resolves.toBe(1);
  });

  it("says what to do instead, in plain English", async () => {
    const gateway = new AiGateway(fakeClient(vi.fn()), () => 1_000_000, { perHour: 1, perDay: 2 });
    await gateway.press({ id: "u" }, "assistant_chat", () => Promise.resolve(1));

    const error = await gateway
      .press({ id: "u" }, "assistant_chat", () => Promise.resolve(1))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApplicationFailureException);
    expect((error as ApplicationFailureException).failure.detail).toBe(
      "You have already used the assistant 1 time in the last hour. Try again later, or look it up yourself in the app.",
    );
  });

  it("turns a provider error into a plain-English failure that carries no provider text", async () => {
    const complete = vi
      .fn<AiClient["complete"]>()
      .mockRejectedValue(new AiError("ai.budget_exhausted", "x"));
    const gateway = new AiGateway(fakeClient(complete));

    const failure = await gateway
      .press({ id: "u" }, "item_suggest", (press) => press.call(request))
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApplicationFailureException);
    expect((failure as ApplicationFailureException).failure).toMatchObject({
      kind: "ServiceUnavailable",
      code: "ai.budget_exhausted",
    });
  });
});

describe("explaining a provider failure", () => {
  it.each([
    ["ai.rate_limited", undefined, "ai.provider_busy"],
    ["ai.timed_out", undefined, "ai.provider_unreachable"],
    ["ai.unreachable", undefined, "ai.provider_unreachable"],
    ["ai.invalid_response", undefined, "ai.unusable_answer"],
    ["ai.ledger_unavailable", undefined, "ai.limit_check_failed"],
    ["ai.provider_rejected", 401, "ai.provider_refused"],
    ["ai.provider_rejected", 500, "ai.provider_refused"],
  ] as const)("maps %s (status %s) to %s", (code, status, expected) => {
    expect(aiFailureFor(new AiError(code, "x", status)).failure.code).toBe(expected);
  });

  /*
   * Staging answered "The AI provider refused the request" to every question
   * and nothing said whether the key, the model or a setting was at fault.
   */
  it("says which error the provider gave, with its identifiers and never its message", () => {
    const detail = aiFailureFor(
      new AiError("ai.provider_rejected", "x", 400, "unsupported_parameter, param max_tokens"),
    ).failure.detail;

    expect(detail).toMatch(/error 400: unsupported_parameter, param max_tokens/u);
    expect(detail).toMatch(/sending again will not help/u);
  });

  it("points at the API key and model when the provider rejects credentials, and not otherwise", () => {
    expect(aiFailureFor(new AiError("ai.provider_rejected", "x", 401)).failure.detail).toMatch(
      /API key/u,
    );
    expect(aiFailureFor(new AiError("ai.provider_rejected", "x", 500)).failure.detail).not.toMatch(
      /API key/u,
    );
  });
});
