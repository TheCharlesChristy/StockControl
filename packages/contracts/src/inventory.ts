export const locationKinds = ["Store", "JobSite", "Van"] as const;
export type LocationKind = (typeof locationKinds)[number];

export const transactionKinds = [
  "Receive",
  "Issue",
  "Transfer",
  "Adjust",
  "Reserve",
  "Collect",
  "Release",
  "Reversal",
] as const;
export type TransactionKind = (typeof transactionKinds)[number];

export interface LocationView {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly kind: LocationKind;
  readonly jobId: string | null;
  readonly isActive: boolean;
  /**
   * The shapes this location is drawn inside, ending with itself, so a picker
   * can read as a hierarchy without one being maintained anywhere.
   */
  readonly path: string;
}

/** A quantity is always a decimal string, so exactness survives transport. */
export interface LocationBalanceView {
  readonly locationId: string;
  readonly locationCode: string;
  readonly locationName: string;
  readonly kind: LocationKind;
  readonly quantity: string;
  /**
   * Present only where the rows span more than one item, as they do at a job
   * site. An item's own balances all share that item's unit, which the page
   * already has, so repeating it there would be noise.
   */
  readonly unit?: string;
  /** Present on the rows of a job site, where each row is one item. */
  readonly itemId?: string;
}

/** A shelf or room in a store with some of a part on it: where to walk to. */
export interface StoreHoldingView {
  readonly locationId: string;
  readonly code: string;
  readonly name: string;
  readonly quantity: string;
}

export interface ItemSummaryView {
  readonly id: string;
  readonly reference: string;
  readonly name: string;
  readonly unit: string;
  readonly barcode: string | null;
  readonly partNumber: string | null;
  readonly lowStockThreshold: string | null;
  readonly isActive: boolean;
  readonly onHand: string;
  readonly inStores: string;
  readonly atJobSites: string;
  /** In engineers' vans. Counted in `onHand`, but never as available to reserve. */
  readonly inVans: string;
  readonly reserved: string;
  /** Of `reserved`, the part the calling user committed themselves. */
  readonly reservedForYou: string;
  readonly available: string;
  readonly belowThreshold: boolean;
  readonly coverPhotoUrl: string | null;
  /**
   * The stores that hold it, fullest first. Job sites and vans are left out:
   * nobody is sent to fetch a part from either. Optional because a phone can
   * open a page it saved before this was sent.
   */
  readonly stores?: readonly StoreHoldingView[];
}

export interface ItemPhotoView {
  readonly id: string;
  readonly url: string;
  readonly originalFileName: string;
  readonly isCover: boolean;
}

/** Costs are in pounds, as one setting for the whole business. */
export const currencyCode = "GBP";

/**
 * What a part costs. Only Office and Admin are sent this: an engineer in a van
 * has no use for a price list and the business has reasons not to hand it out.
 */
export interface ItemCostView {
  /** What the office says it usually costs. */
  readonly unitCost: string | null;
  readonly lastPaidCost: string | null;
  /** The order the last price came from, such as PO-0021. */
  readonly lastPaidReference: string | null;
  readonly lastPaidAt: string | null;
  /** The usual cost, else the last paid: the cost everything else is valued at. */
  readonly effectiveCost: string | null;
  /** What is on hand, at the effective cost; null while no cost is known. */
  readonly stockWorth: string | null;
}

export interface ItemDetailView extends ItemSummaryView {
  /** Null for an engineer. */
  readonly cost: ItemCostView | null;
  readonly balances: readonly LocationBalanceView[];
  readonly recentTransactions: readonly TransactionView[];
  readonly photos: readonly ItemPhotoView[];
}

export interface TransactionView {
  readonly id: string;
  readonly kind: TransactionKind;
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  /** The item's primary (starred) photo, when one has been chosen. */
  readonly itemPhotoUrl: string | null;
  readonly unit: string;
  readonly quantity: string;
  readonly fromLocationCode: string | null;
  readonly toLocationCode: string | null;
  readonly jobNumber: string | null;
  readonly reason: string | null;
  readonly actorUserId: string;
  readonly actorName: string;
  readonly occurredAt: string;
  /** When the person did it, if their phone had no signal and sent it later. */
  readonly performedOfflineAt: string | null;
}

export interface PagedResult<Row> {
  readonly rows: readonly Row[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export type ItemListResponse = PagedResult<ItemSummaryView>;
export type TransactionListResponse = PagedResult<TransactionView>;

export interface LocationListResponse {
  readonly locations: readonly LocationView[];
}

export interface CreateItemRequest {
  readonly reference?: string;
  readonly name: string;
  readonly unit: string;
  readonly barcode?: string | null;
  readonly partNumber?: string | null;
  readonly lowStockThreshold?: string | null;
  readonly unitCost?: string | null;
}

/** Every field is optional; only what is supplied changes. */
export interface UpdateItemRequest {
  readonly name?: string;
  readonly unit?: string;
  readonly barcode?: string | null;
  readonly partNumber?: string | null;
  readonly lowStockThreshold?: string | null;
  /** Office and Admin only; blank takes the usual cost away. */
  readonly unitCost?: string | null;
  /** Archiving keeps the item and its history but takes it out of use. */
  readonly isActive?: boolean;
}

export interface ReceiveStockRequest {
  readonly itemId: string;
  readonly locationId: string;
  readonly quantity: string;
}

export interface IssueStockRequest {
  readonly itemId: string;
  readonly locationId: string;
  readonly quantity: string;
  readonly jobId?: string | null;
}

export interface TransferStockRequest {
  readonly itemId: string;
  readonly fromLocationId: string;
  readonly toLocationId: string;
  readonly quantity: string;
}

export interface AdjustStockRequest {
  readonly itemId: string;
  readonly locationId: string;
  readonly countedQuantity: string;
  readonly reason: string;
}

export interface StockOperationResponse {
  readonly item: ItemDetailView;
  readonly transactionId: string;
  /** The reservation the operation created, touched, or null when none. */
  readonly reservationId: string | null;
}

/** How long after booking stock out the person who did it can take it back. */
export const undoWindowSeconds = 30;

/**
 * A book-out can be several ledger lines (use up an old reservation, reserve the
 * rest, hand it over), so undoing it names all of them together.
 */
export interface BookOutResponse extends StockOperationResponse {
  readonly undoTransactionIds: readonly string[];
  /** After this moment the server refuses the undo, whatever the screen says. */
  readonly undoableUntil: string;
}

export interface UndoBookOutRequest {
  readonly transactionIds: readonly string[];
}
