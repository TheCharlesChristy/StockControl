import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  StocktakeDetailView,
  StocktakeLineView,
  StocktakeSummaryView,
  UserRole,
} from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../app/App";
import { createStubAuthClient } from "../test/auth";
import { createFakeApiClient, testItem, type RecordedRequest } from "../test/fake-api";
import { StocktakePage } from "./StocktakePage";
import { StocktakesPage } from "./stocktake/StocktakesPage";
import { UnderCountNotice } from "./stocktake/UnderCountNotice";

const line = (overrides: Partial<StocktakeLineView>): StocktakeLineView => ({
  itemId: "item-valve",
  itemReference: "CT-0001",
  itemName: "22mm isolating valve",
  unit: "ea",
  counted: null,
  expected: null,
  difference: null,
  value: null,
  movedSinceCounted: false,
  firstCounted: null,
  adjusted: false,
  ...overrides,
});

const summary: StocktakeSummaryView = {
  id: "st-1",
  reference: "ST-0001",
  locationId: "van-1",
  locationCode: "VAN-1",
  locationName: "Van 1",
  locationKind: "Van",
  status: "Counting",
  startedAt: "2026-12-08T09:00:00.000Z",
  startedByName: "Olivia Desk",
  finishedAt: null,
  finishedByName: null,
  postedAt: null,
  countedLines: 1,
  totalLines: 3,
};

const counting: StocktakeDetailView = {
  ...summary,
  note: null,
  canReview: true,
  canPost: false,
  netValue: null,
  unpricedCount: 0,
  lines: [
    line({ itemId: "item-valve", itemName: "22mm isolating valve", counted: "6" }),
    line({ itemId: "item-tape", itemReference: "CT-0002", itemName: "PTFE tape" }),
    line({ itemId: "item-pipe", itemReference: "CT-0003", itemName: "15mm copper pipe" }),
  ],
};

const reviewing: StocktakeDetailView = {
  ...counting,
  status: "InReview",
  countedLines: 3,
  finishedByName: "Sam Field",
  finishedAt: "2026-12-08T10:00:00.000Z",
  canPost: true,
  netValue: "-9.4000",
  unpricedCount: 1,
  lines: [
    line({
      itemId: "item-valve",
      itemName: "22mm isolating valve",
      counted: "6",
      expected: "7",
      difference: "-1",
      value: "-29.0000",
    }),
    line({
      itemId: "item-tape",
      itemReference: "CT-0002",
      itemName: "PTFE tape",
      counted: "3",
      expected: "0",
      difference: "3",
      value: null,
    }),
    line({
      itemId: "item-pipe",
      itemReference: "CT-0003",
      itemName: "15mm copper pipe",
      counted: "24",
      expected: "26",
      difference: "-2",
      value: "-9.8000",
      movedSinceCounted: true,
    }),
    line({
      itemId: "item-clip",
      itemReference: "CT-0004",
      itemName: "Pipe clip",
      counted: "50",
      expected: "50",
      difference: "0",
    }),
  ],
};

