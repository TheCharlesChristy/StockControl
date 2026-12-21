import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { VanDetailView, VanSummaryView } from "@stockcontrol/contracts";
import type { UserRole } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../app/App";
import { createStubAuthClient } from "../test/auth";
import { createFakeApiClient, type RecordedRequest } from "../test/fake-api";
import { VanDetailPage } from "./VanDetailPage";
import { VansPage } from "./VansPage";

const summary: VanSummaryView = {
  id: "van-1",
  code: "VAN-1",
  name: "Van 1",
  isActive: true,
  drivers: [{ userId: "user-engineer", displayName: "Sam Field" }],
  partsCount: 3,
  belowLevelCount: 2,
  lastTopUpAt: "2026-12-01T09:00:00.000Z",
};

const detail: VanDetailView = {
  ...summary,
  lines: [
    {
      itemId: "item-valve",
      itemReference: "ITM-0101",
      itemName: "22mm isolating valve",
      unit: "ea",
      quantity: "2.000",
      level: "8.000",
      shortfall: "6.000",
      belowLevel: true,
    },
    {
      itemId: "item-filter",
      itemReference: "ITM-0102",
      itemName: "Boiler filter",
      unit: "ea",
      quantity: "0.000",
      level: "3.000",
      shortfall: "3.000",
      belowLevel: true,
    },
    {
      itemId: "item-tape",
      itemReference: "ITM-0103",
      itemName: "PTFE tape",
      unit: "ea",
      quantity: "18.000",
      level: "20.000",
      shortfall: "0.000",
      belowLevel: false,
    },
  ],
};

