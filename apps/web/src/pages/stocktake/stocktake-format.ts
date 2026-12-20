import type { StocktakeLineView, StocktakeStatus } from "@stockcontrol/contracts";

export const statusLabels: Readonly<Record<StocktakeStatus, string>> = {
  Counting: "Being counted",
  InReview: "Ready to review",
  Posted: "Posted",
  Cancelled: "Cancelled",
};

export const statusColours: Readonly<
  Record<StocktakeStatus, "primary" | "warning" | "success" | "default">
> = {
  Counting: "primary",
  InReview: "warning",
  Posted: "success",
  Cancelled: "default",
};

/** What a review row says about itself, in the words a stockroom would use. */
export type LineVerdict = "notCounted" | "moved" | "matches" | "short" | "over" | "posted";

export function verdictOf(line: StocktakeLineView): LineVerdict {
  if (line.counted === null) return "notCounted";
  if (line.adjusted) return "posted";
  if (line.movedSinceCounted) return "moved";
  const difference = Number(line.difference ?? "0");
  if (difference === 0) return "matches";
  return difference < 0 ? "short" : "over";
}

export const verdictLabels: Readonly<Record<LineVerdict, string>> = {
  notCounted: "Not counted, left alone",
  moved: "Moved since counted",
  matches: "Matches",
  short: "Short",
  over: "Over",
  posted: "Posted",
};

/**
 * A difference worth looking at first: dearest, then biggest. A part with no
 * known cost has no value to rank by, so it sorts after those that have one
 * and by size alone.
 */
export function byBiggestDifference(left: StocktakeLineView, right: StocktakeLineView): number {
  const leftValue = Math.abs(Number(left.value ?? "0"));
  const rightValue = Math.abs(Number(right.value ?? "0"));
  if (leftValue !== rightValue) return rightValue - leftValue;

  return Math.abs(Number(right.difference ?? "0")) - Math.abs(Number(left.difference ?? "0"));
}

/** A line the office can tick to post: counted, different, and not stale. */
export function isPostable(line: StocktakeLineView): boolean {
  const verdict = verdictOf(line);

  return verdict === "short" || verdict === "over";
}
