/**
 * Who stock is bought from and what has been ordered. The app never sends an
 * order: it produces a CSV or a printable page and the office sends it from its
 * own email. That keeps an email processor off the legal pages.
 */

export interface SupplierView {
  readonly id: string;
  readonly name: string;
  /** A business contact, not a member of staff. */
  readonly contactName: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly notes: string | null;
  readonly isActive: boolean;
  /** How many parts this supplier is known to sell. */
  readonly itemCount: number;
  /** Orders not yet fully received or cancelled. */
  readonly openOrderCount: number;
}

/** What a supplier sells: the pack it comes in and a typical price. */
export interface SupplierItemView {
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  /** An order is rounded up to whole packs of this size. */
  readonly packSize: string;
  readonly unitPrice: string | null;
  readonly supplierReference: string | null;
}

export interface SupplierDetailView extends SupplierView {
  readonly items: readonly SupplierItemView[];
}

export interface SupplierListResponse {
  readonly suppliers: readonly SupplierView[];
}

export interface SupplierResponse {
  readonly supplier: SupplierDetailView;
}

export interface CreateSupplierRequest {
  readonly name: string;
  readonly contactName?: string | null;
  readonly email?: string | null;
  readonly phone?: string | null;
  readonly notes?: string | null;
}

export interface UpdateSupplierRequest extends Partial<CreateSupplierRequest> {
  readonly isActive?: boolean;
}

export interface SetSupplierItemRequest {
  readonly packSize?: string;
  readonly unitPrice?: string | null;
  readonly supplierReference?: string | null;
}

export const purchaseOrderStatuses = [
  "Draft",
  "Sent",
  "PartReceived",
  "Received",
  "Cancelled",
] as const;

export type PurchaseOrderStatus = (typeof purchaseOrderStatuses)[number];

export interface PurchaseOrderSummaryView {
  readonly id: string;
  readonly reference: string;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly status: PurchaseOrderStatus;
  /** A date, such as 2026-12-10, not a moment. */
  readonly expectedOn: string | null;
  readonly createdAt: string;
  readonly sentAt: string | null;
  readonly createdByName: string;
  readonly lineCount: number;
  /** What the priced lines come to; null if no line has a price. */
  readonly totalCost: string | null;
  /** Lines with no price, which the total leaves out. */
  readonly unpricedLines: number;
}

export interface PurchaseOrderLineView {
  readonly id: string;
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  readonly quantityOrdered: string;
  readonly quantityReceived: string;
  readonly quantityOutstanding: string;
  readonly unitPrice: string | null;
  readonly lineCost: string | null;
}

export interface PurchaseOrderDetailView extends PurchaseOrderSummaryView {
  readonly note: string | null;
  readonly supplierEmail: string | null;
  readonly supplierPhone: string | null;
  readonly lines: readonly PurchaseOrderLineView[];
}

export interface PurchaseOrderListResponse {
  readonly orders: readonly PurchaseOrderSummaryView[];
}

export interface PurchaseOrderResponse {
  readonly order: PurchaseOrderDetailView;
}

export interface OrderSuggestionLineView {
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  /** Free to take from stores now. */
  readonly available: string;
  /** The low-stock minimum the shop wants to keep. */
  readonly level: string;
  /** Already on an open order, so not ordered twice. */
  readonly onOrder: string;
  readonly packSize: string;
  /** The gap to the level, less what is on order, rounded up to whole packs. */
  readonly quantity: string;
  readonly unitPrice: string | null;
}

/** One supplier's share of the low-stock list; a null supplier means nobody sells it yet. */
export interface OrderSuggestionGroupView {
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  readonly lines: readonly OrderSuggestionLineView[];
}

export interface OrderSuggestionsResponse {
  readonly groups: readonly OrderSuggestionGroupView[];
}

export interface OrderLineInput {
  readonly itemId: string;
  readonly quantity: string;
  readonly unitPrice?: string | null;
}

export interface CreatePurchaseOrderRequest {
  readonly supplierId: string;
  readonly expectedOn?: string | null;
  readonly note?: string | null;
  readonly lines: readonly OrderLineInput[];
}

export interface UpdatePurchaseOrderRequest {
  readonly expectedOn?: string | null;
  readonly note?: string | null;
  /** Replaces the lines. Only a draft can be changed. */
  readonly lines?: readonly OrderLineInput[];
}

export interface ReceiveAgainstOrderRequest {
  /** The store the delivery goes into. */
  readonly locationId: string;
  readonly lines: readonly {
    readonly itemId: string;
    readonly quantity: string;
    /** What was actually paid per unit, when it differs from the order. */
    readonly unitPrice?: string | null;
  }[];
}

export const MAX_ORDER_LINES = 200;
