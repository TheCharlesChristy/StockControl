import { describe, expect, it } from "vitest";

import {
  AiPersonLimitConfigurationError,
  DEFAULT_AI_PERSON_LIMITS,
  loadAiPersonLimits,
  personLimitFailure,
} from "../../src/ai/person-limits";

describe("per-person AI limits", () => {
  it("uses the agreed defaults when nothing is set", () => {
    expect(loadAiPersonLimits({})).toEqual(DEFAULT_AI_PERSON_LIMITS);
    expect(DEFAULT_AI_PERSON_LIMITS).toEqual({
      identify: { perHour: 10, perDay: 50 },
      assistant: { perHour: 30, perDay: 150 },
    });
  });

  it("reads each limit from its own variable", () => {
    expect(
      loadAiPersonLimits({
        AI_IDENTIFY_PER_HOUR: "5",
        AI_IDENTIFY_PER_DAY: " 20 ",
        AI_ASSISTANT_PER_HOUR: "6",
        AI_ASSISTANT_PER_DAY: "60",
      }),
    ).toEqual({
      identify: { perHour: 5, perDay: 20 },
      assistant: { perHour: 6, perDay: 60 },
    });
  });

  // A limit that quietly becomes the default, or quietly becomes "none", is a
  // limit nobody chose on a feature that costs money.
  it.each(["fifty", "0", "-3", "1.5", "1000000"])("refuses %s rather than guessing", (value) => {
    expect(() => loadAiPersonLimits({ AI_IDENTIFY_PER_DAY: value })).toThrow(
      AiPersonLimitConfigurationError,
    );
  });

  it("refuses an hourly limit above the daily one, which could never be reached", () => {
    expect(() =>
      loadAiPersonLimits({ AI_ASSISTANT_PER_HOUR: "200", AI_ASSISTANT_PER_DAY: "100" }),
    ).toThrow("hourly");
  });

  it("names the daily limit and who can raise it", () => {
    const failure = personLimitFailure(
      { perHour: 10, perDay: 50 },
      { lastHour: 2, lastDay: 50 },
      { what: "pressed Identify", instead: "or type what the item is." },
    );

    expect(failure?.failure.code).toBe("ai.person_limit_day");
    expect(failure?.failure.detail).toBe(
      "You have already pressed Identify 50 times in the last 24 hours. Try again tomorrow, or type what the item is. An administrator can raise the limit.",
    );
  });

  it("allows a press while there is room", () => {
    expect(
      personLimitFailure(
        { perHour: 10, perDay: 50 },
        { lastHour: 9, lastDay: 49 },
        { what: "pressed Identify", instead: "x" },
      ),
    ).toBeUndefined();
  });
});
