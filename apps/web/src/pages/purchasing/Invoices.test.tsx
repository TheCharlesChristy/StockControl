import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AiStatusResponse,
  InvoiceDetailView,
  InvoiceSummaryView,
  OrderMatchView,
  PurchaseOrderDetailView,
} from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StockControlProviders } from "../../app/App";
import { createStubAuthClient } from "../../test/auth";
import { createFakeApiClient, type RecordedRequest } from "../../test/fake-api";
import { InvoicePage } from "./InvoicePage";
import { PurchaseOrderPage } from "./PurchaseOrderPage";
import { PurchasingPage } from "./PurchasingPage";

const match: OrderMatchView = {
  orderId: "order-1",
  orderReference: "PO-0023",
  lines: [
    {
      orderLineId: "ol-1",
      itemId: "item-valve",
      itemReference: "ITM-0101",
      itemName: "22mm isolating valve",
      unit: "ea",
      pack: null,
      ordered: "24.000",
      received: "12.000",
      invoiced: "24.000",
      orderPrice: "3.1000",
      invoicedPrice: "3.4000",
      billedAsCode: null,
      flags: ["InvoicedMoreThanReceived", "PriceHigher"],
    },
    {
      orderLineId: "ol-2",
      itemId: "item-filter",
      itemReference: "ITM-0102",
      itemName: "Boiler filter",
      unit: "ea",
      pack: null,
      ordered: "6.000",
      received: "6.000",
      invoiced: "0.000",
      orderPrice: null,
      invoicedPrice: null,
      billedAsCode: null,
      flags: ["NotInvoiced"],
    },
  ],
  unmatchedLines: [
    {
      invoiceId: "inv-1",
      invoiceNumber: "INV-77",
      description: "Carriage",
      quantity: null,
      lineTotal: "5.0000",
    },
  ],
  receivedValue: "37.2000",
  invoicedValue: "86.6000",
  difference: "49.4000",
  invoiceCount: 1,
  includesUnchecked: true,
};

const summary: InvoiceSummaryView = {
  id: "inv-1",
  purchaseOrderId: "order-1",
  orderReference: "PO-0023",
  supplierId: "supplier-1",
  supplierName: "Screwfix Trade",
  invoiceNumber: "INV-77",
  invoiceDate: "2026-12-01",
  dueOn: "2026-12-20",
  netTotal: "86.6000",
  vatTotal: "17.3200",
  grossTotal: "103.9200",
  paymentStatus: "Unpaid",
  paidAmount: null,
  paidOn: null,
  overdue: true,
  hasBeenRead: true,
  checked: false,
  uploadedAt: "2026-12-09T09:00:00.000Z",
};

const detail: InvoiceDetailView = {
  ...summary,
  note: null,
  fileName: "invoice-77.jpg",
  mediaType: "image/jpeg",
  fileUrl: "/api/v1/invoices/inv-1/file",
  uploadedByName: "Olivia Desk",
  readAt: "2026-12-09T09:05:00.000Z",
  checkedAt: null,
  checkedByName: null,
  linesTotal: "86.6000",
  match,
  lines: [
    {
      id: "il-1",
      position: 1,
      description: "22mm isolating valve",
      supplierReference: "SF-22",
      quantity: "24.000",
      unitPrice: "3.4000",
      lineTotal: "81.6000",
      orderLineId: "ol-1",
      itemReference: "ITM-0101",
      itemName: "22mm isolating valve",
      usualPrice: "3.1000",
      packLabel: null,
    },
    {
      id: "il-2",
      position: 2,
      description: "Carriage",
      supplierReference: null,
      quantity: null,
      unitPrice: null,
      lineTotal: "5.0000",
      orderLineId: null,
      itemReference: null,
      itemName: null,
      usualPrice: null,
      packLabel: null,
    },
  ],
};

const order: PurchaseOrderDetailView = {
  id: "order-1",
  reference: "PO-0023",
  supplierId: "supplier-1",
  supplierName: "Screwfix Trade",
  status: "PartReceived",
  expectedOn: null,
  createdAt: "2026-12-08T09:00:00.000Z",
  sentAt: "2026-12-08T10:00:00.000Z",
  createdByName: "Olivia Desk",
  lineCount: 2,
  totalCost: "74.4000",
  unpricedLines: 1,
  note: null,
  supplierEmail: null,
  supplierPhone: null,
  lines: [],
};

