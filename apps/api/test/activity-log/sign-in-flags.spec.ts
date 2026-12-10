import { describe, expect, it } from "vitest";

import {
  isNightHour,
  networkOf,
  signInFlags,
  type PriorSignIn,
} from "../../src/activity-log/sign-in-flags";

const prior = (overrides: Partial<PriorSignIn> = {}): PriorSignIn => ({
  occurredAt: new Date("2026-12-01T08:00:00Z"),
  deviceLabel: "Chrome on Android",
  ipAddress: "192.0.2.10",
  ...overrides,
});

const usual = Array.from({ length: 6 }, () => prior());
const morning = new Date("2026-12-09T08:00:00Z");

describe("what makes a sign-in worth a second look", () => {
  it("never calls the first sign-in on an account new", () => {
    expect(
      signInFlags([], { deviceLabel: "Safari on iPhone", ipAddress: "203.0.113.4", at: morning }),
    ).toEqual({ newBrowser: false, newNetwork: false, unusualHour: false });
  });

  it("flags a browser not used before and not one that was", () => {
    expect(
      signInFlags(usual, { deviceLabel: "Safari on iPhone", ipAddress: "192.0.2.10", at: morning })
        .newBrowser,
    ).toBe(true);
    expect(
      signInFlags(usual, { deviceLabel: "Chrome on Android", ipAddress: "192.0.2.10", at: morning })
        .newBrowser,
    ).toBe(false);
  });

  /*
   * A phone moves between addresses on one mobile network all day. Comparing
   * whole addresses would flag every engineer every morning, and a flag that
   * is always on is a flag nobody reads.
   */
  it("treats a different address on the same network as the same network", () => {
    expect(
      signInFlags(usual, {
        deviceLabel: "Chrome on Android",
        ipAddress: "192.0.2.200",
        at: morning,
      }).newNetwork,
    ).toBe(false);
    expect(
      signInFlags(usual, {
        deviceLabel: "Chrome on Android",
        ipAddress: "198.51.100.9",
        at: morning,
      }).newNetwork,
    ).toBe(true);
  });

  it("calls a night sign-in unusual only for somebody who has not signed in at night", () => {
    const night = new Date("2026-12-09T02:30:00Z");
    const current = { deviceLabel: "Chrome on Android", ipAddress: "192.0.2.10", at: night };

    expect(signInFlags(usual, current).unusualHour).toBe(true);
    expect(
      signInFlags([...usual, prior({ occurredAt: new Date("2026-12-02T01:00:00Z") })], current)
        .unusualHour,
    ).toBe(false);
  });

  it("will not call an hour unusual until there is enough history to know what usual is", () => {
    expect(
      signInFlags(usual.slice(0, 2), {
        deviceLabel: "Chrome on Android",
        ipAddress: "192.0.2.10",
        at: new Date("2026-12-09T02:30:00Z"),
      }).unusualHour,
    ).toBe(false);
  });

  it("reads night in the business's own time, across the clock change", () => {
    expect(isNightHour(new Date("2026-07-09T22:30:00Z"))).toBe(true);
    expect(isNightHour(new Date("2026-12-09T22:30:00Z"))).toBe(false);
  });

  it("takes an address's network from the front and unwraps a mapped one", () => {
    expect(networkOf("192.0.2.10")).toBe("192.0.2");
    expect(networkOf("::ffff:192.0.2.10")).toBe("192.0.2");
    expect(networkOf("2001:db8:abcd:12::1")).toBe("2001:db8:abcd");
  });
});
