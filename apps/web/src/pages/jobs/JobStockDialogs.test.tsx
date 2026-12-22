import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JobDetailView, UserRole } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import type { ApiClient } from "../../api/ApiClient";
import { StockControlProviders } from "../../app/App";
import { createStubAuthClient } from "../../test/auth";
import { offlineHooks } from "../../test/offline";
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
    status: "Waiting",
    signedOff: null,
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
  configure: (api: ApiClient) => void = () => undefined,
): void {
  const api = createFakeApiClient(
    { [`/jobs/${job.id}`]: { job }, ...places, ...extra },
    (request) => recorded.push(request),
  );
  configure(api);

  render(
    <StockControlProviders authClient={createStubAuthClient({ role })} apiClient={api}>
      <MemoryRouter initialEntries={[`/jobs/${job.id}`]}>
        <Routes>
          <Route path="/jobs/:jobId" element={<JobDetailPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

/* Bringing stock back is the rarer move, so it lives in the line's "more" menu. */
async function bringBack(): Promise<void> {
  await userEvent.click(await screen.findByRole("button", { name: /^More for / }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Bring back to the store" }));
}

describe("putting stock back from a job site", () => {
  it("sends some of what is on site to the engineer's van", async () => {
    const recorded: RecordedRequest[] = [];
    renderJob("Engineer", openJob, recorded, { [`/jobs/${openJob.id}/put-back`]: {} });

    await bringBack();
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("combobox", { name: "Put it back into" });
    const quantity = within(dialog).getByRole("textbox", { name: "How many" });
    expect(quantity).toHaveValue("6");
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "2");
    await userEvent.click(within(dialog).getByRole("button", { name: "Bring back" }));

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

    await userEvent.click(await screen.findByRole("button", { name: "I've finished this job" }));
    const dialog = await screen.findByRole("dialog");
    const used = within(dialog).getByRole("textbox", { name: /^Used of/u });
    const putBack = within(dialog).getByRole("textbox", { name: /^Bring back of/u });

    await userEvent.clear(used);
    await userEvent.type(used, "4");
    await userEvent.clear(putBack);
    await userEvent.type(putBack, "1");
    expect(within(dialog).getByText(/1 left on site/u)).toBeVisible();

    await userEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(
      await within(dialog).findByText(/4 used, 1 brought back, 1 left on site/u),
    ).toBeVisible();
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

    await userEvent.click(await screen.findByRole("button", { name: "I've finished this job" }));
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
    expect(notice).toHaveTextContent(/waiting to be checked/u);
    expect(notice).toHaveTextContent(/Sam Field\s+finished this job/u);
    expect(notice).toHaveTextContent(/Hex bolt: 4 used, 1 brought back, 1 left/u);
    expect(within(notice).getByRole("button", { name: "Check and close" })).toBeVisible();
    expect(within(notice).getByRole("button", { name: "Send back" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Count what was used" })).toBeNull();
  });

  it("does not offer Finish job once it has been finished", async () => {
    renderJob("Engineer", finishedJob);

    await screen.findByRole("heading", { name: finishedJob.name });
    expect(screen.queryByRole("button", { name: "I've finished this job" })).toBeNull();
  });
});

/*
 * Presentation only, since the server refuses the same thing, but a button that
 * is bound to be refused is a worse screen than no button.
 */
describe("who is offered Finish job", () => {
  const notMine: JobDetailView = { ...openJob, assignees: [] };

  it("does not offer an engineer a job they are not assigned to", async () => {
    renderJob("Engineer", notMine);

    await screen.findByRole("heading", { name: notMine.name });
    expect(screen.queryByRole("button", { name: "I've finished this job" })).toBeNull();
  });

  it("lets the office finish a job on an engineer's behalf", async () => {
    renderJob("Office", notMine);

    expect(await screen.findByRole("button", { name: "Count what was used" })).toBeVisible();
  });
});

describe("sending a finish back", () => {
  it("asks for a reason and sends it", async () => {
    const recorded: RecordedRequest[] = [];
    renderJob("Office", finishedJob, recorded, {
      [`/jobs/${finishedJob.id}/send-back`]: { job: { ...openJob, events: [] } },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Send back" }));
    const dialog = await screen.findByRole("dialog");
    const send = within(dialog).getByRole("button", { name: "Send back" });
    expect(send).toBeDisabled();

    await userEvent.type(within(dialog).getByRole("textbox", { name: /Reason/u }), "Bolts left");
    await userEvent.click(send);

    await waitFor(() =>
      expect(recorded.find((request) => request.path.endsWith("/send-back"))?.body).toEqual({
        reason: "Bolts left",
      }),
    );
  });

  it("does not offer an engineer the sign-off", async () => {
    renderJob("Engineer", finishedJob);

    const notice = await screen.findByTestId("ready-to-close");
    expect(within(notice).queryByRole("button")).toBeNull();
  });
});

describe("reopening a closed job", () => {
  const closedJob: JobDetailView = {
    ...finishedJob,
    status: "Closed",
    closedAt: "2026-12-08T09:00:00.000Z",
    finish: {
      ...finishedJob.finish!,
      status: "SignedOff",
      signedOff: { at: "2026-12-08T09:00:00.000Z", actorName: "Dana Office" },
    },
    events: [
      { kind: "SignedOff", at: "2026-12-08T09:00:00.000Z", actorName: "Dana Office", note: null },
    ],
  };

  it("shows who signed it off and offers Reopen job to the office only", async () => {
    renderJob("Office", closedJob);

    expect(await screen.findByTestId("signed-off")).toHaveTextContent(
      /Dana Office checked and closed it/u,
    );
    await userEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(await screen.findByTestId("job-history")).toHaveTextContent(
      /Checked and closed by Dana Office/u,
    );
    expect(screen.getByRole("button", { name: "Reopen job" })).toBeVisible();
  });

  it("does not offer an engineer Reopen job", async () => {
    renderJob("Engineer", closedJob);

    await screen.findByRole("heading", { name: closedJob.name });
    expect(screen.queryByRole("button", { name: "Reopen job" })).toBeNull();
  });

  it("asks for a reason and sends it", async () => {
    const recorded: RecordedRequest[] = [];
    renderJob("Office", closedJob, recorded, {
      [`/jobs/${closedJob.id}/reopen`]: { job: openJob },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Reopen job" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: /Reason/u }), "Called back");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reopen job" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path.endsWith("/reopen"))?.body).toEqual({
        reason: "Called back",
      }),
    );
  });
});

describe("putting back and finishing with no signal", () => {
  /*
   * Nothing reaches the server and nothing is lost: the engineer finishes the
   * job in the basement and the phone keeps the finish until it can send it.
   */
  it("saves a put-back on the phone instead of failing", async () => {
    const hooks = offlineHooks();
    const recorded: RecordedRequest[] = [];
    renderJob("Engineer", openJob, recorded, {}, (api) => api.attachOffline(hooks));

    await bringBack();
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("combobox", { name: "Put it back into" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Bring back" }));

    await waitFor(() =>
      expect(hooks.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "put-back",
          path: `/jobs/${openJob.id}/put-back`,
          body: { itemId: testItem.id, quantity: "6", destinationLocationId: "van-mine" },
        }),
      ),
    );
    expect(recorded.some((request) => request.path.endsWith("/put-back"))).toBe(false);
  });

  // The job page's own Collect to site is what an engineer reaches for first, and
  // it used to be the one stock move that said "Could not reach StockControl".
  it("saves a collection to site on the phone instead of failing", async () => {
    const hooks = offlineHooks();
    const recorded: RecordedRequest[] = [];
    renderJob("Engineer", openJob, recorded, {}, (api) => api.attachOffline(hooks));

    await userEvent.click(await screen.findByRole("button", { name: /^More for / }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Take from another store" }));
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Take to site" });
    await waitFor(() => expect(submit).toBeEnabled());
    await userEvent.click(submit);

    await waitFor(() =>
      expect(hooks.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "collect",
          path: expect.stringMatching(/^\/reservations\/.+\/collect$/u) as string,
          body: {
            sourceLocationId: expect.any(String) as string,
            quantity: expect.any(String) as string,
          },
        }),
      ),
    );
    expect(recorded.some((request) => request.path.endsWith("/collect"))).toBe(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("saves a finished job on the phone instead of failing", async () => {
    const hooks = offlineHooks();
    renderJob("Engineer", openJob, [], {}, (api) => api.attachOffline(hooks));

    await userEvent.click(await screen.findByRole("button", { name: "I've finished this job" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    await userEvent.click(await within(dialog).findByRole("button", { name: "Finish job" }));

    await waitFor(() =>
      expect(hooks.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "finish", path: `/jobs/${openJob.id}/finish` }),
      ),
    );
  });
});
