import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  OrderSuggestionsResponse,
  PurchaseOrderDetailView,
  PurchaseOrderSummaryView,
  SupplierDetailView,
  UserRole,
} from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StockControlProviders } from "../../app/App";
import { navigationForUser } from "../../navigation";
import { createStubAuthClient } from "../../test/auth";
import { ApiClient } from "../../api/ApiClient";
import { createFakeApiClient, type RecordedRequest } from "../../test/fake-api";
import { PurchaseOrderPage } from "./PurchaseOrderPage";
import { PurchasingPage } from "./PurchasingPage";
import { SupplierPage } from "./SupplierPage";

const summary: PurchaseOrderSummaryView = {
  id: "order-1",
  reference: "PO-0023",
  supplierId: "supplier-1",
  supplierName: "Screwfix Trade",
  status: "Sent",
  expectedOn: "2026-12-10",
  createdAt: "2026-12-08T09:00:00.000Z",
  sentAt: "2026-12-08T10:00:00.000Z",
  createdByName: "Olivia Desk",
  lineCount: 2,
  totalCost: "145.8000",
  unpricedLines: 0,
};

const order: PurchaseOrderDetailView = {
  ...summary,
  note: "Deliver to the yard",
  supplierEmail: "orders@screwfix.example",
  supplierPhone: null,
  lines: [
    {
      id: "line-1",
      itemId: "item-valve",
      itemReference: "ITM-0101",
      itemName: "22mm isolating valve",
      unit: "ea",
      quantityOrdered: "24.000",
      quantityReceived: "0.000",
      quantityOutstanding: "24.000",
      unitPrice: "3.1000",
      lineCost: "74.4000",
    },
    {
      id: "line-2",
      itemId: "item-filter",
      itemReference: "ITM-0102",
      itemName: "Boiler filter",
      unit: "ea",
      quantityOrdered: "6.000",
      quantityReceived: "4.000",
      quantityOutstanding: "2.000",
      unitPrice: null,
      lineCost: null,
    },
  ],
};

const supplier: SupplierDetailView = {
  id: "supplier-1",
  name: "Screwfix Trade",
  contactName: "Sam Counter",
  email: "orders@screwfix.example",
  phone: null,
  notes: null,
  isActive: true,
  itemCount: 1,
  openOrderCount: 1,
  items: [
    {
      itemId: "item-valve",
      itemReference: "ITM-0101",
      itemName: "22mm isolating valve",
      unit: "ea",
      packSize: "12.000",
      unitPrice: "3.1000",
      supplierReference: "SF-22",
    },
  ],
};

const suggestions: OrderSuggestionsResponse = {
  groups: [
    {
      supplierId: "supplier-1",
      supplierName: "Screwfix Trade",
      lines: [
        {
          itemId: "item-valve",
          itemReference: "ITM-0101",
          itemName: "22mm isolating valve",
          unit: "ea",
          available: "2.000",
          level: "20.000",
          onOrder: "0.000",
          packSize: "12.000",
          quantity: "24.000",
          unitPrice: "3.1000",
        },
        {
          itemId: "item-flux",
          itemReference: "ITM-0103",
          itemName: "Flux 100g",
          unit: "ea",
          available: "3.000",
          level: "12.000",
          onOrder: "0.000",
          packSize: "1.000",
          quantity: "9.000",
          unitPrice: null,
        },
      ],
    },
    {
      supplierId: null,
      supplierName: null,
      lines: [
        {
          itemId: "item-tape",
          itemReference: "ITM-0104",
          itemName: "PTFE tape",
          unit: "ea",
          available: "0.000",
          level: "5.000",
          onOrder: "0.000",
          packSize: "1.000",
          quantity: "5.000",
          unitPrice: null,
        },
      ],
    },
  ],
};

function Where(): null {
  const location = useLocation();
  document.body.dataset["where"] = `${location.pathname}${location.search}`;
  return null;
}

function renderAt(
  path: string,
  route: string,
  element: React.ReactElement,
  overrides: Readonly<Record<string, unknown>>,
  recorded: RecordedRequest[] = [],
  role: UserRole = "Office",
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role })}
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
  vi.unstubAllGlobals();
});

