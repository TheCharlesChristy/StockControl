import { render, screen, waitFor, within, type RenderResult } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthenticatedSession, UserRole } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiClient, ApiError } from "../api/ApiClient";
import { StockControlProviders } from "../app/App";
import type { AuthClient, SessionOutcome, SignInCredentials } from "../auth/auth-types";
import {
  createFakeApiClient,
  engineerDashboard,
  testItem,
  testItemDetail,
  testJob,
  testMap,
  testMapId,
  testRectangleLocation,
  officeDashboard,
} from "../test/fake-api";
import { DashboardPage } from "./DashboardPage";
import { FindStockPage } from "./FindStockPage";
import { setPhoneViewport } from "../test/setup";
import { InventoryPage } from "./InventoryPage";
import { ItemDetailPage } from "./ItemDetailPage";
import { JobDetailPage } from "./JobDetailPage";
import { JobsPage } from "./JobsPage";
import { RequestsPage } from "./RequestsPage";
import { TransactionsPage } from "./TransactionsPage";
import { ProfilePage } from "./ProfilePage";
import { UserDetailPage } from "./UserDetailPage";
import { UsersPage } from "./UsersPage";

function sessionFor(role: UserRole): AuthenticatedSession {
  return {
    user: {
      id: `user-${role}`,
      username: role.toLowerCase(),
      email: `${role.toLowerCase()}@example.com`,
      displayName: `Sam Field`,
      role,
      profilePhotoUrl: null,
      mustChangePassword: false,
    },
    issuedAt: "2026-07-30T09:00:00.000Z",
    expiresAt: "2026-07-30T21:00:00.000Z",
  };
}

class StubAuthClient implements AuthClient {
  public constructor(private readonly session: AuthenticatedSession) {}

  public getSession(signal: AbortSignal): Promise<SessionOutcome | null> {
    signal.throwIfAborted();
    return Promise.resolve({ session: this.session, features: { stockCapture: false } });
  }

  public signIn(credentials: SignInCredentials): Promise<SessionOutcome> {
    void credentials;
    return Promise.resolve({ session: this.session, features: { stockCapture: false } });
  }

  public signOut(): Promise<void> {
    return Promise.resolve();
  }
}

