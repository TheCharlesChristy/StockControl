import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  type RenderResult,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type {
  AuthClient,
  AuthenticatedSession,
  AuthenticatedUser,
  SessionFeatures,
  SessionOutcome,
  SignInCredentials,
  UserRole,
} from "../auth/auth-types";
import { AuthRequestError } from "../auth/AuthClient";
import { createFakeApiClient } from "../test/fake-api";
import { createStubAuthClient } from "../test/auth";
import { setDesktopViewport } from "../test/setup";
import { QUEUE_CHANGED_EVENT } from "../features/stock-capture/queue-events";
import { StockControlProviders } from "./App";
import { AppRoutes } from "./AppRoutes";

function userForRole(role: UserRole): AuthenticatedUser {
  return {
    id: `test-${role.toLowerCase()}`,
    username: role.toLowerCase(),
    email: `${role.toLowerCase()}@example.com`,
    displayName: `${role} User`,
    role,
    profilePhotoUrl: null,
    mustChangePassword: false,
  };
}

function sessionForUser(user: AuthenticatedUser): AuthenticatedSession {
  return {
    user,
    issuedAt: "2026-07-29T09:00:00.000Z",
    expiresAt: "2026-07-29T21:00:00.000Z",
  };
}

const noFeatures: SessionFeatures = { stockCapture: false };

class FakeAuthClient implements AuthClient {
  private session: AuthenticatedSession | null;

  public constructor(
    sessionUser: AuthenticatedUser | null = null,
    private readonly signInUser: AuthenticatedUser = userForRole("Office"),
    private readonly features: SessionFeatures = noFeatures,
  ) {
    this.session = sessionUser === null ? null : sessionForUser(sessionUser);
  }

  public getSession(signal: AbortSignal): Promise<SessionOutcome | null> {
    signal.throwIfAborted();
    return Promise.resolve(
      this.session === null ? null : { session: this.session, features: this.features },
    );
  }

  public signIn(credentials: SignInCredentials): Promise<SessionOutcome> {
    void credentials;
    this.session = sessionForUser(this.signInUser);
    return Promise.resolve({ session: this.session, features: this.features });
  }

  public signOut(): Promise<void> {
    this.session = null;
    return Promise.resolve();
  }
}

function renderRoute(path: string, authClient: AuthClient = new FakeAuthClient()): RenderResult {
  return render(
    <StockControlProviders authClient={authClient} apiClient={createFakeApiClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </StockControlProviders>,
  );
}

function renderSignInWithRedirect(
  from: unknown,
  authClient: AuthClient = new FakeAuthClient(),
): RenderResult {
  return render(
    <StockControlProviders authClient={authClient} apiClient={createFakeApiClient()}>
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/sign-in",
            state: { from },
          },
        ]}
      >
        <AppRoutes />
      </MemoryRouter>
    </StockControlProviders>,
  );
}

