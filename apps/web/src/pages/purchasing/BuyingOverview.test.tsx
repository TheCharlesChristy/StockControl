import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  InvoiceSummaryView,
  PurchaseOrderDetailView,
  PurchaseOrderSummaryView,
} from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../../app/App";
import { createStubAuthClient } from "../../test/auth";
import { createFakeApiClient } from "../../test/fake-api";
import { PurchasingPage } from "./PurchasingPage";

const order = (patch: Partial<PurchaseOrderSummaryView>): PurchaseOrderSummaryView => ({
  id: "order-1",
  reference: "PO-0001",
  supplierId: "supplier-1",
  supplierName: "Local Pipe",
  status: "Sent",
  expectedOn: null,
  createdAt: "2026-12-12T09:00:00.000Z",
  sentAt: "2026-12-12T10:00:00.000Z",
  createdByName: "Olivia Desk",
  lineCount: 2,
  totalCost: "100.0000",
  unpricedLines: 0,
  ...patch,
});

const invoice = (patch: Partial<InvoiceSummaryView>): InvoiceSummaryView => ({
  id: "inv-1",
  purchaseOrderId: "order-9",
  orderReference: "PO-0009",
  supplierId: "supplier-1",
  supplierName: "Local Pipe",
  invoiceNumber: "INV-1",
  invoiceDate: "2026-12-01",
  dueOn: "2026-12-30",
  netTotal: "80.0000",
  vatTotal: "16.0000",
  grossTotal: "96.0000",
  paymentStatus: "Unpaid",
  paidAmount: null,
  paidOn: null,
  overdue: false,
  hasBeenRead: false,
  checked: false,
  uploadedAt: "2026-12-09T09:00:00.000Z",
  ...patch,
});

