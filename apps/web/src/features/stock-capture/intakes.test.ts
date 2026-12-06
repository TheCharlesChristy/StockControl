import { describe, expect, it } from "vitest";

import { newLine, type GoodsLine } from "./goods-in";
import { historyStatusText, intakeName, intakeStatus, whenText } from "./intakes";

const line = (overrides: Partial<GoodsLine>): GoodsLine => ({
  ...newLine({ id: "x", sessionKey: "k" }),
  ...overrides,
});

const photo = { ordinal: 1 } as GoodsLine["photos"][number];

describe("intakeStatus", () => {
  it("says nothing is on an empty intake", () => {
    expect(intakeStatus([])).toEqual({ tone: "idle", text: "Nothing on it yet", needsYou: 0 });
  });

  it("counts what is still being read out of what was sent", () => {
    const lines = [
      line({ id: "a", phase: "Reading", sessionId: "s1", photos: [photo] }),
      line({ id: "b", phase: "Reading", sessionId: "s2", photos: [photo] }),
      line({ id: "c", phase: "Reviewed", sessionId: "s3", photos: [photo], choice: null }),
    ];

    expect(intakeStatus(lines)).toMatchObject({ tone: "working", text: "Reading 2 of 3" });
  });

  // Machine work comes first: nothing needs pressing while it runs.
  it("reports reading ahead of lines that need a decision, and still counts them", () => {
    const lines = [
      line({ id: "a", phase: "Reading", sessionId: "s1", photos: [photo] }),
      line({ id: "b", phase: "Reviewed", sessionId: "s2", photos: [photo], choice: null }),
    ];

    expect(intakeStatus(lines)).toMatchObject({ tone: "working", needsYou: 1 });
  });

  it("reports progress while adding", () => {
    const added = line({ id: "a", phase: "Added" });
    const adding = line({ id: "b", phase: "Adding" });

    expect(intakeStatus([added, adding])).toMatchObject({ tone: "working", text: "Adding 1 of 2" });
  });

  it("asks for the person when a line needs a decision", () => {
    const lines = [
      line({ id: "a", phase: "Reviewed", photos: [photo], choice: null }),
      line({ id: "b", phase: "Reviewed", photos: [photo], choice: null }),
    ];

    expect(intakeStatus(lines)).toEqual({ tone: "you", text: "2 need you", needsYou: 2 });
    expect(intakeStatus([lines[0] as GoodsLine]).text).toBe("1 needs you");
  });

  it("asks for the Identify press when photos are held", () => {
    expect(intakeStatus([line({ photos: [photo] })])).toMatchObject({
      tone: "you",
      text: "1 photo ready to send",
    });
  });

  it("says when everything is added", () => {
    expect(intakeStatus([line({ phase: "Added" }), line({ id: "b", phase: "Added" })])).toEqual({
      tone: "done",
      text: "2 items added",
      needsYou: 0,
    });
  });
});

describe("naming", () => {
  const now = new Date(2026, 11, 5, 15, 0);

  it("prefers the name a person gave", () => {
    expect(
      intakeName("Wolseley delivery", "Van 2", new Date(2026, 11, 5, 14, 20).toISOString(), now),
    ).toBe("Wolseley delivery");
  });

  it("falls back to the store and the time so unnamed intakes can be told apart", () => {
    const at = new Date(2026, 11, 5, 14, 20).toISOString();
    expect(intakeName(null, "Van 2", at, now)).toBe("Van 2 · 14:20 today");
    expect(intakeName("  ", null, at, now)).toBe("New intake · 14:20 today");
  });

  it("says yesterday and the date for older ones", () => {
    expect(whenText(new Date(2026, 11, 4, 16, 40).toISOString(), now)).toBe("yesterday 16:40");
    expect(whenText(new Date(2026, 11, 3, 8, 10).toISOString(), now)).toBe("3 Dec 08:10");
  });

  it("describes a finished intake", () => {
    expect(historyStatusText(7, new Date(2026, 11, 4, 16, 40).toISOString(), now)).toBe(
      "7 items added · yesterday 16:40",
    );
    expect(historyStatusText(1, null, now)).toBe("1 item added");
  });
});