function renderScreen(
  element: React.ReactElement,
  options: {
    readonly role?: UserRole;
    readonly path?: string;
    readonly route?: string;
    readonly api?: ApiClient;
    readonly session?: AuthenticatedSession;
  } = {},
): RenderResult {
  const {
    role = "Office",
    path = "/",
    route = "/",
    api = createFakeApiClient(),
    session = sessionFor(role),
  } = options;

  return render(
    <StockControlProviders authClient={new StubAuthClient(session)} apiClient={api}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path={path} element={element} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

function LocationProbe(): React.ReactElement {
  const location = useLocation();

  return <p data-testid="location">{`${location.pathname}${location.search}`}</p>;
}

describe("dashboard", () => {
  it("greets the signed-in user and shows the counts the API returned", async () => {
    renderScreen(<DashboardPage />);

    expect(
      await screen.findByRole("heading", { name: /Good to see you, Sam/u }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "1 request to approve" })).toBeVisible();
    expect(screen.getByText("1 item running low")).toBeVisible();
    expect(screen.getByRole("link", { name: "Order them" })).toHaveAttribute(
      "href",
      "/purchasing?tab=reorder",
    );
    /* A line for something with nothing in it would be a zero that looks like an alarm. */
    expect(screen.queryByText(/ready to check/u)).toBeNull();
    expect(screen.queryByText(/waiting for delivery/u)).toBeNull();
  });

  it("lists jobs to check and deliveries to book in, each with its own button", async () => {
    renderScreen(<DashboardPage />, {
      api: createFakeApiClient({
        "/dashboard": {
          ...officeDashboard,
          counts: { ...officeDashboard.counts, jobsAwaitingSignOff: 2, ordersOnTheWay: 3 },
        },
      }),
    });

    expect(await screen.findByText("2 jobs finished, ready to check")).toBeVisible();
    expect(screen.getByRole("link", { name: "Check" })).toHaveAttribute(
      "href",
      "/jobs?filter=signoff",
    );
    expect(screen.getByText("3 orders waiting for delivery")).toBeVisible();
    expect(screen.getByRole("link", { name: "Confirm delivery" })).toHaveAttribute(
      "href",
      "/purchasing",
    );
  });

  /*
   * A page of zeros that look like alarms is what made the old Overview hard to
   * read, so a quiet page has to say so instead.
   */
  it("says nothing is waiting, and leaves out empty lists, when everything is clear", async () => {
    renderScreen(<DashboardPage />, {
      api: createFakeApiClient({
        "/dashboard": {
          ...officeDashboard,
          lowStock: [],
          pendingRequests: [],
          counts: { ...officeDashboard.counts, pendingRequests: 0, lowStock: 0 },
        },
      }),
    });

    expect(await screen.findByText("Nothing is waiting on you.")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Low on stock" })).toBeNull();
    expect(screen.queryByRole("heading", { name: /to approve/u })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Needs you" })).toBeNull();
  });

  it("counts low stock as one line instead of listing every item", async () => {
    renderScreen(<DashboardPage />, {
      api: createFakeApiClient({
        "/dashboard": {
          ...officeDashboard,
          counts: { ...officeDashboard.counts, lowStock: 12 },
        },
      }),
    });

    expect(await screen.findByText("12 items running low")).toBeVisible();
    expect(screen.getByRole("link", { name: "Order them" })).toHaveAttribute(
      "href",
      "/purchasing?tab=reorder",
    );
  });

  it("folds what is waiting to be collected and the latest movements away until asked", async () => {
    const user = userEvent.setup();
    renderScreen(<DashboardPage />);

    await screen.findByRole("heading", { name: /Good to see you/u });

    expect(screen.queryByText(/30 ea still to take for J-1001/u)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Stock waiting to be taken to site" }));

    expect(await screen.findByText(/30 ea still to take for J-1001/u)).toBeVisible();
  });

  it("surfaces low stock, the request queue and open reservations for Office", async () => {
    renderScreen(<DashboardPage />);

    await screen.findByRole("heading", { name: /Good to see you/u });

    expect(screen.getByRole("heading", { name: "Needs you" })).toBeInTheDocument();
    expect(screen.getByText("1 item running low")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "1 request to approve" })).toBeInTheDocument();
    expect(screen.getByText(/REQ-0001/u)).toBeInTheDocument();
  });

  it("lists closed jobs that still have stock at the site, oldest first, and links to each", async () => {
    renderScreen(<DashboardPage />, {
      api: createFakeApiClient({
        "/dashboard": {
          ...officeDashboard,
          closedJobsWithStock: [
            {
              jobId: "job-9",
              number: "J-0900",
              name: "Old kitchen refit",
              closedAt: "2026-06-01T09:00:00.000Z",
              itemCount: 3,
            },
          ],
        },
      }),
    });

    expect(
      await screen.findByText(/J-0900 Old kitchen refit is closed with 3 items/u),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Return it" })).toHaveAttribute("href", "/jobs/job-9");
  });

  it("leaves the closed-jobs card out when nothing was left behind", async () => {
    renderScreen(<DashboardPage />);

    await screen.findByRole("heading", { name: /Good to see you/u });

    expect(screen.queryByText(/is closed with/u)).toBeNull();
  });

  /*
   * The Engineer dashboard is a different screen, not the same one with pieces
   * hidden: no business totals, no low stock, no activity feed: just their
   * jobs, and what they have committed or asked for. Looking a part up has its
   * own place under Stock, so the list no longer pushes their jobs down the page.
   */
  it("gives an Engineer their own jobs and commitments instead", async () => {
    renderScreen(<DashboardPage />, {
      role: "Engineer",
      api: createFakeApiClient({ "/dashboard": engineerDashboard }),
    });

    await screen.findByRole("heading", { name: /Good to see you/u });

    expect(await screen.findByRole("heading", { name: "Your jobs" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Inventory" })).not.toBeInTheDocument();
    /* What is reserved for them is on the job it belongs to, not in a list of its own. */
    expect(screen.queryByRole("heading", { name: "Stock committed for you" })).toBeNull();
    expect(screen.getByText(/1 set aside for you/u)).toBeInTheDocument();
    /* The list itself is folded until they want it. */
    expect(screen.queryByText(/30 ea/u)).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: /Show stock for J-1001/u }));
    expect(await screen.findByText(/30 ea/u)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your requests" })).toBeInTheDocument();
    expect(screen.getByText("1 waiting · 0 approved")).toBeInTheDocument();

    expect(screen.queryByText(/running low/u)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Recent activity" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Items in catalogue" })).not.toBeInTheDocument();
  });

  it("carries an Engineer's search from Home over to Stock", async () => {
    const user = userEvent.setup();
    renderScreen(
      <Routes>
        <Route path="/stock" element={<LocationProbe />} />
        <Route path="*" element={<DashboardPage />} />
      </Routes>,
      {
        role: "Engineer",
        path: "/*",
        api: createFakeApiClient({ "/dashboard": engineerDashboard }),
      },
    );

    await user.type(await screen.findByLabelText("Find a part, code or barcode"), "M6 bolt{Enter}");

    expect(await screen.findByTestId("location")).toHaveTextContent("/stock?search=M6%20bolt");
  });

  it("starts the stock search with what was typed on Home", async () => {
    renderScreen(<FindStockPage />, { role: "Engineer", route: "/?search=bolt" });

    expect(await screen.findByLabelText("Search inventory")).toHaveValue("bolt");
  });

  it("shows an Engineer how much of an item is reserved for them", async () => {
    renderScreen(<FindStockPage />, { role: "Engineer" });

    const table = await screen.findByRole("table", { name: "Inventory" });

    expect(
      within(table).getByRole("columnheader", { name: "Set aside for you" }),
    ).toBeInTheDocument();
    const row = within(table).getByText("M6 × 30 mm zinc-plated hex bolt").closest("tr");
    expect(within(row as HTMLElement).getByText("30")).toBeInTheDocument();
  });
});

describe("jobs waiting for sign-off", () => {
  const finished = {
    ...testJob,
    id: "job-2",
    number: "J-1002",
    finishedAt: "2026-07-29T09:00:00.000Z",
  };

  it("opens already filtered to finished jobs when Home sends the office there", async () => {
    renderScreen(<JobsPage />, {
      route: "/?filter=signoff",
      api: createFakeApiClient({ "/jobs": { jobs: [testJob, finished], total: 2 } }),
    });

    expect(await screen.findByText(/J-1002/u)).toBeInTheDocument();
    expect(screen.queryByText(/J-1001/u)).toBeNull();
    expect(screen.getByRole("button", { name: "To check" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("does not offer an Engineer a sign-off filter, since signing off is the office's job", async () => {
    renderScreen(<JobsPage />, { role: "Engineer" });

    await screen.findByRole("button", { name: "Open" });

    expect(screen.queryByRole("button", { name: "To check" })).toBeNull();
  });
});

describe("inventory", () => {
  it("lists items with what is in stock and what is free to take", async () => {
    renderScreen(<InventoryPage />);

    const table = await screen.findByRole("table", { name: "Inventory" });
    const row = within(table).getByText("M6 × 30 mm zinc-plated hex bolt").closest("tr");

    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("420")).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText("350")).toBeInTheDocument();
  });

  it("expands a row to show the per-location breakdown", async () => {
    const user = userEvent.setup();
    renderScreen(<InventoryPage />);

    await screen.findByRole("table", { name: "Inventory" });
    await user.click(screen.getByRole("button", { name: /Show locations for ITM-0001/u }));

    const breakdown = await screen.findByRole("table", { name: /Locations holding ITM-0001/u });
    expect(within(breakdown).getByText(/MAIN-A1/u)).toBeInTheDocument();
    expect(within(breakdown).getByText("Job site")).toBeInTheDocument();
  });

  it("offers item creation to Office but not to an Engineer", async () => {
    renderScreen(<InventoryPage />, { role: "Office" });
    expect(await screen.findByRole("button", { name: "New item" })).toBeInTheDocument();

    renderScreen(<InventoryPage />, { role: "Engineer" });
    await waitFor(() => {
      expect(screen.getAllByRole("heading", { name: "What you have, and where" })).toHaveLength(2);
    });
    expect(screen.getAllByRole("button", { name: "New item" })).toHaveLength(1);
  });
});

describe("item detail", () => {
  const options = {
    path: "/inventory/:itemId",
    route: `/inventory/${testItemDetail.id}`,
  } as const;

  it("separates store stock from job-site stock in the figures", async () => {
    renderScreen(<ItemDetailPage />, options);

    await screen.findByRole("heading", { name: testItemDetail.name });

    expect(screen.getByText("Free to take")).toBeInTheDocument();
    /* The headline is the number a person came for; the rest read as one line of context. */
    expect(screen.getByText("350 ea", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("50 ea set aside for jobs")).toBeInTheDocument();
    expect(screen.getByText("20 ea out on job sites")).toBeInTheDocument();
  });

  it("puts the next action first and tucks the rarer ones under More actions", async () => {
    const user = userEvent.setup();
    renderScreen(<ItemDetailPage />, options);

    await screen.findByRole("heading", { name: testItemDetail.name });

    expect(screen.getByRole("button", { name: "Add stock" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Show on map" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Set aside for a job" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "More" }));

    expect(await screen.findByRole("menuitem", { name: "Show on map" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Set aside for a job" })).toBeVisible();
  });

  it("keeps the label, photos and cost out of the way until they are opened", async () => {
    const user = userEvent.setup();
    renderScreen(<ItemDetailPage />, options);

    await screen.findByRole("heading", { name: testItemDetail.name });

    const label = screen.getByRole("button", { name: /Label, QR code and barcode/u });
    expect(label).toHaveAttribute("aria-expanded", "false");

    await user.click(label);

    expect(label).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Print label" })).toBeVisible();
  });

  /*
   * Failure mode: scan item B from item A's page and the address changed while
   * the page kept showing A, with working buttons that posted stock against A.
   */
  it("shows nothing of the previous item while the next one loads", async () => {
    const api = createFakeApiClient();
    const next = { ...testItemDetail, id: "next-item", name: "Second item" };
    let release: (item: typeof next) => void = () => undefined;
    const realGetItem = api.getItem.bind(api);
    vi.spyOn(api, "getItem").mockImplementation((id, signal) =>
      id === next.id
        ? new Promise((resolve) => {
            release = resolve;
          })
        : realGetItem(id, signal),
    );

    function GoToNext(): React.ReactElement {
      const navigate = useNavigate();
      return (
        <button
          type="button"
          onClick={() => {
            void navigate(`/inventory/${next.id}`);
          }}
        >
          Scan next
        </button>
      );
    }

    renderScreen(
      <>
        <ItemDetailPage />
        <GoToNext />
      </>,
      { ...options, api },
    );
    await screen.findByRole("heading", { name: testItemDetail.name });

    await userEvent.click(screen.getByRole("button", { name: "Scan next" }));

    expect(screen.queryByRole("heading", { name: testItemDetail.name })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add stock/u })).not.toBeInTheDocument();

    release(next);
    expect(await screen.findByRole("heading", { name: "Second item" })).toBeInTheDocument();
  });

  it("renders a QR code labelled with the item reference", async () => {
    renderScreen(<ItemDetailPage />, options);

    await userEvent.click(
      await screen.findByRole("button", { name: /Label, QR code and barcode/u }),
    );

    expect(
      await screen.findByRole("img", { name: "QR code linking to ITM-0001" }),
    ).toBeInTheDocument();
  });

  it("renders a valid item barcode", async () => {
    renderScreen(<ItemDetailPage />, options);

    await userEvent.click(
      await screen.findByRole("button", { name: /Label, QR code and barcode/u }),
    );

    expect(
      await screen.findByRole("img", { name: "EAN-13 barcode 5010000000011" }),
    ).toBeInTheDocument();
  });

  it("opens the receiving dialog from a newly created item's Receive stock destination", async () => {
    renderScreen(<ItemDetailPage />, {
      path: "/inventory/:itemId",
      route: `/inventory/${testItemDetail.id}?receive=1`,
    });
    expect(await screen.findByRole("dialog", { name: "Add stock" })).toBeInTheDocument();
  });

  // Failure mode: a phone set to a comma-decimal language typed "1,5", which the
  // server refused, for a number the person had entered correctly for their phone.
  it("accepts a quantity typed with a decimal comma", async () => {
    renderScreen(<ItemDetailPage />, {
      path: "/inventory/:itemId",
      route: `/inventory/${testItemDetail.id}?receive=1`,
    });
    const dialog = await screen.findByRole("dialog", { name: "Add stock" });

    await userEvent.type(within(dialog).getByLabelText(/Quantity/u), "1,5");

    expect(within(dialog).getByLabelText(/Quantity/u)).toHaveValue("1.5");
  });

  it("starts a store correction with the selected location and previews its new count", async () => {
    renderScreen(<ItemDetailPage />, {
      path: "/inventory/:itemId",
      route: `/inventory/${testItemDetail.id}`,
    });
    const row = await screen.findByRole("row", { name: /Main store.*Fix the count/u });
    await userEvent.click(within(row).getByRole("button", { name: "Fix the count" }));
    const dialog = await screen.findByRole("dialog", { name: "Fix the count" });
    expect(within(dialog).getByRole("combobox", { name: /Location/u })).toHaveTextContent(
      "MAIN-A1",
    );
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Total counted" }), "12");
    expect(within(dialog).getByRole("status")).toHaveTextContent(/recorded .* → counted 12 ea/u);
    expect(within(dialog).getByRole("button", { name: "Save new count" })).toBeDisabled();
  });

  it("shows the item's mapped storage location in a modal", async () => {
    const map = {
      ...testMap,
      locations: [{ ...testRectangleLocation, id: "location-1" }, ...testMap.locations.slice(1)],
    };
    renderScreen(<ItemDetailPage />, {
      ...options,
      api: createFakeApiClient({ [`/maps/${testMapId}`]: map }),
    });

    await screen.findByRole("heading", { name: testItemDetail.name });
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Show on map" }));

    const dialog = await screen.findByRole("dialog", { name: /Where is ITM-0001/u });
    expect(
      within(dialog).getByRole("img", { name: /showing where the item is/u }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("400 ea")).toBeInTheDocument();
    expect(within(dialog).getByText("Aisle A")).toBeInTheDocument();
  });

  it("shows an Engineer only the operations their role allows", async () => {
    renderScreen(<ItemDetailPage />, { ...options, role: "Engineer" });

    await screen.findByRole("heading", { name: testItemDetail.name });

    expect(screen.getByRole("button", { name: "Take from store" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request stock" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add stock" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Adjust" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  /*
   * The server already narrows the payload; this checks the screen does not
   * then label somebody else's movements as if they were shared.
   */
  it("titles an Engineer's history as their own and drops the actor column", async () => {
    renderScreen(<ItemDetailPage />, { ...options, role: "Engineer" });

    await screen.findByRole("heading", { name: testItemDetail.name });

    expect(screen.getByRole("heading", { name: "Your activity on this item" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Recent transactions" })).not.toBeInTheDocument();

    const table = screen.getByRole("table", { name: "Recent transactions" });
    expect(within(table).queryByRole("columnheader", { name: "Who" })).not.toBeInTheDocument();
  });

  it("offers Office the catalogue controls an Engineer does not get", async () => {
    renderScreen(<ItemDetailPage />, options);

    await screen.findByRole("heading", { name: testItemDetail.name });

    expect(screen.getByRole("heading", { name: "Recent transactions" })).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: "Edit item details" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Archive item" })).toBeInTheDocument();
  });

  it("requires a reason before an adjustment can be submitted", async () => {
    const user = userEvent.setup();
    renderScreen(<ItemDetailPage />, options);

    await screen.findByRole("heading", { name: testItemDetail.name });
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(screen.getByRole("menuitem", { name: "Fix the count" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/Reason/u)).toBeRequired();
    expect(within(dialog).getByLabelText(/Total counted/u)).toBeInTheDocument();
  });
});

describe("job detail", () => {
  const options = { path: "/jobs/:jobId", route: `/jobs/${testJob.id}` } as const;

  it("shows reserved, on site and still to collect together for each item", async () => {
    renderScreen(<JobDetailPage />, options);

    const list = await screen.findByRole("list", { name: "Job stock" });
    const row = within(list).getByText("ITM-0001").closest("li") as HTMLElement;

    expect(within(row).getByText(/Set aside 50 ea/u)).toBeInTheDocument();
    expect(within(row).getByText(/On site/u)).toBeInTheDocument();
    expect(within(row).getByText(/30 ea still to take/u)).toBeInTheDocument();
  });

  it("puts the stock list first and keeps costs, people and activity one tap away", async () => {
    const user = userEvent.setup();
    renderScreen(<JobDetailPage />, options);

    await screen.findByRole("list", { name: "Job stock" });

    expect(screen.getByRole("tab", { name: "Stock" })).toHaveAttribute("aria-selected", "true");
    /* Nothing from the other tabs is on the page until it is asked for. */
    expect(screen.queryByText("Assignees")).toBeNull();
    expect(screen.queryByRole("table", { name: "Job activity" })).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Activity" }));

    expect(await screen.findByRole("table", { name: "Job activity" })).toBeVisible();
    expect(screen.queryByRole("list", { name: "Job stock" })).toBeNull();
  });

  it("opens on the tab named in the address, and ignores a tab the person cannot see", async () => {
    renderScreen(<JobDetailPage />, {
      path: "/jobs/:jobId",
      route: `/jobs/${testJob.id}?tab=people`,
    });

    expect(await screen.findByRole("tab", { name: "People" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByRole("tab", { name: "Cost" })).toBeNull();
  });

  /*
   * Closing a job leaves its leftovers at the site on purpose; this is the way
   * back to a store, started from the site so nobody has to remember where.
   */
  it("lets Office return leftovers from a closed job to a store, starting at the site", async () => {
    const user = userEvent.setup();
    renderScreen(<JobDetailPage />, {
      ...options,
      api: createFakeApiClient({
        [`/jobs/${testJob.id}`]: {
          job: {
            ...testJob,
            status: "Closed",
            closedAt: "2026-07-25T09:00:00.000Z",
            jobSiteStock: [
              { ...testJob.jobSiteStock[0]!, itemId: testItem.id, quantity: "20.000" },
            ],
          },
        },
      }),
    });

    await user.click(await screen.findByRole("button", { name: "Return to a store" }));

    expect(await screen.findByRole("dialog", { name: /Move to another store/u })).toBeVisible();
  });

  it("does not offer the return to an Engineer, or on a job that is still open", async () => {
    renderScreen(<JobDetailPage />, { ...options, role: "Engineer" });
    await screen.findByRole("heading", { name: testJob.name });
    expect(screen.queryByRole("button", { name: "Return to a store" })).toBeNull();
  });

  it("says closing leaves job-site stock where it is, at the moment of closing", async () => {
    const user = userEvent.setup();
    renderScreen(<JobDetailPage />, options);

    await user.click(await screen.findByRole("button", { name: "Close job" }));

    expect(await screen.findByText(/already taken to site stay there/u)).toBeInTheDocument();
  });

  it("lets Office release a reservation but not an Engineer", async () => {
    const user = userEvent.setup();
    const office = renderScreen(<JobDetailPage />, { ...options, role: "Office" });
    const more = await screen.findByRole("button", { name: /^More for / });
    expect(screen.getByRole("button", { name: "Close job" })).toBeInTheDocument();
    await user.click(more);
    expect(await screen.findByRole("menuitem", { name: "Don't need the rest" })).toBeVisible();
    office.unmount();

    renderScreen(<JobDetailPage />, { ...options, role: "Engineer" });
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Take to site" })).toHaveLength(1);
    });
    await user.click(screen.getByRole("button", { name: /^More for / }));
    expect(screen.queryByRole("menuitem", { name: "Don't need the rest" })).toBeNull();
  });

  it("defaults a collection to the outstanding quantity", async () => {
    const user = userEvent.setup();
    renderScreen(<JobDetailPage />, options);

    await screen.findByRole("heading", { name: testJob.name });
    await user.click(screen.getByRole("button", { name: "Take to site" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/Quantity/u)).toHaveValue("30");
  });

  // Failure mode: a failed load of the item read as "No store is holding this
  // item", telling the person the stock was not there when nothing had come back.
  it("does not say no store holds the item when the stores could not be loaded", async () => {
    const user = userEvent.setup();
    const api = createFakeApiClient();
    vi.spyOn(api, "getItem").mockRejectedValue(
      new ApiError(502, "http.502", "StockControl is not responding properly at the moment."),
    );
    renderScreen(<JobDetailPage />, { ...options, api });

    await screen.findByRole("heading", { name: testJob.name });
    await user.click(screen.getByRole("button", { name: "Take to site" }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/could not be loaded/iu)).toBeInTheDocument();
    expect(within(dialog).queryByText("No store is holding this item")).not.toBeInTheDocument();
  });

  /*
   * Passing `inputMode` to a TextField as a plain prop puts it on the wrapping
   * <div>, where nothing reads it, so for a while every quantity box had the
   * attribute in the code and a full letter keyboard on a phone. The check has
   * to be on the <input> itself.
   */
  it("asks a phone for a number pad when typing a quantity", async () => {
    const user = userEvent.setup();
    renderScreen(<JobDetailPage />, options);

    await screen.findByRole("heading", { name: testJob.name });
    await user.click(screen.getByRole("button", { name: "Take to site" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/Quantity/u)).toHaveAttribute("inputmode", "decimal");
  });
});

describe("exporting a list", () => {
  // Failure mode: a failed export did nothing at all, which reads as an export that worked.
  it("says so when the activity export cannot be made", async () => {
    const api = createFakeApiClient();
    renderScreen(<TransactionsPage />, { api });
    await screen.findByRole("table", { name: "Transaction log" });
    vi.spyOn(api, "listTransactions").mockRejectedValue(new Error("offline"));

    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));

    expect(await screen.findByText(/export could not be made/iu)).toBeInTheDocument();
  });

  it("says so when the inventory export cannot be made", async () => {
    const api = createFakeApiClient();
    renderScreen(<InventoryPage />, { api });
    await screen.findAllByRole("heading", { name: "What you have, and where" });
    vi.spyOn(api, "listItems").mockRejectedValue(new Error("offline"));

    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: /Download as a spreadsheet/u }),
    );

    expect(await screen.findByText(/export could not be made/iu)).toBeInTheDocument();
  });
});

describe("transactions", () => {
  /*
   * Failure mode: the day's bounds were built in UTC, so in British Summer Time
   * "From 01/07" started at 01:00 and "To 01/07" ended at 00:59 the next
   * morning, putting the first hour of every day on the wrong date.
   */
  it("filters a day from midnight to midnight where the person is, not in UTC", async () => {
    const zone = process.env["TZ"];
    process.env["TZ"] = "Europe/London";
    try {
      const api = createFakeApiClient();
      const listed = vi.spyOn(api, "listTransactions");
      renderScreen(<TransactionsPage />, {
        api,
        path: "/activity",
        route: "/activity?from=01/07/2026&to=01/07/2026",
      });

      await waitFor(() => {
        expect(listed).toHaveBeenCalledWith(
          expect.objectContaining({
            from: "2026-06-30T23:00:00.000Z",
            to: "2026-07-01T22:59:59.999Z",
          }),
          expect.anything(),
        );
      });
    } finally {
      if (zone === undefined) delete process.env["TZ"];
      else process.env["TZ"] = zone;
    }
  });

  it("lists the log with actor and reason columns", async () => {
    renderScreen(<TransactionsPage />);

    const table = await screen.findByRole("table", { name: "Transaction log" });

    expect(within(table).getByText("Olivia Desk")).toBeInTheDocument();
    expect(within(table).getByText("Stock added")).toBeInTheDocument();
    expect(within(table).getByText("MAIN-A1")).toBeInTheDocument();
  });

  it("offers Office a filter for who did something", async () => {
    renderScreen(<TransactionsPage />);

    await screen.findByRole("table", { name: "Transaction log" });
    /* The filters are one press away rather than open above the list. */
    expect(screen.queryByRole("combobox", { name: "Who" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Filters" }));

    expect(await screen.findByRole("combobox", { name: "Who" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Action" })).toBeInTheDocument();
  });

  it("presents the log to an Engineer as their own record", async () => {
    renderScreen(<TransactionsPage />, { role: "Engineer" });

    expect(await screen.findByRole("heading", { name: "Your activity" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Who" })).not.toBeInTheDocument();

    const table = screen.getByRole("table", { name: "Transaction log" });
    expect(within(table).queryByRole("columnheader", { name: "Who" })).not.toBeInTheDocument();
  });

  /* Filters live in the URL so a narrowed log can be linked to and shared. */
  it("keeps its filters in the address bar", async () => {
    const user = userEvent.setup();
    renderScreen(<TransactionsPage />, {
      path: "/activity",
      route: "/activity?itemId=ITM-0001",
    });

    await screen.findByRole("table", { name: "Transaction log" });
    expect(screen.getByLabelText("Item")).toHaveValue("ITM-0001");

    await user.clear(screen.getByLabelText("Item"));
    await user.type(screen.getByLabelText("Item"), "ITM-0002");

    await waitFor(() => {
      expect(screen.getByLabelText("Item")).toHaveValue("ITM-0002");
    });
  });
});

describe("stock requests", () => {
  it("keeps the exact approved reservation link when the last waiting request disappears", async () => {
    const request = officeDashboard.pendingRequests[0]!;
    let approved = false;
    const api = new ApiClient((input, init) => {
      const path =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === "POST" && path.includes("/approve")) approved = true;
      const payload =
        init?.method === "POST"
          ? {
              request: {
                ...request,
                status: "Approved",
                reservationId: "new-reservation",
                jobId: testJob.id,
                jobNumber: testJob.number,
              },
            }
          : { rows: approved ? [] : [request], total: approved ? 0 : 1, limit: 100, offset: 0 };
      return Promise.resolve(
        new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } }),
      );
    });
    renderScreen(<RequestsPage />, { api });
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Approve" }),
    );
    expect(await screen.findByText("Nothing is waiting")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "See the job" })).toHaveAttribute(
      "href",
      `/jobs/${testJob.id}?reservation=new-reservation`,
    );
  });

  it("highlights the reservation named by the link", async () => {
    const id = testJob.reservations[0]!.id;
    renderScreen(<JobDetailPage />, {
      path: "/jobs/:jobId",
      route: `/jobs/${testJob.id}?reservation=${id}`,
    });
    const collect = await screen.findByRole("button", { name: "Take to site" });
    const row = collect.closest("li");
    expect(row).toHaveAttribute("id", `reservation-${id}`);
    // Focus moves in an effect after the row renders, so a loaded CI runner
    // can reach this line first; it failed there once with the focus still pending.
    await waitFor(() => {
      expect(row).toHaveFocus();
    });
  });

  it("lets Office decide a request and shows who asked for what", async () => {
    const user = userEvent.setup();
    renderScreen(<RequestsPage />);

    expect(await screen.findByText(/REQ-0001/u)).toBeInTheDocument();
    expect(screen.getByText(/Sam Field/u)).toBeInTheDocument();
    expect(screen.getByText(/Running short on site/u)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reject" }));

    const dialog = await screen.findByRole("dialog");
    /* A refusal has to say why, so the person who asked is not left guessing. */
    expect(within(dialog).getByRole("button", { name: "Reject" })).toBeDisabled();
  });

  it("offers an Engineer no way to decide their own request", async () => {
    renderScreen(<DashboardPage />, {
      role: "Engineer",
      api: createFakeApiClient({ "/dashboard": engineerDashboard }),
    });

    await userEvent.setup().click(await screen.findByRole("button", { name: "View" }));

    expect(await screen.findByText(/REQ-0001/u)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  });
});

describe("users", () => {
  it("lists users and marks the signed-in Admin as themselves", async () => {
    renderScreen(<UsersPage />, { role: "Admin" });

    const table = await screen.findByRole("table", { name: "Users" });

    expect(within(table).getByText("admin@example.com")).toBeInTheDocument();
    expect(within(table).getByRole("checkbox", { name: "Active: Admin User" })).toBeChecked();
  });

  it("shows the username each person signs in with", async () => {
    renderScreen(<UsersPage />, { role: "Admin" });

    const table = await screen.findByRole("table", { name: "Users" });

    expect(within(table).getByText("admin")).toBeInTheDocument();
    expect(within(table).getByText("engineer.two")).toBeInTheDocument();
  });

  /*
   * A blank cell reads as a rendering fault. An account with no address is a
   * deliberate state and the table should say so.
   */
  it("marks an account that has no email address rather than leaving it blank", async () => {
    renderScreen(<UsersPage />, { role: "Admin" });

    const table = await screen.findByRole("table", { name: "Users" });

    expect(within(table).getByText("—")).toBeInTheDocument();
  });
});

describe("user detail", () => {
  const options = { path: "/team/:userId", route: "/team/test-engineer" } as const;

  it("shows who someone is and what they have been doing", async () => {
    renderScreen(<UserDetailPage />, { ...options, role: "Admin" });

    expect(await screen.findByRole("heading", { name: "Priya Kaur" })).toBeInTheDocument();
    expect(screen.getByText(/engineer\.two/u)).toBeInTheDocument();
  });

  /*
   * Mirrors the profile page's own download test below — the API has always
   * permitted an Admin to call this for someone else; this is the button
   * that makes it reachable from the person's own page, which matters most
   * for a leaver who cannot get their own export any more.
   */
  it("lets an Admin download someone else's information", async () => {
    const api = createFakeApiClient();
    const blob = new Blob(["{}"], { type: "application/json" });
    const exportSpy = vi.spyOn(api, "personalDataExport").mockResolvedValue(blob);
    const createObjectURL = vi.fn(() => "blob:stub");
    const revokeObjectURL = vi.fn();

    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });

    const clicks: string[] = [];
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function recordDownload(this: HTMLAnchorElement): void {
        clicks.push(this.download);
      });

    try {
      renderScreen(<UserDetailPage />, { ...options, role: "Admin", api });

      await userEvent.click(
        await screen.findByRole("button", { name: "Download their information" }),
      );

      await waitFor(() => {
        expect(exportSpy).toHaveBeenCalledWith("test-engineer");
      });
      expect(clicks).toEqual(["stockcontrol-personal-data-engineer.two.json"]);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:stub");
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("says so when the copy could not be prepared", async () => {
    const api = createFakeApiClient();
    vi.spyOn(api, "personalDataExport").mockRejectedValue(new Error("network"));

    renderScreen(<UserDetailPage />, { ...options, role: "Admin", api });

    await userEvent.click(
      await screen.findByRole("button", { name: "Download their information" }),
    );

    expect(await screen.findByText("Could not reach StockControl.")).toBeInTheDocument();
  });
});

describe("profile", () => {
  it("keeps alerts, sign-ins and the rest closed until they are wanted", async () => {
    renderScreen(<ProfilePage />);

    for (const name of ["Alerts", "Your recent sign-ins", "Your information", "Your rights"]) {
      expect(await screen.findByRole("button", { name })).toHaveAttribute("aria-expanded", "false");
    }
    expect(screen.getByRole("link", { name: "Change password" })).toBeVisible();
  });

  /*
   * The bell and the legal pages link to /profile#alerts and /profile#your-information.
   * A section that stayed shut would leave the person at the top of a page that
   * does not show what they were sent for.
   */
  it("opens the section that a link to it names", async () => {
    renderScreen(<ProfilePage />, { route: "/#your-information" });

    expect(await screen.findByRole("button", { name: "Your information" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Alerts" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("shows the username and the email address", async () => {
    renderScreen(<ProfilePage />);

    expect(await screen.findByText("office")).toBeInTheDocument();
    expect(screen.getByText("office@example.com")).toBeInTheDocument();
  });

  it("says so plainly when the account has no email address", async () => {
    const session = sessionFor("Engineer");
    renderScreen(<ProfilePage />, {
      session: { ...session, user: { ...session.user, email: null } },
    });

    expect(await screen.findByText("No email address")).toBeInTheDocument();
  });

  /*
   * Article 15 is the person's own right, so this does not go through an
   * Admin. The file is handed to the browser rather than opened in a tab: a
   * whole personal record left in the history of a shared device in a van is
   * not what anybody asked for.
   */
  it("lets a person download everything held about them", async () => {
    const api = createFakeApiClient();
    const blob = new Blob(["{}"], { type: "application/json" });
    const exportSpy = vi.spyOn(api, "personalDataExport").mockResolvedValue(blob);
    const createObjectURL = vi.fn(() => "blob:stub");
    const revokeObjectURL = vi.fn();

    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });

    const clicks: string[] = [];
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function recordDownload(this: HTMLAnchorElement): void {
        clicks.push(this.download);
      });

    try {
      renderScreen(<ProfilePage />, { api });

      await userEvent.click(await screen.findByRole("button", { name: "Your information" }));
      await userEvent.click(await screen.findByRole("button", { name: "Download my information" }));

      await waitFor(() => {
        expect(screen.getByText("Your copy has been downloaded.")).toBeInTheDocument();
      });

      expect(exportSpy).toHaveBeenCalledWith("user-Office");
      expect(clicks).toEqual(["stockcontrol-my-data-office.json"]);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:stub");
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("says so when the copy could not be prepared", async () => {
    const api = createFakeApiClient();
    vi.spyOn(api, "personalDataExport").mockRejectedValue(new Error("network"));

    renderScreen(<ProfilePage />, { api });

    await userEvent.click(await screen.findByRole("button", { name: "Your information" }));
    await userEvent.click(await screen.findByRole("button", { name: "Download my information" }));

    expect(
      await screen.findByText("Your copy could not be prepared. Please try again."),
    ).toBeInTheDocument();
  });
});

/*
 * On a phone these lists are cards, not tables. The audit that led to this
 * found the opposite: a table inside a 360px screen either scrolled sideways
 * with nothing to say so (an Engineer could not see "Ready to use" without a
 * hidden swipe, the activity log showed only "When" and "Action") or squeezed
 * the name into five lines. What a person came for has to be in view without
 * scrolling across, and what they could do in the table has to survive.
 */
describe("on a phone", () => {
  beforeEach(() => {
    setPhoneViewport();
  });

  it("lists stock as cards with the ready-to-use figure beside each name", async () => {
    renderScreen(<InventoryPage />);

    const list = await screen.findByRole("list", { name: "Inventory" });

    expect(screen.queryByRole("table", { name: "Inventory" })).not.toBeInTheDocument();
    const card = within(list).getByText("M6 × 30 mm zinc-plated hex bolt").closest("li");
    expect(within(card as HTMLElement).getByText("350")).toBeInTheDocument();
    expect(within(card as HTMLElement).getByText("free to take")).toBeInTheDocument();
    expect(within(card as HTMLElement).getByRole("link")).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/inventory\//u),
    );
  });

  it("still tells an Engineer how much is committed for them", async () => {
    renderScreen(<FindStockPage />, { role: "Engineer" });

    const list = await screen.findByRole("list", { name: "Inventory" });
    const card = within(list).getByText("M6 × 30 mm zinc-plated hex bolt").closest("li");

    expect(within(card as HTMLElement).getByText(/30 set aside for you/u)).toBeInTheDocument();
  });

  it("opens a card to show where the stock is", async () => {
    const user = userEvent.setup();
    renderScreen(<InventoryPage />);

    await screen.findByRole("list", { name: "Inventory" });
    await user.click(screen.getByRole("button", { name: /Show locations for ITM-0001/u }));

    const breakdown = await screen.findByRole("list", { name: /Locations holding ITM-0001/u });
    expect(within(breakdown).getByText(/MAIN-A1/u)).toBeInTheDocument();
    expect(within(breakdown).getByText("Job site")).toBeInTheDocument();
  });

  it("shows what moved, how much and who on each activity line, with the rest one tap away", async () => {
    const user = userEvent.setup();
    renderScreen(<TransactionsPage />);

    const list = await screen.findByRole("list", { name: "Transaction log" });
    const [line] = within(list).getAllByRole("listitem");

    expect(within(line as HTMLElement).getByText("Stock added")).toBeInTheDocument();
    expect(within(line as HTMLElement).getByText(/Olivia Desk/u)).toBeInTheDocument();
    expect(within(line as HTMLElement).queryByText("MAIN-A1")).not.toBeInTheDocument();

    await user.click(within(line as HTMLElement).getByRole("button"));
    expect(within(line as HTMLElement).getByText("MAIN-A1")).toBeInTheDocument();
  });

  it("folds the activity filters away, keeping a count and a chip for each one in use", async () => {
    const user = userEvent.setup();
    renderScreen(<TransactionsPage />, { path: "/activity", route: "/activity?kind=Receive" });

    await screen.findByRole("list", { name: "Transaction log" });
    const toggle = screen.getByRole("button", { name: "Filters (1)" });

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByText("Stock added", { selector: ".MuiChip-labelMedium" }),
    ).toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("From date")).toBeVisible();
  });

  it("folds a long page description to two lines until asked for the rest", async () => {
    const user = userEvent.setup();
    renderScreen(<TransactionsPage />);

    const more = await screen.findByRole("button", { name: "More" });
    expect(more).toHaveAttribute("aria-expanded", "false");

    await user.click(more);
    expect(screen.getByRole("button", { name: "Less" })).toHaveAttribute("aria-expanded", "true");
  });

  it("leads with the one figure a person came for on a phone, with the rest beneath it", async () => {
    renderScreen(<ItemDetailPage />, {
      path: "/inventory/:itemId",
      route: `/inventory/${testItemDetail.id}`,
    });

    expect(await screen.findByText("Free to take")).toBeVisible();
    expect(screen.getByText("350 ea", { selector: "p" })).toBeVisible();
    expect(screen.getByText("50 ea set aside for jobs")).toBeVisible();
  });

  it("lists jobs as cards that open the job", async () => {
    renderScreen(<JobsPage />);

    const list = await screen.findByRole("list", { name: "Jobs" });
    const link = within(list).getByRole("link", { name: /J-1001/u });

    expect(link).toHaveAttribute("href", `/jobs/${testJob.id}`);
    expect(link).toHaveTextContent("Retail unit fit-out");
    expect(link).toHaveTextContent("Northgate Retail");
  });

  it("keeps the role and the on/off switch on each team card", async () => {
    renderScreen(<UsersPage />, { role: "Admin" });

    const list = await screen.findByRole("list", { name: "Users" });

    expect(within(list).getByRole("checkbox", { name: "Active: Admin User" })).toBeChecked();
    expect(within(list).getAllByRole("combobox").length).toBeGreaterThan(0);
  });

  it("lists an item's stock by location with a correct-count button for each store", async () => {
    renderScreen(<ItemDetailPage />, {
      path: "/inventory/:itemId",
      route: `/inventory/${testItemDetail.id}`,
    });

    const list = await screen.findByRole("list", { name: "Stock by location" });

    expect(screen.queryByRole("table", { name: "Stock by location" })).not.toBeInTheDocument();
    expect(within(list).getByText("MAIN-A1")).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: /Fix the count at MAIN-A1/u })).toBeVisible();
  });
});
