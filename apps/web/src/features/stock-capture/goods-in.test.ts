import type {
  RecognitionQueueRowView,
  RecognitionSessionStatus,
  RecognitionSessionView,
} from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import type { CapturedPhoto } from "../scan/photo-tray";
import {
  goodsReducer,
  initialGoodsState,
  isQuantity,
  newLine,
  recoveredLine,
  summarise,
  type GoodsAction,
  type GoodsLine,
  type GoodsState,
} from "./goods-in";
import type { ReceiptSelection } from "./selection";

const photo = (ordinal = 1): CapturedPhoto => ({
  ordinal,
  file: new File(["x"], "p.jpg", { type: "image/jpeg" }),
  previewUrl: `blob:${String(ordinal)}`,
  sourceType: "image/jpeg",
  localCodes: [],
});

const existing: ReceiptSelection = {
  kind: "ExistingItem",
  itemId: "i1",
  candidateId: null,
  label: "Hex bolt",
  reference: "ITM-1",
  unit: "ea",
  onHand: "4",
};

const run = (state: GoodsState, ...actions: GoodsAction[]): GoodsState =>
  actions.reduce(goodsReducer, state);

const sessionView = (
  status: RecognitionSessionStatus,
  extra: Partial<RecognitionSessionView> = {},
): RecognitionSessionView => ({
  id: "s1",
  status,
  photoCount: 1,
  createdAt: "2026-12-05T10:00:00Z",
  expiresAt: "2026-12-06T10:00:00Z",
  committedItemId: null,
  failureCode: null,
  batchId: "b1",
  photos: [],
  detectedBarcodes: [],
  candidates: [
    {
      id: "c1",
      rank: 1,
      kind: "ExternalDraft",
      confidence: "Possible",
      item: null,
      identity: {
        manufacturer: null,
        name: "Copper elbow 15mm",
        partNumber: null,
        barcode: null,
        unit: null,
        variantAttributes: [],
      },
      selectable: true,
      evidence: [],
    },
  ],
  suggestedDraft: null,
  stageReports: [],
  recommendManualEntry: false,
  ...extra,
});

const line = (id: string, input: Partial<Parameters<typeof newLine>[0]> = {}): GoodsLine =>
  newLine({ id, sessionKey: `key-${id}`, ...input });

describe("a quantity", () => {
  it.each([
    ["1", true],
    ["2.5", true],
    ["0.001", true],
    ["0", false],
    ["-1", false],
    ["1.2345", false],
    ["", false],
    ["abc", false],
    ["1e3", false],
    ["1000000001", false],
  ])("%s is %s", (text, expected) => {
    expect(isQuantity(text)).toBe(expected);
  });
});

describe("a new line", () => {
  it("is held on the device when all there is is a photograph", () => {
    expect(line("a", { photos: [photo()] })).toMatchObject({
      phase: "Held",
      quantity: "1",
      choice: null,
    });
  });

  /* A catalogue match came from a barcode the person pointed at, so there is
   * nothing to confirm and nothing to read. */
  it("is ready as soon as the catalogue has matched it", () => {
    const matched = line("a", { choice: existing });
    expect(matched).toMatchObject({ phase: "Reviewed", checked: true });
    expect(summarise([matched]).ready).toHaveLength(1);
  });

  it("starts from a name somebody else supplied, as the person's own word", () => {
    const hinted = line("a", {
      photos: [photo()],
      hint: { name: " Copper coupling ", partNumber: "CC22" },
    });
    expect(hinted.choice).toMatchObject({
      kind: "NewItem",
      name: "Copper coupling",
      partNumber: "CC22",
    });
    expect(hinted.phase).toBe("Reviewed");
  });
});

describe("adding and removing lines", () => {
  it("never adds the same line twice, which a double-mounted effect would try to", () => {
    const one = line("a", { photos: [photo()] });
    const state = run(
      initialGoodsState,
      { type: "LinesAdded", lines: [one] },
      { type: "LinesAdded", lines: [one] },
    );
    expect(state.lines).toHaveLength(1);
  });

  it("removes only that line", () => {
    const state = run(
      initialGoodsState,
      { type: "LinesAdded", lines: [line("a"), line("b")] },
      { type: "LineRemoved", id: "a" },
    );
    expect(state.lines.map(({ id }) => id)).toEqual(["b"]);
  });

  it("clears only what has been added", () => {
    const state = run(
      initialGoodsState,
      {
        type: "LinesAdded",
        lines: [line("a", { choice: existing }), line("b", { choice: existing })],
      },
      { type: "AddStarted", ids: ["a"] },
      { type: "AddSucceeded", id: "a", summary: "done" },
      { type: "AddedCleared" },
    );
    expect(state.lines.map(({ id }) => id)).toEqual(["b"]);
  });
});