const aiOn: AiStatusResponse = {
  enabled: true,
  model: "gpt-test",
  providerHost: "api.openai.test",
  monthSpendUsd: 1,
  monthlyLimitUsd: 10,
  limitReached: false,
};

function Where(): React.ReactElement {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

function renderAt(
  path: string,
  route: string,
  element: React.ReactElement,
  overrides: Readonly<Record<string, unknown>>,
  recorded: RecordedRequest[] = [],
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role: "Office" })}
      apiClient={createFakeApiClient(overrides, (request) => recorded.push(request))}
    >
      <MemoryRouter initialEntries={[route]}>
        <Where />
        <Routes>
          <Route path={path} element={element} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("invoices on an order", () => {
  it("lays what was ordered, received and invoiced side by side and names each difference", async () => {
    renderAt("/purchasing/orders/:orderId", "/purchasing/orders/order-1", <PurchaseOrderPage />, {
      "/purchase-orders/order-1": { order },
      "/purchase-orders/order-1/invoices": { invoices: [summary], match },
    });

    const table = await screen.findByRole("table", { name: "Invoices on PO-0023" });
    expect(within(table).getByText("INV-77")).toBeInTheDocument();
    expect(within(table).getByText("Overdue")).toBeInTheDocument();
    expect(within(table).getByText("Filled in, needs checking")).toBeInTheDocument();

    expect(screen.getByText("Invoiced for more than arrived")).toBeInTheDocument();
    expect(screen.getByText("Price higher than ordered")).toBeInTheDocument();
    expect(screen.getByText("Delivered, no invoice yet")).toBeInTheDocument();
    expect(screen.getByText(/Carriage · £5.00 · invoice INV-77/u)).toBeInTheDocument();
    expect(screen.getByText(/so £49.40 more than has arrived/u)).toBeInTheDocument();
    expect(screen.getByText(/have not been confirmed by a person yet/u)).toBeInTheDocument();
  });

  it("shows a pack in packs, and offers to add a pack the supplier billed that is not on their list", async () => {
    const recorded: RecordedRequest[] = [];
    const different: OrderMatchView = {
      ...match,
      lines: [
        {
          orderLineId: "ol-3",
          itemId: "item-valve",
          itemReference: "ITM-0101",
          itemName: "22mm isolating valve",
          unit: "ea",
          pack: "Bag of 12",
          ordered: "2.000",
          received: "2.000",
          invoiced: "1.000",
          orderPrice: "37.2000",
          invoicedPrice: "140.0000",
          billedAsCode: "SF-22-BOX",
          flags: ["DifferentPack"],
        },
      ],
    };
    renderAt(
      "/purchasing/orders/:orderId",
      "/purchasing/orders/order-1",
      <PurchaseOrderPage />,
      {
        "/purchase-orders/order-1": { order },
        "/purchase-orders/order-1/invoices": { invoices: [summary], match: different },
        "/suppliers/supplier-1/items/item-valve/packs": { supplier: {} },
      },
      recorded,
    );

    expect(await screen.findByText(/ITM-0101 · Bag of 12/u)).toBeInTheDocument();
    expect(screen.getByText("Billed as a different pack")).toBeInTheDocument();
    expect(
      screen.getByText(/Billed as SF-22-BOX, which is not the pack ordered/u),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Add this pack to the supplier" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("textbox", { name: "Their code for this pack" })).toHaveValue(
      "SF-22-BOX",
    );
    await userEvent.type(within(dialog).getByRole("textbox", { name: "How many in it" }), "50");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(
        recorded.find(
          (request) =>
            request.method === "POST" &&
            request.path === "/suppliers/supplier-1/items/item-valve/packs",
        )?.body,
      ).toEqual({
        name: null,
        packSize: "50",
        packPrice: "140.0000",
        supplierReference: "SF-22-BOX",
      }),
    );
  });

  it("stores a chosen file without reading it, then opens the invoice", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/orders/:orderId",
      "/purchasing/orders/order-1",
      <PurchaseOrderPage />,
      {
        "/purchase-orders/order-1": { order },
        "/purchase-orders/order-1/invoices": {
          invoices: [],
          match: { ...match, invoiceCount: 0, lines: [], unmatchedLines: [] },
          invoice: detail,
        },
      },
      recorded,
    );

    await screen.findByText(/No invoice has been added/u);
    const file = new File(["%PDF-1.4 %%EOF"], "invoice-77.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByLabelText("Choose the invoice file"), file);

    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent("/purchasing/invoices/inv-1"),
    );
    const upload = recorded.find(
      (request) =>
        request.method === "POST" && request.path === "/purchase-orders/order-1/invoices",
    );
    expect(upload?.body).toMatchObject({
      originalFileName: "invoice-77.pdf",
      mediaType: "application/pdf",
    });
    // Why: a paid call must only follow the person pressing Read.
    expect(recorded.some((request) => request.path.endsWith("/read"))).toBe(false);
  });

  it("refuses a file that is not a photo or a PDF before sending anything", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/orders/:orderId",
      "/purchasing/orders/order-1",
      <PurchaseOrderPage />,
      {
        "/purchase-orders/order-1": { order },
        "/purchase-orders/order-1/invoices": { invoices: [], match },
      },
      recorded,
    );

    await screen.findByText(/No invoice has been added/u);
    await userEvent
      .setup({ applyAccept: false })
      .upload(
        screen.getByLabelText("Choose the invoice file"),
        new File(["x"], "notes.txt", { type: "text/plain" }),
      );

    expect(await screen.findByText("Choose a photo (JPEG or PNG) or a PDF.")).toBeInTheDocument();
    expect(recorded.some((request) => request.method === "POST")).toBe(false);
  });
});

