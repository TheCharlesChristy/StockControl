import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JobDetailView, UserRole } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, type ApiClient } from "../../api/ApiClient";
import { StockControlProviders } from "../../app/App";
import { createStubAuthClient } from "../../test/auth";
import { createFakeApiClient, testJob } from "../../test/fake-api";
import { offlineHooks } from "../../test/offline";
import { setDesktopViewport } from "../../test/setup";
import { JobDetailPage } from "../JobDetailPage";

const [bolt] = testJob.reservations;
const cable = {
  ...bolt!,
  id: "reservation-2",
  itemId: "item-2",
  itemReference: "ITM-0002",
  itemName: "Twin and earth cable",
  unit: "m",
  quantityReserved: "25.000",
  quantityCollected: "0.000",
  quantityOutstanding: "25.000",
  stores: [{ locationId: "location-4", code: "BULK-04", name: "Racking", quantity: "90.000" }],
};
const twoParts: JobDetailView = { ...testJob, reservations: [bolt!, cable] };

function renderJob(
  job: JobDetailView,
  { role = "Engineer", search = "" }: { readonly role?: UserRole; readonly search?: string } = {},
): ApiClient {
  const api = createFakeApiClient({ [`/jobs/${job.id}`]: { job } });

  render(
    <StockControlProviders authClient={createStubAuthClient({ role })} apiClient={api}>
      <MemoryRouter initialEntries={[`/jobs/${job.id}${search}`]}>
        <Routes>
          <Route path="/jobs/:jobId" element={<JobDetailPage />} />
          <Route path="/inventory/:itemId" element={<p>The part page</p>} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );

  return api;
}

const tick = async (name: string): Promise<void> =>
  userEvent.click(await screen.findByRole("checkbox", { name }));

