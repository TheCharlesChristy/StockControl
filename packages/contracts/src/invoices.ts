import type { AiCostView } from "./ai";

/*
 * A supplier's invoice, kept against the purchase order it was raised for. The
 * app records and checks it; it never pays it and never books stock from it.
 * Money is a decimal string in pounds, as it is everywhere else.
 */

export const invoiceMediaTypes = ["image/jpeg", "image/png", "application/pdf"] as const;
export type InvoiceMediaType = (typeof invoiceMediaTypes)[number];

/** Unpaid → PartPaid → Paid is set by hand; Void takes an invoice out of every check. */
export const invoicePaymentStatuses = ["Unpaid", "PartPaid", "Paid", "Disputed", "Void"] as const;
export type InvoicePaymentStatus = (typeof invoicePaymentStatuses)[number];

export const MAX_INVOICE_LINES = 200;
/** Matches the photo limit; a phone photograph or a scanned PDF is well inside it. */
export const MAX_INVOICE_BYTES = 10 * 1024 * 1024;
export const MAX_INVOICES_PER_ORDER = 20;

export interface InvoiceUploadRequest {
  readonly originalFileName: string;
  readonly mediaType: InvoiceMediaType;
  readonly contentBase64: string;
}

export interface InvoiceSummaryView {
  readonly id: string;
  readonly purchaseOrderId: string;
  readonly orderReference: string;
  readonly supplierId: string;
  readonly supplierName: string;
  /** Null until somebody types it or "Read this invoice" finds it. */
  readonly invoiceNumber: string | null;
  readonly invoiceDate: string | null;
  readonly dueOn: string | null;
  readonly netTotal: string | null;
  readonly vatTotal: string | null;
  readonly grossTotal: string | null;
  readonly paymentStatus: InvoicePaymentStatus;
  readonly paidAmount: string | null;
  readonly paidOn: string | null;
  /** Unpaid or part paid, with a due date that has passed. */
  readonly overdue: boolean;
  /** "Read this invoice" has been pressed at least once. */
  readonly hasBeenRead: boolean;
  /** An office user has confirmed the figures against the document. */
  readonly checked: boolean;
  readonly uploadedAt: string;
}

export interface InvoiceLineView {
  readonly id: string;
  readonly position: number;
  readonly description: string;
  readonly supplierReference: string | null;
  readonly quantity: string | null;
  readonly unitPrice: string | null;
  readonly lineTotal: string | null;
  /** The order line this invoice line was matched to, if any. */
  readonly orderLineId: string | null;
  readonly itemReference: string | null;
  readonly itemName: string | null;
  /**
   * What this supplier's price list says one of the pack (or unit, on an older
   * order line) on the matched order line costs now, so the button can be
   * hidden when it already agrees.
   */
  readonly usualPrice: string | null;
  /** The pack the matched order line was ordered in, for example "Bag of 10"; null on a line in units. */
  readonly packLabel: string | null;
}

export const invoiceMatchFlags = [
  "NotInvoiced",
  "InvoicedMoreThanReceived",
  "InvoicedMoreThanOrdered",
  "PriceHigher",
  "PriceLower",
  "DifferentPack",
] as const;
export type InvoiceMatchFlag = (typeof invoiceMatchFlags)[number];

/**
 * One order line, laid beside what came in and what was invoiced. On a pack
 * line (`pack` is not null) the quantities and prices are in packs, as the
 * supplier writes them; on an older line they are in units.
 */
export interface OrderMatchLineView {
  readonly orderLineId: string;
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  /** For example "Bag of 10"; null on a line made before packs existed. */
  readonly pack: string | null;
  readonly ordered: string;
  readonly received: string;
  readonly invoiced: string;
  /** Per pack on a pack line, per unit otherwise. */
  readonly orderPrice: string | null;
  /** The price on the most recent invoice line for this order line, in the same terms. */
  readonly invoicedPrice: string | null;
  /** When an invoice line billed another pack of this part, its code. */
  readonly billedAsCode: string | null;
  readonly flags: readonly InvoiceMatchFlag[];
}

export interface UnmatchedInvoiceLineView {
  readonly invoiceId: string;
  readonly invoiceNumber: string | null;
  readonly description: string;
  readonly quantity: string | null;
  readonly lineTotal: string | null;
}

/**
 * The three-way check: what was ordered, what was received, what was invoiced.
 * A report only. Nothing here changes stock, a cost or a status.
 */
export interface OrderMatchView {
  readonly orderId: string;
  readonly orderReference: string;
  readonly lines: readonly OrderMatchLineView[];
  readonly unmatchedLines: readonly UnmatchedInvoiceLineView[];
  /** What was received, at the prices on the order; null when no line has a price. */
  readonly receivedValue: string | null;
  /** What the invoices' lines come to, excluding VAT. */
  readonly invoicedValue: string | null;
  /** Invoice minus received, so a positive figure means being charged more than arrived. */
  readonly difference: string | null;
  readonly invoiceCount: number;
  /** Some of the invoices counted have not been checked by a person yet. */
  readonly includesUnchecked: boolean;
}

export interface InvoiceDetailView extends InvoiceSummaryView {
  readonly note: string | null;
  /** Null on an invoice that was typed in and has no document attached. */
  readonly fileName: string | null;
  readonly mediaType: InvoiceMediaType | null;
  readonly fileUrl: string | null;
  readonly uploadedByName: string;
  readonly readAt: string | null;
  readonly checkedAt: string | null;
  readonly checkedByName: string | null;
  readonly lines: readonly InvoiceLineView[];
  /** The sum of the line totals that were filled in. */
  readonly linesTotal: string | null;
  readonly match: OrderMatchView;
}

export interface InvoiceListResponse {
  readonly invoices: readonly InvoiceSummaryView[];
}

export interface OrderInvoicesResponse {
  readonly invoices: readonly InvoiceSummaryView[];
  readonly match: OrderMatchView;
}

export interface InvoiceResponse {
  readonly invoice: InvoiceDetailView;
}

/** The answer to the one paid button: the invoice as read, and what reading it cost. */
export interface ReadInvoiceResponse extends InvoiceResponse {
  readonly cost: AiCostView;
  /** Anything the reading left blank on purpose, in words the person can act on. */
  readonly notes: readonly string[];
}

export interface InvoiceLineInput {
  readonly description: string;
  readonly supplierReference?: string | null;
  readonly quantity?: string | null;
  readonly unitPrice?: string | null;
  readonly lineTotal?: string | null;
  readonly orderLineId?: string | null;
}

export interface UpdateInvoiceRequest {
  readonly invoiceNumber?: string | null;
  readonly invoiceDate?: string | null;
  readonly dueOn?: string | null;
  readonly netTotal?: string | null;
  readonly vatTotal?: string | null;
  readonly grossTotal?: string | null;
  readonly note?: string | null;
  /** Replaces the lines. */
  readonly lines?: readonly InvoiceLineInput[];
  /** True confirms the figures against the document; false takes the confirmation back. */
  readonly checked?: boolean;
}

export interface UpdateInvoicePaymentRequest {
  readonly paymentStatus: InvoicePaymentStatus;
  readonly paidAmount?: string | null;
  readonly paidOn?: string | null;
}
