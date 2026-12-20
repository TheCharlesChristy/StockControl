import type { PurchaseOrderDetailView, PurchaseOrderStatus } from "@stockcontrol/contracts";

import { formatQuantity } from "../../components/DataStates";
import { toCsv } from "../../csv";

export const orderStatusLabels: Readonly<Record<PurchaseOrderStatus, string>> = {
  Draft: "Not sent yet",
  Sent: "Ordered",
  PartReceived: "Some still to come",
  Received: "All delivered",
  Cancelled: "Cancelled",
};

export const orderStatusColours: Readonly<
  Record<PurchaseOrderStatus, "default" | "info" | "warning" | "success">
> = {
  Draft: "default",
  Sent: "info",
  PartReceived: "warning",
  Received: "success",
  Cancelled: "default",
};

/** Waiting on a supplier, so counted as on its way. */
export const openOrderStatuses: readonly PurchaseOrderStatus[] = ["Draft", "Sent", "PartReceived"];

/**
 * The order as a spreadsheet the office can attach to an email. The app never
 * sends it: that keeps an email processor off the legal pages.
 */
export function orderCsv(order: PurchaseOrderDetailView): string {
  return toCsv(
    [
      "Order",
      "Supplier",
      "Item",
      "Name",
      "Pack",
      "Their code",
      "Packs",
      "Quantity",
      "Unit",
      "Pack price (GBP)",
      "Unit price (GBP)",
      "Line cost (GBP)",
    ],
    order.lines.map((line) => [
      order.reference,
      order.supplierName,
      line.itemReference,
      line.itemName,
      line.pack?.label ?? "",
      line.pack?.supplierReference ?? "",
      line.pack === null ? "" : formatQuantity(line.pack.packsOrdered),
      formatQuantity(line.quantityOrdered),
      line.unit,
      line.pack?.packPrice ?? "",
      line.unitPrice ?? "",
      line.lineCost ?? "",
    ]),
  );
}
