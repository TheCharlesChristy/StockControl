import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ItemDetailView, UserRole } from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiClient } from "../../api/ApiClient";
import { ApiProvider } from "../../api/ApiContext";
import { AuthProvider } from "../../auth/AuthContext";
import { createStubAuthClient } from "../../test/auth";
import { offlineHooks } from "../../test/offline";
import {
  createFakeApiClient,
  testItemDetail,
  testJob,
  type RecordedRequest,
} from "../../test/fake-api";
import { BookOutPanel, forgetRecentItems, rememberRecentItem } from "./BookOutPanel";

/** The fake job is assigned to somebody else, so the engineer is put on it here. */
const myJob = {
  ...testJob,
  assignees: [{ userId: "user-engineer", displayName: "Sam Field", role: "Engineer" as const }],
};
const jobsOfMine = { "/jobs": { jobs: [myJob] } };

const done = { item: testItemDetail, transactionId: "t-1", reservationId: "r-1" };

function renderPanel(
  options: {
    readonly api?: ApiClient;
    readonly item?: ItemDetailView;
    readonly role?: UserRole;
    readonly onScanNext?: () => void;
    readonly onOpenItem?: () => void;
    readonly onPickRecent?: (id: string) => void;
  } = {},
): void {
  const {
    api = createFakeApiClient({ ...jobsOfMine, "/jobs/job-1/book-out": done }),
    item = testItemDetail,
    role = "Engineer",
    onScanNext = vi.fn(),
    onOpenItem = vi.fn(),
    onPickRecent = vi.fn(),
  } = options;

  render(
    <ApiProvider client={api}>
      <AuthProvider client={createStubAuthClient({ role })}>
        <MemoryRouter>
          <BookOutPanel
            item={item}
            onScanNext={onScanNext}
            onOpenItem={onOpenItem}
            onPickRecent={onPickRecent}
          />
        </MemoryRouter>
      </AuthProvider>
    </ApiProvider>,
  );
}

const secondJob = {
  ...testJob,
  id: "job-2",
  number: "J-1002",
  name: "Hill St bathroom",
  assignees: [],
};