function renderCount(
  role: UserRole,
  overrides: Readonly<Record<string, unknown>>,
  recorded: RecordedRequest[] = [],
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role })}
      apiClient={createFakeApiClient(overrides, (request) => recorded.push(request))}
    >
      <MemoryRouter initialEntries={["/stocktakes/st-1"]}>
        <Routes>
          <Route path="/stocktakes" element={<StocktakesPage />} />
          <Route path="/stocktakes/:stocktakeId" element={<StocktakePage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

describe("counting a store or van", () => {
  it("lists what the ledger expects without ever showing the expected number", async () => {
    renderCount("Engineer", { "/stocktakes/st-1": { stocktake: counting } });

    expect(await screen.findByText("1 of 3 counted")).toBeVisible();
    expect(screen.getByText("22mm isolating valve")).toBeVisible();
    expect(screen.getByText("PTFE tape")).toBeVisible();
    expect(screen.queryByText(/expected/iu)).toBeNull();
  });

  it("saves one count and shows it on the list at once", async () => {
    const recorded: RecordedRequest[] = [];
    renderCount(
      "Engineer",
      {
        "/stocktakes/st-1": { stocktake: counting },
        "/stocktakes/st-1/lines/item-tape": {
          line: line({ itemId: "item-tape", itemName: "PTFE tape", counted: "4" }),
          countedLines: 2,
          totalLines: 3,
        },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: /PTFE tape, not counted/u }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByRole("textbox", { name: "Quantity" }), "4");
    await userEvent.click(within(sheet).getByRole("button", { name: "Save count" }));

    expect(await screen.findByText("2 of 3 counted")).toBeVisible();
    expect(screen.getByRole("button", { name: /PTFE tape, counted 4/u })).toBeVisible();
    expect(
      recorded.find((request) => request.method === "PUT" && request.path.endsWith("item-tape"))
        ?.body,
    ).toEqual({ quantity: "4" });
  });

  it("treats none here as a count of zero, not as an empty box", async () => {
    const recorded: RecordedRequest[] = [];
    renderCount(
      "Engineer",
      {
        "/stocktakes/st-1": { stocktake: counting },
        "/stocktakes/st-1/lines/item-tape": {
          line: line({ itemId: "item-tape", itemName: "PTFE tape", counted: "0" }),
          countedLines: 2,
          totalLines: 3,
        },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: /PTFE tape, not counted/u }));
    await userEvent.click(await screen.findByRole("button", { name: "None here (0)" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.method === "PUT")?.body).toEqual({ quantity: "0" }),
    );
  });

  it("steps the quantity up and down and refuses text", async () => {
    renderCount("Engineer", { "/stocktakes/st-1": { stocktake: counting } });

    await userEvent.click(await screen.findByRole("button", { name: /PTFE tape, not counted/u }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(within(sheet).getByRole("button", { name: "One more" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "One more" }));
    expect(within(sheet).getByRole("textbox", { name: "Quantity" })).toHaveValue("2");
    await userEvent.click(within(sheet).getByRole("button", { name: "One fewer" }));
    expect(within(sheet).getByRole("textbox", { name: "Quantity" })).toHaveValue("1");

    await userEvent.clear(within(sheet).getByRole("textbox", { name: "Quantity" }));
    await userEvent.type(within(sheet).getByRole("textbox", { name: "Quantity" }), "lots");
    expect(within(sheet).getByRole("button", { name: "Save count" })).toBeDisabled();
  });

  it("shows the reason when a count is refused, and keeps the sheet open", async () => {
    renderCount("Engineer", {
      "/stocktakes/st-1": { stocktake: counting },
    });

    await userEvent.click(await screen.findByRole("button", { name: /PTFE tape, not counted/u }));
    await userEvent.type(await screen.findByRole("textbox", { name: "Quantity" }), "2");
    await userEvent.click(screen.getByRole("button", { name: "Save count" }));

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("narrows the list to parts not counted yet, and by search", async () => {
    renderCount("Engineer", { "/stocktakes/st-1": { stocktake: counting } });

    await screen.findByText("22mm isolating valve");
    await userEvent.click(screen.getByRole("switch", { name: "Only parts not counted yet" }));
    expect(screen.queryByText("22mm isolating valve")).toBeNull();

    await userEvent.type(screen.getByRole("textbox", { name: "Search this list" }), "copper");
    expect(screen.getByText("15mm copper pipe")).toBeVisible();
    expect(screen.queryByText("PTFE tape")).toBeNull();
  });

  it("explains that parts nobody counted are left alone before finishing", async () => {
    const recorded: RecordedRequest[] = [];
    renderCount(
      "Engineer",
      {
        "/stocktakes/st-1": { stocktake: counting },
        "/stocktakes/st-1/finish": {
          stocktake: { ...counting, status: "InReview", canReview: false },
        },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Finish counting" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/left exactly as it is in stock/u)).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Finish counting" }));

    expect(await screen.findByText(/Counting is finished/u)).toBeVisible();
    expect(recorded.some((request) => request.path === "/stocktakes/st-1/finish")).toBe(true);
    /* Once finished, a counter is shown their own figures and nothing of the ledger. */
    expect(screen.queryByRole("button", { name: "Cancel this count" })).toBeNull();
  });

  it("will not finish until something has been counted", async () => {
    renderCount("Engineer", {
      "/stocktakes/st-1": {
        stocktake: {
          ...counting,
          countedLines: 0,
          lines: counting.lines.map((entry) => ({ ...entry, counted: null })),
        },
      },
    });

    expect(await screen.findByRole("button", { name: "Finish counting" })).toBeDisabled();
  });

  it("adds a part that was not on the list by searching for it", async () => {
    renderCount("Office", {
      "/stocktakes/st-1": { stocktake: counting },
      "/stocktakes/st-1/lines/item-1": {
        line: line({ itemId: "item-1", itemName: testItem.name, counted: "2" }),
        countedLines: 2,
        totalLines: 4,
      },
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "Add a part that is not on the list" }),
    );
    await userEvent.type(await screen.findByRole("combobox", { name: "Find a part" }), "bolt");
    await userEvent.click(await screen.findByRole("option", { name: /hex bolt/u }));
    await userEvent.type(await screen.findByRole("textbox", { name: "Quantity" }), "2");
    await userEvent.click(screen.getByRole("button", { name: "Save count" }));

    expect(await screen.findByText("2 of 4 counted")).toBeVisible();
    expect(screen.getByText(testItem.name)).toBeVisible();
  });
});

describe("reviewing a finished count", () => {
  it("shows the office the differences, biggest value first, and the net value", async () => {
    renderCount("Office", { "/stocktakes/st-1": { stocktake: reviewing } });

    const table = await screen.findByRole("table", { name: "Count differences" });
    const rows = within(table).getAllByRole("row").slice(1);

    expect(rows[0]).toHaveTextContent("22mm isolating valve");
    expect(rows[0]).toHaveTextContent("-£29.00");
    expect(screen.getByText(/net -£9\.40/u)).toBeVisible();
    expect(screen.getByText(/1 with no cost, so not valued/u)).toBeVisible();
    /* Parts that match are tucked away until asked for. */
    expect(screen.queryByText("Pipe clip")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Show 1 that match/u }));
    expect(screen.getByText("Pipe clip")).toBeVisible();
  });

  it("gives no net value when none of the differences has a cost to value it with", async () => {
    renderCount("Office", {
      "/stocktakes/st-1": {
        stocktake: { ...reviewing, netValue: null, unpricedCount: 3 },
      },
    });

    expect(await screen.findByText(/3 differences$/u)).toBeVisible();
    expect(screen.queryByText(/net/u)).toBeNull();
  });

  it("will not let a part that moved after counting be ticked, and offers to count it again", async () => {
    const recorded: RecordedRequest[] = [];
    renderCount(
      "Office",
      {
        "/stocktakes/st-1": { stocktake: reviewing },
        "/stocktakes/st-1/recount": {
          stocktake: { ...counting, countedLines: 2 },
        },
      },
      recorded,
    );

    expect(await screen.findByText(/1 part moved after it was counted/u)).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: "Post the difference for 15mm copper pipe" }),
    ).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Count it again" }));

    expect(await screen.findByText(/open for counting again/u)).toBeVisible();
    expect(recorded.find((request) => request.path.endsWith("/recount"))?.body).toEqual({
      itemIds: ["item-pipe"],
    });
  });

  it("posts only the ticked differences, with a note", async () => {
    const recorded: RecordedRequest[] = [];
    renderCount(
      "Office",
      {
        "/stocktakes/st-1": { stocktake: reviewing },
        "/stocktakes/st-1/post": { stocktake: { ...reviewing, status: "Posted", canPost: false } },
      },
      recorded,
    );

    expect(await screen.findByRole("button", { name: "Post 2 adjustments" })).toBeEnabled();
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Post the difference for PTFE tape" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Post 1 adjustment" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(/Note/u), "Year end");
    await userEvent.click(within(dialog).getByRole("button", { name: "Post" }));

    expect(await screen.findByText(/Each difference is now an adjustment/u)).toBeVisible();
    expect(recorded.find((request) => request.path.endsWith("/post"))?.body).toEqual({
      itemIds: ["item-valve"],
      note: "Year end",
    });
  });

  it("stops the person who counted from posting, and says why", async () => {
    renderCount("Office", { "/stocktakes/st-1": { stocktake: { ...reviewing, canPost: false } } });

    expect(await screen.findByText(/somebody else needs to post it/u)).toBeVisible();
    expect(screen.getByRole("button", { name: /Post 2 adjustments/u })).toBeDisabled();
  });

  it("shows the refusal from the server in the dialog", async () => {
    renderCount("Office", { "/stocktakes/st-1": { stocktake: reviewing } });

    await userEvent.click(await screen.findByRole("button", { name: "Post 2 adjustments" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Post" }),
    );

    expect(await screen.findAllByRole("alert")).not.toHaveLength(0);
  });

  it("shows a posted count as history, with what was adjusted, and nothing left to do", async () => {
    renderCount("Office", {
      "/stocktakes/st-1": {
        stocktake: {
          ...reviewing,
          status: "Posted",
          canPost: false,
          note: "Year end",
          lines: reviewing.lines.map((entry) =>
            entry.itemId === "item-valve" ? { ...entry, adjusted: true } : entry,
          ),
        },
      },
    });

    expect(await screen.findByText("Note: Year end")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Post/u })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel this count" })).toBeNull();
  });
});

