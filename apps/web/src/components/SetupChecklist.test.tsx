import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthenticatedSession } from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../app/App";
import type { AuthClient, SessionOutcome, SignInCredentials } from "../auth/auth-types";
import { createFakeApiClient } from "../test/fake-api";
import { SetupChecklist } from "./SetupChecklist";

const session: AuthenticatedSession = {
  user: {
    id: "user-1",
    username: "olivia",
    email: "olivia@example.com",
    displayName: "Olivia Desk",
    role: "Office",
    profilePhotoUrl: null,
    mustChangePassword: false,
  },
  issuedAt: "2026-07-30T09:00:00.000Z",
  expiresAt: "2026-07-30T21:00:00.000Z",
};

class StubAuthClient implements AuthClient {
  public getSession(signal: AbortSignal): Promise<SessionOutcome | null> {
    signal.throwIfAborted();
    return Promise.resolve({ session, features: { stockCapture: false } });
  }

  public signIn(credentials: SignInCredentials): Promise<SessionOutcome> {
    void credentials;
    return Promise.resolve({ session, features: { stockCapture: false } });
  }

  public signOut(): Promise<void> {
    return Promise.resolve();
  }
}

const renderChecklist = (
  setup: Parameters<typeof SetupChecklist>[0]["setup"],
): ReturnType<typeof render> =>
  render(
    <StockControlProviders authClient={new StubAuthClient()} apiClient={createFakeApiClient()}>
      <MemoryRouter>
        <SetupChecklist setup={setup} />
      </MemoryRouter>
    </StockControlProviders>,
  );

describe("the first-run checklist", () => {
  it("points at the next job that is not done and nothing after it", async () => {
    renderChecklist({ hasStore: true, hasItems: false, hasStock: false, hasTeammate: false });

    expect(await screen.findByText("Getting started")).toBeVisible();
    expect(screen.getByText("1 of 4")).toBeVisible();
    expect(screen.getByRole("link", { name: "Import a spreadsheet" })).toHaveAttribute(
      "href",
      "/inventory/import",
    );
    expect(screen.queryByRole("link", { name: "Open team" })).toBeNull();
  });

  it("disappears by itself once there is a store, items and stock", async () => {
    const { container } = renderChecklist({
      hasStore: true,
      hasItems: true,
      hasStock: true,
      hasTeammate: false,
    });

    await waitFor(() => {
      expect(container).toBeEmptyDOMElement();
    });
  });

  it("can be hidden for the visit without remembering anything on the device", async () => {
    renderChecklist({ hasStore: false, hasItems: false, hasStock: false, hasTeammate: false });

    await userEvent.click(await screen.findByRole("button", { name: "Hide for now" }));

    expect(screen.queryByText("Getting started")).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });
});