describe("who sees purchasing", () => {
  it("is in the menu for the office and admin, never for an engineer", () => {
    const names = (role: UserRole): readonly string[] =>
      navigationForUser({ role }).map((item) => item.label);

    expect(names("Engineer")).not.toContain("Purchasing");
    expect(names("Office")).toContain("Purchasing");
    expect(names("Admin")).toContain("Purchasing");
  });
});

describe("reordering what is low", () => {
  it("groups by supplier and creates one draft per supplier from what is ticked", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing",
      "/purchasing?tab=reorder",
      <PurchasingPage />,
      {
        "/purchasing/suggestions": suggestions,
        "/purchase-orders/batch": { orders: [summary] },
      },
      recorded,
    );

    expect(await screen.findByText("No supplier set")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Order Flux 100g" }));
    const quantity = screen.getByRole("textbox", { name: "Quantity of 22mm isolating valve" });
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "12");
    await userEvent.click(screen.getByRole("button", { name: "Create 1 draft order" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path === "/purchase-orders/batch")?.body).toEqual({
        orders: [{ supplierId: "supplier-1", lines: [{ itemId: "item-valve", quantity: "12" }] }],
      }),
    );
    await waitFor(() => expect(document.body.dataset["where"]).toBe("/purchasing/orders/order-1"));
  });

  it("says so when nothing is low", async () => {
    renderAt("/purchasing", "/purchasing?tab=reorder", <PurchasingPage />, {
      "/purchasing/suggestions": { groups: [] },
    });

    expect(await screen.findByText("Nothing needs ordering")).toBeInTheDocument();
  });
});

