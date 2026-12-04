import { describe, expect, it } from "vitest";

import { loadRecognitionPipelineConfiguration } from "../src/recognition/recognition-configuration";

describe("loadRecognitionPipelineConfiguration", () => {
  it("leaves the web-evidence key undefined when nothing is configured", () => {
    expect(loadRecognitionPipelineConfiguration({}).braveSearchApiKey).toBeUndefined();
  });

  it("applies the default web fetch timeout", () => {
    expect(loadRecognitionPipelineConfiguration({}).webFetchTimeoutMilliseconds).toBe(5_000);
  });

  it("reads every configured value", () => {
    expect(
      loadRecognitionPipelineConfiguration({
        BRAVE_SEARCH_API_KEY: "brave-key",
        WEB_FETCH_TIMEOUT_MS: "3000",
      }),
    ).toEqual({ braveSearchApiKey: "brave-key", webFetchTimeoutMilliseconds: 3_000 });
  });

  it("treats a blank string the same as unset", () => {
    expect(
      loadRecognitionPipelineConfiguration({ BRAVE_SEARCH_API_KEY: "   " }).braveSearchApiKey,
    ).toBeUndefined();
  });

  // The self-hosted services' variables are ignored rather than rejected, so a
  // deployment that still has them set keeps starting.
  it("ignores the retired recognition-service variables", () => {
    expect(
      loadRecognitionPipelineConfiguration({
        RECOGNITION_CORE_URL: "https://recognition-core.internal",
        RECOGNITION_FUSION_URL: "https://recognition-fusion.internal",
      }),
    ).toEqual({ braveSearchApiKey: undefined, webFetchTimeoutMilliseconds: 5_000 });
  });

  it.each(["WEB_FETCH_TIMEOUT_MS"])("rejects a non-positive-integer %s", (name) => {
    expect(() => loadRecognitionPipelineConfiguration({ [name]: "not-a-number" })).toThrow();
    expect(() => loadRecognitionPipelineConfiguration({ [name]: "0" })).toThrow();
    expect(() => loadRecognitionPipelineConfiguration({ [name]: "-5" })).toThrow();
  });
});
