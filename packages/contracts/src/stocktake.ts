/**
 * A stocktake counts one store or van and, if the office approves, posts the
 * differences as ordinary adjustments. The count itself never changes a balance.
 */

export const stocktakeStatuses = ["Counting", "InReview", "Posted", "Cancelled"] as const;
export type StocktakeStatus = (typeof stocktakeStatuses)[number];

/** A store with more kinds of part than this is counted in parts of it, which is later work. */
export const MAX_STOCKTAKE_ITEMS = 5_000;
export const MAX_STOCKTAKE_NOTE = 500;
export const MAX_STOCKTAKE_POSTED_LINES = 1_000;

export interface StocktakeSummaryView {
  readonly id: string;
  readonly reference: string;
  readonly locationId: string;
  readonly locationCode: string;
  readonly locationName: string;
  readonly locationKind: "Store" | "Van";
  readonly status: StocktakeStatus;
  readonly startedAt: string;
  readonly startedByName: string;
  readonly finishedAt: string | null;
  readonly finishedByName: string | null;
  readonly postedAt: string | null;
  readonly countedLines: number;
  readonly totalLines: number;
}

/**
 * The expected figure, the difference and the value are `null` while counting
 * (a count is blind for everybody, including the office) and always `null` for
 * anybody who cannot manage stock.
 */
export interface StocktakeLineView {
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  /** Null until the part has been counted. Zero is a count: somebody said none are here. */
  readonly counted: string | null;
  /** What the ledger said at the moment it was counted (or says now, if not yet counted). */
  readonly expected: string | null;
  /** Counted minus expected; null if not counted. */
  readonly difference: string | null;
  /** The difference at the part's cost, in pounds; null when no cost is known. */
  readonly value: string | null;
  /** Stock moved at this location after the line was counted, so it must be counted again. */
  readonly movedSinceCounted: boolean;
  /** The count before somebody asked for a recount. */
  readonly firstCounted: string | null;
  /** Posting this count adjusted the ledger for this line. */
  readonly adjusted: boolean;
}

export interface StocktakeDetailView extends StocktakeSummaryView {
  readonly note: string | null;
  readonly lines: readonly StocktakeLineView[];
  /** True when this viewer is shown the ledger figures, and may recount and post. */
  readonly canReview: boolean;
  /** Total value of the differences with a known cost; null when not shown or none has a cost. */
  readonly netValue: string | null;
  /** Differences that have no cost to value them with. */
  readonly unpricedCount: number;
  /** False when the viewer counted this themselves, which stops them posting it. */
  readonly canPost: boolean;
}

export interface StocktakeListResponse {
  readonly stocktakes: readonly StocktakeSummaryView[];
}

export interface StocktakeResponse {
  readonly stocktake: StocktakeDetailView;
}

/** What a shelf, a van or the locations page shows beside a count in progress. */
export interface StocktakeUnderCountView {
  readonly stocktakeId: string;
  readonly reference: string;
  readonly locationId: string;
  readonly status: "Counting" | "InReview";
}

export interface StocktakeUnderCountResponse {
  readonly underCount: readonly StocktakeUnderCountView[];
}

export interface StartStocktakeRequest {
  readonly locationId: string;
}

export interface SetStocktakeCountRequest {
  readonly quantity: string;
}

export interface SetStocktakeCountResponse {
  readonly line: StocktakeLineView;
  readonly countedLines: number;
  readonly totalLines: number;
}

export interface StocktakeItemsRequest {
  readonly itemIds: readonly string[];
}

export interface PostStocktakeRequest extends StocktakeItemsRequest {
  readonly note?: string | null;
}