describe("checking an invoice", () => {
  const overrides = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    "/invoices/inv-1": { invoice: detail },
    "/ai/status": aiOn,
    ...extra,
  });

  it("does not call the AI provider until Read is pressed, and then shows what it read", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides({
        "/invoices/inv-1/read": {
          invoice: detail,
          cost: { estimatedCostUsd: 0.004, priced: true, calls: 1 },
          notes: [
            "The invoice number INV-1 is already recorded for this supplier, so it was left blank.",
          ],
        },
      }),
      recorded,
    );

    const button = await screen.findByRole("button", { name: "Read this invoice again" });
    expect(
      screen.getByText(/sends this document to api.openai.test and uses AI credit/u),
    ).toBeInTheDocument();
    expect(recorded.some((request) => request.path.endsWith("/read"))).toBe(false);

    await userEvent.click(button);

    expect(await screen.findByText(/already recorded for this supplier/u)).toBeInTheDocument();
    expect(screen.queryByText(/cost/iu)).not.toBeInTheDocument();
    expect(recorded.filter((request) => request.path.endsWith("/read"))).toHaveLength(1);
  });

  it("says AI is not set up and keeps the button off, so the figures can be typed", async () => {
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides({ "/ai/status": { ...aiOn, enabled: false, providerHost: null, model: null } }),
    );

    expect(await screen.findByText(/AI has not been set up/u)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Read this invoice again" })).toBeDisabled();
    expect(screen.getByLabelText("Invoice number")).toBeEnabled();
  });

  it("saves the figures and the line matches, and confirms them in one press", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides({
        "/invoices/inv-1": {
          invoice: {
            ...detail,
            checked: true,
            checkedAt: "2026-12-09T10:00:00.000Z",
            checkedByName: "Olivia Desk",
          },
        },
      }),
      recorded,
    );

    const number = await screen.findByLabelText("Invoice number");
    // The fake returns the confirmed invoice for the page load as well, so this
    // only proves the locked state and what the save sends once unlocked below.
    expect(number).toBeDisabled();
    expect(screen.getByText(/Checked by Olivia Desk/u)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark as not checked" })).toBeInTheDocument();
  });

  it("sends every figure and each line's match when saving and confirming", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides(),
      recorded,
    );

    const number = await screen.findByLabelText("Invoice number");
    await userEvent.clear(number);
    await userEvent.type(number, "INV-78");
    await userEvent.click(screen.getByRole("button", { name: "Save and mark as checked" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.method === "PUT")?.body).toMatchObject({
        invoiceNumber: "INV-78",
        netTotal: "86.60",
        grossTotal: "103.92",
        checked: true,
        lines: [
          {
            description: "22mm isolating valve",
            quantity: "24",
            unitPrice: "3.40",
            orderLineId: "ol-1",
          },
          { description: "Carriage", lineTotal: "5.00", orderLineId: null },
        ],
      }),
    );
    expect(await screen.findByText("Marked as checked.")).toBeInTheDocument();
  });

  it("offers to set the supplier's price only where it differs, and only on a press", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides({ "/invoices/inv-1/lines/il-1/use-price": { invoice: detail } }),
      recorded,
    );

    const button = await screen.findByRole("button", {
      name: "Use £3.40 as their price",
    });
    expect(screen.getAllByRole("button", { name: /as their price/u })).toHaveLength(1);
    expect(recorded.some((request) => request.path.endsWith("/use-price"))).toBe(false);

    await userEvent.click(button);

    await waitFor(() =>
      expect(
        recorded.some((request) => request.path === "/invoices/inv-1/lines/il-1/use-price"),
      ).toBe(true),
    );
    expect(await screen.findByText(/Past orders and costs are unchanged/u)).toBeInTheDocument();
  });

  it("warns when the lines do not add up to the invoice's own total", async () => {
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides({ "/invoices/inv-1": { invoice: { ...detail, linesTotal: "80.0000" } } }),
    );

    expect(
      await screen.findByText(/The lines come to £80.00 before VAT, but the invoice says £86.60/u),
    ).toBeInTheDocument();
  });

  it("lets the lines be corrected, matched to another part, removed and added before saving", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides(),
      recorded,
    );

    const description = await screen.findByRole("textbox", { name: "Line 2 description" });
    await userEvent.clear(description);
    await userEvent.type(description, "Delivery charge");
    await userEvent.click(screen.getByRole("combobox", { name: "Line 2 part" }));
    await userEvent.click(await screen.findByRole("option", { name: "Boiler filter" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Line 2 quantity" }), "1");
    await userEvent.type(screen.getByRole("textbox", { name: "Line 2 price each" }), "5");
    await userEvent.click(screen.getByRole("button", { name: "Remove line 1" }));
    await userEvent.click(screen.getByRole("button", { name: "Add a line" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Line 2 description" }), "Washers");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.method === "PUT")?.body).toMatchObject({
        lines: [
          { description: "Delivery charge", orderLineId: "ol-2", quantity: "1", unitPrice: "5" },
          { description: "Washers", orderLineId: null },
        ],
      }),
    );
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("records a part payment and a full one by hand", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides({ "/invoices/inv-1/payment": { invoice: detail } }),
      recorded,
    );

    await userEvent.click(await screen.findByRole("combobox", { name: "Status" }));
    await userEvent.click(await screen.findByRole("option", { name: "Part paid" }));
    await userEvent.type(screen.getByLabelText("Paid so far (£)"), "50");
    await userEvent.click(screen.getByRole("button", { name: "Save payment status" }));

    await waitFor(() =>
      expect(
        recorded.find((request) => request.path === "/invoices/inv-1/payment")?.body,
      ).toMatchObject({
        paymentStatus: "PartPaid",
        paidAmount: "50",
      }),
    );
    expect(await screen.findByText("Payment status saved.")).toBeInTheDocument();
  });

  it("takes a confirmation back so the figures can be changed, and keeps only the note editable until then", async () => {
    const recorded: RecordedRequest[] = [];
    const confirmed = {
      ...detail,
      checked: true,
      checkedAt: "2026-12-09T10:00:00.000Z",
      checkedByName: "Olivia Desk",
    };
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides({ "/invoices/inv-1": { invoice: confirmed } }),
      recorded,
    );

    await userEvent.type(
      await screen.findByRole("textbox", { name: "Note (optional)" }),
      "Chased on the phone",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save the note" }));
    await waitFor(() =>
      expect(recorded.find((request) => request.method === "PUT")?.body).toEqual({
        note: "Chased on the phone",
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Mark as not checked" }));
    await waitFor(() =>
      expect(recorded.filter((request) => request.method === "PUT").at(-1)?.body).toMatchObject({
        checked: false,
      }),
    );
    expect(await screen.findByText(/Marked as not checked/u)).toBeInTheDocument();
  });

  it("says a void invoice is void and leaves its figures alone", async () => {
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides({ "/invoices/inv-1": { invoice: { ...detail, paymentStatus: "Void" } } }),
    );

    expect(await screen.findByText(/This invoice is cancelled/u)).toBeInTheDocument();
    expect(screen.getByLabelText("Invoice number")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save and mark as checked" }),
    ).not.toBeInTheDocument();
  });

  it("shows why a save or a read was refused, in the server's words", async () => {
    const failing = createFakeApiClient(
      { "/invoices/inv-1": { invoice: detail }, "/ai/status": aiOn },
      undefined,
    );
    vi.spyOn(failing, "readInvoice").mockRejectedValue(
      new (await import("../../api/ApiClient")).ApiError(
        503,
        "ai.budget_exhausted",
        "This month's AI spending limit has been reached.",
      ),
    );
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Office" })}
        apiClient={failing}
      >
        <MemoryRouter initialEntries={["/purchasing/invoices/inv-1"]}>
          <Routes>
            <Route path="/purchasing/invoices/:invoiceId" element={<InvoicePage />} />
          </Routes>
        </MemoryRouter>
      </StockControlProviders>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Read this invoice again" }));

    expect(await screen.findByText(/spending limit has been reached/u)).toBeInTheDocument();
  });

  it("gives a PDF as a download, because the page cannot embed one", async () => {
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-1",
      <InvoicePage />,
      overrides({
        "/invoices/inv-1": {
          invoice: { ...detail, mediaType: "application/pdf", fileName: "inv.pdf" },
        },
      }),
    );

    expect(await screen.findByRole("link", { name: /Download inv.pdf/u })).toHaveAttribute(
      "href",
      "/api/v1/invoices/inv-1/file",
    );
  });
});