function renderVans(
  role: UserRole,
  overrides: Readonly<Record<string, unknown>>,
  recorded: RecordedRequest[] = [],
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role })}
      apiClient={createFakeApiClient(overrides, (request) => recorded.push(request))}
    >
      <MemoryRouter initialEntries={["/vans"]}>
        <Routes>
          <Route path="/vans" element={<VansPage />} />
          <Route path="/vans/:vanId" element={<VanDetailPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

const served = { "/vans": { vans: [summary] }, "/vans/van-1": { van: detail } };

describe("the vans page for the office", () => {
  it("lists each van with who drives it and how many parts are short", async () => {
    renderVans("Office", served);

    const table = await screen.findByRole("table", { name: "Vans" });
    const row = within(table).getByText("Van 1").closest("tr") as HTMLElement;

    expect(within(row).getByText("Sam Field")).toBeVisible();
    expect(within(row).getByText("2")).toBeVisible();
    expect(within(row).getByRole("link", { name: "Van 1" })).toHaveAttribute("href", "/vans/van-1");
  });

  it("creates a van from a name and opens it", async () => {
    const recorded: RecordedRequest[] = [];
    renderVans("Office", { ...served, "/vans": { vans: [summary], van: detail } }, recorded);

    await userEvent.click(await screen.findByRole("button", { name: "New van" }));
    await userEvent.type(screen.getByLabelText(/Van name/u), "Van 2");
    await userEvent.click(screen.getByRole("button", { name: "Create van" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.method === "POST")?.body).toMatchObject({
        name: "Van 2",
      }),
    );
  });

  it("offers a first van when there are none", async () => {
    renderVans("Admin", { "/vans": { vans: [] } });

    expect(await screen.findByText("No vans yet")).toBeVisible();
  });
});

describe("finding a van", () => {
  const vans: VanSummaryView[] = [
    summary,
    {
      ...summary,
      id: "van-2",
      code: "VAN-2",
      name: "Van 2",
      drivers: [{ userId: "user-2", displayName: "Priya Pipe" }],
      partsCount: 9,
      belowLevelCount: 0,
      lastTopUpAt: "2026-12-05T09:00:00.000Z",
    },
    { ...summary, id: "van-3", code: "VAN-3", name: "Old van", isActive: false, drivers: [] },
  ];

  const names = (): string[] =>
    within(screen.getByRole("table", { name: "Vans" }))
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent ?? "");

  it("leaves retired vans out until asked for", async () => {
    renderVans("Office", { "/vans": { vans } });
    await screen.findByText("Van 2");
    expect(screen.queryByText("Old van")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Retired" }));
    expect(names()).toEqual(["Old vanRetired"]);
  });

  it("finds a van by the engineer who drives it", async () => {
    renderVans("Office", { "/vans": { vans } });
    await screen.findByText("Van 2");

    await userEvent.type(screen.getByLabelText("Search vans"), "priya");
    expect(names()).toEqual(["Van 2"]);

    await userEvent.clear(screen.getByLabelText("Search vans"));
    await userEvent.type(screen.getByLabelText("Search vans"), "nobody");
    expect(screen.getByText("No vans matched that search")).toBeVisible();
  });

  it("shows only vans that are short of stock", async () => {
    renderVans("Office", { "/vans": { vans } });
    await screen.findByText("Van 2");

    await userEvent.click(
      screen.getByRole("button", { name: "Show only vans that are short of stock" }),
    );
    expect(names()).toEqual(["Van 1"]);
  });

  it("sorts by last topped up, newest first, then flips", async () => {
    renderVans("Office", { "/vans": { vans } });
    await screen.findByText("Van 2");
    expect(names()).toEqual(["Van 1", "Van 2"]);

    await userEvent.click(screen.getByRole("button", { name: "Last topped up" }));
    expect(names()).toEqual(["Van 2", "Van 1"]);
    await userEvent.click(screen.getByRole("button", { name: "Last topped up" }));
    expect(names()).toEqual(["Van 1", "Van 2"]);
  });

  /* An engineer only ever sees their own van, so the office's controls must not appear for them. */
  it("keeps the search and sort controls off an engineer's own van", async () => {
    renderVans("Engineer", { "/vans": { vans: [summary] }, "/vans/van-1": { van: detail } });
    await screen.findByRole("heading", { name: "Van 1" });

    expect(screen.queryByLabelText("Search vans")).toBeNull();
  });
});

describe("the vans page for an engineer", () => {
  it("shows what the van is short of, against its usual level", async () => {
    renderVans("Engineer", served);

    expect(await screen.findByText("22mm isolating valve")).toBeVisible();
    const short = screen.getByRole("list", { name: "What Van 1 is short of" });
    expect(within(short).getAllByRole("listitem")).toHaveLength(2);
    expect(within(short).getByRole("link", { name: /22mm isolating valve/u })).toHaveTextContent(
      "2 of 8",
    );
    expect(screen.queryByText("PTFE tape")).toBeNull();
    expect(screen.queryByRole("button", { name: "New van" })).toBeNull();
  });

  it("sends the gaps as one request for the van, with quantities and lines they changed", async () => {
    const recorded: RecordedRequest[] = [];
    renderVans("Engineer", { ...served, "/stock-requests/basket": { requests: [] } }, recorded);

    await userEvent.click(
      await screen.findByRole("button", { name: "Ask for all 2 to be topped up" }),
    );
    const dialog = await screen.findByRole("dialog");
    const valve = within(dialog).getByRole("textbox", { name: "Quantity of 22mm isolating valve" });
    await userEvent.clear(valve);
    await userEvent.type(valve, "4");
    await userEvent.click(within(dialog).getByRole("button", { name: "Leave out Boiler filter" }));
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Send to the office \(1\)/u }),
    );

    await waitFor(() =>
      expect(recorded.find((request) => request.path === "/stock-requests/basket")?.body).toEqual({
        vanId: "van-1",
        lines: [{ itemId: "item-valve", quantity: "4" }],
      }),
    );
    expect(await screen.findByText(/Sent to the office/u)).toBeVisible();
  });

  /*
   * A phone set to a comma-decimal language types "1,5" from its keypad. The
   * Send button used to stay disabled for it with no message.
   */
  it("accepts a comma as the decimal point in a quantity", async () => {
    const recorded: RecordedRequest[] = [];
    renderVans("Engineer", { ...served, "/stock-requests/basket": { requests: [] } }, recorded);

    await userEvent.click(
      await screen.findByRole("button", { name: "Ask for all 2 to be topped up" }),
    );
    const dialog = await screen.findByRole("dialog");
    const valve = within(dialog).getByRole("textbox", { name: "Quantity of 22mm isolating valve" });
    await userEvent.clear(valve);
    await userEvent.type(valve, "1,5");

    expect(valve).toHaveValue("1.5");
    const send = within(dialog).getByRole("button", { name: /Send to the office/u });
    expect(send).toBeEnabled();
    await userEvent.click(send);

    await waitFor(() =>
      expect(
        recorded.find((request) => request.path === "/stock-requests/basket")?.body,
      ).toMatchObject({
        lines: expect.arrayContaining([{ itemId: "item-valve", quantity: "1.5" }]) as unknown,
      }),
    );
  });

  it("says plainly when no van is assigned", async () => {
    renderVans("Engineer", { "/vans": { vans: [] } });

    expect(await screen.findByText("No van is assigned to you")).toBeVisible();
  });
});

