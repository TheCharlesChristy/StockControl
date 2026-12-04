import type { RecognitionIdentityDraft } from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import {
  bestGuessFor,
  draftDisplayName,
  problemFromManifest,
} from "../../src/stock-capture/queue-rows";

const draft = (manufacturer: string | null, name: string): RecognitionIdentityDraft => ({
  manufacturer,
  name,
  partNumber: null,
  barcode: null,
  unit: null,
  variantAttributes: [],
});

describe("naming an item in the review queue", () => {
  /*
   * A model told to use the brand in both fields often does, and
   * "Pegler Pegler 22 mm elbow" reads as a fault rather than a guess.
   */
  it("puts the brand in front only when the name does not already say it", () => {
    expect(draftDisplayName(draft("Pegler", "22 mm elbow"))).toBe("Pegler 22 mm elbow");
    expect(draftDisplayName(draft("Pegler", "PEGLER 22 mm elbow"))).toBe("PEGLER 22 mm elbow");
    expect(draftDisplayName(draft(null, "22 mm elbow"))).toBe("22 mm elbow");
    expect(draftDisplayName(draft("Pegler", ""))).toBe("Pegler");
  });

  it("prefers the catalogue's own name for an item already stocked", () => {
    expect(
      bestGuessFor(
        {
          kind: "InternalItem",
          itemName: "Elbow 22mm",
          identity: { name: "something the model said" },
          confidence: "Strong",
        },
        {},
      ),
    ).toEqual({ name: "Elbow 22mm", confidence: "Strong", inCatalogue: true });
  });

  it("falls back to the draft when the best candidate has no name to show", () => {
    expect(
      bestGuessFor(
        { kind: "ExternalDraft", itemName: null, identity: {}, confidence: "Weak" },
        { suggestedDraft: { name: "Brass ball valve" } },
      ),
    ).toEqual({ name: "Brass ball valve", confidence: null, inCatalogue: false });
  });

  it("offers nothing rather than an empty name", () => {
    expect(bestGuessFor(undefined, {})).toBeNull();
    expect(bestGuessFor(undefined, null)).toBeNull();
  });
});

describe("saying why there is nothing to suggest", () => {
  const report = (outcome: string, observations: string[]): unknown => ({
    stageReports: [{ stage: "Vlm", outcome, imageOrdinal: null, observations }],
  });

  it("uses the reading stage's own sentence", () => {
    expect(problemFromManifest(report("Unavailable", ["The monthly limit was reached."]))).toBe(
      "The monthly limit was reached.",
    );
    expect(problemFromManifest(report("Failed", ["It failed."]))).toBe("It failed.");
  });

  it("says nothing when the reading worked, or left no note", () => {
    expect(problemFromManifest(report("Succeeded", ["Fine."]))).toBeNull();
    expect(problemFromManifest(report("Unavailable", []))).toBeNull();
    expect(problemFromManifest(undefined)).toBeNull();
  });
});
