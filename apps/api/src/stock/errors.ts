import { formatQuantityCompact, type Quantity } from "./quantity";

export type StockErrorCode =
  | "InvalidQuantity"
  | "QuantityNotPositive"
  | "ReasonRequired"
  | "InsufficientStock"
  | "InsufficientAvailability"
  | "LocationNotStore"
  | "LocationInactive"
  | "SameSourceAndDestination"
  | "ItemInactive"
  | "JobNotOpen"
  | "ReservationNotOpen"
  | "NothingOutstanding"
  | "CollectionExceedsOutstanding"
  | "AdjustmentMatchesCount"
  | "UndoNotAllowed";

export interface StockError {
  readonly code: StockErrorCode;
  readonly message: string;
}

const error = (code: StockErrorCode, message: string): StockError => ({ code, message });

export const invalidQuantity = (): StockError =>
  error("InvalidQuantity", "Enter a quantity with at most three decimal places.");

export const quantityNotPositive = (): StockError =>
  error("QuantityNotPositive", "Enter a quantity greater than zero.");

export const reasonRequired = (operation: string): StockError =>
  error("ReasonRequired", `Give a reason for this ${operation}.`);

export const insufficientStock = (
  quantity: Quantity,
  locationCode: string,
  onHand: Quantity,
): StockError =>
  error(
    "InsufficientStock",
    `Only ${formatQuantityCompact(onHand)} in ${locationCode}. You asked for ${formatQuantityCompact(quantity)}.`,
  );

export const insufficientAvailability = (
  quantity: Quantity,
  itemReference: string,
  available: Quantity,
): StockError =>
  error(
    "InsufficientAvailability",
    `Only ${formatQuantityCompact(available)} of ${itemReference} are free to take. ` +
      `You asked for ${formatQuantityCompact(quantity)}.`,
  );

export const locationNotStore = (locationCode: string): StockError =>
  error(
    "LocationNotStore",
    `${locationCode} cannot be used for that. Stock is added to a store, and taken from a store or a van.`,
  );

export const locationInactive = (locationCode: string): StockError =>
  error("LocationInactive", `${locationCode} is no longer in use.`);

export const sameSourceAndDestination = (): StockError =>
  error("SameSourceAndDestination", "Choose a different place to move it to.");

export const itemInactive = (itemReference: string): StockError =>
  error("ItemInactive", `${itemReference} has been archived, so its stock cannot be changed.`);

export const jobNotOpen = (jobNumber: string): StockError =>
  error("JobNotOpen", `Job ${jobNumber} is closed.`);

export const reservationNotOpen = (): StockError =>
  error("ReservationNotOpen", "This stock is no longer set aside.");

export const nothingOutstanding = (): StockError =>
  error("NothingOutstanding", "All of this has already been taken to site.");

export const collectionExceedsOutstanding = (
  quantity: Quantity,
  outstanding: Quantity,
): StockError =>
  error(
    "CollectionExceedsOutstanding",
    `Only ${formatQuantityCompact(outstanding)} still to take for this job. ` +
      `You asked for ${formatQuantityCompact(quantity)}.`,
  );

export const adjustmentMatchesCount = (counted: Quantity): StockError =>
  error(
    "AdjustmentMatchesCount",
    `The count already matches what is recorded (${formatQuantityCompact(counted)}).`,
  );

export const undoNotAllowed = (message: string): StockError => error("UndoNotAllowed", message);
