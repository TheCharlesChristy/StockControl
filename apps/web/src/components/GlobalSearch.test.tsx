import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthenticatedSession } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../app/App";
import type { AuthClient, SessionOutcome, SignInCredentials } from "../auth/auth-types";
import { createFakeApiClient, type RecordedRequest } from "../test/fake-api";
import { GlobalSearch } from "./GlobalSearch";

function sessionFor(role: "Admin" | "Office" | "Engineer"): AuthenticatedSession {
  return {
    user: {
      id: "user-1",
      username: "sam",
      email: null,
      displayName: "Sam",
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

function Where(): React.ReactElement {
  const location = useLocation();
  return <p>{`at ${location.pathname}${location.search}`}</p>;
}

function renderSearch(
  role: "Admin" | "Office" | "Engineer",
  recorded: RecordedRequest[] = [],
  overrides: Readonly<Record<string, unknown>> = {},
): void {
  render(
    <StockControlProviders
      authClient={new StubAuthClient(sessionFor(role))}
      apiClient={createFakeApiClient(overrides, (request) => recorded.push(request))}
    >
      <MemoryRouter>
        <GlobalSearch />
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

describe("the header search", () => {
  it("finds parts, jobs and places in one list and opens the one you pick", async () => {
    const user = userEvent.setup();
    renderSearch("Office");

    await user.click(await screen.findByRole("button", { name: "Find a part, job or place" }));
    await user.type(screen.getByRole("textbox"), "aisle");

    expect(await screen.findByText("Places")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Aisle A/ }));

    expect(await screen.findByText("at /locations?find=Aisle%20A")).toBeVisible();
  });

  it("takes you to the part's own page", async () => {
    const user = userEvent.setup();
    renderSearch("Engineer");

    await user.click(await screen.findByRole("button", { name: "Find a part, job or place" }));
    await user.type(screen.getByRole("textbox"), "bolt");
    await user.click(await screen.findByRole("button", { name: /zinc-plated hex bolt/ }));

    expect(await screen.findByText("at /inventory/item-1")).toBeVisible();
  });

  it("opens from the slash key, but not while somebody is typing in a box", async () => {
    const user = userEvent.setup();
    render(
      <StockControlProviders
        authClient={new StubAuthClient(sessionFor("Office"))}
        apiClient={createFakeApiClient()}
      >
        <MemoryRouter>
          <GlobalSearch />
          <input aria-label="Notes" />
        </MemoryRouter>
      </StockControlProviders>,
    );

    await user.click(screen.getByLabelText("Notes"));
    await user.keyboard("/");
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(document.body);
    await user.keyboard("/");
    expect(await screen.findByRole("dialog")).toBeVisible();
  });

  it("asks for a couple of letters before it searches anything", async () => {
    const user = userEvent.setup();
    const recorded: RecordedRequest[] = [];
    renderSearch("Office", recorded);

    await user.click(await screen.findByRole("button", { name: "Find a part, job or place" }));
    await user.type(screen.getByRole("textbox"), "a");

    expect(screen.getByText(/at least two letters/i)).toBeVisible();
    expect(recorded.filter((request) => request.path === "/items")).toHaveLength(0);
  });

  it("says so when nothing matches", async () => {
    const user = userEvent.setup();
    renderSearch("Office", [], {
      "/items": { rows: [], total: 0, limit: 5, offset: 0 },
      "/jobs": { jobs: [] },
    });

    await user.click(await screen.findByRole("button", { name: "Find a part, job or place" }));
    await user.type(screen.getByRole("textbox"), "zzzz");

    expect(await screen.findByText(/Nothing found/)).toBeVisible();
  });

  /*
   * People are only searched for those who may open the team page; the list
   * would otherwise be fetched, and filtered, for people who cannot use it.
   */
  it("looks for people only when the signed-in role manages the team", async () => {
    const user = userEvent.setup();
    const office: RecordedRequest[] = [];
    renderSearch("Office", office);
    await user.click(await screen.findByRole("button", { name: "Find a part, job or place" }));
    await user.type(screen.getByRole("textbox"), "admin");
    await screen.findByText("Parts");
    expect(screen.queryByText("People")).toBeNull();
    expect(office.some((request) => request.path === "/users")).toBe(false);
  });

  it("lists people for an administrator", async () => {
    const user = userEvent.setup();
    renderSearch("Admin");

    await user.click(await screen.findByRole("button", { name: "Find a part, job or place" }));
    await user.type(screen.getByRole("textbox"), "admin");
    await user.click(await screen.findByRole("button", { name: /Admin User/ }));

    expect(await screen.findByText("at /team/test-admin")).toBeVisible();
  });
});