describe("a van's own page", () => {
  it("shows the engineer what it holds against what it should", async () => {
    renderVans("Engineer", served);
    await userEvent.click(await screen.findByRole("link", { name: "Everything in it" }));

    const parts = await screen.findByRole("list", { name: "Parts in this van" });
    expect(within(parts).getByText("PTFE tape")).toBeVisible();
    expect(within(parts).getByRole("link", { name: /22mm isolating valve/u })).toHaveTextContent(
      "2 of 8",
    );
    expect(screen.queryByRole("button", { name: "Usual levels" })).toBeNull();
  });

  it("gives the office the controls for drivers and usual levels", async () => {
    renderVans("Office", served);
    await userEvent.click(await screen.findByRole("link", { name: "Van 1" }));

    expect(await screen.findByRole("button", { name: "Drivers" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Usual levels" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Retire this van" })).toBeVisible();
  });
});

describe("what the office can change on a van", () => {
  const officeServed = {
    ...served,
    "/users": {
      users: [
        { id: "user-engineer", displayName: "Sam Field", role: "Engineer", isActive: true },
        { id: "user-two", displayName: "Pat Fixer", role: "Engineer", isActive: true },
      ],
    },
    "/vans/van-1/drivers": { van: detail },
    "/vans/van-1/levels": { van: detail },
  };

  it("saves who drives it", async () => {
    const recorded: RecordedRequest[] = [];
    renderVans("Office", officeServed, recorded);
    await userEvent.click(await screen.findByRole("link", { name: "Van 1" }));

    await userEvent.click(await screen.findByRole("button", { name: "Drivers" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(await within(dialog).findByRole("checkbox", { name: "Pat Fixer" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save drivers" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path === "/vans/van-1/drivers")?.body).toEqual({
        userIds: ["user-engineer", "user-two"],
      }),
    );
    expect(await screen.findByText("Drivers saved.")).toBeVisible();
  });

  it("changes a usual level and saves the lot", async () => {
    const recorded: RecordedRequest[] = [];
    renderVans("Office", officeServed, recorded);
    await userEvent.click(await screen.findByRole("link", { name: "Van 1" }));

    await userEvent.click(await screen.findByRole("button", { name: "Usual levels" }));
    const dialog = await screen.findByRole("dialog");
    const valve = within(dialog).getByRole("textbox", {
      name: "Usual level of 22mm isolating valve",
    });
    await userEvent.clear(valve);
    await userEvent.type(valve, "10");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save levels" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path === "/vans/van-1/levels")?.body).toMatchObject(
        {
          levels: expect.arrayContaining([{ itemId: "item-valve", level: "10" }]),
        },
      ),
    );
  });

  it("retires a van with one press", async () => {
    const recorded: RecordedRequest[] = [];
    renderVans("Office", { ...officeServed, "/vans/van-1": { van: detail } }, recorded);
    await userEvent.click(await screen.findByRole("link", { name: "Van 1" }));

    await userEvent.click(await screen.findByRole("button", { name: "Retire this van" }));

    await waitFor(() =>
      expect(
        recorded.find((request) => request.method === "PATCH" && request.path === "/vans/van-1")
          ?.body,
      ).toEqual({ isActive: false }),
    );
  });
});
