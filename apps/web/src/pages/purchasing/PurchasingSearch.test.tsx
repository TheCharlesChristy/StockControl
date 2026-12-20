import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  OrderSuggestionLineView,
  OrderSuggestionsResponse,
  PurchaseOrderSummaryView,
  SupplierView,
} from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StockControlProviders } from "../../app/App";
import { createStubAuthClient } from "../../test/auth";
import { createFakeApiClient, type RecordedRequest } from "../../test/fake-api";
import { PurchasingPage } from "./PurchasingPage";

const order = (over: Partial<PurchaseOrderSummaryView>): PurchaseOrderSummaryView => ({
  id: "order-1",
  reference: "PO-0001",
  supplierId: "supplier-1",
  supplierName: "Screwfix Trade",
  status: "Sent",
  expectedOn: "2026-12-10",
  createdAt: "2026-12-01T09:00:00.000Z",
  sentAt: null,
  createdByName: "Olivia Desk",
  lineCount: 1,
  totalCost: "10.0000",
  unpricedLines: 0,
  ...over,
});

const orders = [
  order({ id: "o1", reference: "PO-0001", totalCost: "300.0000" }),
  order({
    id: "o2",
    reference: "PO-0002",
    supplierId: "supplier-2",
    supplierName: "Wolseley",
    createdByName: "Priya Office",
    createdAt: "2026-12-05T09:00:00.000Z",
    totalCost: "50.0000",
  }),
  order({ id: "o3", reference: "PO-0003", totalCost: null, createdAt: "2026-12-03T09:00:00.000Z" }),
  order({ id: "o4", reference: "PO-0004", status: "Received", supplierName: "Old Merchant" }),
];

const supplier = (over: Partial<SupplierView>): SupplierView => ({
  id: "supplier-1",
  name: "Screwfix Trade",
  contactName: null,
  email: null,
  phone: null,
  notes: null,
  isActive: true,
  itemCount: 1,
  openOrderCount: 0,
  ...over,
});