describe("booking stock from a scan", () => {
  afterEach(() => {
    forgetRecentItems();
  });

  /*
   * An engineer works out of their van, so it is where the stock comes from
   * unless they say otherwise. Somebody else's van is never offered: the server
   * answers the vans request with only the ones this person may use.
   */
  it("takes it from the engineer's own van first, and never offers another driver's", async () => {
    const requests: RecordedRequest[] = [];
    const withVans: ItemDetailView = {
      ...testItemDetail,
      balances: [
        ...testItemDetail.balances,
        {
          locationId: "van-mine",
          locationCode: "VAN-1",
          locationName: "Van 1",
          kind: "Van",
          quantity: "6.000",
        },
        {
          locationId: "van-other",
          locationCode: "VAN-2",
          locationName: "Van 2",
          kind: "Van",
          quantity: "9.000",
        },
      ],
    };
    renderPanel({
      item: withVans,
      api: createFakeApiClient(
        {
          ...jobsOfMine,
          "/vans": {
            vans: [
              {
                id: "van-mine",
                code: "VAN-1",
                name: "Van 1",
                isActive: true,
                drivers: [],
                partsCount: 1,
                belowLevelCount: 0,
                lastTopUpAt: null,
              },
            ],
          },
          "/jobs/job-1/book-out": done,
        },
        (request) => requests.push(request),
      ),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: /book out 1 to retail unit fit-out/iu }),
    );

    expect(requests.find((request) => request.path === "/jobs/job-1/book-out")?.body).toMatchObject(
      {
        sourceLocationId: "van-mine",
      },
    );
    expect(screen.queryByText(/Van 2/u)).toBeNull();
  });

  it("starts on the one job the engineer is on, so booking out is a single press", async () => {
    const requests: RecordedRequest[] = [];
    renderPanel({
      api: createFakeApiClient({ ...jobsOfMine, "/jobs/job-1/book-out": done }, (request) =>
        requests.push(request),
      ),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: /book out 1 to retail unit fit-out/iu }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(/booked to Retail unit fit-out/iu);
    expect(requests.find((request) => request.path === "/jobs/job-1/book-out")?.body).toEqual({
      itemId: testItemDetail.id,
      sourceLocationId: "location-1",
      quantity: "1",
    });
  });

  /*
   * The server decides whether an undo is still allowed. The button is only a
   * convenience for the seconds when it is, so it names the lines to take back
   * and then says so plainly.
   */
  /*
   * Booked from a loft with no signal: nothing has happened to the stock yet, so
   * the screen must not say it has, and there is no undo to offer.
   */
  it("says it is saved on the phone, not booked, when there is no signal", async () => {
    const hooks = offlineHooks();
    const requests: RecordedRequest[] = [];
    const api = createFakeApiClient({ ...jobsOfMine }, (request) => requests.push(request));
    api.attachOffline(hooks);
    renderPanel({ api });

    await userEvent.click(
      await screen.findByRole("button", { name: /book out 1 to retail unit fit-out/iu }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(/saved on this phone/iu);
    expect(screen.queryByRole("button", { name: /undo/iu })).not.toBeInTheDocument();
    expect(hooks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "book-out",
        path: "/jobs/job-1/book-out",
        summary: expect.stringContaining("Retail unit fit-out") as string,
      }),
    );
    expect(requests.some((request) => request.path.endsWith("/book-out"))).toBe(false);
  });

  it("offers a short undo after booking out, and says when it has been taken back", async () => {
    const requests: RecordedRequest[] = [];
    renderPanel({
      api: createFakeApiClient(
        {
          ...jobsOfMine,
          "/jobs/job-1/book-out": { ...done, undoTransactionIds: ["t-0", "t-1"] },
          "/stock/undo-book-out": done,
        },
        (request) => requests.push(request),
      ),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: /book out 1 to retail unit fit-out/iu }),
    );
    await userEvent.click(await screen.findByRole("button", { name: /^Undo \(\d+s\)$/u }));

    expect(await screen.findByText("Taken back")).toBeVisible();
    expect(requests.find((request) => request.path === "/stock/undo-book-out")?.body).toEqual({
      transactionIds: ["t-0", "t-1"],
    });
  });

  it("names the one line to take back when stock was taken with no job", async () => {
    const requests: RecordedRequest[] = [];
    renderPanel({
      api: createFakeApiClient(
        { ...jobsOfMine, "/stock/issue": done, "/stock/undo-book-out": done },
        (request) => requests.push(request),
      ),
    });

    await userEvent.click(await screen.findByRole("button", { name: "No job" }));
    await userEvent.click(await screen.findByRole("button", { name: /^take 1/iu }));
    await userEvent.click(await screen.findByRole("button", { name: /^Undo/u }));

    await waitFor(() =>
      expect(requests.find((request) => request.path === "/stock/undo-book-out")?.body).toEqual({
        transactionIds: ["t-1"],
      }),
    );
  });

  it("will not guess which job when the engineer is on several or none", async () => {
    renderPanel({
      api: createFakeApiClient({ "/jobs": { jobs: [secondJob, { ...secondJob, id: "job-3" }] } }),
    });

    expect(await screen.findByRole("button", { name: /choose a job/iu })).toBeDisabled();
  });

  describe("with many jobs open", () => {
    const manyJobs = (count: number): (typeof secondJob)[] =>
      Array.from({ length: count }, (_, index) => ({
        ...secondJob,
        id: `job-x${index}`,
        number: `J-20${index}`,
        name: `Mill Road ${index}`,
      }));

    /*
     * A customer may have a hundred jobs open at once. The sheet must never ask
     * for them all: buttons for this person's own jobs, and a capped search for
     * the rest.
     */
    it("never asks for every job, and finds another one by searching", async () => {
      const api = createFakeApiClient({ "/jobs/job-2/book-out": done });
      const asked = vi.spyOn(api, "listJobs").mockImplementation((query = {}) =>
        Promise.resolve({
          jobs:
            query.assignedTo !== undefined
              ? [myJob]
              : query.search === "hill"
                ? [secondJob]
                : manyJobs(3),
        }),
      );
      renderPanel({ api });

      await userEvent.click(await screen.findByRole("button", { name: "Find another job" }));
      await userEvent.type(await screen.findByRole("textbox", { name: "Find a job" }), "hill");
      await userEvent.click(await screen.findByRole("button", { name: /Hill St bathroom/u }));

      expect(await screen.findByRole("button", { name: /^book out 1 to Hill St/iu })).toBeEnabled();
      expect(asked.mock.calls.every(([query]) => query?.limit !== undefined)).toBe(true);
      expect(asked).toHaveBeenCalledWith(
        expect.objectContaining({ search: "hill", limit: 9, mineFirst: "true" }),
        expect.anything(),
      );
    });

    it("lists no more than eight and says to keep typing", async () => {
      const api = createFakeApiClient();
      vi.spyOn(api, "listJobs").mockImplementation((query = {}) =>
        Promise.resolve({ jobs: query.assignedTo !== undefined ? [] : manyJobs(9) }),
      );
      renderPanel({ api });

      await userEvent.click(await screen.findByRole("button", { name: "Find another job" }));

      expect(await screen.findAllByRole("button", { name: /Mill Road/u })).toHaveLength(8);
      expect(screen.getByText(/keep typing to narrow it down/iu)).toBeInTheDocument();
    });

    it("says so when nothing matches, and when the search itself fails", async () => {
      const api = createFakeApiClient();
      const asked = vi
        .spyOn(api, "listJobs")
        .mockImplementation((query = {}) =>
          query.search === "boom"
            ? Promise.reject(new Error("offline"))
            : Promise.resolve({ jobs: [] }),
        );
      renderPanel({ api });

      await userEvent.click(await screen.findByRole("button", { name: "Find another job" }));
      const box = await screen.findByRole("textbox", { name: "Find a job" });
      await userEvent.type(box, "zzz");
      expect(await screen.findByText(/no open job matches “zzz”/iu)).toBeInTheDocument();

      await userEvent.clear(box);
      await userEvent.type(box, "boom");
      expect(await screen.findByText(/jobs could not be loaded/iu)).toBeInTheDocument();
      expect(asked).toHaveBeenCalled();

      await userEvent.click(screen.getByRole("button", { name: "Close search" }));
      expect(screen.queryByRole("textbox", { name: "Find a job" })).not.toBeInTheDocument();
    });
  });

  it("takes stock with no job when the person says so, as the item page does", async () => {
    const requests: RecordedRequest[] = [];
    renderPanel({
      api: createFakeApiClient(
        { "/jobs": { jobs: [secondJob] }, "/stock/issue": done },
        (request) => requests.push(request),
      ),
    });

    await userEvent.click(await screen.findByRole("button", { name: "No job" }));
    await userEvent.click(screen.getByRole("button", { name: /^take 1 ea/iu }));

    await screen.findByRole("status");
    expect(requests.find((request) => request.path === "/stock/issue")?.body).toEqual({
      itemId: testItemDetail.id,
      locationId: "location-1",
      quantity: "1",
    });
  });

  it("does not let the stepper go past what the store holds", async () => {
    const lowStock: ItemDetailView = {
      ...testItemDetail,
      balances: [{ ...testItemDetail.balances[0]!, quantity: "2.000" }],
    };
    renderPanel({ item: lowStock });
    const more = await screen.findByRole("button", { name: "One more" });

    await userEvent.click(more);

    expect(screen.getByLabelText(/quantity in/iu)).toHaveValue("2");
    expect(more).toBeDisabled();
  });

  it("accepts a comma as the decimal point, as a phone keypad types it", async () => {
    renderPanel();
    const box = await screen.findByLabelText(/quantity in/iu);

    await userEvent.clear(box);
    await userEvent.type(box, "1,5");

    expect(box).toHaveValue("1.5");
  });

  it("says why when the server refuses, and keeps the form so it can be fixed", async () => {
    const refusing = new ApiClient((input) =>
      Promise.resolve(
        (typeof input === "string" ? input : "").includes("book-out")
          ? new Response(
              JSON.stringify({ detail: "Only 3 ea are available.", code: "stock.insufficient" }),
              { status: 409, headers: { "content-type": "application/problem+json" } },
            )
          : new Response(JSON.stringify({ jobs: [myJob] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
      ),
    );
    renderPanel({ api: refusing });

    await userEvent.click(await screen.findByRole("button", { name: /book out 1 to/iu }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Only 3 ea are available.");
    expect(screen.getByRole("button", { name: /book out 1 to/iu })).toBeEnabled();
  });

  it("says plainly when none of the item is in a store, instead of offering to book it", async () => {
    renderPanel({
      item: {
        ...testItemDetail,
        balances: [testItemDetail.balances[1]!],
      },
    });

    expect(await screen.findByText(/nothing to book out/iu)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /book out/iu })).toBeNull();
  });

  it("offers the items just scanned so the next one is a tap away", async () => {
    rememberRecentItem("user-engineer", { id: "item-2", name: "22mm tee" });
    const onPickRecent = vi.fn();
    renderPanel({ onPickRecent });

    await userEvent.click(await screen.findByRole("button", { name: "22mm tee" }));

    expect(onPickRecent).toHaveBeenCalledWith("item-2");
  });

  /*
   * Signing out does not reload the page. Without this the next person on a
   * shared phone found the last person's job already chosen for booking out.
   */
  it("forgets what the last person scanned when somebody else is signed in", async () => {
    rememberRecentItem("someone-else", { id: "item-2", name: "22mm tee" });
    renderPanel();

    await screen.findByRole("button", { name: /book out 1 to/iu });
    expect(screen.queryByRole("button", { name: "22mm tee" })).toBeNull();
  });

  it("returns to the camera for the next scan once the booking is made", async () => {
    const onScanNext = vi.fn();
    renderPanel({ onScanNext });

    await userEvent.click(await screen.findByRole("button", { name: /book out 1 to/iu }));
    await userEvent.click(await screen.findByRole("button", { name: "Scan next" }));

    expect(onScanNext).toHaveBeenCalledTimes(1);
  });
});
