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

/** Units held to three places in the API; shown without trailing zeros. */
const trimmed = (value: string): string => {
  if (!value.includes(".")) return value.length === 0 ? "0" : value;

  /* A scan from the end, not a regular expression: this takes strings from the API, and a pattern ending in 0+ backtracks badly on a long run of zeros. */
  let end = value.length;

  while (end > 0 && value[end - 1] === "0") end -= 1;
  if (end > 0 && value[end - 1] === ".") end -= 1;

  return end === 0 ? "0" : value.slice(0, end);
};

/**
 * What a pack is called: "Bag of 10", "Single", "Pack of 12", "Length of 3 m".
 * A unit such as "ea" adds nothing, so only a real one (metres, litres) is shown.
 */
export function packLabel(
  pack: { readonly name: string | null; readonly packSize: string },
  unit: string,
): string {
  const size = trimmed(pack.packSize);
  const plain = ["", "ea", "each", "pcs", "pc"].includes(unit.trim().toLowerCase());
  const holds = plain ? size : `${size} ${unit.trim()}`;

  if (pack.name === null) return size === "1" ? "Single" : `Pack of ${holds}`;

  return size === "1" && plain ? pack.name : `${pack.name} of ${holds}`;
}

/** One pack a supplier sells a part in. The price is for the whole pack, before VAT. */
export interface SupplierPackView {
  readonly id: string;
  /** "Bag", "Box"; null when it was left blank. */
  readonly name: string | null;
  /** The name with the size, ready to show: "Bag of 10". */
  readonly label: string;
  /** How many units of the part come in it. */
  readonly packSize: string;
  readonly packPrice: string | null;
  /** The pack price over the pack size, so packs can be compared. */
  readonly eachPrice: string | null;
  readonly supplierReference: string | null;
}

/** A part a supplier sells, with every pack it comes in. A part with no packs is not offered. */
export interface SupplierItemView {
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  /** Smallest pack first. */
  readonly packs: readonly SupplierPackView[];
  /** The lowest price each of any priced pack. */
  readonly bestEachPrice: string | null;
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

/** Adds a pack, or changes one when it is sent to an existing pack's address. */
export interface SupplierPackRequest {
  readonly name?: string | null;
  readonly packSize?: string;
  readonly packPrice?: string | null;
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
  /** Always in the part's own unit, so stock and receiving read the same whatever the pack. */
  readonly quantityOrdered: string;
  readonly quantityReceived: string;
  readonly quantityOutstanding: string;
  /** A price per unit. For a pack line it is the pack price over the pack size. */
  readonly unitPrice: string | null;
  readonly lineCost: string | null;
  /** The supplier's pack this line is for, even on a line made before packs existed; null once that pack is removed. */
  readonly packId: string | null;
  /**
   * The pack this line was ordered in, as it was when the order was made. All
   * null on a line made before packs existed, which is in units only.
   */
  readonly pack: OrderLinePackView | null;
}

export interface OrderLinePackView {
  readonly label: string;
  readonly packSize: string;
  readonly packPrice: string | null;
  readonly supplierReference: string | null;
  readonly packsOrdered: string;
  readonly packsReceived: string;
  readonly packsOutstanding: string;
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

/** Every pack the active suppliers sell for a part, so a line can be built by hand. */
export interface PackChoiceView extends SupplierPackView {
  readonly supplierId: string;
  readonly supplierName: string;
}

export interface OrderOptionLineView {
  readonly packId: string;
  readonly packs: string;
}

export const orderOptionKinds = ["cheapest", "onePackType", "bestEach", "otherSupplier"] as const;

/** Why an option is offered, so the page can say it in words. */
export type OrderOptionKind = (typeof orderOptionKinds)[number];

/** One way to buy what is short: from one supplier, in one or more packs. */
export interface OrderOptionView {
  readonly kind: OrderOptionKind;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly lines: readonly OrderOptionLineView[];
  /** What it brings in, in the part's own unit. */
  readonly units: string;
  /** Before VAT; null when a pack in it has no price. */
  readonly cost: string | null;
}

/** "2 × Bag of 10 + 4 × Single": what an option buys, in words. */
export function describeOrderOption(
  option: Pick<OrderOptionView, "lines">,
  packs: readonly Pick<PackChoiceView, "id" | "label">[],
): string {
  return option.lines
    .map(
      (line) =>
        `${trimmed(line.packs)} × ${packs.find((pack) => pack.id === line.packId)?.label ?? "pack"}`,
    )
    .join(" + ");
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
  /** The gap to the level, less what is on order. */
  readonly short: string;
  /** The recommendation first, then the other ways. Empty when nobody sells it yet. */
  readonly options: readonly OrderOptionView[];
  /** Every pack of this part from every active supplier. */
  readonly packs: readonly PackChoiceView[];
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

/** A line is ordered in whole packs of a pack the supplier sells; a part can have several lines. */
export interface OrderLineInput {
  readonly packId: string;
  readonly packs: string;
  /** The price for one pack, when it is not the supplier's list price. */
  readonly packPrice?: string | null;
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
    readonly lineId: string;
    /** In packs on a pack line, in units on an older line. */
    readonly quantity: string;
    /** What was actually paid, when it differs from the order: per pack on a pack line, per unit otherwise. */
    readonly price?: string | null;
  }[];
}

export const MAX_ORDER_LINES = 200;
