import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JobSummaryView, StockRequestView } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../app/App";
import { createStubAuthClient } from "../test/auth";
import { createFakeApiClient, officeDashboard, testJob } from "../test/fake-api";
import { JobsPage } from "./JobsPage";
import { RequestsPage } from "./RequestsPage";

function Where(): React.ReactElement {
  const location = useLocation();

  return <p data-testid="where">{location.pathname}</p>;
}

const job = (patch: Partial<JobSummaryView>): JobSummaryView => ({
  id: testJob.id,
  number: testJob.number,
  name: testJob.name,
  customer: testJob.customer,
  status: "Open",
  jobSiteLocationId: testJob.jobSiteLocationId,
  openReservationCount: 1,
  assignees: [],
  createdAt: testJob.createdAt,
  closedAt: null,
  finishedAt: null,
  ...patch,
});

function renderJobs(jobs: readonly JobSummaryView[], route = "/jobs"): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role: "Office" })}
      apiClient={createFakeApiClient({ "/jobs": { jobs, total: jobs.length } })}
    >
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/jobs" element={<JobsPage />} />
          <Route path="/jobs/:jobId" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

describe("the Jobs page", () => {
  // Issue 374: only the job number was a link, so clicking anywhere else on the row did nothing.
  it("opens a job when its row is clicked, not just its number", async () => {
    renderJobs([job({ id: "job-7", number: "J-7", name: "Boiler swap" })]);

    await userEvent.click(await screen.findByText("Boiler swap"));

    expect(await screen.findByTestId("where")).toHaveTextContent("/jobs/job-7");
  });

  // Clicking the number itself is also a row click, which would otherwise navigate twice.
  it("follows the job number link once", async () => {
    renderJobs([job({ id: "job-7", number: "J-7" })]);

    await userEvent.click(await screen.findByRole("link", { name: "J-7" }));

    expect(await screen.findByTestId("where")).toHaveTextContent("/jobs/job-7");
  });

  // The status was once left to the filter alone, which hid it in the All list.
  it("says where each job has got to in a Status column", async () => {
    renderJobs([
      job({ id: "a", number: "J-1" }),
      job({ id: "b", number: "J-2", finishedAt: "2026-12-01T09:00:00Z" }),
      job({ id: "c", number: "J-3", status: "Closed", closedAt: "2026-12-02T09:00:00Z" }),
    ]);

    const table = await screen.findByRole("table", { name: "Jobs" });
    expect(within(table).getByRole("columnheader", { name: "Status" })).toBeVisible();
    for (const [number, status] of [
      ["J-1", "Open"],
      ["J-2", "To check"],
      ["J-3", "Closed"],
    ] as const) {
      const row = within(table).getByRole("link", { name: number }).closest("tr") as HTMLElement;
      expect(within(row).getByText(status)).toBeVisible();
    }
  });

  // Issue 375: an optional board with a column for each place a job can be.
  it("shows a board of open, to check and closed jobs on request", async () => {
    renderJobs(
      [
        job({ id: "a", number: "J-1", name: "Open one" }),
        job({ id: "b", number: "J-2", name: "Finished one", finishedAt: "2026-12-01T09:00:00Z" }),
        job({
          id: "c",
          number: "J-3",
          name: "Done one",
          status: "Closed",
          closedAt: "2026-12-02T09:00:00Z",
        }),
      ],
      "/jobs?view=board",
    );

    const open = await screen.findByRole("region", { name: "Open" });
    expect(within(open).getByText("Open one")).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "To check" })).getByText("Finished one"),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Closed" })).getByRole("link", { name: /J-3/u }),
    ).toHaveAttribute("href", "/jobs/c");
    expect(screen.queryByRole("table", { name: "Jobs" })).not.toBeInTheDocument();
  });

  it("switches between the list and the board", async () => {
    renderJobs([job({ name: "Open one" })]);

    await screen.findByRole("table", { name: "Jobs" });
    await userEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(await screen.findByRole("region", { name: "Closed" })).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "List" }));
    expect(await screen.findByRole("table", { name: "Jobs" })).toBeVisible();
  });
});

describe("the Stock requests page", () => {
  const request = (patch: Partial<StockRequestView>): StockRequestView => ({
    ...officeDashboard.pendingRequests[0]!,
    ...patch,
  });

  // Issue 373: "Requests" did not say they were requests for stock.
  it("sorts requests into Waiting, Approved and Rejected columns on the board", async () => {
    const rows = [
      request({ id: "r1", itemName: "Part 1", status: "Pending" }),
      request({ id: "r2", itemName: "Part 2", status: "Approved" }),
      request({ id: "r3", itemName: "Part 3", status: "Rejected" }),
    ];
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Office" })}
        apiClient={createFakeApiClient({
          "/stock-requests": { rows, total: 3, limit: 100, offset: 0 },
        })}
      >
        <MemoryRouter initialEntries={["/requests?view=board"]}>
          <RequestsPage />
        </MemoryRouter>
      </StockControlProviders>,
    );

    const waiting = await screen.findByRole("region", { name: "Waiting" });
    expect(within(waiting).getByText("Part 1")).toBeVisible();
    expect(within(waiting).getByRole("button", { name: "Approve" })).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Approved" })).getByText("Part 2"),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Rejected" })).getByText("Part 3"),
    ).toBeVisible();
  });
});