describe("the orders list", () => {
  it("shows orders on their way first and finished ones on request", async () => {
    renderAt("/purchasing", "/purchasing", <PurchasingPage />, {
      "/purchase-orders": {
        orders: [summary, { ...summary, id: "order-2", reference: "PO-0020", status: "Received" }],
      },
    });

    expect(await screen.findByText("PO-0023")).toBeInTheDocument();
    expect(screen.queryByText("PO-0020")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Finished" }));
    expect(screen.getByText("PO-0020")).toBeInTheDocument();
    expect(screen.queryByText("PO-0023")).not.toBeInTheDocument();
  });
});

describe("an order", () => {
  it("receives part of a delivery at the price paid", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/orders/:orderId",
      "/purchasing/orders/order-1",
      <PurchaseOrderPage />,
      {
        "/purchase-orders/order-1": { order },
        "/purchase-orders/order-1/receive": { order },
        "/locations": {
          locations: [
            {
              id: "store-1",
              code: "MAIN",
              name: "Main store",
              kind: "Store",
              jobId: null,
              isActive: true,
              path: "MAIN",
            },
          ],
        },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Receive delivery" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("combobox", { name: "Put it into" });

    const arrived = within(dialog).getAllByRole("textbox", { name: "Arrived (ea)" })[0]!;
    expect(arrived).toHaveValue("24");
    await userEvent.clear(arrived);
    await userEvent.type(arrived, "10");
    const paid = within(dialog).getAllByRole("textbox", { name: "Paid each (£)" })[0]!;
    await userEvent.type(paid, "3.2");
    await userEvent.click(within(dialog).getByRole("button", { name: "Receive into stock" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path.endsWith("/receive"))?.body).toEqual({
        locationId: "store-1",
        lines: [
          { itemId: "item-valve", quantity: "10", unitPrice: "3.2" },
          { itemId: "item-filter", quantity: "2" },
        ],
      }),
    );
  });

  it("offers a draft its edit and Mark as sent buttons, and nothing to receive on a finished order", async () => {
    renderAt("/purchasing/orders/:orderId", "/purchasing/orders/order-1", <PurchaseOrderPage />, {
      "/purchase-orders/order-1": { order: { ...order, status: "Draft" } },
    });

    expect(await screen.findByRole("button", { name: "Mark as sent" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit order" })).toBeInTheDocument();
  });

  it("has no receive or cancel once it is received", async () => {
    renderAt("/purchasing/orders/:orderId", "/purchasing/orders/order-1", <PurchaseOrderPage />, {
      "/purchase-orders/order-1": { order: { ...order, status: "Received" } },
    });

    await screen.findByRole("heading", { name: "PO-0023" });
    expect(screen.queryByRole("button", { name: "Receive delivery" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel order" })).not.toBeInTheDocument();
  });

  it("asks before cancelling, and says what stays in stock after a part delivery", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/orders/:orderId",
      "/purchasing/orders/order-1",
      <PurchaseOrderPage />,
      {
        "/purchase-orders/order-1": { order: { ...order, status: "PartReceived" } },
        "/purchase-orders/order-1/cancel": { order: { ...order, status: "Cancelled" } },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Cancel order" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/stays in stock/u)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel order" }));

    await waitFor(() =>
      expect(recorded.some((request) => request.path.endsWith("/cancel"))).toBe(true),
    );
  });

  it("downloads the order as a CSV a person can attach to their own email", async () => {
    const created: Blob[] = [];
    vi.stubGlobal("URL", {
      createObjectURL: (blob: Blob) => {
        created.push(blob);
        return "blob:x";
      },
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderAt("/purchasing/orders/:orderId", "/purchasing/orders/order-1", <PurchaseOrderPage />, {
      "/purchase-orders/order-1": { order },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Download CSV" }));

    await waitFor(() => expect(created).toHaveLength(1));
    const text = await created[0]!.text();
    expect(text).toContain(
      "PO-0023,Screwfix Trade,ITM-0101,22mm isolating valve,24,ea,3.1000,74.4000",
    );
    expect(text).toContain("ITM-0102,Boiler filter,6,ea,,");
  });

  it("shows a failed read as an error with a retry, not a blank page", async () => {
    const unreachable = new ApiClient(() => Promise.reject(new TypeError("offline")));
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Office" })}
        apiClient={unreachable}
      >
        <MemoryRouter initialEntries={["/purchasing/orders/order-1"]}>
          <Routes>
            <Route path="/purchasing/orders/:orderId" element={<PurchaseOrderPage />} />
          </Routes>
        </MemoryRouter>
      </StockControlProviders>,
    );

    expect(await screen.findByRole("button", { name: /try again|retry/iu })).toBeInTheDocument();
  });
});

describe("a supplier", () => {
  it("lists what they sell and removes a part", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/suppliers/:supplierId",
      "/purchasing/suppliers/supplier-1",
      <SupplierPage />,
      {
        "/suppliers/supplier-1": { supplier },
        "/purchase-orders": { orders: [summary] },
        "/suppliers/supplier-1/items/item-valve": { supplier: { ...supplier, items: [] } },
      },
      recorded,
    );

    const table = await screen.findByRole("table", { name: "Parts sold by Screwfix Trade" });
    expect(within(table).getByText("SF-22")).toBeInTheDocument();
    expect(within(table).getByText("£3.10")).toBeInTheDocument();
    await userEvent.click(within(table).getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(
        recorded.some(
          (request) =>
            request.method === "DELETE" &&
            request.path === "/suppliers/supplier-1/items/item-valve",
        ),
      ).toBe(true),
    );
  });

  it("makes a draft order from the parts it sells", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/suppliers/:supplierId",
      "/purchasing/suppliers/supplier-1",
      <SupplierPage />,
      {
        "/suppliers/supplier-1": { supplier },
        "/purchase-orders": { order, orders: [] },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: "New order" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Quantity (ea)" }), "24");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create draft order" }));

    await waitFor(() =>
      expect(
        recorded.find((request) => request.method === "POST" && request.path === "/purchase-orders")
          ?.body,
      ).toEqual({
        supplierId: "supplier-1",
        expectedOn: null,
        note: null,
        lines: [{ itemId: "item-valve", quantity: "24" }],
      }),
    );
  });

  it("adds a new supplier with its name", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing",
      "/purchasing?tab=suppliers",
      <PurchasingPage />,
      { "/suppliers": { suppliers: [], supplier } },
      recorded,
    );

    await userEvent.click((await screen.findAllByRole("button", { name: "New supplier" }))[0]!);
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: /Supplier name/u }),
      "City Plumbing",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Add supplier" }));

    await waitFor(() =>
      expect(
        recorded.find((request) => request.method === "POST" && request.path === "/suppliers")
          ?.body,
      ).toMatchObject({ name: "City Plumbing" }),
    );
  });
});
