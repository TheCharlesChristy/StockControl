import { describe, expect, it } from "vitest";

import {
  cosineSimilarity,
  matchVisual,
  UNCALIBRATED_THRESHOLDS,
  type VisualExample,
} from "../src/visual-match";

/*
 * Vectors on a circle: two of them are exactly as similar as the cosine of the
 * angle between them, so a test can say "these two items look alike" by placing
 * them a few degrees apart instead of inventing embeddings.
 */
const at = (degrees: number): number[] => {
  const radians = (degrees * Math.PI) / 180;
  return [Math.cos(radians), Math.sin(radians)];
};

const photo = (itemId: string, degrees: number): VisualExample => ({
  itemId,
  vector: at(degrees),
});

describe("matching a photograph against photographs already held", () => {
  it("says nothing when nothing has been enrolled", () => {
    expect(matchVisual(at(0), [])).toEqual({
      kind: "Indeterminate",
      reason: "NoExamples",
      nearest: [],
    });
  });

  it("names the one item that is close and has no rival", () => {
    const outcome = matchVisual(at(0), [photo("a", 5), photo("b", 60)]);

    expect(outcome).toMatchObject({ kind: "Confident", item: { itemId: "a" } });
  });

  it("does not mention an item that is not close enough", () => {
    const outcome = matchVisual(at(0), [photo("a", 90)]);

    expect(outcome).toMatchObject({ kind: "Indeterminate", reason: "TooFar" });
  });

  /*
   * Why similarity is per item: an item photographed five times is one item,
   * and its five near-identical photographs must not read as five rivals and
   * turn a clear answer into a "lookalike family".
   */
  it("counts an item once however many photographs of it are held", () => {
    const outcome = matchVisual(at(0), [
      photo("a", 2),
      photo("a", 3),
      photo("a", 4),
      photo("a", 5),
      photo("a", 6),
      photo("b", 70),
    ]);

    expect(outcome).toMatchObject({ kind: "Confident", item: { itemId: "a" } });
  });

  it("asks which one when two items look alike, strongest first", () => {
    const outcome = matchVisual(at(0), [photo("b", 8), photo("a", 5)]);

    expect(outcome).toMatchObject({
      kind: "Ambiguous",
      items: [{ itemId: "a" }, { itemId: "b" }],
    });
  });

  it("orders items that tie by their id, so the list does not shuffle between runs", () => {
    const outcome = matchVisual(at(0), [photo("b", 5), photo("a", 5)]);

    expect(outcome).toMatchObject({ kind: "Ambiguous", items: [{ itemId: "a" }, { itemId: "b" }] });
  });

  /*
   * The cardboard-box case: parts in identical cartons all score alike, so the
   * honest answer is that the photograph cannot say.
   */
  it("gives no answer when many different items look equally like it", () => {
    const outcome = matchVisual(at(0), [
      photo("a", 4),
      photo("b", 5),
      photo("c", 6),
      photo("d", 7),
    ]);

    expect(outcome).toMatchObject({ kind: "Indeterminate", reason: "LookalikeFamily" });
    if (outcome.kind === "Indeterminate") {
      expect(outcome.nearest).toHaveLength(UNCALIBRATED_THRESHOLDS.maxListed + 1);
    }
  });

  it("will not offer a clear winner alone when another item's photographs are copies of its own", () => {
    // b is 0.94 against the query, clear of a, but a and b photographed alike.
    const outcome = matchVisual(at(0), [photo("a", 5), photo("a", 6), photo("b", 20)]);

    expect(outcome).toMatchObject({
      kind: "Ambiguous",
      items: [{ itemId: "a" }, { itemId: "b" }],
    });
  });

  it("gives no answer when the winner has too many twins to list", () => {
    const outcome = matchVisual(at(0), [
      photo("a", 5),
      photo("b", 20),
      photo("c", 21),
      photo("d", 22),
    ]);

    expect(outcome).toMatchObject({ kind: "Indeterminate", reason: "LookalikeFamily" });
  });

  describe("a plain box", () => {
    it("is not matched when the photograph looks more like generic packaging than like any item", () => {
      const outcome = matchVisual(at(0), [photo("a", 10)], { packaging: at(2) });

      expect(outcome).toMatchObject({ kind: "Indeterminate", reason: "PlainPackaging" });
    });

    it("is matched when an item is closer than the packaging prototype", () => {
      const outcome = matchVisual(at(0), [photo("a", 10)], { packaging: at(30) });

      expect(outcome).toMatchObject({ kind: "Confident", item: { itemId: "a" } });
    });

    it("is not second-guessed when there is no prototype to compare with", () => {
      expect(matchVisual(at(0), [photo("a", 10)])).toMatchObject({ kind: "Confident" });
    });
  });

  it("uses the thresholds it is given", () => {
    const strict = { ...UNCALIBRATED_THRESHOLDS, minSimilarity: 0.999 };

    expect(matchVisual(at(0), [photo("a", 5)], { thresholds: strict })).toMatchObject({
      kind: "Indeterminate",
      reason: "TooFar",
    });
  });

  it("accepts the typed arrays the embedding model produces", () => {
    const query = Float32Array.from(at(0));
    const example: VisualExample = { itemId: "a", vector: Float32Array.from(at(3)) };

    expect(matchVisual(query, [example])).toMatchObject({ kind: "Confident" });
  });
});

describe("cosine similarity", () => {
  it("is the cosine of the angle between two vectors, whatever their length", () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosineSimilarity([3, 0], [7, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
  });

  it("is zero, never an error, for vectors that cannot be compared", () => {
    expect(cosineSimilarity([], [])).toBe(0);
    expect(cosineSimilarity([1, 2], [1])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});
