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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StockControlProviders } from "../../app/App";
import { sectionsForUser } from "../../navigation";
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
      packId: "pack-bag",
      pack: {
        label: "Bag of 12",
        packSize: "12.000",
        packPrice: "37.2000",
        supplierReference: "SF-22",
        packsOrdered: "2.000",
        packsReceived: "0.000",
        packsOutstanding: "2.000",
      },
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
      packId: null,
      pack: null,
    },
  ],
};

const bag = {
  id: "pack-bag",
  name: "Bag",
  label: "Bag of 12",
  packSize: "12.000",
  packPrice: "37.2000",
  eachPrice: "3.1000",
  supplierReference: "SF-22",
};
const single = {
  id: "pack-single",
  name: null,
  label: "Single",
  packSize: "1.000",
  packPrice: "3.9000",
  eachPrice: "3.9000",
  supplierReference: "SF-22-1",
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
      packs: [single, bag],
      bestEachPrice: "3.1000",
    },
  ],
};

const choices = [
  { ...single, supplierId: "supplier-1", supplierName: "Screwfix Trade" },
  { ...bag, supplierId: "supplier-1", supplierName: "Screwfix Trade" },
];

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
          short: "18.000",
          options: [
            {
              kind: "cheapest",
              supplierId: "supplier-1",
              supplierName: "Screwfix Trade",
              lines: [
                { packId: "pack-bag", packs: "1.000" },
                { packId: "pack-single", packs: "6.000" },
              ],
              units: "18.000",
              cost: "60.6000",
            },
            {
              kind: "onePackType",
              supplierId: "supplier-1",
              supplierName: "Screwfix Trade",
              lines: [{ packId: "pack-bag", packs: "2.000" }],
              units: "24.000",
              cost: "74.4000",
            },
          ],
          packs: choices,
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
          short: "5.000",
          options: [],
          packs: [],
        },
      ],
    },
  ],
};

function Where(): React.ReactElement {
  const location = useLocation();

  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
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
      sectionsForUser({ role }).map((section) => section.label);

    expect(names("Engineer")).not.toContain("Buying");
    expect(names("Office")).toContain("Buying");
    expect(names("Admin")).toContain("Buying");
  });
});

describe("reordering what is low", () => {
  const renderReorder = (recorded: RecordedRequest[]): void =>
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

  it("recommends the cheapest mix and orders nothing until it is chosen", async () => {
    const recorded: RecordedRequest[] = [];
    renderReorder(recorded);

    expect(await screen.findByText("No supplier set")).toBeInTheDocument();
    expect(screen.getByText("1 × Bag of 12 + 6 × Single")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nothing chosen yet" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Use this" }));
    expect(screen.getByText("Matches the recommendation")).toBeInTheDocument();
    expect(screen.getByText("£60.60 before VAT")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create 1 draft order" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path === "/purchase-orders/batch")?.body).toEqual({
        orders: [
          {
            supplierId: "supplier-1",
            lines: [
              { packId: "pack-bag", packs: "1" },
              { packId: "pack-single", packs: "6" },
            ],
          },
        ],
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent("/purchasing/orders/order-1"),
    );
  });

  it("takes another way instead, and says when the packs have been changed by hand", async () => {
    const recorded: RecordedRequest[] = [];
    renderReorder(recorded);

    await screen.findByText("No supplier set");
    await userEvent.click(screen.getByRole("button", { name: "Use" }));
    expect(screen.getByText("You changed it")).toBeInTheDocument();

    const packs = screen.getByRole("textbox", { name: "Packs of 22mm isolating valve" });
    await userEvent.clear(packs);
    await userEvent.type(packs, "3");
    await userEvent.click(screen.getByRole("button", { name: "Create 1 draft order" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path === "/purchase-orders/batch")?.body).toEqual({
        orders: [{ supplierId: "supplier-1", lines: [{ packId: "pack-bag", packs: "3" }] }],
      }),
    );
  });

  it("adds a second pack by hand and can go back to the recommendation", async () => {
    renderReorder([]);

    await screen.findByText("No supplier set");
    await userEvent.click(screen.getByRole("button", { name: "Use" }));
    await userEvent.click(screen.getByRole("button", { name: "Add another pack" }));
    expect(screen.getAllByRole("textbox", { name: /Packs of 22mm isolating valve/u })).toHaveLength(
      2,
    );

    await userEvent.click(screen.getByRole("button", { name: "Use the recommendation instead" }));
    expect(screen.getByText("Matches the recommendation")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Leave off" }));
    expect(screen.getByRole("button", { name: "Nothing chosen yet" })).toBeDisabled();
  });

  it("uses every recommendation at once", async () => {
    const recorded: RecordedRequest[] = [];
    renderReorder(recorded);

    await screen.findByText("No supplier set");
    await userEvent.click(screen.getByRole("button", { name: "Use all recommendations" }));
    expect(screen.getByRole("button", { name: "Create 1 draft order" })).toBeEnabled();
  });

  it("says plainly when nobody sells a low part", async () => {
    renderReorder([]);

    expect(await screen.findByText(/Nobody sells this yet/u)).toBeInTheDocument();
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

    it("still offers Use this and the draft button", async () => {
      renderReorder([]);

      await screen.findByText("No supplier set");
      await userEvent.click(screen.getByRole("button", { name: "Use this" }));
      expect(screen.getByRole("button", { name: "Create 1 draft order" })).toBeEnabled();
    });
  });

  it("says so when nothing is low", async () => {
    renderAt("/purchasing", "/purchasing?tab=reorder", <PurchasingPage />, {
      "/purchasing/suggestions": { groups: [] },
    });

    expect(await screen.findByText("Nothing needs ordering")).toBeInTheDocument();
  });
});