function renderPurchasing(
  tab: string,
  overrides: Readonly<Record<string, unknown>>,
  recorded: RecordedRequest[] = [],
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role: "Office" })}
      apiClient={createFakeApiClient(overrides, (request) => recorded.push(request))}
    >
      <MemoryRouter initialEntries={[`/purchasing?tab=${tab}`]}>
        <Routes>
          <Route path="/purchasing" element={<PurchasingPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

const references = (): string[] =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0]?.textContent ?? "");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("finding an order", () => {
  it("narrows by supplier name or by who raised it, in any case", async () => {
    renderPurchasing("orders", { "/purchase-orders": { orders } });
    await screen.findByText("PO-0001");

    await userEvent.type(screen.getByLabelText("Search orders"), "wolseley");
    expect(references()).toEqual(["PO-0002"]);

    await userEvent.clear(screen.getByLabelText("Search orders"));
    await userEvent.type(screen.getByLabelText("Search orders"), "priya");
    expect(references()).toEqual(["PO-0002"]);
  });

  it("says nothing matched, and the Clear search button brings the list back", async () => {
    renderPurchasing("orders", { "/purchase-orders": { orders } });
    await screen.findByText("PO-0001");

    await userEvent.type(screen.getByLabelText("Search orders"), "zzz");
    expect(screen.getByText("No orders matched that search")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(references()).toHaveLength(3);
  });

  it("filters by supplier alongside the status buttons", async () => {
    renderPurchasing("orders", { "/purchase-orders": { orders } });
    await screen.findByText("PO-0001");

    await userEvent.click(screen.getByRole("combobox", { name: "Supplier" }));
    await userEvent.click(await screen.findByRole("option", { name: "Wolseley" }));
    expect(references()).toEqual(["PO-0002"]);

    await userEvent.click(screen.getByRole("button", { name: "Finished" }));
    expect(screen.getByText("No orders matched that search")).toBeVisible();
  });

  it("sorts by a column heading, flips on a second click and always leaves blanks last", async () => {
    renderPurchasing("orders", { "/purchase-orders": { orders } });
    await screen.findByText("PO-0001");
    /* Newest raised first until told otherwise. */
    expect(references()).toEqual(["PO-0002", "PO-0003", "PO-0001"]);

    await userEvent.click(screen.getByRole("button", { name: "Total" }));
    expect(references()).toEqual(["PO-0002", "PO-0001", "PO-0003"]);

    await userEvent.click(screen.getByRole("button", { name: "Total" }));
    expect(references()).toEqual(["PO-0001", "PO-0002", "PO-0003"]);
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

    /* A phone list has no column headings to click, so sorting has to live in a dropdown. */
    it("sorts from a Sort by dropdown instead of column headings", async () => {
      renderPurchasing("orders", { "/purchase-orders": { orders } });
      const list = await screen.findByRole("list", { name: "Purchase orders" });
      expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("PO-0002");

      await userEvent.click(screen.getByRole("combobox", { name: "Sort by" }));
      await userEvent.click(await screen.findByRole("option", { name: "Order" }));

      expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("PO-0001");
    });
  });
});

describe("finding a supplier", () => {
  const suppliers = [
    supplier({ id: "s1", name: "Screwfix Trade", contactName: "Sam Counter" }),
    supplier({ id: "s2", name: "Wolseley", phone: "0113 496 0000", itemCount: 9 }),
    supplier({ id: "s3", name: "Old Merchant", isActive: false }),
  ];

  it("leaves archived suppliers out until asked for", async () => {
    renderPurchasing("suppliers", { "/suppliers": { suppliers } });
    await screen.findByText("Screwfix Trade");
    expect(screen.queryByText("Old Merchant")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Archived" }));
    expect(screen.getByText("Old Merchant")).toBeVisible();
    expect(screen.queryByText("Wolseley")).toBeNull();
  });

  it("searches contact names and phone numbers, and sorts by how many parts", async () => {
    renderPurchasing("suppliers", { "/suppliers": { suppliers } });
    await screen.findByText("Screwfix Trade");

    await userEvent.type(screen.getByLabelText("Search suppliers"), "0113");
    expect(references()).toEqual(["Wolseley"]);

    await userEvent.clear(screen.getByLabelText("Search suppliers"));
    await userEvent.click(screen.getByRole("button", { name: "Parts" }));
    await userEvent.click(screen.getByRole("button", { name: "Parts" }));
    expect(references()).toEqual(["Wolseley", "Screwfix Trade"]);
  });
});

describe("finding a part to reorder", () => {
  const suggestedPart = (
    item: Pick<
      OrderSuggestionLineView,
      "itemId" | "itemName" | "itemReference" | "available" | "level" | "short"
    >,
    supplierId: string,
    supplierName: string,
    packSize: string,
    packCount: string,
    eachPrice: string | null,
  ): OrderSuggestionLineView => {
    const packId = `pack-${item.itemId}`;
    const packPrice = eachPrice === null ? null : String(Number(eachPrice) * Number(packSize));

    return {
      ...item,
      unit: "ea",
      onOrder: "0.000",
      packs: [
        {
          id: packId,
          name: null,
          label: `Pack of ${packSize}`,
          packSize,
          packPrice,
          eachPrice,
          supplierReference: `SUP-${item.itemId}`,
          supplierId,
          supplierName,
        },
      ],
      options: [
        {
          kind: "cheapest",
          supplierId,
          supplierName,
          lines: [{ packId, packs: packCount }],
          units: String(Number(packSize) * Number(packCount)),
          cost: packPrice === null ? null : String(Number(packPrice) * Number(packCount)),
        },
      ],
    };
  };

  const suggestions: OrderSuggestionsResponse = {
    groups: [
      {
        supplierId: "supplier-1",
        supplierName: "Screwfix Trade",
        lines: [
          suggestedPart(
            {
              itemId: "item-valve",
              itemReference: "ITM-0101",
              itemName: "22mm isolating valve",
              available: "2.000",
              level: "20.000",
              short: "18.000",
            },
            "supplier-1",
            "Screwfix Trade",
            "12",
            "2",
            "3.1000",
          ),
          suggestedPart(
            {
              itemId: "item-flux",
              itemReference: "ITM-0103",
              itemName: "Flux 100g",
              available: "3.000",
              level: "12.000",
              short: "9.000",
            },
            "supplier-1",
            "Screwfix Trade",
            "1",
            "9",
            null,
          ),
        ],
      },
      {
        supplierId: "supplier-2",
        supplierName: "Wolseley",
        lines: [
          suggestedPart(
            {
              itemId: "item-tape",
              itemReference: "ITM-0104",
              itemName: "PTFE tape",
              available: "0.000",
              level: "5.000",
              short: "5.000",
            },
            "supplier-2",
            "Wolseley",
            "1",
            "5",
            "0.8000",
          ),
        ],
      },
    ],
  };

  it("hides other suppliers' parts when one supplier is chosen", async () => {
    renderPurchasing("reorder", { "/purchasing/suggestions": suggestions });
    await screen.findByText("PTFE tape");

    await userEvent.click(screen.getByRole("combobox", { name: "Supplier" }));
    await userEvent.click(await screen.findByRole("option", { name: "Wolseley" }));

    expect(screen.getByText("PTFE tape")).toBeVisible();
    expect(screen.queryByText("Flux 100g")).toBeNull();
  });

  /*
   * A search that hid a chosen part and also dropped it from the order would
   * silently under-order, so the filter must only change what is shown.
   */
  it("still orders chosen parts that a search has hidden, and says so", async () => {
    const recorded: RecordedRequest[] = [];
    renderPurchasing(
      "reorder",
      { "/purchasing/suggestions": suggestions, "/purchase-orders/batch": { orders: [order({})] } },
      recorded,
    );
    await screen.findByText("PTFE tape");

    expect(screen.getByRole("button", { name: "Nothing chosen yet" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Use all recommendations" }));
    await userEvent.type(screen.getByLabelText("Search parts"), "sup-item-flux");
    expect(screen.queryByText("PTFE tape")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("2 chosen parts are hidden");

    await userEvent.click(screen.getByRole("button", { name: "Create 2 draft orders" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path === "/purchase-orders/batch")?.body).toEqual({
        orders: [
          {
            supplierId: "supplier-1",
            lines: [
              { packId: "pack-item-valve", packs: "2" },
              { packId: "pack-item-flux", packs: "9" },
            ],
          },
          { supplierId: "supplier-2", lines: [{ packId: "pack-item-tape", packs: "5" }] },
        ],
      }),
    );
  });
});