describe("the Identify press", () => {
  it("covers every photograph waiting, and nothing else", () => {
    const lines = [
      line("held", { photos: [photo()] }),
      line("matched", { choice: existing }),
      line("code", { code: "123" }),
    ];
    expect(summarise(lines).toIdentify.map(({ id }) => id)).toEqual(["held"]);
  });

  it("moves a line through sending to reading", () => {
    const state = run(
      { lines: [line("a", { photos: [photo()] })] },
      { type: "SendingStarted", ids: ["a"] },
      { type: "Sent", id: "a", sessionId: "s1" },
    );
    expect(state.lines[0]).toMatchObject({ phase: "Reading", sessionId: "s1" });
    expect(summarise(state.lines).working).toBe(1);
  });

  /*
   * The photographs are still on the device after a failed send, and the old
   * session is abandoned, so the next press must be a fresh attempt under a
   * fresh key. Reusing the key would be replayed as the same, half-finished one.
   */
  it("puts a failed send back to be pressed again, under a new key", () => {
    const state = run(
      { lines: [line("a", { photos: [photo()] })] },
      { type: "SendingStarted", ids: ["a"] },
      { type: "SendFailed", id: "a", message: "No connection.", sessionKey: "fresh" },
    );
    expect(state.lines[0]).toMatchObject({
      phase: "Held",
      error: "No connection.",
      sessionKey: "fresh",
      sessionId: null,
    });
    expect(state.lines[0]?.photos).toHaveLength(1);
    expect(summarise(state.lines).toIdentify).toHaveLength(1);
  });
});

describe("typing instead of using AI", () => {
  const typed: ReceiptSelection = {
    kind: "NewItem",
    candidateId: null,
    reference: null,
    name: "",
    unit: "each",
    barcode: null,
    partNumber: null,
  };

  it("takes a photographed line out of the Identify press without sending anything", () => {
    const state = run(
      { lines: [line("a", { photos: [photo()] })] },
      { type: "TypedInstead", id: "a", selection: typed },
    );
    expect(summarise(state.lines).toIdentify).toEqual([]);
    expect(state.lines[0]).toMatchObject({ phase: "Reviewed", sessionId: null, session: null });
    // Still on the device, so the line keeps its thumbnail, but nothing has gone anywhere.
    expect(state.lines[0]?.photos).toHaveLength(1);
  });

  it("needs a name before it can be added, and is ready the moment it has one", () => {
    const state = run(
      { lines: [line("a", { photos: [photo()] })] },
      { type: "TypedInstead", id: "a", selection: typed },
    );
    expect(summarise(state.lines).needAttention.map(({ id }) => id)).toEqual(["a"]);

    const named = run(state, {
      type: "Chosen",
      id: "a",
      selection: { ...typed, name: "Brass tee" },
    });
    expect(summarise(named.lines).ready.map(({ id }) => id)).toEqual(["a"]);
  });

  it("can be put back for AI with Read again", () => {
    const state = run(
      { lines: [line("a", { photos: [photo()] })] },
      { type: "TypedInstead", id: "a", selection: typed },
      { type: "ReadAgain", id: "a", sessionKey: "k2" },
    );
    expect(summarise(state.lines).toIdentify.map(({ id }) => id)).toEqual(["a"]);
  });
});

