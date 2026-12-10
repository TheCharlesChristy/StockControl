import { describe, expect, it } from "vitest";

import { deviceLabelFrom, isPhoneLabel } from "../../src/activity-log/device-label";

describe("the device label", () => {
  it.each([
    [
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
      "Chrome on Android",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      "Safari on iPhone",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0",
      "Edge on Windows",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0",
      "Firefox on Windows",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
      "Safari on Mac",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36",
      "Samsung Internet on Android",
    ],
    ["curl/8.5.0", "Unknown device"],
  ])("reads %s as %s", (agent, label) => {
    expect(deviceLabelFrom(agent)).toBe(label);
  });

  it("copes with no header at all", () => {
    expect(deviceLabelFrom(undefined)).toBe("Unknown device");
  });

  /*
   * The raw header is a fingerprint. The label must never carry version
   * numbers or device models, or it stops being coarse enough to be safe.
   */
  it("keeps no version numbers or device models", () => {
    const label = deviceLabelFrom(
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
    );

    expect(label).not.toMatch(/\d|Pixel/);
  });

  it("counts a phone as an iPhone or Android and nothing else", () => {
    expect(isPhoneLabel("Chrome on Android")).toBe(true);
    expect(isPhoneLabel("Safari on iPhone")).toBe(true);
    expect(isPhoneLabel("Edge on Windows")).toBe(false);
    expect(isPhoneLabel("Unknown device")).toBe(false);
  });
});
