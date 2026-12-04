import { describe, expect, it } from "vitest";

import { AiConfigurationError, loadAiConfiguration } from "../src/configuration";

const complete = {
  AI_API_URL: "https://api.openai.com/v1/",
  AI_API_KEY: "sk-test",
  AI_MODEL: "gpt-6.1-terra",
};

describe("AI configuration", () => {
  it("leaves AI off when nothing is set", () => {
    expect(loadAiConfiguration({})).toBeUndefined();
    expect(
      loadAiConfiguration({ AI_API_URL: "  ", AI_API_KEY: "", AI_MODEL: undefined }),
    ).toBeUndefined();
  });

  it("reads the three required settings and drops a trailing slash", () => {
    expect(loadAiConfiguration(complete)).toMatchObject({
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      model: "gpt-6.1-terra",
      timeoutMilliseconds: 90_000,
      monthlyBudgetMicroUsd: undefined,
      rateOverride: undefined,
      reasoningEffort: undefined,
    });
  });

  it("takes a reasoning effort only from the values the provider documents", () => {
    expect(
      loadAiConfiguration({ ...complete, AI_REASONING_EFFORT: " Low " })?.reasoningEffort,
    ).toBe("low");
    expect(() => loadAiConfiguration({ ...complete, AI_REASONING_EFFORT: "lots" })).toThrow(
      /AI_REASONING_EFFORT must be one of/u,
    );
  });

  // A half-configured installation that silently has no AI buttons is a support
  // call nobody can diagnose from the screen.
  it("refuses a partly set configuration and says what is missing", () => {
    expect(() => loadAiConfiguration({ AI_API_KEY: "sk-test" })).toThrow(
      /AI_API_URL, AI_MODEL must also be set/u,
    );
  });

  it("converts the monthly budget to millionths of a dollar", () => {
    expect(
      loadAiConfiguration({ ...complete, AI_MONTHLY_BUDGET_USD: "12.5" })?.monthlyBudgetMicroUsd,
    ).toBe(12_500_000);
  });

  it("takes price overrides only as a complete set", () => {
    expect(() => loadAiConfiguration({ ...complete, AI_PRICE_INPUT_PER_MILLION_USD: "1" })).toThrow(
      AiConfigurationError,
    );
    expect(
      loadAiConfiguration({
        ...complete,
        AI_PRICE_INPUT_PER_MILLION_USD: "1",
        AI_PRICE_CACHED_INPUT_PER_MILLION_USD: "0.1",
        AI_PRICE_OUTPUT_PER_MILLION_USD: "4",
      })?.rateOverride,
    ).toEqual({ inputUsdPerMillion: 1, cachedInputUsdPerMillion: 0.1, outputUsdPerMillion: 4 });
  });

  it.each(["abc", "-1", "1e3"])("rejects a budget of %s", (value) => {
    expect(() => loadAiConfiguration({ ...complete, AI_MONTHLY_BUDGET_USD: value })).toThrow(
      /not negative/u,
    );
  });

  it("rejects a fractional timeout", () => {
    expect(() => loadAiConfiguration({ ...complete, AI_REQUEST_TIMEOUT_MS: "1.5" })).toThrow(
      /whole number/u,
    );
  });

  // A key sent over plain HTTP is a key given away.
  it("insists on https, allowing loopback http only outside production", () => {
    expect(() => loadAiConfiguration({ ...complete, AI_API_URL: "http://example.com/v1" })).toThrow(
      /https/u,
    );
    expect(
      loadAiConfiguration({ ...complete, AI_API_URL: "http://localhost:11434/v1" })?.baseUrl,
    ).toBe("http://localhost:11434/v1");
    expect(() =>
      loadAiConfiguration({
        ...complete,
        AI_API_URL: "http://localhost:11434/v1",
        NODE_ENV: "production",
      }),
    ).toThrow(/https/u);
  });

  it.each([
    ["not a url", /full URL/u],
    ["https://user:pass@api.openai.com/v1", /username or password/u],
    ["https://api.openai.com/v1?key=1", /query string/u],
  ])("rejects %s", (url, message) => {
    expect(() => loadAiConfiguration({ ...complete, AI_API_URL: url })).toThrow(message);
  });
});
