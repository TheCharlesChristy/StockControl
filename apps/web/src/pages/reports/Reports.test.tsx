import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReportView, UserRole } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StockControlProviders } from "../../app/App";
import { sectionsForUser } from "../../navigation";
import { createStubAuthClient } from "../../test/auth";
import { createFakeApiClient, type RecordedRequest } from "../../test/fake-api";
import { ReportPage } from "./ReportPage";
import { ReportsPage } from "./ReportsPage";

const stockValue: ReportView = {
  id: "stock-value",
  title: "What the stock is worth",
  description: "What is on the shelves and in vans right now.",
  from: null,
  to: null,
  columns: [
    { key: "location", label: "Location", kind: "text" },
    { key: "quantity", label: "Quantity", kind: "quantity" },
    { key: "worth", label: "Worth (GBP)", kind: "money" },
  ],
  rows: [
    ["MAIN Main store", "34.000", "21.0800"],
    ["MAIN Main store", "8.000", ""],
  ],
  totals: ["Total", "", "21.0800"],
  notes: ["1 line has no cost yet, so it is left out of the total."],
  truncated: false,
};

const movements: ReportView = {
  id: "movements",
  title: "Every stock change",
  description: "Every ledger entry.",
  from: "2026-09-10",
  to: "2026-12-08",
  columns: [
    { key: "item", label: "Item", kind: "text" },
    { key: "quantity", label: "Quantity", kind: "quantity" },
  ],
  rows: [['=HYPERLINK("x")', "-5"]],
  totals: null,
  notes: ["Only the newest 20000 entries are shown. Choose a shorter period to see the rest."],
  truncated: true,
};

function renderReport(
  id: string,
  overrides: Readonly<Record<string, unknown>>,
  recorded: RecordedRequest[] = [],
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role: "Office" })}
      apiClient={createFakeApiClient(overrides, (request) => recorded.push(request))}
    >
      <MemoryRouter initialEntries={[`/reports/${id}`]}>
        <Routes>
          <Route path="/reports/:reportId" element={<ReportPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("who sees reports", () => {
  it("is in the menu for the office and admin only", () => {
    const labels = (role: UserRole): readonly string[] =>
      sectionsForUser({ role }).map((section) => section.label);

    expect(labels("Engineer")).not.toContain("Reports");
    expect(labels("Office")).toContain("Reports");
    expect(labels("Admin")).toContain("Reports");
  });
});

describe("the reports hub", () => {
  it("lists each report with what it answers", async () => {
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Office" })}
        apiClient={createFakeApiClient({
          "/reports": {
            reports: [
              {
                id: "usage",
                title: "What gets used",
                description: "What is used.",
                usesDates: true,
              },
            ],
          },
        })}
      >
        <MemoryRouter initialEntries={["/reports"]}>
          <Routes>
            <Route path="/reports" element={<ReportsPage />} />
          </Routes>
        </MemoryRouter>
      </StockControlProviders>,
    );

    const list = await screen.findByRole("list", { name: "Reports" });
    expect(within(list).getByRole("link", { name: /What gets used/u })).toHaveAttribute(
      "href",
      "/reports/usage",
    );
  });
});