describe("the orders list", () => {
  it("shows orders waiting for delivery first and finished ones on request", async () => {
    renderAt("/purchasing", "/purchasing?tab=orders", <PurchasingPage />, {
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

    await userEvent.click(await screen.findByRole("button", { name: "Book in a delivery" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("combobox", { name: "Put it into" });

    const arrived = within(dialog).getByRole("textbox", {
      name: "Arrived of 22mm isolating valve, Bag of 12",
    });
    expect(arrived).toHaveValue("2");
    await userEvent.clear(arrived);
    await userEvent.type(arrived, "1");
    expect(within(dialog).getByText(/stock goes up by 12 ea/u)).toBeInTheDocument();
    const paid = within(dialog).getByRole("textbox", { name: "Paid per pack (£)" });
    await userEvent.type(paid, "37.2");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add to stock" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path.endsWith("/receive"))?.body).toEqual({
        locationId: "store-1",
        lines: [
          { lineId: "line-1", quantity: "1", price: "37.2" },
          { lineId: "line-2", quantity: "2" },
        ],
      }),
    );
  });

  it("offers a draft its edit and I have sent this order buttons, and nothing to receive on a finished order", async () => {
    renderAt("/purchasing/orders/:orderId", "/purchasing/orders/order-1", <PurchaseOrderPage />, {
      "/purchase-orders/order-1": { order: { ...order, status: "Draft" } },
    });

    expect(
      await screen.findByRole("button", { name: "I have sent this order" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit order" })).toBeInTheDocument();
  });

  it("has no receive or cancel once it is received", async () => {
    renderAt("/purchasing/orders/:orderId", "/purchasing/orders/order-1", <PurchaseOrderPage />, {
      "/purchase-orders/order-1": { order: { ...order, status: "Received" } },
    });

    await screen.findByRole("heading", { name: "PO-0023" });
    expect(screen.queryByRole("button", { name: "Book in a delivery" })).not.toBeInTheDocument();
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
      "PO-0023,Screwfix Trade,ITM-0101,22mm isolating valve,Bag of 12,SF-22,2,24,ea,37.2000,3.1000,74.4000",
    );
    expect(text).toContain("ITM-0102,Boiler filter,,,,6,ea,,,");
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
  it("lists each pack of a part and removes one", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/suppliers/:supplierId",
      "/purchasing/suppliers/supplier-1",
      <SupplierPage />,
      {
        "/suppliers/supplier-1": { supplier },
        "/purchase-orders": { orders: [summary] },
        "/suppliers/supplier-1/packs/pack-single": { supplier },
      },
      recorded,
    );

    const table = await screen.findByRole("table", { name: "Parts sold by Screwfix Trade" });
    expect(within(table).getByText("Bag of 12")).toBeInTheDocument();
    expect(within(table).getByText("SF-22")).toBeInTheDocument();
    expect(within(table).getByText("£37.20")).toBeInTheDocument();
    expect(within(table).getByText("£3.10")).toBeInTheDocument();
    await userEvent.click(within(table).getAllByRole("button", { name: "Remove" })[0]!);

    await waitFor(() =>
      expect(
        recorded.some(
          (request) =>
            request.method === "DELETE" &&
            request.path === "/suppliers/supplier-1/packs/pack-single",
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
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: "Packs of 22mm isolating valve, Bag of 12" }),
      "2",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Create draft order" }));

    await waitFor(() =>
      expect(
        recorded.find((request) => request.method === "POST" && request.path === "/purchase-orders")
          ?.body,
      ).toEqual({
        supplierId: "supplier-1",
        expectedOn: null,
        note: null,
        lines: [{ packId: "pack-bag", packs: "2" }],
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

describe("changing a draft and sending it", () => {
  it("edits the lines of a draft from the supplier's parts, then saves them", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/orders/:orderId",
      "/purchasing/orders/order-1",
      <PurchaseOrderPage />,
      {
        "/purchase-orders/order-1": { order: { ...order, status: "Draft" } },
        "/suppliers/supplier-1": { supplier },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Edit order" }));
    const dialog = await screen.findByRole("dialog");
    const quantity = within(dialog).getByRole("textbox", {
      name: "Packs of 22mm isolating valve, Bag of 12",
    });
    expect(quantity).toHaveValue("2");
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "1");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      const sent = recorded.find(
        (request) => request.method === "PATCH" && request.path === "/purchase-orders/order-1",
      );
      expect(sent?.body).toMatchObject({
        lines: [{ packId: "pack-bag", packs: "1", packPrice: "37.2000" }],
      });
    });
  });

  it("marks a draft as sent once it has gone out", async () => {
    const recorded: RecordedRequest[] = [];
    renderAt(
      "/purchasing/orders/:orderId",
      "/purchasing/orders/order-1",
      <PurchaseOrderPage />,
      {
        "/purchase-orders/order-1": { order: { ...order, status: "Draft" } },
        "/purchase-orders/order-1/send": { order },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: "I have sent this order" }));

    await waitFor(() =>
      expect(recorded.some((request) => request.path === "/purchase-orders/order-1/send")).toBe(
        true,
      ),
    );
  });

  it("prints the order on request", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    renderAt("/purchasing/orders/:orderId", "/purchasing/orders/order-1", <PurchaseOrderPage />, {
      "/purchase-orders/order-1": { order },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Print" }));

    expect(print).toHaveBeenCalledOnce();
  });
});

describe("keeping a supplier's list of parts", () => {
  const setup = (
    recorded: RecordedRequest[],
    extra: Readonly<Record<string, unknown>> = {},
  ): void =>
    renderAt(
      "/purchasing/suppliers/:supplierId",
      "/purchasing/suppliers/supplier-1",
      <SupplierPage />,
      {
        "/suppliers/supplier-1": { supplier },
        "/purchase-orders": { orders: [] },
        ...extra,
      },
      recorded,
    );

  it("sorts whole parts by their best price each and searches every pack code", async () => {
    const items = [
      { ...supplier.items[0]!, packs: [single, { ...bag, supplierReference: "SF-VALVE-BAG" }] },
      ...Array.from({ length: 5 }, (_, index) => ({
        itemId: `item-${index}`,
        itemReference: `ITM-${index}`,
        itemName: `Washer ${index}`,
        unit: "ea",
        bestEachPrice: "3.5000",
        packs: [
          {
            ...single,
            id: `pack-${index}`,
            packPrice: "3.5000",
            eachPrice: "3.5000",
            supplierReference: null,
          },
        ],
      })),
    ];
    setup([], { "/suppliers/supplier-1": { supplier: { ...supplier, items } } });
    const table = await screen.findByRole("table", { name: "Parts sold by Screwfix Trade" });
    const firstRow = (): HTMLElement => within(table).getAllByRole("row")[1]!;

    await userEvent.click(within(table).getByRole("button", { name: "Each" }));
    expect(firstRow()).toHaveTextContent("22mm isolating valve");
    await userEvent.click(within(table).getByRole("button", { name: "Each" }));
    expect(firstRow()).toHaveTextContent("Washer 0");

    await userEvent.type(screen.getByLabelText("Search their parts"), "sf-valve-bag");
    expect(firstRow()).toHaveTextContent("22mm isolating valve");
    expect(within(table).getByText("Single")).toBeVisible();
    expect(within(table).getByText("Bag of 12")).toBeVisible();
    expect(within(table).queryByText("Washer 0")).toBeNull();
  });

  it("adds a part found by searching, with its pack size and price for the whole pack", async () => {
    const recorded: RecordedRequest[] = [];
    setup(recorded, { "/suppliers/supplier-1/items/item-1/packs": { supplier } });

    await userEvent.click(await screen.findByRole("button", { name: "Add a part" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("combobox", { name: /Part/u }), "bolt");
    await userEvent.click(await screen.findByRole("option", { name: /zinc-plated hex bolt/u }));
    await userEvent.type(within(dialog).getByRole("textbox", { name: "How many in it" }), "100");
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: /Price for the whole pack/u }),
      "4",
    );
    expect(within(dialog).getByText("£0.04 each")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(
        recorded.find(
          (request) =>
            request.method === "POST" &&
            request.path === "/suppliers/supplier-1/items/item-1/packs",
        )?.body,
      ).toEqual({ name: null, packSize: "100", packPrice: "4", supplierReference: null }),
    );
  });

  it("adds another pack to a part the supplier already sells", async () => {
    const recorded: RecordedRequest[] = [];
    setup(recorded, { "/suppliers/supplier-1/items/item-valve/packs": { supplier } });

    await userEvent.click(await screen.findByRole("button", { name: "Add a pack" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Pack name" }), "Box");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "How many in it" }), "50");
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: /Price for the whole pack/u }),
      "140",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(
        recorded.find(
          (request) =>
            request.method === "POST" &&
            request.path === "/suppliers/supplier-1/items/item-valve/packs",
        )?.body,
      ).toEqual({ name: "Box", packSize: "50", packPrice: "140", supplierReference: null }),
    );
  });

  it("changes the price of a pack already listed", async () => {
    const recorded: RecordedRequest[] = [];
    setup(recorded, { "/suppliers/supplier-1/packs/pack-bag": { supplier } });

    const row = (await screen.findByText("Bag of 12")).closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    const price = within(dialog).getByRole("textbox", { name: /Price for the whole pack/u });
    expect(price).toHaveValue("37.2000");
    await userEvent.clear(price);
    await userEvent.type(price, "38");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(
        recorded.find(
          (request) =>
            request.method === "PATCH" && request.path === "/suppliers/supplier-1/packs/pack-bag",
        )?.body,
      ).toEqual({ name: "Bag", packSize: "12", packPrice: "38", supplierReference: "SF-22" }),
    );
  });

  it("archives a supplier and edits its details", async () => {
    const recorded: RecordedRequest[] = [];
    setup(recorded);

    await userEvent.click(await screen.findByRole("button", { name: "Archive this supplier" }));
    await waitFor(() =>
      expect(
        recorded.find(
          (request) => request.method === "PATCH" && request.path === "/suppliers/supplier-1",
        )?.body,
      ).toEqual({ isActive: false }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog");
    const phone = within(dialog).getByRole("textbox", { name: "Phone" });
    await userEvent.type(phone, "01632 960000");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(
        recorded
          .filter(
            (request) => request.method === "PATCH" && request.path === "/suppliers/supplier-1",
          )
          .at(-1)?.body,
      ).toMatchObject({ name: "Screwfix Trade", phone: "01632 960000" }),
    );
  });

  it("offers to restore an archived supplier and will not start an order from it", async () => {
    setup([], { "/suppliers/supplier-1": { supplier: { ...supplier, isActive: false } } });

    expect(await screen.findByText(/left out of suggested orders/u)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New order" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
  });
});
