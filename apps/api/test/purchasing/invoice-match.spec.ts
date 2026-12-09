import { describe, expect, it } from "vitest";

import {
  matchOrder,
  type MatchInvoiceLine,
  type MatchOrderLine,
} from "../../src/purchasing/invoice-match";

const order = (overrides: Partial<MatchOrderLine> = {}): MatchOrderLine => ({
  id: "line-1",
  itemReference: "ITM-0001",
  itemName: "Valve",
  unit: "ea",
  ordered: "10.000",
  received: "10.000",
  unitPrice: "4.0000",
  ...overrides,
});

const invoiceLine = (overrides: Partial<MatchInvoiceLine> = {}): MatchInvoiceLine => ({
  invoiceId: "inv-1",
  invoiceNumber: "INV-1",
  checked: true,
  description: "Valve",
  quantity: "10.000",
  unitPrice: "4.0000",
  lineTotal: "40.0000",
  orderLineId: "line-1",
  ...overrides,
});

const match = (
  orderLines: readonly MatchOrderLine[],
  invoiceLines: readonly MatchInvoiceLine[],
): ReturnType<typeof matchOrder> =>
  matchOrder({
    orderId: "o",
    orderReference: "PO-1",
    orderLines,
    invoiceLines,
    invoiceCount: invoiceLines.length === 0 ? 0 : 1,
  });

describe("the three-way match", () => {
  it("raises no flags when ordered, received and invoiced agree", () => {
    const result = match([order()], [invoiceLine()]);
    expect(result.lines[0]?.flags).toEqual([]);
    expect(result).toMatchObject({
      receivedValue: "40.0000",
      invoicedValue: "40.0000",
      difference: "0.0000",
      includesUnchecked: false,
    });
  });

  it("flags goods received but not yet invoiced, and says nothing about goods not yet arrived", () => {
    expect(match([order()], []).lines[0]?.flags).toEqual(["NotInvoiced"]);
    expect(match([order({ received: "0.000" })], []).lines[0]?.flags).toEqual([]);
  });

  it("flags being invoiced for more than arrived, and for more than was ordered", () => {
    const flags = match(
      [order({ received: "6.000" })],
      [invoiceLine({ quantity: "12.000", lineTotal: "48.0000" })],
    ).lines[0]?.flags;
    expect(flags).toEqual(["InvoicedMoreThanReceived", "InvoicedMoreThanOrdered"]);
  });

  it("flags a higher or lower price than the order, using the latest invoice", () => {
    const higher = match([order()], [invoiceLine({ unitPrice: "4.5000" })]).lines[0];
    expect(higher?.flags).toEqual(["PriceHigher"]);
    expect(higher?.invoicedUnitPrice).toBe("4.5000");

    const lower = match(
      [order()],
      [
        invoiceLine({ unitPrice: "4.5000" }),
        invoiceLine({ invoiceId: "inv-2", unitPrice: "3.5000" }),
      ],
    ).lines[0];
    expect(lower?.flags).toContain("PriceLower");
    expect(lower?.flags).not.toContain("PriceHigher");
  });

  it("works out a price from a line's total when no unit price was printed", () => {
    const result = match(
      [order()],
      [invoiceLine({ unitPrice: null, quantity: "8.000", lineTotal: "36.0000" })],
    );
    expect(result.lines[0]).toMatchObject({ invoicedUnitPrice: "4.5000" });
    expect(result.lines[0]?.flags).toContain("PriceHigher");
  });

  it("lists invoice lines that match nothing on the order, and counts their value", () => {
    const result = match(
      [order()],
      [
        invoiceLine(),
        invoiceLine({
          orderLineId: null,
          description: "Carriage",
          quantity: null,
          unitPrice: null,
          lineTotal: "5.0000",
        }),
      ],
    );
    expect(result.unmatchedLines).toEqual([
      {
        invoiceId: "inv-1",
        invoiceNumber: "INV-1",
        description: "Carriage",
        quantity: null,
        lineTotal: "5.0000",
      },
    ]);
    expect(result.invoicedValue).toBe("45.0000");
  });

  it("gives no value when nothing is priced, and warns when an invoice has not been checked", () => {
    const result = match(
      [order({ unitPrice: null })],
      [invoiceLine({ checked: false, quantity: null, unitPrice: null, lineTotal: null })],
    );
    expect(result).toMatchObject({
      receivedValue: null,
      invoicedValue: null,
      difference: null,
      includesUnchecked: true,
    });
  });
});
