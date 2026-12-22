import type { UserRole } from "./auth";
import type { LocationBalanceView, TransactionView, StoreHoldingView } from "./inventory";

export const jobStatuses = ["Open", "Closed"] as const;
export type JobStatus = (typeof jobStatuses)[number];

export const reservationStatuses = ["Open", "Fulfilled", "Released"] as const;
export type ReservationStatus = (typeof reservationStatuses)[number];

/** Several people may work one job, so assignment is a list, not a field. */
export interface JobAssigneeView {
  readonly userId: string;
  readonly displayName: string;
  readonly role: UserRole;
}

export interface JobSummaryView {
  readonly id: string;
  readonly number: string;
  readonly name: string;
  readonly customer: string;
  readonly status: JobStatus;
  readonly jobSiteLocationId: string;
  readonly openReservationCount: number;
  readonly assignees: readonly JobAssigneeView[];
  readonly createdAt: string;
  readonly closedAt: string | null;
  /**
   * When the current finish was recorded. A job that is finished but still
   * Open is waiting for the office to sign it off.
   */
  readonly finishedAt: string | null;
}

export interface ReservationView {
  readonly id: string;
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  /** The item's primary (starred) photo, when one has been chosen. */
  readonly itemPhotoUrl: string | null;
  readonly unit: string;
  readonly quantityReserved: string;
  readonly quantityCollected: string;
  readonly quantityOutstanding: string;
  readonly status: ReservationStatus;
  readonly createdById: string;
  readonly createdByName: string;
  readonly createdAt: string;
  /** The stores that hold the part, fullest first. Absent on a page saved before it was sent. */
  readonly stores?: readonly StoreHoldingView[];
}

/** What became of one part on site when the job was finished. */
export interface JobFinishLineView {
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  readonly quantityUsed: string;
  readonly quantityPutBack: string;
  readonly quantityLeft: string;
}

/**
 * Where a finish stands: Waiting while the job is open and the office has not
 * looked, SignedOff once the job is closed. A finish that was sent back or
 * reopened is no longer the job's current one and shows only as history.
 */
export const jobFinishStatuses = ["Waiting", "SignedOff"] as const;
export type JobFinishStatus = (typeof jobFinishStatuses)[number];

export interface JobFinishView {
  readonly status: JobFinishStatus;
  readonly finishedAt: string;
  readonly finishedById: string;
  readonly finishedByName: string;
  /** Null until signed off, and for a job closed before sign-offs were recorded. */
  readonly signedOff: { readonly at: string; readonly actorName: string } | null;
  readonly lines: readonly JobFinishLineView[];
}

export const jobEventKinds = ["SignedOff", "SentBack", "Reopened"] as const;
export type JobEventKind = (typeof jobEventKinds)[number];

/** One thing the office did about a finish or a closed job, newest first. */
export interface JobEventView {
  readonly kind: JobEventKind;
  readonly at: string;
  readonly actorName: string;
  readonly note: string | null;
}

/** The longest reason a person may give for sending a job back or reopening it. */
export const jobEventNoteMaxLength = 500;

export interface JobEventRequest {
  readonly reason: string;
}

/** One part used on a job, at the cost it had when it was used. */
export interface JobCostLineView {
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  readonly quantity: string;
  /** The average cost per unit of the part that had one; null if none did. */
  readonly unitCost: string | null;
  /** The cost of the part that had one; null if none did. */
  readonly cost: string | null;
  /** Some of this was used when the part had no cost, so the total is short. */
  readonly missingCost: boolean;
}

/**
 * Materials only: no labour and no margin. A part with no cost is flagged and
 * left out of the total rather than counted as free.
 */
export interface JobCostingView {
  readonly materialsUsed: string;
  /** What is still on site, at today's cost. */
  readonly stillOnSite: string;
  /** Lines used, and parts on site, that have no cost yet. */
  readonly partsWithoutCost: number;
  readonly lines: readonly JobCostLineView[];
}

export interface JobDetailView extends JobSummaryView {
  /** Null for an engineer. */
  readonly costing: JobCostingView | null;
  /** The current finish; null until somebody finishes the job, and again once it is sent back or reopened. */
  readonly finish: JobFinishView | null;
  /** Sign-offs, send-backs and reopenings, newest first. */
  readonly events: readonly JobEventView[];
  readonly reservations: readonly ReservationView[];
  /** Stock currently sitting at the job site, which closing does not move. */
  readonly jobSiteStock: readonly LocationBalanceView[];
  readonly recentTransactions: readonly TransactionView[];
}

export interface JobListResponse {
  readonly jobs: readonly JobSummaryView[];
}

export interface CreateJobRequest {
  readonly number?: string;
  readonly name: string;
  readonly customer: string;
}

export interface AssignJobRequest {
  readonly userId: string;
}

export interface ReserveStockRequest {
  readonly itemId: string;
  readonly quantity: string;
}

export interface CollectReservationRequest {
  readonly sourceLocationId: string;
  readonly quantity: string;
}

export interface ReleaseReservationRequest {
  readonly reason: string;
}

/**
 * What a phone adds to a command it held back for want of signal. The id makes
 * a second send of the same command harmless; the time is when the person did
 * it, shown beside the ledger line and never used to order it.
 */
export interface OfflineCommandFields {
  readonly clientCommandId?: string;
  readonly performedAt?: string;
}

export interface PutBackRequest extends OfflineCommandFields {
  readonly itemId: string;
  readonly quantity: string;
  /** A store, or a van the person drives. */
  readonly destinationLocationId: string;
}

export interface FinishJobLineRequest {
  readonly itemId: string;
  readonly used: string;
  readonly putBack: string;
}

/**
 * Whatever is on site and not listed as used or put back is left there. Every
 * part with stock on site is given a line so the choice is never implied.
 */
export interface FinishJobRequest extends OfflineCommandFields {
  readonly destinationLocationId?: string;
  readonly lines: readonly FinishJobLineRequest[];
}

export interface JobResponse {
  readonly job: JobDetailView;
}