describe("the picking list", () => {
  it("asks for a tick before it offers to take anything", async () => {
    renderJob(twoParts);

    expect(await screen.findByRole("button", { name: "Tick what you pick up" })).toBeDisabled();
    await tick(bolt!.itemName);
    expect(screen.getByRole("button", { name: "Take 1 part to site" })).toBeEnabled();
    await tick(bolt!.itemName);
    expect(screen.getByRole("button", { name: "Tick what you pick up" })).toBeDisabled();
  });

  it("takes every ticked part to site in one press, each from its own shelf", async () => {
    const api = renderJob(twoParts);
    const collect = vi.spyOn(api, "collect").mockResolvedValue({} as never);

    await tick(bolt!.itemName);
    await tick(cable.itemName);
    const amount = screen.getByRole("textbox", { name: `How many ${cable.itemName}` });
    expect(amount).toHaveValue("25");
    await userEvent.clear(amount);
    await userEvent.type(amount, "7,5");
    await userEvent.click(screen.getByRole("button", { name: `One fewer ${bolt!.itemName}` }));
    await userEvent.click(screen.getByRole("button", { name: "Take 2 parts to site" }));

    expect(await screen.findByText("2 parts taken to site.")).toBeInTheDocument();
    expect(collect.mock.calls.map(([id, body]) => [id, body])).toEqual([
      ["reservation-1", { sourceLocationId: "location-1", quantity: "29" }],
      ["reservation-2", { sourceLocationId: "location-4", quantity: "7.5" }],
    ]);
    expect(screen.getByRole("button", { name: "Tick what you pick up" })).toBeInTheDocument();
  });

  /* Each part is its own movement, so one refusal must not hide that the others went. */
  it("keeps the tick on a part that was refused and says why, while the rest go", async () => {
    const api = renderJob(twoParts);
    vi.spyOn(api, "collect").mockImplementation((id) =>
      id === "reservation-1"
        ? Promise.reject(new ApiError(409, "stock.short", "Somebody else has just taken these."))
        : Promise.resolve({} as never),
    );

    await tick(bolt!.itemName);
    await tick(cable.itemName);
    await userEvent.click(screen.getByRole("button", { name: "Take 2 parts to site" }));

    expect(await screen.findByText("Somebody else has just taken these.")).toBeInTheDocument();
    expect(screen.getByText("1 part taken to site.")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: bolt!.itemName })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: cable.itemName })).not.toBeChecked();
  });

  it("stops at the first part when StockControl cannot be reached", async () => {
    const api = renderJob(twoParts);
    const collect = vi.spyOn(api, "collect").mockRejectedValue(new TypeError("fetch failed"));

    await tick(bolt!.itemName);
    await tick(cable.itemName);
    await userEvent.click(screen.getByRole("button", { name: "Take 2 parts to site" }));

    expect(await screen.findByText("Could not reach StockControl.")).toBeInTheDocument();
    expect(collect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Take 2 parts to site" })).toBeEnabled();
  });

  it("will not take more than was set aside", async () => {
    renderJob(twoParts);

    await tick(bolt!.itemName);
    await userEvent.type(screen.getByRole("textbox", { name: `How many ${bolt!.itemName}` }), "0");

    expect(screen.getByRole("alert")).toHaveTextContent("Only 30 to take.");
    expect(screen.getByRole("button", { name: "Take 1 part to site" })).toBeDisabled();
  });

  it("asks a phone for a number pad", async () => {
    renderJob(twoParts);
    await tick(bolt!.itemName);

    expect(screen.getByRole("textbox", { name: `How many ${bolt!.itemName}` })).toHaveAttribute(
      "inputmode",
      "decimal",
    );
  });

  it("saves the take on the phone when there is no signal", async () => {
    const hooks = offlineHooks();
    renderJob(twoParts).attachOffline(hooks);

    await tick(cable.itemName);
    await userEvent.click(screen.getByRole("button", { name: "Take 1 part to site" }));

    await waitFor(() =>
      expect(hooks.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "collect",
          path: "/reservations/reservation-2/collect",
          body: { sourceLocationId: "location-4", quantity: "25" },
          summary: "Take 25 m × Twin and earth cable to site",
        }),
      ),
    );
    /* The frame says it is saved on this phone; "taken to site" would not be true yet. */
    expect(screen.queryByText("1 part taken to site.")).toBeNull();
  });

  it("says a part is not in the store instead of offering a tick", async () => {
    renderJob({ ...testJob, reservations: [{ ...bolt!, stores: [] }] });

    expect(await screen.findByText("None in the store")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Tick what/u })).toBeNull();
  });

  it("still leads to the part's own page", async () => {
    renderJob(twoParts);

    await userEvent.click(
      await screen.findByRole("button", { name: `More for ${cable.itemName}` }),
    );
    await userEvent.click(await screen.findByRole("menuitem", { name: "See this part" }));

    expect(await screen.findByText("The part page")).toBeInTheDocument();
  });

  it("tells two people's lines for one part apart by the amount", async () => {
    renderJob(
      {
        ...testJob,
        reservations: [bolt!, { ...bolt!, id: "reservation-3", quantityOutstanding: "4.000" }],
      },
      { role: "Office" },
    );

    await userEvent.click(await screen.findByRole("button", { name: /^More for/u }));

    expect(await screen.findByRole("menuitem", { name: "Don't need the rest (30)" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Don't need the rest (4)" })).toBeVisible();
  });
});

describe("the job on a phone", () => {
  beforeEach(() => {
    setDesktopViewport(false);
  });

  it("splits the stock into what to take and what is on site, one main button on each", async () => {
    renderJob(twoParts);

    expect(await screen.findByRole("tab", { name: "To take 2" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const list = screen.getByRole("list", { name: "Still to take" });
    expect(within(list).getByText("BULK-04")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "I've finished this job" })).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: "On site 1" }));

    const onSite = screen.getByRole("list", { name: "On site" });
    expect(within(onSite).getByText("30 more to take")).toBeInTheDocument();
    expect(within(onSite).getByRole("button", { name: /^Bring back/u })).toBeVisible();
    expect(screen.getByRole("button", { name: "I've finished this job" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Tick what you pick up" })).toBeNull();
  });

  it("opens on what is on site once everything has been taken", async () => {
    renderJob({ ...testJob, reservations: [{ ...bolt!, status: "Fulfilled" }] });

    expect(await screen.findByRole("tab", { name: "On site 1" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  /* A job that needed no stock still has to be finished by somebody standing at it. */
  it("lets an engineer finish a job with no stock on it at all", async () => {
    renderJob({ ...testJob, reservations: [], jobSiteStock: [] });

    expect(await screen.findByText("There is nothing left to take for this job.")).toBeVisible();
    expect(screen.getByRole("button", { name: "I've finished this job" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Set aside stock" })).toBeVisible();
  });

  it("says so when nothing is on site", async () => {
    renderJob({ ...testJob, jobSiteStock: [] }, { search: "?tab=site" });

    expect(await screen.findByText("Nothing is on site for this job.")).toBeVisible();
  });
});
