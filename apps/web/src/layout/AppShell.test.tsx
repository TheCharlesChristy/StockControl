import { render, screen, within } from "@testing-library/react";
import type { AuthenticatedSession } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../app/App";
import type { AuthClient, SessionOutcome, SignInCredentials } from "../auth/auth-types";
import { createFakeApiClient } from "../test/fake-api";
import { AppShell } from "./AppShell";

const adminSession: AuthenticatedSession = {
  user: {
    id: "user-admin",
    username: "admin.owner",
    email: "admin.owner@example.com",
    displayName: "Alex Owner",
    role: "Admin",
    profilePhotoUrl: null,
    mustChangePassword: false,
  },
  issuedAt: "2026-07-30T09:00:00.000Z",
  expiresAt: "2026-07-30T21:00:00.000Z",
};

class StubAuthClient implements AuthClient {
  public getSession(signal: AbortSignal): Promise<SessionOutcome | null> {
    signal.throwIfAborted();
    return Promise.resolve({ session: adminSession, features: { stockCapture: false } });
  }

  public signIn(credentials: SignInCredentials): Promise<SessionOutcome> {
    void credentials;
    return Promise.resolve({ session: adminSession, features: { stockCapture: false } });
  }

  public signOut(): Promise<void> {
    return Promise.resolve();
  }
}

function renderShellAt(route: string): void {
  render(
    <StockControlProviders authClient={new StubAuthClient()} apiClient={createFakeApiClient()}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<p>Page body</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

describe("the app shell", () => {
  /*
   * The privacy link used to be pinned between the list and the signed-in card,
   * which left less room for the list and hid an Admin's last sections with
   * nothing to say the list went on. Keeping it inside the list means every
   * entry shares one scroll.
   */
  it("keeps every section, the privacy link included, in one list", async () => {
    renderShellAt("/dashboard");

    const nav = await screen.findByRole("navigation", { name: "Workspace" });
    for (const name of [
      "Home",
      "Stock",
      "Jobs",
      "Buying",
      "Reports",
      "Admin",
      "Privacy and legal",
    ]) {
      // Jobs may carry a count of waiting requests in its name.
      expect(
        within(nav).getByRole("link", { name: new RegExp(`^${name}`, "u") }),
      ).toBeInTheDocument();
    }
  });

  it("names the profile page in the top bar rather than falling back to the product name", async () => {
    renderShellAt("/profile");

    expect(await screen.findByRole("heading", { name: "Profile" })).toBeInTheDocument();
  });
});