describe("cancelling a count", () => {
  it("closes it without touching stock and returns to the list", async () => {
    const recorded: RecordedRequest[] = [];
    renderCount(
      "Office",
      {
        "/stocktakes/st-1": { stocktake: counting },
        "/stocktakes/st-1/cancel": { stocktake: { ...counting, status: "Cancelled" } },
        "/stocktakes": { stocktakes: [] },
      },
      recorded,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Cancel this count" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel the count" }),
    );

    expect(await screen.findByText("No counts yet")).toBeVisible();
    expect(recorded.some((request) => request.path.endsWith("/cancel"))).toBe(true);
  });

  it("is not offered to an engineer", async () => {
    renderCount("Engineer", { "/stocktakes/st-1": { stocktake: counting } });

    await screen.findByText("1 of 3 counted");
    expect(screen.queryByRole("button", { name: "Cancel this count" })).toBeNull();
  });
});

describe("the list of counts", () => {
  const served = { "/stocktakes": { stocktakes: [summary] } };

  it("shows the office every count with its state and progress", async () => {
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Office" })}
        apiClient={createFakeApiClient(served)}
      >
        <MemoryRouter initialEntries={["/stocktakes"]}>
          <StocktakesPage />
        </MemoryRouter>
      </StockControlProviders>,
    );

    const table = await screen.findByRole("table", { name: "Stock counts" });
    expect(within(table).getByRole("link", { name: "ST-0001" })).toHaveAttribute(
      "href",
      "/stocktakes/st-1",
    );
    expect(within(table).getByText("1 of 3 counted")).toBeVisible();
    expect(within(table).getByText("Being counted")).toBeVisible();
  });

  it("starts a count of a chosen store and opens it", async () => {
    const recorded: RecordedRequest[] = [];
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Office" })}
        apiClient={createFakeApiClient(
          { ...served, "/stocktakes": { stocktakes: [summary], stocktake: counting } },
          (request) => recorded.push(request),
        )}
      >
        <MemoryRouter initialEntries={["/stocktakes"]}>
          <Routes>
            <Route path="/stocktakes" element={<StocktakesPage />} />
            <Route path="/stocktakes/:stocktakeId" element={<StocktakePage />} />
          </Routes>
        </MemoryRouter>
      </StockControlProviders>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Start a count" }));
    await userEvent.click(await screen.findByRole("combobox", { name: "Store or van" }));
    await userEvent.click(await screen.findByRole("option", { name: /Main store, aisle A/u }));
    await userEvent.click(screen.getByRole("button", { name: "Start counting" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.method === "POST")?.body).toEqual({
        locationId: "location-1",
      }),
    );
  });

  it("tells an engineer nothing is waiting when no van needs counting", async () => {
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Engineer" })}
        apiClient={createFakeApiClient({ "/stocktakes": { stocktakes: [] } })}
      >
        <MemoryRouter initialEntries={["/stocktakes"]}>
          <StocktakesPage />
        </MemoryRouter>
      </StockControlProviders>,
    );

    expect(await screen.findByText("Nothing to count")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start a count" })).toBeNull();
  });
});