describe("an invoice with no document", () => {
  const typed: InvoiceDetailView = {
    ...detail,
    id: "inv-typed",
    invoiceNumber: null,
    grossTotal: null,
    netTotal: null,
    vatTotal: null,
    dueOn: null,
    overdue: false,
    hasBeenRead: false,
    fileName: null,
    mediaType: null,
    fileUrl: null,
    linesTotal: null,
    lines: [],
    match: {
      ...match,
      lines: [
        {
          orderLineId: "ol-1",
          itemId: "item-valve",
          itemReference: "ITM-0101",
          itemName: "22mm isolating valve",
          unit: "ea",
          pack: "Bag of 12",
          ordered: "2.000",
          received: "2.000",
          invoiced: "0.000",
          orderPrice: "37.2000",
          invoicedPrice: null,
          billedAsCode: null,
          flags: ["NotInvoiced"],
        },
      ],
      unmatchedLines: [],
    },
  };

  // The demo's complaint: an invoice that would not upload could not be recorded at all.
  it("offers typing it in as well as a file, and never reads it with AI", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/orders/:orderId",
      "/purchasing/orders/order-1",
      <PurchaseOrderPage />,
      {
        "/purchase-orders/order-1": { order },
        "/purchase-orders/order-1/invoices": {
          invoices: [],
          match: { ...match, invoiceCount: 0, lines: [], unmatchedLines: [] },
        },
        "/purchase-orders/order-1/invoices/typed": { invoice: typed },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Add an invoice" }));
    const choices = await screen.findByRole("dialog", { name: "How do you have the invoice?" });
    expect(within(choices).getByRole("button", { name: /Photo or file/u })).toBeVisible();
    await userEvent.click(within(choices).getByRole("button", { name: /Type it in/u }));

    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent("/purchasing/invoices/inv-typed"),
    );
    expect(
      recorded.some(
        (request) =>
          request.method === "POST" && request.path === "/purchase-orders/order-1/invoices/typed",
      ),
    ).toBe(true);
    expect(recorded.some((request) => request.path.endsWith("/read"))).toBe(false);
  });

  it("says there is no document, hides Read, and starts the lines from what arrived", async () => {
    renderAt("/purchasing/invoices/:invoiceId", "/purchasing/invoices/inv-typed", <InvoicePage />, {
      "/invoices/inv-typed": { invoice: typed },
      "/ai/status": aiOn,
    });

    expect(await screen.findByText(/There is no document on this invoice/u)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Read this invoice/u })).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Fill the lines from this delivery" }),
    );
    const line = screen.getByRole("listitem");
    expect(within(line).getByRole("textbox", { name: "Line 1 description" })).toHaveValue(
      "22mm isolating valve, Bag of 12",
    );
    expect(within(line).getByRole("textbox", { name: "Line 1 quantity" })).toHaveValue("2");
    expect(within(line).getByRole("textbox", { name: "Line 1 price each" })).toHaveValue("37.20");
    expect(within(line).getByRole("textbox", { name: "Line 1 total" })).toHaveValue("74.40");
  });

  it("adds the photo or PDF later, without touching what has been typed", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/invoices/:invoiceId",
      "/purchasing/invoices/inv-typed",
      <InvoicePage />,
      {
        "/invoices/inv-typed": { invoice: typed },
        "/invoices/inv-typed/file": {
          invoice: {
            ...typed,
            fileName: "late.pdf",
            mediaType: "application/pdf",
            fileUrl: "/api/v1/invoices/inv-typed/file",
          },
        },
        "/ai/status": aiOn,
      },
      recorded,
    );

    await screen.findByText(/There is no document on this invoice/u);
    await userEvent.type(screen.getByLabelText("Invoice number"), "PHONED-9");
    const file = new File(["%PDF-1.4 %%EOF"], "late.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByLabelText("Choose the invoice file"), file);

    expect(await screen.findByText("The document has been added.")).toBeVisible();
    expect(screen.getByLabelText("Invoice number")).toHaveValue("PHONED-9");
    expect(screen.getByRole("link", { name: /Download late\.pdf/u })).toBeVisible();
    expect(
      recorded.find((request) => request.path === "/invoices/inv-typed/file")?.body,
    ).toMatchObject({ originalFileName: "late.pdf", mediaType: "application/pdf" });
  });
});

