import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { ApiClient } from "../api/ApiClient";
import { StockControlProviders } from "../app/App";
import { OfflineEngine } from "../offline/engine";
import { createMemoryStorage, type QueuedCommand } from "../offline/storage";
import { createStubAuthClient } from "../test/auth";
import { createFakeApiClient } from "../test/fake-api";
import { AppShell } from "./AppShell";

const waiting: QueuedCommand = {
  id: "11111111-1111-4111-8111-111111111111",
  userId: "user-engineer",
  kind: "book-out",
  path: "/jobs/job-1/book-out",
  body: {},
  summary: "Book 2 × elbow to Oak Rd",
  performedAt: "2026-12-18T10:00:00.000Z",
  status: "waiting",
  problem: null,
};

function renderShell(queue: readonly QueuedCommand[]): { readonly signOut: () => Promise<void> } {
  const storage = createMemoryStorage();
  void Promise.all(queue.map((command) => storage.putQueued(command)));
  void storage.setSetting("enabled", true);
  const api = createFakeApiClient();
  const engine = new OfflineEngine({
    storage,
    api: new ApiClient(() => new Promise(() => undefined)),
    probe: () => Promise.resolve(false),
  });
  const signOut = vi.fn(() => Promise.resolve());
  const auth = { ...createStubAuthClient({ role: "Engineer" }), signOut };

  render(
    <StockControlProviders authClient={auth} apiClient={api} offlineEngine={engine}>
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<p>Page body</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );

  return { signOut };
}

/** Signing out sits in the account menu, on every size of screen. */
async function pressSignOut(): Promise<void> {
  await userEvent.click(await screen.findByRole("button", { name: /^Your account/u }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
}

describe("signing out of a phone with actions still to send", () => {
  /*
   * Signing out leaves the saved actions on the phone to be sent next time,
   * but an engineer who did not know that could think they had been lost, or
   * hand the phone on believing the job was booked.
   */
  it("says what is still waiting and lets them stay signed in", async () => {
    const { signOut } = renderShell([waiting]);
    await screen.findByText(/Sending 1 saved action/u);

    await pressSignOut();
    const dialog = await screen.findByRole("dialog", {
      name: /sign out with things still to send/iu,
    });
    expect(within(dialog).getByText(/One action is saved on this phone/u)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Stay signed in" }));
    expect(signOut).not.toHaveBeenCalled();
  });

  it("signs out when they say so anyway", async () => {
    const { signOut } = renderShell([waiting]);
    await screen.findByText(/Sending 1 saved action/u);

    await pressSignOut();
    await userEvent.click(await screen.findByRole("button", { name: "Sign out anyway" }));

    expect(signOut).toHaveBeenCalledOnce();
  });

  it("signs out without asking when nothing is waiting", async () => {
    const { signOut } = renderShell([]);
    await pressSignOut();

    expect(signOut).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
