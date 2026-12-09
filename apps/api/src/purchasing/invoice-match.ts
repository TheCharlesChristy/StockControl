import type {
  InvoiceMatchFlag,
  OrderMatchLineView,
  OrderMatchView,
  UnmatchedInvoiceLineView,
} from "@stockcontrol/contracts";

import { costOf, formatMoney, parseMoney } from "../stock/money";
import {
  ZERO,
  add,
  formatQuantity,
  greaterThan,
  isPositive,
  quantityFromDatabase,
  type Quantity,
} from "../stock/quantity";

/*
 * The three-way check, worked out whenever it is looked at and stored nowhere.
 * Ordered and received come from the order; invoiced comes from the lines a
 * person (or "Read this invoice") put on the invoices. It is a report: it
 * never books stock, never changes a cost and never changes a status, because
 * an invoice that disagrees with a delivery is a question for a person to ask
 * the supplier.
 */

export interface MatchOrderLine {
  readonly id: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  readonly ordered: string;
  readonly received: string;
  readonly unitPrice: string | null;
}

/** A line of an invoice that is not void. Invoices are passed oldest first. */
export interface MatchInvoiceLine {
  readonly invoiceId: string;
  readonly invoiceNumber: string | null;
  readonly checked: boolean;
  readonly description: string;
  readonly quantity: string | null;
  readonly unitPrice: string | null;
  readonly lineTotal: string | null;
  readonly orderLineId: string | null;
}

/** The price a line charged, from its own unit price or else its total over its quantity. */
const chargedUnitPrice = (line: MatchInvoiceLine): bigint | null => {
  if (line.unitPrice !== null) return parseMoney(line.unitPrice);
  if (line.lineTotal === null || line.quantity === null) return null;
  const total = parseMoney(line.lineTotal);
  const quantity = quantityFromDatabase(line.quantity);
  if (total === null || !isPositive(quantity)) return null;
  const thousandths = BigInt(quantity);
  /* total is in ten-thousandths of a pound and quantity in thousandths, so ×1000 keeps the scale. */
  return (total * 1_000n + thousandths / 2n) / thousandths;
};

const valueOf = (line: MatchInvoiceLine): bigint | null => {
  if (line.lineTotal !== null) return parseMoney(line.lineTotal);
  if (line.unitPrice === null || line.quantity === null) return null;
  return costOf(quantityFromDatabase(line.quantity), line.unitPrice);
};

export const matchOrder = (input: {
  readonly orderId: string;
  readonly orderReference: string;
  readonly orderLines: readonly MatchOrderLine[];
  readonly invoiceLines: readonly MatchInvoiceLine[];
  readonly invoiceCount: number;
}): OrderMatchView => {
  const lines: OrderMatchLineView[] = input.orderLines.map((order) => {
    const against = input.invoiceLines.filter((line) => line.orderLineId === order.id);
    const ordered = quantityFromDatabase(order.ordered);
    const received = quantityFromDatabase(order.received);
    const invoiced = against.reduce<Quantity>(
      (total, line) =>
        line.quantity === null ? total : add(total, quantityFromDatabase(line.quantity)),
      ZERO,
    );
    const latest = [...against].reverse().find((line) => chargedUnitPrice(line) !== null);
    const invoicedPrice = latest === undefined ? null : chargedUnitPrice(latest);
    const orderPrice = order.unitPrice === null ? null : parseMoney(order.unitPrice);

    const flags: InvoiceMatchFlag[] = [];
    if (isPositive(received) && !isPositive(invoiced)) flags.push("NotInvoiced");
    if (isPositive(invoiced) && greaterThan(invoiced, received))
      flags.push("InvoicedMoreThanReceived");
    if (greaterThan(invoiced, ordered)) flags.push("InvoicedMoreThanOrdered");
    if (orderPrice !== null && invoicedPrice !== null) {
      if (invoicedPrice > orderPrice) flags.push("PriceHigher");
      if (invoicedPrice < orderPrice) flags.push("PriceLower");
    }

    return {
      orderLineId: order.id,
      itemReference: order.itemReference,
      itemName: order.itemName,
      unit: order.unit,
      ordered: order.ordered,
      received: order.received,
      invoiced: formatQuantity(invoiced),
      orderUnitPrice: order.unitPrice,
      invoicedUnitPrice: invoicedPrice === null ? null : formatMoney(invoicedPrice),
      flags,
    };
  });

  const unmatchedLines: UnmatchedInvoiceLineView[] = input.invoiceLines
    .filter((line) => line.orderLineId === null)
    .map((line) => ({
      invoiceId: line.invoiceId,
      invoiceNumber: line.invoiceNumber,
      description: line.description,
      quantity: line.quantity,
      lineTotal: line.lineTotal,
    }));

  let received: bigint | null = null;
  for (const order of input.orderLines) {
    if (order.unitPrice === null) continue;
    received = (received ?? 0n) + costOf(quantityFromDatabase(order.received), order.unitPrice);
  }

  let invoiced: bigint | null = null;
  for (const line of input.invoiceLines) {
    const value = valueOf(line);
    if (value !== null) invoiced = (invoiced ?? 0n) + value;
  }

  return {
    orderId: input.orderId,
    orderReference: input.orderReference,
    lines,
    unmatchedLines,
    receivedValue: received === null ? null : formatMoney(received),
    invoicedValue: invoiced === null ? null : formatMoney(invoiced),
    difference: received === null || invoiced === null ? null : formatMoney(invoiced - received),
    invoiceCount: input.invoiceCount,
    includesUnchecked: input.invoiceLines.some((line) => !line.checked),
  };
};
