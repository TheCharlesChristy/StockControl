import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JobDetailView, UserRole } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../../app/App";
import { createStubAuthClient } from "../../test/auth";
import { createFakeApiClient, testItem, testJob, type RecordedRequest } from "../../test/fake-api";
import { JobDetailPage } from "../JobDetailPage";

const onSite = {
  ...testJob.jobSiteStock[0]!,
  itemId: testItem.id,
  quantity: "6.000",
};
const openJob: JobDetailView = { ...testJob, jobSiteStock: [onSite] };
const finishedJob: JobDetailView = {
  ...openJob,
  finishedAt: "2026-12-07T10:00:00.000Z",
  finish: {
    finishedAt: "2026-12-07T10:00:00.000Z",
    finishedById: "user-engineer",
    finishedByName: "Sam Field",
    lines: [
      {
        itemId: testItem.id,
        itemReference: testItem.reference,
        itemName: "Hex bolt",
        unit: "ea",
        quantityUsed: "4.000",
        quantityPutBack: "1.000",
        quantityLeft: "1.000",
      },
    ],
  },
};

const places = {
  "/vans": {
    vans: [
      {
        id: "van-mine",
        code: "VAN-1",
        name: "Van 1",
        isActive: true,
        drivers: [],
        partsCount: 0,
        belowLevelCount: 0,
        lastTopUpAt: null,
      },
    ],
  },
};

function renderJob(
  role: UserRole,
  job: JobDetailView,
  recorded: RecordedRequest[] = [],
  extra: Readonly<Record<string, unknown>> = {},
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role })}
      apiClient={createFakeApiClient(
        { [`/jobs/${job.id}`]: { job }, ...places, ...extra },
        (request) => recorded.push(request),
      )}
    >
      <MemoryRouter initialEntries={[`/jobs/${job.id}`]}>
        <Routes>
          <Route path="/jobs/:jobId" element={<JobDetailPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

describe("putting stock back from a job site", () => {
  it("sends some of what is on site to the engineer's van", async () => {
    const recorded: RecordedRequest[] = [];
    renderJob("Engineer", openJob, recorded, { [`/jobs/${openJob.id}/put-back`]: {} });

    await userEvent.click(await screen.findByRole("button", { name: "Put back" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("combobox", { name: "Put it back into" });
    const quantity = within(dialog).getByRole("textbox", { name: "How many" });
    expect(quantity).toHaveValue("6");
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "2");
    await userEvent.click(within(dialog).getByRole("button", { name: "Put back" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path.endsWith("/put-back"))?.body).toEqual({
        itemId: testItem.id,
        quantity: "2",
        destinationLocationId: "van-mine",
      }),
    );
  });
});

describe("finishing a job", () => {
  it("asks what became of each part, reads it back, then sends one request", async () => {
    const recorded: RecordedRequest[] = [];
    renderJob("Engineer", openJob, recorded, {
      [`/jobs/${openJob.id}/finish`]: { job: finishedJob },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Finish job" }));
    const dialog = await screen.findByRole("dialog");
    const used = within(dialog).getByRole("textbox", { name: /^Used of/u });
    const putBack = within(dialog).getByRole("textbox", { name: /^Put back of/u });

    await userEvent.clear(used);
    await userEvent.type(used, "4");
    await userEvent.clear(putBack);
    await userEvent.type(putBack, "1");
    expect(within(dialog).getByText(/1 left on site/u)).toBeVisible();

    await userEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(await within(dialog).findByText(/4 used, 1 put back, 1 left on site/u)).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Finish job" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path.endsWith("/finish"))?.body).toEqual({
        destinationLocationId: "van-mine",
        lines: [{ itemId: testItem.id, used: "4", putBack: "1" }],
      }),
    );
  });

  it("will not go on while used and put back come to more than is on site", async () => {
    renderJob("Engineer", openJob);

    await userEvent.click(await screen.findByRole("button", { name: "Finish job" }));
    const dialog = await screen.findByRole("dialog");
    const used = within(dialog).getByRole("textbox", { name: /^Used of/u });
    await userEvent.clear(used);
    await userEvent.type(used, "9");

    expect(within(dialog).getByText("That is more than is on site.")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("shows the office who finished it and what was left, ready to close", async () => {
    renderJob("Office", finishedJob);

    const notice = await screen.findByTestId("ready-to-close");
    expect(notice).toHaveTextContent(/Sam Field finished this job/u);
    expect(notice).toHaveTextContent(/Hex bolt: 4 used, 1 put back, 1 left/u);
    expect(within(notice).getByRole("button", { name: "Close job" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Finish job" })).toBeNull();
  });

  it("does not offer Finish job once it has been finished", async () => {
    renderJob("Engineer", finishedJob);

    await screen.findByRole("heading", { name: finishedJob.name });
    expect(screen.queryByRole("button", { name: "Finish job" })).toBeNull();
  });
});