describe("a report", () => {
  it("shows money as pounds, a missing cost as a dash, and the totals row", async () => {
    renderReport("stock-value", {
      "/reports/stock-value": { report: stockValue },
      "/locations": { locations: [] },
    });

    const table = await screen.findByRole("table", { name: "What the stock is worth" });
    expect(within(table).getAllByText("£21.08")).toHaveLength(2);
    expect(within(table).getByText("–")).toBeInTheDocument();
    expect(screen.getByText(/left out of the total/u)).toBeInTheDocument();
  });

  it("downloads exactly what is shown, totals included", async () => {
    const created: Blob[] = [];
    vi.stubGlobal("URL", {
      createObjectURL: (blob: Blob) => {
        created.push(blob);
        return "blob:x";
      },
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderReport("stock-value", {
      "/reports/stock-value": { report: stockValue },
      "/locations": { locations: [] },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Download CSV" }));

    await waitFor(() => expect(created).toHaveLength(1));
    const text = await created[0]!.text();
    expect(text).toContain("Location,Quantity,Worth (GBP)");
    expect(text).toContain("MAIN Main store,34.000,21.0800");
    expect(text).toContain("Total,,21.0800");
  });

  /*
   * An item name that starts like a formula must reach the spreadsheet as text,
   * and a negative quantity must still be a number.
   */
  it("neutralises a formula in a cell and warns when the table was cut short", async () => {
    const created: Blob[] = [];
    vi.stubGlobal("URL", {
      createObjectURL: (blob: Blob) => {
        created.push(blob);
        return "blob:x";
      },
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderReport("movements", { "/reports/movements": { report: movements } });

    expect(await screen.findByText(/This table is not complete/u)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Download CSV" }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(await created[0]!.text()).toContain('"\'=HYPERLINK(""x"")",-5');
  });

  it("asks the server for the dates chosen", async () => {
    const recorded: RecordedRequest[] = [];
    renderReport("movements", { "/reports/movements": { report: movements } }, recorded);

    const from = await screen.findByLabelText("From");
    fireEvent.change(from, { target: { value: "2026-11-01" } });

    await waitFor(() =>
      expect(
        recorded.filter((request) => request.path === "/reports/movements").length,
      ).toBeGreaterThan(1),
    );
  });

  /*
   * Movements can hold 20,000 rows. Putting them all in the page froze phones and
   * made a screen over 100,000 px tall, so the table shows 50 at a time.
   */
  it("shows a long report 50 rows at a time, keeps the totals, and can show all", async () => {
    const rows = Array.from({ length: 120 }, (_, index) => [`Part ${String(index + 1)}`, "1"]);
    renderReport("stock-value", {
      "/reports/stock-value": {
        report: {
          ...movements,
          id: "stock-value",
          rows,
          totals: ["Total", "120"],
          truncated: false,
          notes: [],
        },
      },
      "/locations": { locations: [] },
    });

    const table = await screen.findByRole("table", { name: "Every stock change" });
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 50 + 1);
    expect(screen.getByText("Showing 1 to 50 of 120 rows")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Go to page 3" }));
    expect(screen.getByText("Showing 101 to 120 of 120 rows")).toBeInTheDocument();
    expect(within(table).getByText("Part 120")).toBeInTheDocument();
    expect(within(table).getByText("Total")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show all rows" }));
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 120 + 1);
  });

  it("prints every row, not just the page on screen", async () => {
    const rows = Array.from({ length: 80 }, (_, index) => [`Part ${String(index + 1)}`, "1"]);
    const rowsAtPrint: number[] = [];
    vi.spyOn(window, "print").mockImplementation(() => {
      rowsAtPrint.push(screen.getAllByRole("row").length);
    });
    renderReport("stock-value", {
      "/reports/stock-value": {
        report: {
          ...movements,
          id: "stock-value",
          rows,
          totals: null,
          truncated: false,
          notes: [],
        },
      },
      "/locations": { locations: [] },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Print" }));

    expect(rowsAtPrint).toEqual([1 + 80]);
  });

  /*
   * Found on a real flow: after Print the table stayed unpaged until a reload, which
   * is the 100,000 px page the paging exists to avoid.
   */
  it("goes back to 50 at a time once printing is over", async () => {
    const rows = Array.from({ length: 80 }, (_, index) => [`Part ${String(index + 1)}`, "1"]);
    vi.spyOn(window, "print").mockImplementation(() => undefined);
    renderReport("stock-value", {
      "/reports/stock-value": {
        report: {
          ...movements,
          id: "stock-value",
          rows,
          totals: null,
          truncated: false,
          notes: [],
        },
      },
      "/locations": { locations: [] },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Print" }));
    expect(screen.getAllByRole("row")).toHaveLength(1 + 80);

    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });

    expect(screen.getAllByRole("row")).toHaveLength(1 + 50);
  });

  it("says so when there is nothing to show", async () => {
    renderReport("usage", {
      "/reports/usage": {
        report: { ...movements, id: "usage", rows: [], truncated: false, notes: [] },
      },
    });

    expect(await screen.findByText("Nothing to show")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeDisabled();
  });

  it("does not make up a report that does not exist", async () => {
    renderReport("nonsense", {});

    expect(await screen.findByText("That report does not exist")).toBeInTheDocument();
  });
});
