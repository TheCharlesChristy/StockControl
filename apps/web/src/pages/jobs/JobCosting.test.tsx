import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  ItemDetailView,
  JobCostingView,
  JobDetailView,
  UserRole,
} from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StockControlProviders } from "../../app/App";
import { createStubAuthClient } from "../../test/auth";
import { createFakeApiClient, testItemDetail, testJob } from "../../test/fake-api";
import { ItemDetailPage } from "../ItemDetailPage";
import { JobDetailPage } from "../JobDetailPage";

const costing: JobCostingView = {
  materialsUsed: "184.6000",
  stillOnSite: "22.4000",
  partsWithoutCost: 1,
  lines: [
    {
      itemId: "item-a",
      itemReference: "ITM-0001",
      itemName: "15mm copper elbow",
      unit: "ea",
      quantity: "24.000",
      unitCost: "0.6200",
      cost: "14.8800",
      missingCost: false,
    },
    {
      itemId: "item-b",
      itemReference: "ITM-0002",
      itemName: "Fittings kit",
      unit: "ea",
      quantity: "1.000",
      unitCost: null,
      cost: null,
      missingCost: true,
    },
  ],
};

function renderJob(role: UserRole, job: JobDetailView): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role })}
      apiClient={createFakeApiClient({ [`/jobs/${job.id}`]: { job } })}
    >
      <MemoryRouter initialEntries={[`/jobs/${job.id}?tab=cost`]}>
        <Routes>
          <Route path="/jobs/:jobId" element={<JobDetailPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

function renderItem(role: UserRole, item: ItemDetailView): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role })}
      apiClient={createFakeApiClient({ [`/items/${item.id}`]: { item } })}
    >
      <MemoryRouter initialEntries={[`/inventory/${item.id}`]}>
        <Routes>
          <Route path="/inventory/:itemId" element={<ItemDetailPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("what a job's materials cost", () => {
  it("shows the totals and flags a part with no cost instead of counting it as free", async () => {
    renderJob("Office", { ...testJob, costing });

    expect(await screen.findByText("£184.60")).toBeInTheDocument();
    expect(screen.getByText("£22.40")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Materials used on this job" });
    expect(within(table).getByText("£0.62")).toBeInTheDocument();
    expect(within(table).getByText("No cost yet")).toBeInTheDocument();
    expect(screen.getByText(/not counted as free/u)).toBeInTheDocument();
  });

  /* The server sends null to an engineer; the screen must not invent a section. */
  it("shows no costs to an engineer", async () => {
    renderJob("Engineer", { ...testJob, costing: null });

    await screen.findByRole("heading", { name: testJob.name });
    expect(screen.queryByText("Materials cost")).not.toBeInTheDocument();
  });

  it("downloads the lines as a CSV", async () => {
    const created: Blob[] = [];
    vi.stubGlobal("URL", {
      createObjectURL: (blob: Blob) => {
        created.push(blob);
        return "blob:x";
      },
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderJob("Office", { ...testJob, costing });

    await userEvent.click(await screen.findByRole("button", { name: "Download CSV" }));

    await waitFor(() => expect(created).toHaveLength(1));
    const text = await created[0]!.text();
    expect(text).toContain("ITM-0001,15mm copper elbow,ea,24,0.6200,14.8800");
    expect(text).toContain("ITM-0002,Fittings kit,ea,1,,");
    vi.unstubAllGlobals();
  });

  it("says so when nothing has been used yet, and prints on request", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    renderJob("Office", {
      ...testJob,
      costing: { ...costing, partsWithoutCost: 0, lines: [] },
    });

    expect(await screen.findByText("Nothing has been used on this job yet.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalledOnce();
  });
});

describe("an item's cost box", () => {
  it("shows the usual cost, last paid and what the stock is worth", async () => {
    renderItem("Office", {
      ...testItemDetail,
      cost: {
        unitCost: "0.6200",
        lastPaidCost: "0.6400",
        lastPaidReference: "PO-0021",
        lastPaidAt: "2026-12-01T10:00:00.000Z",
        effectiveCost: "0.6200",
        stockWorth: "260.4000",
      },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Cost" }));

    expect(await screen.findByText("£0.62")).toBeInTheDocument();
    expect(screen.getByText("£0.64 (PO-0021)")).toBeInTheDocument();
    expect(screen.getByText("£260.40 for 420")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit usual cost" })).toBeInTheDocument();
  });

  it("warns when there is no cost at all", async () => {
    renderItem("Office", {
      ...testItemDetail,
      cost: {
        unitCost: null,
        lastPaidCost: null,
        lastPaidReference: null,
        lastPaidAt: null,
        effectiveCost: null,
        stockWorth: null,
      },
    });

    expect(await screen.findByText("Not set")).toBeInTheDocument();
    expect(screen.getByText("No cost yet")).toBeInTheDocument();
    expect(screen.getByText(/instead of counting it as free/u)).toBeInTheDocument();
  });

  it("is absent for an engineer", async () => {
    renderItem("Engineer", { ...testItemDetail, cost: null });

    await screen.findByRole("heading", { name: testItemDetail.name });
    expect(screen.queryByRole("heading", { name: "Cost" })).not.toBeInTheDocument();
  });
});