function renderOverview(
  orders: readonly PurchaseOrderSummaryView[],
  invoices: readonly InvoiceSummaryView[],
  more: Readonly<Record<string, unknown>> = {},
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role: "Office" })}
      apiClient={createFakeApiClient({
        "/purchase-orders": { orders },
        "/invoices": { invoices },
        ...more,
      })}
    >
      <MemoryRouter initialEntries={["/purchasing"]}>
        <Routes>
          <Route path="/purchasing" element={<PurchasingPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

const column = (name: string): HTMLElement => screen.getByRole("region", { name });

describe("the Buying overview", () => {
  // The demo showed nobody could see where an order had got to without opening each one.
  it("puts each order in the one place it is waiting, with its next button", async () => {
    renderOverview(
      [
        order({ id: "o1", reference: "PO-0001", status: "Draft", sentAt: null }),
        order({ id: "o2", reference: "PO-0002", status: "Sent" }),
        order({ id: "o3", reference: "PO-0003", status: "PartReceived" }),
        order({ id: "o4", reference: "PO-0004", status: "Received" }),
        order({ id: "o5", reference: "PO-0005", status: "Received" }),
        order({ id: "o6", reference: "PO-0006", status: "Cancelled" }),
      ],
      [
        invoice({
          id: "i5",
          purchaseOrderId: "o5",
          orderReference: "PO-0005",
          invoiceNumber: "A5",
        }),
      ],
    );

    const toSend = await screen.findByRole("region", { name: "To send" });
    expect(within(toSend).getByRole("link", { name: "Local Pipe" })).toBeVisible();
    expect(within(toSend).getByRole("link", { name: "Send or print, PO-0001" })).toHaveAttribute(
      "href",
      "/purchasing/orders/o1",
    );

    const waiting = column("On its way");
    expect(
      within(waiting).getByRole("button", { name: "Confirm delivery, PO-0002" }),
    ).toBeVisible();
    expect(
      within(waiting).getByRole("button", { name: "Confirm the rest, PO-0003" }),
    ).toBeVisible();
    expect(within(waiting).getByText("Some has arrived")).toBeVisible();

    // PO-0004 is delivered with no invoice; PO-0005 has one, so it is waiting on the invoice instead.
    const needsInvoice = column("Needs an invoice");
    expect(
      within(needsInvoice).getByRole("link", { name: "Add the invoice, PO-0004" }),
    ).toBeVisible();
    expect(within(needsInvoice).queryByText(/PO-0005/u)).not.toBeInTheDocument();
    expect(screen.queryByText(/PO-0006/u)).not.toBeInTheDocument();
  });

  it("lists unpaid invoices with the overdue first, and offers Check before Mark as paid", async () => {
    renderOverview(
      [],
      [
        invoice({ id: "i1", invoiceNumber: "LATER", dueOn: "2026-12-30", checked: true }),
        invoice({ id: "i2", invoiceNumber: "LATE", dueOn: "2026-12-01", overdue: true }),
        invoice({ id: "i3", invoiceNumber: "PAID", paymentStatus: "Paid", checked: true }),
        invoice({ id: "i4", invoiceNumber: "GONE", paymentStatus: "Void" }),
      ],
    );

    const pay = await screen.findByRole("region", { name: "To pay" });
    const buttons = within(pay)
      .getAllByRole("link", { name: /^(Check it|Mark as paid)/u })
      .map((link) => link.getAttribute("aria-label"));
    expect(buttons).toEqual([
      "Check it, LATE from Local Pipe",
      "Mark as paid, LATER from Local Pipe",
    ]);
    expect(within(pay).getByText(/overdue$/u)).toBeVisible();
    expect(within(pay).queryByText(/PAID/u)).not.toBeInTheDocument();
    expect(within(pay).queryByText(/GONE/u)).not.toBeInTheDocument();
  });

  it("says plainly when there is nothing to do", async () => {
    renderOverview([], []);

    expect(await screen.findByText("No order is on its way.")).toBeVisible();
    expect(screen.getByText("No invoice is waiting.")).toBeVisible();
  });

  // Issue 377: confirming a delivery should not take anybody to a new page.
  it("confirms a delivery in a box over the board", async () => {
    const detail: PurchaseOrderDetailView = {
      ...order({ id: "o2", reference: "PO-0002" }),
      note: null,
      supplierEmail: null,
      supplierPhone: null,
      lines: [],
    };
    renderOverview([order({ id: "o2", reference: "PO-0002", status: "Sent" })], [], {
      "/purchase-orders/o2": { order: detail },
      "/locations": { locations: [] },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Confirm delivery, PO-0002" }));

    expect(
      await screen.findByRole("dialog", { name: "Confirm delivery for PO-0002" }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("region", { name: "On its way" })).toBeVisible();
  });

  // Issue 372: there was no way to start an order by hand.
  it("offers a New order button beside the board", async () => {
    renderOverview([], []);

    expect(await screen.findByRole("button", { name: "New order" })).toBeVisible();
    expect(screen.queryByRole("link", { name: /book in a delivery/iu })).not.toBeInTheDocument();
  });

  it("starts an order by asking who it is for, then what to buy", async () => {
    const supplier = {
      id: "supplier-1",
      name: "Local Pipe",
      contactName: null,
      email: null,
      phone: null,
      notes: null,
      isActive: true,
      itemCount: 0,
      openOrderCount: 0,
    };
    renderOverview([], [], {
      "/suppliers": { suppliers: [supplier] },
      "/suppliers/supplier-1": { supplier: { ...supplier, items: [] } },
    });

    await userEvent.click(await screen.findByRole("button", { name: "New order" }));
    const dialog = await screen.findByRole("dialog", { name: "New order" });
    expect(within(dialog).getByRole("button", { name: "Next" })).toBeDisabled();

    await userEvent.click(within(dialog).getByRole("combobox", { name: "Who is it for?" }));
    await userEvent.click(await screen.findByRole("option", { name: "Local Pipe" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Next" }));

    expect(await screen.findByRole("dialog", { name: "New order from Local Pipe" })).toBeVisible();
  });
});
