import { describe, expect, it } from "vitest";

import { AI_RATE_CARD, RATE_CARD_ID, lookupRates, priceUsage } from "../src/pricing";

describe("pricing a call", () => {
  it("charges a token at X dollars per million as exactly X millionths of a dollar", () => {
    const rates = { inputUsdPerMillion: 2, cachedInputUsdPerMillion: 0.5, outputUsdPerMillion: 10 };
    expect(
      priceUsage(
        "anything",
        { inputTokens: 1_000, cachedInputTokens: 0, outputTokens: 100 },
        rates,
      ),
    ).toEqual({ microUsd: 3_000, basis: "configured" });
  });

  it("bills cached input at the cached rate, and the rest at the input rate", () => {
    const rates = { inputUsdPerMillion: 2, cachedInputUsdPerMillion: 0.5, outputUsdPerMillion: 10 };
    expect(
      priceUsage("x", { inputTokens: 1_000, cachedInputTokens: 600, outputTokens: 0 }, rates)
        .microUsd,
    ).toBe(400 * 2 + 600 * 0.5);
  });

  it("never lets a provider's odd cached count bill more input than was sent", () => {
    const rates = { inputUsdPerMillion: 2, cachedInputUsdPerMillion: 0, outputUsdPerMillion: 0 };
    expect(
      priceUsage("x", { inputTokens: 10, cachedInputTokens: 99, outputTokens: 0 }, rates).microUsd,
    ).toBe(0);
  });

  it("rounds up to a whole millionth, so a cap errs towards stopping early", () => {
    const rates = { inputUsdPerMillion: 0.05, cachedInputUsdPerMillion: 0, outputUsdPerMillion: 0 };
    expect(
      priceUsage("x", { inputTokens: 1, cachedInputTokens: 0, outputTokens: 0 }, rates).microUsd,
    ).toBe(1);
  });

  // Zero for "unknown" must be distinguishable from zero for "free", or the
  // billing screen would show an unpriced model as costing nothing.
  it("reports no basis when the model has no known rate", () => {
    expect(
      priceUsage("some-local-model", { inputTokens: 5, cachedInputTokens: 0, outputTokens: 5 }),
    ).toEqual({ microUsd: 0, basis: null });
  });

  it("prices a card model and names the card", () => {
    const priced = priceUsage("gpt-6.1-terra", {
      inputTokens: 1_000_000,
      cachedInputTokens: 0,
      outputTokens: 1_000_000,
    });
    expect(priced).toEqual({ microUsd: 3_000_000, basis: RATE_CARD_ID });
  });
});

describe("finding a model's rates", () => {
  it("matches a dated name to its family", () => {
    expect(lookupRates("gpt-6.1-terra-2026-11-01")).toBe(AI_RATE_CARD["gpt-6.1-terra"]);
    expect(lookupRates("GPT-6.2-SOL")).toBe(AI_RATE_CARD["gpt-6.2-sol"]);
  });

  it("does not match a name that merely contains a card entry", () => {
    expect(lookupRates("my-gpt-6-luna-clone")).toBeUndefined();
    expect(lookupRates("gpt-6-lunar")).toBeUndefined();
  });
});
