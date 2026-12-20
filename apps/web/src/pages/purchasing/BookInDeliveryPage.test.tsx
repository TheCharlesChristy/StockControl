import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PurchaseOrderDetailView, PurchaseOrderSummaryView } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../../app/App";
import { createStubAuthClient } from "../../test/auth";
import { createFakeApiClient, testItem, type RecordedRequest } from "../../test/fake-api";
import { BookInDeliveryPage } from "./BookInDeliveryPage";

const summary = (patch: Partial<PurchaseOrderSummaryView>): PurchaseOrderSummaryView => ({
  id: "order-1",
  reference: "PO-0003",
  supplierId: "supplier-1",
  supplierName: "Local Pipe & Fittings Ltd",
  status: "Sent",
  expectedOn: "2026-12-22",
  createdAt: "2026-12-12T09:00:00.000Z",
  sentAt: "2026-12-12T10:00:00.000Z",
  createdByName: "Olivia Desk",
  lineCount: 2,
  totalCost: "100.0000",
  unpricedLines: 0,
  ...patch,
});

const detail = (patch: Partial<PurchaseOrderDetailView> = {}): PurchaseOrderDetailView => ({
  ...summary({}),
  note: null,
  supplierEmail: null,
  supplierPhone: null,
  lines: [
    {
      id: "line-1",
      itemId: "item-1",
      itemReference: "ITM-0001",
      itemName: "Nyloc nut",
      unit: "ea",
      quantityOrdered: "30.000",
      quantityReceived: "0.000",
      quantityOutstanding: "30.000",
      unitPrice: "3.2000",
      lineCost: "96.0000",
      packId: null,
      pack: null,
    },
  ],
  ...patch,
});

const store = {
  id: "store-1",
  code: "MAIN",
  name: "Main store",
  kind: "Store",
  jobId: null,
  isActive: true,
  path: "MAIN",
};

function Where(): React.ReactElement {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

function renderPage(
  overrides: Readonly<Record<string, unknown>>,
  features = { stockCapture: false },
  recorded: RecordedRequest[] = [],
  route = "/book-in",
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role: "Office", features })}
      apiClient={createFakeApiClient(overrides, (request) => recorded.push(request))}
    >
      <MemoryRouter initialEntries={[route]}>
        <Where />
        <Routes>
          <Route path="/book-in" element={<BookInDeliveryPage />} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

const orders = [
  summary({}),
  summary({ id: "order-2", reference: "PO-0004", status: "PartReceived" }),
  summary({ id: "order-3", reference: "PO-0005", status: "Draft", sentAt: null }),
  summary({ id: "order-4", reference: "PO-0006", status: "Received" }),
  summary({ id: "order-5", reference: "PO-0007", status: "Cancelled" }),
];

describe("booking in a delivery", () => {
  // The demo's confusion: nobody could tell which of several buttons said "this has arrived".
  it("offers the orders that are waiting, and keeps unsent drafts apart from them", async () => {
    renderPage({ "/purchase-orders": { orders } });

    const waiting = await screen.findByRole("region", { name: "Orders waiting for delivery" });
    expect(within(waiting).getByRole("button", { name: /PO-0003/u })).toBeVisible();
    expect(within(waiting).getByText("Some still to come")).toBeVisible();
    expect(within(waiting).queryByRole("button", { name: /PO-0005/u })).not.toBeInTheDocument();
    expect(within(waiting).queryByRole("button", { name: /PO-0006/u })).not.toBeInTheDocument();
    expect(within(waiting).queryByRole("button", { name: /PO-0007/u })).not.toBeInTheDocument();

    const unsent = screen.getByRole("region", { name: "Orders not sent yet" });
    expect(within(unsent).getByRole("button", { name: /PO-0005/u })).toBeVisible();
  });

  it("says plainly when no order is waiting", async () => {
    renderPage({ "/purchase-orders": { orders: [summary({ status: "Received" })] } });

    expect(await screen.findByText(/No order is waiting for a delivery/u)).toBeVisible();
  });

  it("books in the chosen order and then points at the invoice", async () => {
    const recorded: RecordedRequest[] = [];
    renderPage(
      {
        "/purchase-orders": { orders },
        "/purchase-orders/order-1": { order: detail() },
        "/purchase-orders/order-1/receive": { order: detail({ status: "Received" }) },
        "/locations": { locations: [store] },
      },
      { stockCapture: false },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: /PO-0003/u }));
    const dialog = await screen.findByRole("dialog", { name: "Book in a delivery for PO-0003" });
    await within(dialog).findByRole("combobox", { name: "Put it into" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add to stock" }));

    expect(await screen.findByRole("heading", { name: "Booked in" })).toBeVisible();
    expect(screen.getByText(/Everything on PO-0003 .* has arrived/u)).toBeVisible();
    expect(screen.getByRole("link", { name: "Open the order" })).toHaveAttribute(
      "href",
      "/purchasing/orders/order-1",
    );
    expect(recorded.some((request) => request.path.endsWith("/order-1/receive"))).toBe(true);
  });

  // The Buying overview's card says which order arrived, so asking again would be a wasted tap.
  it("opens the box for the order the Buying overview linked to", async () => {
    renderPage(
      {
        "/purchase-orders": { orders },
        "/purchase-orders/order-2": { order: detail({ id: "order-2", reference: "PO-0004" }) },
        "/locations": { locations: [store] },
      },
      { stockCapture: false },
      [],
      "/book-in?order=order-2",
    );

    expect(
      await screen.findByRole("dialog", { name: "Book in a delivery for PO-0004" }),
    ).toBeVisible();
  });

  it("does not open the box for an order that has already been delivered", async () => {
    renderPage(
      {
        "/purchase-orders": { orders },
        "/purchase-orders/order-4": {
          order: detail({ id: "order-4", reference: "PO-0006", status: "Received" }),
        },
      },
      { stockCapture: false },
      [],
      "/book-in?order=order-4",
    );

    await screen.findByRole("region", { name: "Orders waiting for delivery" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // A copy without photo capture must still have a way through for a delivery that is on no order.
  it("finds a part by hand for a delivery on no order where photo capture is off", async () => {
    renderPage({
      "/purchase-orders": { orders: [] },
      "/items": { rows: [testItem], total: 1, limit: 8, offset: 0 },
    });

    await userEvent.type(await screen.findByRole("combobox", { name: "Find the part" }), "bolt");
    await userEvent.click(await screen.findByRole("option", { name: /ITM-0001/u }));

    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent("/inventory/item-1?receive=1"),
    );
  });

  it("opens the photo flow for a delivery on no order where capture is on", async () => {
    renderPage({ "/purchase-orders": { orders: [] } }, { stockCapture: true });

    expect(await screen.findByRole("link", { name: "Photograph or add by hand" })).toHaveAttribute(
      "href",
      "/stock-capture",
    );
    expect(screen.queryByRole("combobox", { name: "Find the part" })).not.toBeInTheDocument();
  });
});