describe("what comes back", () => {
  const reading = (): GoodsState =>
    run(
      { lines: [line("a", { photos: [photo()] })] },
      { type: "SendingStarted", ids: ["a"] },
      { type: "Sent", id: "a", sessionId: "s1" },
    );

  it("waits for a yes on a Possible match, and is ready once it has one", () => {
    const read = run(reading(), {
      type: "SessionRead",
      id: "a",
      session: sessionView("ReviewReady"),
    });
    expect(read.lines[0]).toMatchObject({ phase: "Reviewed", checked: false });
    expect(summarise(read.lines).ready).toHaveLength(0);
    expect(summarise(read.lines).awaitingYes).toHaveLength(1);

    const accepted = run(read, { type: "Accepted", id: "a" });
    expect(summarise(accepted.lines).ready).toHaveLength(1);
  });

  it("says yes to every waiting suggestion in one go, but not to a line with no suggestion", () => {
    const state = run(
      {
        lines: [
          { ...line("a", { photos: [photo()] }), phase: "Reading" as const, sessionId: "s1" },
          { ...line("b", { photos: [photo()] }), phase: "Reading" as const, sessionId: "s2" },
          line("c", { code: "999" }),
        ],
      },
      { type: "SessionRead", id: "a", session: sessionView("ReviewReady") },
      { type: "SessionRead", id: "b", session: sessionView("ReviewReady", { id: "s2" }) },
      { type: "AcceptedAll" },
    );
    expect(state.lines.map((entry) => entry.checked)).toEqual([true, true, false]);
  });

  it("does not overwrite what a person chose while the poll was in flight", () => {
    const typed: ReceiptSelection = {
      kind: "NewItem",
      candidateId: null,
      reference: null,
      name: "My own name",
      unit: "each",
      barcode: null,
      partNumber: null,
    };
    const state = run(
      reading(),
      { type: "Chosen", id: "a", selection: typed },
      { type: "SessionRead", id: "a", session: sessionView("ReviewReady") },
    );
    expect(state.lines[0]?.choice).toEqual(typed);
    expect(state.lines[0]?.checked).toBe(true);
  });

  it("ends as could-not-tell, with the recogniser's reason, when nothing usable came back", () => {
    const state = run(reading(), {
      type: "SessionRead",
      id: "a",
      session: sessionView("ReviewReady", {
        candidates: [],
        stageReports: [
          {
            stage: "Vlm",
            outcome: "Unavailable",
            imageOrdinal: null,
            observations: ["The monthly AI limit has been reached."],
          },
        ],
      }),
    });
    expect(state.lines[0]).toMatchObject({
      phase: "Reviewed",
      choice: null,
      problem: "The monthly AI limit has been reached.",
    });
  });

  it("puts a session that failed back to Held while the photographs are still here", () => {
    const state = run(reading(), { type: "SessionRead", id: "a", session: sessionView("Failed") });
    expect(state.lines[0]).toMatchObject({ phase: "Held", sessionId: null });
    expect(state.lines[0]?.error).toMatch(/could not be used/iu);
  });

  it("keeps a failed session on a recovered line, which has no photographs to resend", () => {
    const recovered = recoveredLine(row("Queued"), "2", "k");
    const state = run(
      { lines: [recovered] },
      {
        type: "SessionRead",
        id: recovered.id,
        session: sessionView("Expired", { id: recovered.id }),
      },
    );
    expect(state.lines[0]).toMatchObject({ phase: "Reviewed", sessionId: recovered.id });
    expect(state.lines[0]?.error).toMatch(/too long/iu);
  });

  it("goes on waiting for a session that is still working", () => {
    const state = run(reading(), {
      type: "SessionRead",
      id: "a",
      session: sessionView("Enriching"),
    });
    expect(state.lines[0]?.phase).toBe("Reading");
  });

  it("ignores a late reading for a line that is already being added", () => {
    const state = run(
      reading(),
      { type: "SessionRead", id: "a", session: sessionView("ReviewReady") },
      { type: "Accepted", id: "a" },
      { type: "AddStarted", ids: ["a"] },
      { type: "SessionRead", id: "a", session: sessionView("ReviewReady") },
    );
    expect(state.lines[0]?.phase).toBe("Adding");
  });
});