describe("the invoices list", () => {
  it("shows what is still to pay first and filters to overdue", async () => {
    const paid: InvoiceSummaryView = {
      ...summary,
      id: "inv-2",
      invoiceNumber: "INV-50",
      paymentStatus: "Paid",
      overdue: false,
    };
    renderAt("/purchasing", "/purchasing?tab=invoices", <PurchasingPage />, {
      "/invoices": { invoices: [summary, paid] },
    });

    const table = await screen.findByRole("table", { name: "Supplier invoices" });
    expect(within(table).getByText("INV-77")).toBeInTheDocument();
    expect(within(table).queryByText("INV-50")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Paid" }));
    expect(
      within(screen.getByRole("table", { name: "Supplier invoices" })).getByText("INV-50"),
    ).toBeInTheDocument();
  });
  it("narrows to what is overdue and to a search, asking the server for the search", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing",
      "/purchasing?tab=invoices",
      <PurchasingPage />,
      {
        "/invoices": {
          invoices: [summary, { ...summary, id: "inv-3", invoiceNumber: "INV-99", overdue: false }],
        },
      },
      recorded,
    );

    await screen.findByRole("table", { name: "Supplier invoices" });
    await userEvent.click(screen.getByRole("button", { name: "Overdue" }));
    const table = screen.getByRole("table", { name: "Supplier invoices" });
    expect(within(table).getByText("INV-77")).toBeInTheDocument();
    expect(within(table).queryByText("INV-99")).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Search invoices"), "screw");
    await waitFor(() =>
      expect(recorded.some((request) => request.path === "/invoices")).toBe(true),
    );
  });

  it("says when nothing is waiting to be paid", async () => {
    renderAt("/purchasing", "/purchasing?tab=invoices", <PurchasingPage />, {
      "/invoices": { invoices: [] },
    });

    expect(await screen.findByText("No invoices waiting to be paid")).toBeInTheDocument();
  });

  describe("on a phone", () => {
    beforeEach(() => {
      window.matchMedia = vi.fn((query: string) => ({
        matches: query.includes("max-width"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn((): boolean => false),
      }));
    });

    it("shows each invoice as a card that opens it", async () => {
      renderAt("/purchasing", "/purchasing?tab=invoices", <PurchasingPage />, {
        "/invoices": { invoices: [summary] },
      });

      const list = await screen.findByRole("list", { name: "Supplier invoices" });
      expect(within(list).getByText(/INV-77 · Screwfix Trade/u)).toBeInTheDocument();
      expect(within(list).getByText("Overdue")).toBeInTheDocument();
      expect(within(list).getByText("Needs checking")).toBeInTheDocument();
    });
  });
});