describe("the notice on a place being counted", () => {
  const renderNotice = (underCount: readonly unknown[]): void => {
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Engineer" })}
        apiClient={createFakeApiClient({ "/stocktakes/under-count": { underCount } })}
      >
        <MemoryRouter>
          <UnderCountNotice locationId="van-1" />
        </MemoryRouter>
      </StockControlProviders>,
    );
  };

  it("links to the count and says bookings carry on", async () => {
    renderNotice([
      { stocktakeId: "st-1", reference: "ST-0001", locationId: "van-1", status: "Counting" },
    ]);

    expect(await screen.findByText(/Booking stock carries on as normal/u)).toBeVisible();
    expect(screen.getByRole("link", { name: "Open ST-0001" })).toHaveAttribute(
      "href",
      "/stocktakes/st-1",
    );
  });

  it("says a finished count is waiting for review", async () => {
    renderNotice([
      { stocktakeId: "st-1", reference: "ST-0001", locationId: "van-1", status: "InReview" },
    ]);

    expect(await screen.findByText(/waiting for the office to review/u)).toBeVisible();
  });

  it("says nothing about a place that is not being counted", async () => {
    renderNotice([
      { stocktakeId: "st-9", reference: "ST-0009", locationId: "other", status: "Counting" },
    ]);

    await waitFor(() => expect(screen.queryByRole("link")).toBeNull());
  });
});