async function completeValidSignIn(): Promise<void> {
  const user = userEvent.setup();
  fireEvent.change(await screen.findByLabelText("Username"), {
    target: { value: "office" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "password123" },
  });
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("StockControl application routes", () => {
  it("redirects an anonymous protected-route visit to sign in", async () => {
    renderRoute("/inventory");

    expect(
      await screen.findByRole("heading", { name: "Sign in to StockControl" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toHaveAttribute("autocomplete", "username");
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
  });

  it("shows accessible validation feedback for invalid credentials", async () => {
    const user = userEvent.setup();
    renderRoute("/sign-in");

    await user.type(await screen.findByLabelText("Username"), "not a username");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Use letters, numbers, dots, hyphens and underscores only",
    );
  });

  it("requires a password before calling the authentication service", async () => {
    const user = userEvent.setup();
    const client = new FakeAuthClient();
    const signIn = vi.spyOn(client, "signIn");
    renderRoute("/sign-in", client);

    await user.type(await screen.findByLabelText("Username"), "office");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Enter your password.");
    expect(signIn).not.toHaveBeenCalled();
  });

  it("can show and hide the password without changing its value", async () => {
    const user = userEvent.setup();
    renderRoute("/sign-in");
    const password = await screen.findByLabelText("Password");

    await user.type(password, "password123");
    expect(password).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(password).toHaveAttribute("type", "text");
    expect(password).toHaveValue("password123");

    await user.click(screen.getByRole("button", { name: "Hide password" }));
    expect(password).toHaveAttribute("type", "password");
  });

  // Failure mode: every failure said "check your details", so someone on a
  // poor signal was told their password was wrong, and a rate-limited person
  // was told to keep trying.
  it.each([
    [new AuthRequestError("Sign in", 429), /too many attempts/u],
    [new AuthRequestError("Sign in", 502), /could not be reached/u],
    [new TypeError("Failed to fetch"), /could not be reached/u],
  ])(
    "does not blame the password when sign-in fails for another reason (%#)",
    async (failure, message) => {
      const client: AuthClient = {
        getSession: () => Promise.resolve(null),
        signIn: () => Promise.reject(failure),
        signOut: () => Promise.resolve(),
      };
      renderRoute("/sign-in", client);

      await completeValidSignIn();

      expect(await screen.findByRole("alert")).toHaveTextContent(message);
    },
  );

  it("shows safe feedback and restores the form when sign-in fails", async () => {
    const client: AuthClient = {
      getSession: () => Promise.resolve(null),
      signIn: () => Promise.reject(new AuthRequestError("Sign in", 401)),
      signOut: () => Promise.resolve(),
    };
    renderRoute("/sign-in", client);

    await completeValidSignIn();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We could not sign you in. Check your details and try again.",
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(screen.getByLabelText("Username")).toBeEnabled();
  });

  /*
   * Scanning an item's QR code while signed out has to come back to that item
   * once you have signed in. It is the only journey that survives sign-in.
   */
  it("returns a signed-in user to a record they asked for by link", async () => {
    renderSignInWithRedirect("/inventory/item-1");

    await completeValidSignIn();

    expect(
      await screen.findByRole("heading", { name: /M6 × 30 mm zinc-plated hex bolt/u }),
    ).toBeInTheDocument();
  });

  /*
   * Arriving from a camera is a full page load, so there is no router history
   * state to carry the destination — only the URL. This is the case the demo
   * journey walks, and the one that used to bounce to the dashboard.
   */
  it("returns to the record when only the URL remembers it", async () => {
    renderRoute("/sign-in?next=%2Finventory%2Fitem-1");

    await completeValidSignIn();

    expect(
      await screen.findByRole("heading", { name: /M6 × 30 mm zinc-plated hex bolt/u }),
    ).toBeInTheDocument();
  });

  /*
   * Signing in flips the auth status while the sign-in page is running its own
   * redirect. Both sides have to choose the same destination or they race, and
   * the visitor lands wherever the later navigation happened to point.
   */
  it("sends an already-signed-in visitor on /sign-in to the record, not the dashboard", async () => {
    renderRoute("/sign-in?next=%2Finventory%2Fitem-1", new FakeAuthClient(userForRole("Office")));

    expect(
      await screen.findByRole("heading", { name: /M6 × 30 mm zinc-plated hex bolt/u }),
    ).toBeInTheDocument();
  });

  it.each([
    null,
    "https://malicious.example/steal",
    "//malicious.example/steal",
    String.raw`/\malicious.example\steal`,
    "/sign-in",
    /* A section, not a record: signing in again starts at the dashboard. */
    "/inventory?query=bolts#results",
    "/activity",
  ])("falls back to the dashboard for redirect state %#", async (from) => {
    renderSignInWithRedirect(from);

    await completeValidSignIn();

    expect(await screen.findByRole("heading", { name: /Hello/u })).toBeInTheDocument();
  });

  it("signs an Admin into the role-aware dashboard shell", async () => {
    const user = userEvent.setup();
    renderRoute("/sign-in", new FakeAuthClient(null, userForRole("Admin")));

    fireEvent.change(await screen.findByLabelText("Username"), {
      target: { value: "admin.owner" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: /Hello/u })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Admin" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Your account/u }));
    expect(await screen.findByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
  }, 15_000);

  /*
   * Failure mode: with no signal the sign-out request failed, the app went to
   * the sign-in page anyway, and the still-live session bounced the person
   * straight back in, so on a shared phone it looked like they had signed out.
   */
  it("says so, and stays signed in, when the sign-out cannot reach the server", async () => {
    const authClient = new FakeAuthClient(userForRole("Office"));
    vi.spyOn(authClient, "signOut").mockRejectedValue(new Error("offline"));
    renderRoute("/dashboard", authClient);

    await userEvent.click(await screen.findByRole("button", { name: /^Your account/u }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    expect(await screen.findByText(/You are still signed in/u)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Hello/u })).toBeInTheDocument();
  });

  it("shows counts and recent activity from the API rather than invented figures", async () => {
    renderRoute("/dashboard", new FakeAuthClient(userForRole("Admin")));

    expect(await screen.findByRole("heading", { name: /Hello/u })).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "1 request to approve" }),
    ).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Recent activity" }));
    expect(await screen.findByText(/Olivia Desk/u)).toBeInTheDocument();
    expect(screen.queryByText("£184k")).not.toBeInTheDocument();
  });

  it("shows issue reporting only after the API confirms it is configured", async () => {
    renderRoute("/dashboard", new FakeAuthClient(userForRole("Admin")));

    await userEvent.click(await screen.findByRole("button", { name: /^Your account/u }));
    expect(await screen.findByRole("menuitem", { name: "Report an issue" })).toBeInTheDocument();
  });

  it("updates the document title and focuses main content after navigation", async () => {
    const user = userEvent.setup();
    renderRoute("/dashboard", new FakeAuthClient(userForRole("Admin")));

    await screen.findByRole("heading", { name: /Hello/u });
    await waitFor(() => {
      expect(document.title).toBe("Home · StockControl");
    });

    await user.click(screen.getByRole("link", { name: "Stock" }));

    expect(await screen.findByRole("heading", { name: "Stock" })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe("Parts · StockControl");
      expect(screen.getByRole("main")).toHaveFocus();
    });
  });

  it("gives a phone a bottom bar with Scan in the middle instead of a menu to open", async () => {
    setDesktopViewport(false);
    const user = userEvent.setup();
    renderRoute("/dashboard", new FakeAuthClient(userForRole("Admin")));

    const bar = await screen.findByRole("navigation", { name: "Main" });
    expect(screen.queryByRole("button", { name: "Open navigation" })).not.toBeInTheDocument();
    expect(within(bar).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    expect(within(bar).getByRole("button", { name: "Scan an item" })).toBeInTheDocument();

    await user.click(within(bar).getByRole("link", { name: "Stock" }));

    expect(await screen.findByRole("heading", { name: "Stock" })).toBeInTheDocument();
    expect(within(bar).getByRole("link", { name: "Stock" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  // Office and Admin have a fifth slot for the sections they open less often.
  it("keeps the rarer sections behind More for Office and Admin", async () => {
    setDesktopViewport(false);
    const user = userEvent.setup();
    renderRoute("/dashboard", new FakeAuthClient(userForRole("Admin")));

    const bar = await screen.findByRole("navigation", { name: "Main" });
    expect(within(bar).queryByRole("link", { name: "Reports" })).not.toBeInTheDocument();

    await user.click(within(bar).getByRole("button", { name: "More" }));
    const sheet = await screen.findByRole("dialog", { name: "More sections" });
    for (const name of ["Buying", "Reports", "Admin", "Assistant"]) {
      expect(
        within(sheet).getByRole("link", { name: new RegExp(`^${name}`, "u") }),
      ).toBeInTheDocument();
    }
  });

  // Regression: the grab handle on the More sheet looked draggable but did
  // nothing, so the only way out was tapping the backdrop.
  it("lets the More sheet be dragged up to enlarge it and down to dismiss it", async () => {
    setDesktopViewport(false);
    // jsdom has no pointer capture, which a real phone needs to keep the drag.
    Element.prototype.setPointerCapture = vi.fn();
    const user = userEvent.setup();
    renderRoute("/dashboard", new FakeAuthClient(userForRole("Admin")));

    const bar = await screen.findByRole("navigation", { name: "Main" });
    await user.click(within(bar).getByRole("button", { name: "More" }));
    const sheet = await screen.findByRole("dialog", { name: "More sections" });
    const handle = within(sheet).getByTestId("more-sheet-handle");
    const drag = (from: number, to: number): void => {
      fireEvent.pointerDown(handle, { pointerId: 1, clientY: from });
      fireEvent.pointerMove(handle, { pointerId: 1, clientY: to });
      fireEvent.pointerUp(handle, { pointerId: 1, clientY: to });
    };

    drag(400, 300);
    expect(sheet).toHaveAttribute("data-expanded", "true");

    drag(300, 400);
    expect(sheet).toHaveAttribute("data-expanded", "false");
    expect(screen.getByRole("dialog", { name: "More sections" })).toBeInTheDocument();

    drag(300, 400);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "More sections" })).not.toBeInTheDocument();
    });
  });

  // An Engineer's whole app fits in the bar, so there is no More to hunt through.
  it("gives an Engineer four places and no More", async () => {
    setDesktopViewport(false);
    renderRoute("/dashboard", new FakeAuthClient(userForRole("Engineer")));

    const bar = await screen.findByRole("navigation", { name: "Main" });
    for (const name of ["Home", "Jobs", "Stock", "My van"]) {
      expect(within(bar).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(within(bar).queryByRole("button", { name: "More" })).not.toBeInTheDocument();
  });

  // Help, reporting and signing out left the cramped phone header for this menu.
  it("puts the account, help and sign out in one menu on a phone", async () => {
    setDesktopViewport(false);
    const user = userEvent.setup();
    renderRoute("/dashboard", new FakeAuthClient(userForRole("Engineer")));

    await user.click(await screen.findByRole("button", { name: "Your account" }));
    const menu = await screen.findByRole("menu", { name: "Your account" });

    for (const name of [
      "Profile and alerts",
      "My activity",
      "How to use this page",
      "Privacy and legal",
      "Sign out",
    ]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
  });

  /*
   * The only hint that something was waiting used to be a chip inside the
   * camera, which nobody sees until they have already decided to photograph
   * something.
   */
  it("shows how many photographed items are waiting beside the review queue", async () => {
    setDesktopViewport(true);
    const requests: string[] = [];
    render(
      <StockControlProviders
        authClient={
          new FakeAuthClient(userForRole("Office"), userForRole("Office"), { stockCapture: true })
        }
        apiClient={createFakeApiClient(
          { "/stock-capture/queue-summary": { queue: { ready: 3, working: 1, stuck: 0 } } },
          ({ path }) => requests.push(path),
        )}
      >
        <MemoryRouter initialEntries={["/inventory"]}>
          <AppRoutes />
        </MemoryRouter>
      </StockControlProviders>,
    );

    const addStock = await screen.findByRole("link", { name: /^add stock/iu });
    await waitFor(() => {
      expect(addStock).toHaveAccessibleName("Add stock, 3 waiting for you");
    });

    /* The queue page says so when its contents move, so the number beside it
     * does not disagree with it until the next tick. */
    const before = requests.filter((path) => path === "/stock-capture/queue-summary").length;
    window.dispatchEvent(new Event(QUEUE_CHANGED_EVENT));
    await waitFor(() => {
      expect(requests.filter((path) => path === "/stock-capture/queue-summary")).toHaveLength(
        before + 1,
      );
    });
  });

  it("does not ask about a queue it will not show", async () => {
    setDesktopViewport(true);
    const requests: string[] = [];
    render(
      <StockControlProviders
        authClient={new FakeAuthClient(userForRole("Office"))}
        apiClient={createFakeApiClient({}, ({ path }) => requests.push(path))}
      >
        <MemoryRouter initialEntries={["/dashboard"]}>
          <AppRoutes />
        </MemoryRouter>
      </StockControlProviders>,
    );

    await screen.findByRole("link", { name: "Stock" });
    expect(requests).not.toContain("/stock-capture/queue-summary");
  });

  it.each(["Engineer", "Office"] as const)(
    "protects the Admin-only team section from %s",
    async (role) => {
      renderRoute("/team", new FakeAuthClient(userForRole(role)));

      expect(await screen.findByRole("heading", { name: "Access restricted" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
    },
  );

  // Engineers have no use for the ChatGPT activity tab, and the server refuses
  // them too. The feature is switched on here so that the role, not the
  // feature flag, is what is being tested.
  it("gives an Engineer no ChatGPT tab, and sends a direct link to the movements", async () => {
    renderRoute(
      "/activity/chatgpt",
      createStubAuthClient({
        role: "Engineer",
        features: { stockCapture: true, mcpActivity: true },
      }),
    );

    expect(await screen.findByRole("heading", { name: "Your activity" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "ChatGPT" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "ChatGPT activity" })).not.toBeInTheDocument();
  });

  it.each(["Office", "Admin"] as const)(
    "gives %s History with a ChatGPT tab under Reports, and no separate menu entry",
    async (role) => {
      renderRoute(
        "/activity",
        createStubAuthClient({ role, features: { stockCapture: true, mcpActivity: true } }),
      );

      expect(await screen.findByRole("tab", { name: "ChatGPT" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("link", { name: "Reports" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Transactions" })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "ChatGPT activity" })).not.toBeInTheDocument();
    },
  );

  it("hides the tab when ChatGPT access is not switched on, even for an Admin", async () => {
    renderRoute("/activity", createStubAuthClient({ role: "Admin" }));

    expect(await screen.findByRole("heading", { name: "Reports" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "ChatGPT" })).not.toBeInTheDocument();
  });

  // Links, bookmarks and the old menu entries all pointed at these.
  it("sends the old Transactions address to Activity, keeping its filters", async () => {
    renderRoute("/transactions?itemId=ITM-0001", createStubAuthClient({ role: "Office" }));

    expect(await screen.findByRole("heading", { name: "Reports" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Item/u)).toHaveValue("ITM-0001");
  });

  it("sends the old ChatGPT activity address to its tab, keeping its filters", async () => {
    renderRoute(
      "/mcp-activity?outcome=Incomplete",
      createStubAuthClient({
        role: "Office",
        features: { stockCapture: true, mcpActivity: true },
      }),
    );

    expect(await screen.findByRole("tab", { name: "ChatGPT" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("gives an Admin the team section", async () => {
    renderRoute("/team", new FakeAuthClient(userForRole("Admin")));

    expect(await screen.findByRole("heading", { name: "Admin" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Admin" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Team" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("heading", { name: "Access restricted" })).not.toBeInTheDocument();
  });

  it.each([
    {
      path: "/error",
      heading: "This view could not be loaded",
    },
    {
      path: "/not-a-real-page",
      heading: "Page not found",
    },
  ])("renders the $heading route state", async ({ path, heading }): Promise<void> => {
    renderRoute(path, new FakeAuthClient(userForRole("Admin")));

    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
  });

  it("says it is loading, out loud, while a page is on its way", async () => {
    renderRoute("/loading", new FakeAuthClient(userForRole("Admin")));

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });
});

/*
 * A privacy notice that only opens once you are signed in tells a new starter
 * nothing before they are recorded, so this route sits outside the
 * authentication guard. That placement is easy to undo by accident when
 * routes are reshuffled, which is why it is asserted rather than assumed.
 */
describe("the privacy notice", () => {
  it("can be read without signing in", async () => {
    renderRoute("/privacy");

    expect(
      await screen.findByRole("heading", { name: "How StockControl uses your information" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe("Privacy notice · StockControl");
    });
  });

  it("is reachable from the sign-in screen, with the title and focus a navigation gets", async () => {
    const user = userEvent.setup();
    renderRoute("/sign-in");

    const link = await screen.findByRole("link", { name: "How your information is used" });
    expect(link).toBeInTheDocument();

    await user.click(link);

    expect(
      await screen.findByRole("heading", { name: "How StockControl uses your information" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe("Privacy notice · StockControl");
      expect(screen.getByRole("main")).toHaveFocus();
    });
  });
});

/*
 * Every legal page is read before somebody is inside, so each sits outside the
 * authentication guard — like the privacy notice, an easy thing to undo by
 * accident when routes are reshuffled.
 */
describe("the other legal pages", () => {
  it.each([
    { path: "/cookies", heading: "Cookies and similar technologies", title: "Cookie policy" },
    { path: "/terms", heading: "Terms of use", title: "Terms of use" },
    {
      path: "/subprocessors",
      heading: "Who else handles your information",
      title: "Sub-processors",
    },
    { path: "/accessibility", heading: "Accessibility", title: "Accessibility" },
  ])("$path can be read without signing in", async ({ path, heading, title }) => {
    renderRoute(path);

    expect(await screen.findByRole("heading", { name: heading, level: 1 })).toBeInTheDocument();
    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe(`${title} \u00b7 StockControl`);
    });
  });

  it("are linked from the sign-in screen, four to a footer", async () => {
    renderRoute("/sign-in");

    const legal = await screen.findByRole("navigation", { name: "Legal" });
    expect(
      within(legal)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Privacy and legal", "How your information is used", "Cookies", "Terms of use"]);
  });

  // The footer dropped these two, so the overview is the only way left to
  // them from a page that is not the privacy notice.
  it("still offers the sub-processors and accessibility pages from the overview", async () => {
    renderRoute("/legal");

    await screen.findByRole("heading", { name: "Your information, in plain English", level: 1 });
    for (const path of ["/subprocessors", "/accessibility"]) {
      expect(screen.getAllByRole("link").some((link) => link.getAttribute("href") === path)).toBe(
        true,
      );
    }
  });
});

describe("the privacy and legal hub", () => {
  it("can be read without signing in, and offers a way in", async () => {
    renderRoute("/legal");

    expect(
      await screen.findByRole("heading", { name: "Your information, in plain English", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe("Privacy and legal \u00b7 StockControl");
    });
  });

  it("is linked from the sign-in screen", async () => {
    renderRoute("/sign-in");

    const legal = await screen.findByRole("navigation", { name: "Legal" });
    expect(within(legal).getByRole("link", { name: "Privacy and legal" })).toHaveAttribute(
      "href",
      "/legal",
    );
  });

  /*
   * Reading the privacy notice used to throw a signed-in person out of the app
   * into a bare page, which is part of why nobody could find it again.
   */
  it("keeps a signed-in person inside the app, with the menu entry highlighted", async () => {
    renderRoute("/privacy", createStubAuthClient({ role: "Engineer" }));

    expect(
      await screen.findByRole("heading", { name: "How StockControl uses your information" }),
    ).toBeInTheDocument();
    const entry = within(screen.getByLabelText("Primary navigation")).getByRole("link", {
      name: "Privacy and legal",
    });
    expect(entry).toHaveAttribute("href", "/legal");
    expect(entry).toHaveClass("Mui-selected");
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });
});
