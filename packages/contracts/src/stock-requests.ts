import type { PagedResult, StoreHoldingView } from "./inventory";

/**
 * Demand somebody has asked for, before anything is committed. A pending
 * request is visible as demand but changes no availability; approving one
 * against a job creates an ordinary reservation, which does.
 */

export const stockRequestStatuses = ["Pending", "Approved", "Rejected", "Cancelled"] as const;
export type StockRequestStatus = (typeof stockRequestStatuses)[number];

export interface StockRequestView {
  readonly id: string;
  readonly reference: string;
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  /** The item's primary (starred) photo, when one has been chosen. */
  readonly itemPhotoUrl: string | null;
  readonly unit: string;
  readonly jobId: string | null;
  readonly jobNumber: string | null;
  readonly jobName: string | null;
  /** Set when this is a top-up for a van rather than stock for a job. */
  readonly vanId: string | null;
  readonly vanName: string | null;
  readonly quantity: string;
  readonly note: string | null;
  readonly status: StockRequestStatus;
  readonly requestedById: string;
  readonly requestedByName: string;
  readonly decidedByName: string | null;
  readonly decisionNote: string | null;
  /** Set when approval committed the stock, so the reservation can be opened. */
  readonly reservationId: string | null;
  /**
   * Requests raised together in one basket share this, so the review queue can
   * show them as one ask. Each still has its own status and decision.
   */
  readonly batchId: string | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  /** The stores that hold the part, fullest first. Absent on a page saved before it was sent. */
  readonly stores?: readonly StoreHoldingView[];
}

export type StockRequestListResponse = PagedResult<StockRequestView>;

export interface StockRequestResponse {
  readonly request: StockRequestView;
}

export interface CreateStockRequestRequest {
  readonly itemId: string;
  readonly quantity: string;
  readonly jobId?: string | null;
  readonly note?: string | null;
}

export interface StockRequestBasketLine {
  readonly itemId: string;
  readonly quantity: string;
}

export const MAX_BASKET_LINES = 25;

/** Several parts asked for at once, for one job or for general stock. */
export interface CreateStockRequestBasketRequest {
  readonly lines: readonly StockRequestBasketLine[];
  readonly jobId?: string | null;
  /** Ask for a top-up of one of the caller's own vans. Cannot be combined with a job. */
  readonly vanId?: string | null;
  readonly note?: string | null;
}

export interface StockRequestBasketResponse {
  readonly requests: readonly StockRequestView[];
}

export interface ApproveStockRequestRequest {
  /** Amend the quantity while approving. Defaults to what was asked for. */
  readonly quantity?: string;
  readonly decisionNote?: string | null;
  /** Needed when the request is a van top-up: the store the parts come out of. */
  readonly sourceLocationId?: string;
}

export interface RejectStockRequestRequest {
  readonly decisionNote: string;
}
