/*
 * Matching a new photograph against photographs of items already held.
 *
 * The hard case is the cardboard box. Two different parts in the same plain
 * carton look almost identical to an image model, so a nearest-neighbour search
 * will happily name one of them with high similarity and be wrong. This module
 * therefore treats "I cannot tell" as a first-class answer and reaches for a
 * single item only when nothing else could be mistaken for it:
 *
 * - similarity is per item, not per photograph, so an item with five near
 *   identical photographs does not look like five rivals;
 * - a close second item makes the answer a short list, and a crowd of close
 *   items makes it no answer, because a lookalike family is exactly what a row
 *   of identical boxes is;
 * - an item whose own photographs are near copies of the winner's (a twin) keeps
 *   the winner from being offered alone, however clearly it won;
 * - a photograph that looks more like generic packaging than like anything held
 *   is not matched at all.
 *
 * Every number below depends on the embedding model, so none can be set from
 * first principles. `UNCALIBRATED_THRESHOLDS` is deliberately cautious and is
 * meant to be replaced by values measured from real answers.
 *
 * The result is only ever a suggestion for a person to confirm.
 */

export interface VisualExample {
  readonly itemId: string;
  readonly vector: ArrayLike<number>;
}

export interface VisualThresholds {
  /** Below this the nearest item is not close enough to mention. */
  readonly minSimilarity: number;
  /** Items within this much of the best one count as rivals to it. */
  readonly rivalBand: number;
  /** More rivals than this is a lookalike family, which is no answer. */
  readonly maxListed: number;
  /** Two items whose own photographs are at least this alike cannot be told apart. */
  readonly twinSimilarity: number;
  /** How far above the best item the packaging prototype must score to rule a match out. */
  readonly packagingMargin: number;
}

export const UNCALIBRATED_THRESHOLDS: VisualThresholds = {
  minSimilarity: 0.8,
  rivalBand: 0.05,
  maxListed: 3,
  twinSimilarity: 0.95,
  packagingMargin: 0,
};

export interface VisualNeighbour {
  readonly itemId: string;
  readonly similarity: number;
}

export type IndeterminateReason =
  /** Nothing has been enrolled to compare with. */
  | "NoExamples"
  /** The nearest item is not close enough to mention. */
  | "TooFar"
  /** Too many different items look equally like it, as plain boxes do. */
  | "LookalikeFamily"
  /** It looks more like a generic box than like any item held. */
  | "PlainPackaging";

export type VisualMatchOutcome =
  /** Exactly one item, and nothing else could be mistaken for it. */
  | { readonly kind: "Confident"; readonly item: VisualNeighbour }
  /** A few items that look alike: ask which, and offer "none of these". */
  | { readonly kind: "Ambiguous"; readonly items: readonly VisualNeighbour[] }
  /** Say nothing and move on to the next stage. */
  | {
      readonly kind: "Indeterminate";
      readonly reason: IndeterminateReason;
      readonly nearest: readonly VisualNeighbour[];
    };

export const cosineSimilarity = (left: ArrayLike<number>, right: ArrayLike<number>): number => {
  if (left.length !== right.length || left.length === 0) return 0;

  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const l = left[index] as number;
    const r = right[index] as number;
    dot += l * r;
    leftNorm += l * l;
    rightNorm += r * r;
  }

  return leftNorm === 0 || rightNorm === 0 ? 0 : dot / Math.sqrt(leftNorm * rightNorm);
};

const byStrength = (left: VisualNeighbour, right: VisualNeighbour): number =>
  right.similarity - left.similarity || left.itemId.localeCompare(right.itemId);

/** The best photograph of each item, strongest item first. */
const rankItems = (
  query: ArrayLike<number>,
  examples: readonly VisualExample[],
): VisualNeighbour[] => {
  const best = new Map<string, number>();
  for (const example of examples) {
    const similarity = cosineSimilarity(query, example.vector);
    const known = best.get(example.itemId);
    if (known === undefined || similarity > known) best.set(example.itemId, similarity);
  }

  return [...best].map(([itemId, similarity]) => ({ itemId, similarity })).sort(byStrength);
};

/**
 * Items that have a photograph near-identical to one of this item's. Computed
 * for the winner only, so a query costs one pass over the examples rather than
 * a comparison of every item with every other.
 */
const twinsOf = (
  itemId: string,
  examples: readonly VisualExample[],
  twinSimilarity: number,
): readonly string[] => {
  const own = examples.filter((example) => example.itemId === itemId);
  const twins = new Set<string>();
  for (const other of examples) {
    if (other.itemId === itemId || twins.has(other.itemId)) continue;
    if (own.some((mine) => cosineSimilarity(mine.vector, other.vector) >= twinSimilarity)) {
      twins.add(other.itemId);
    }
  }

  return [...twins].sort();
};

export interface VisualMatchOptions {
  readonly thresholds?: VisualThresholds;
  /** An embedding of a plain cardboard box, from the same model. Optional: no
   *  prototype, no packaging check. */
  readonly packaging?: ArrayLike<number>;
}

export const matchVisual = (
  query: ArrayLike<number>,
  examples: readonly VisualExample[],
  options: VisualMatchOptions = {},
): VisualMatchOutcome => {
  const thresholds = options.thresholds ?? UNCALIBRATED_THRESHOLDS;
  const ranked = rankItems(query, examples);
  const nearest = ranked.slice(0, thresholds.maxListed + 1);
  const top = ranked[0];

  if (top === undefined) return { kind: "Indeterminate", reason: "NoExamples", nearest: [] };
  if (top.similarity < thresholds.minSimilarity) {
    return { kind: "Indeterminate", reason: "TooFar", nearest };
  }

  if (
    options.packaging !== undefined &&
    cosineSimilarity(query, options.packaging) > top.similarity + thresholds.packagingMargin
  ) {
    return { kind: "Indeterminate", reason: "PlainPackaging", nearest };
  }

  const rivals = ranked.filter(
    (entry) => entry.similarity >= top.similarity - thresholds.rivalBand,
  );
  if (rivals.length > thresholds.maxListed) {
    return { kind: "Indeterminate", reason: "LookalikeFamily", nearest };
  }
  if (rivals.length > 1) return { kind: "Ambiguous", items: rivals };

  const twins = twinsOf(top.itemId, examples, thresholds.twinSimilarity);
  if (twins.length === 0) return { kind: "Confident", item: top };

  // The winner cannot be told from its twins by looking, so it is offered with them.
  const twinNeighbours = ranked.filter((entry) => twins.includes(entry.itemId));
  const listed = [top, ...twinNeighbours];
  if (listed.length > thresholds.maxListed) {
    return { kind: "Indeterminate", reason: "LookalikeFamily", nearest };
  }
  return { kind: "Ambiguous", items: listed };
};
