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
    ).toMatchObject({ braveSearchApiKey: "brave-key", webFetchTimeoutMilliseconds: 3_000 });
  });

  it("treats a blank string the same as unset", () => {
    expect(
      loadRecognitionPipelineConfiguration({ BRAVE_SEARCH_API_KEY: "   " }).braveSearchApiKey,
    ).toBeUndefined();
  });

  it("reads recognition-core's address without a trailing slash", () => {
    expect(
      loadRecognitionPipelineConfiguration({
        RECOGNITION_CORE_URL: " https://recognition-core.internal// ",
        RECOGNITION_CORE_TIMEOUT_MS: "9000",
        RECOGNITION_SERVICE_WAKE_MS: "45000",
      }),
    ).toMatchObject({
      recognitionCoreUrl: "https://recognition-core.internal",
      recognitionCoreTimeoutMilliseconds: 9_000,
      recognitionServiceWakeMilliseconds: 45_000,
    });
  });

  it("leaves the own-photo match off when recognition-core is not configured", () => {
    expect(loadRecognitionPipelineConfiguration({})).toMatchObject({
      recognitionCoreUrl: undefined,
      recognitionCoreTimeoutMilliseconds: 20_000,
      recognitionServiceWakeMilliseconds: 30_000,
    });
  });

  // The fusion service was retired with the self-hosted pipeline; its variables
  // are ignored rather than rejected so an older deployment keeps starting.
  it("ignores the retired fusion variables", () => {
    expect(
      loadRecognitionPipelineConfiguration({ RECOGNITION_FUSION_URL: "https://fusion.internal" }),
    ).not.toHaveProperty("recognitionFusionUrl");
  });

  it.each(["WEB_FETCH_TIMEOUT_MS", "RECOGNITION_CORE_TIMEOUT_MS", "RECOGNITION_SERVICE_WAKE_MS"])(
    "rejects a non-positive-integer %s",
    (name) => {
      expect(() => loadRecognitionPipelineConfiguration({ [name]: "not-a-number" })).toThrow();
      expect(() => loadRecognitionPipelineConfiguration({ [name]: "0" })).toThrow();
      expect(() => loadRecognitionPipelineConfiguration({ [name]: "-5" })).toThrow();
    },
  );
});