describe("adding to stock", () => {
  it("keeps a refused line on the list with the reason, and the others still go in", () => {
    const state = run(
      { lines: [line("a", { choice: existing }), line("b", { choice: existing })] },
      { type: "AddStarted", ids: ["a", "b"] },
      { type: "AddRefused", id: "a", message: "That item has changed." },
      { type: "AddSucceeded", id: "b", summary: "1 ea of Hex bolt added" },
    );
    expect(state.lines[0]).toMatchObject({ phase: "Reviewed", error: "That item has changed." });
    expect(state.lines[1]).toMatchObject({ phase: "Added", photos: [] });
  });

  it("offers the existing item when a part number is already in use, and remembers an override", () => {
    const duplicateOf = {
      itemId: "i2",
      name: "Elbow",
      reference: "ITM-2",
      unit: "ea",
      onHand: "3",
    };
    const refused = run(
      { lines: [line("a", { choice: existing })] },
      { type: "AddRefused", id: "a", message: "Another item uses it.", duplicateOf },
    );
    expect(refused.lines[0]?.duplicateOf).toEqual(duplicateOf);

    const overridden = run(refused, { type: "DuplicateAcknowledged", id: "a" });
    expect(overridden.lines[0]).toMatchObject({
      acknowledgedDuplicatePartNumber: true,
      duplicateOf: null,
      error: null,
    });
  });

  it("is not ready with a blank name or a quantity that is not a number", () => {
    const blank = run(
      { lines: [line("a", { choice: existing })] },
      {
        type: "Chosen",
        id: "a",
        selection: {
          ...existing,
          kind: "NewItem",
          candidateId: null,
          reference: null,
          name: "  ",
          unit: "each",
          barcode: null,
          partNumber: null,
        } as ReceiptSelection,
      },
    );
    expect(summarise(blank.lines).ready).toHaveLength(0);

    const badQuantity = run(
      { lines: [line("a", { choice: existing })] },
      {
        type: "QuantityChanged",
        id: "a",
        quantity: "lots",
      },
    );
    expect(summarise(badQuantity.lines).ready).toHaveLength(0);
  });

  it("totals the units that are about to go in", () => {
    const state = run(
      { lines: [line("a", { choice: existing }), line("b", { choice: existing })] },
      { type: "QuantityChanged", id: "a", quantity: "2.5" },
      { type: "QuantityChanged", id: "b", quantity: "4" },
    );
    expect(summarise(state.lines).units).toBe(6.5);
  });
});

describe("another look at the same thing", () => {
  const read = (): GoodsState =>
    run(
      { lines: [line("a", { photos: [photo()] })] },
      { type: "SendingStarted", ids: ["a"] },
      { type: "Sent", id: "a", sessionId: "s1" },
      { type: "SessionRead", id: "a", session: sessionView("ReviewReady") },
    );

  it("drops what was read from the first photograph, because it is stale", () => {
    const state = run(read(), {
      type: "PhotosAttached",
      id: "a",
      photos: [photo(2)],
      sessionKey: "again",
    });
    expect(state.lines[0]).toMatchObject({
      phase: "Held",
      choice: null,
      sessionId: null,
      sessionKey: "again",
    });
    expect(state.lines[0]?.photos).toHaveLength(2);
  });

  it("can read the same photographs again under a fresh key", () => {
    const state = run(read(), { type: "ReadAgain", id: "a", sessionKey: "again" });
    expect(state.lines[0]).toMatchObject({ phase: "Held", sessionKey: "again", checked: false });
    expect(summarise(state.lines).toIdentify).toHaveLength(1);
  });

  it("keeps a name that was typed, because that was never the recogniser's", () => {
    const hinted = run(
      { lines: [line("a", { photos: [photo()], hint: { name: "Copper coupling" } })] },
      { type: "ReadAgain", id: "a", sessionKey: "again" },
    );
    expect(hinted.lines[0]?.choice).toMatchObject({ name: "Copper coupling" });
  });
});

const row = (status: RecognitionSessionStatus): RecognitionQueueRowView => ({
  id: "r1",
  status,
  photoCount: 1,
  createdAt: "2026-12-05T10:00:00Z",
  expiresAt: "2026-12-06T10:00:00Z",
  committedItemId: null,
  failureCode: null,
  thumbnailUrl: "/thumb",
  bestGuess: null,
  problem: "Nothing legible.",
});

describe("a line rebuilt after a reload", () => {
  it.each<[RecognitionSessionStatus, string]>([
    ["Queued", "Reading"],
    ["Fusing", "Reading"],
    ["ReviewReady", "Reading"],
    ["AwaitingUpload", "Reviewed"],
    ["Failed", "Reviewed"],
    ["Expired", "Reviewed"],
  ])("%s comes back as %s", (status, phase) => {
    expect(recoveredLine(row(status), "3", "k")).toMatchObject({
      phase,
      quantity: "3",
      sessionId: "r1",
      thumbnailUrl: "/thumb",
    });
  });

  it("says why a photograph that never finished sending is no use", () => {
    expect(recoveredLine(row("AwaitingUpload"), "1", "k").error).toMatch(
      /never finished sending/iu,
    );
  });
});
