import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ApiClient } from "../api/ApiClient";
import { AuthProvider } from "../auth/AuthContext";
import { createStubAuthClient } from "../test/auth";
import { OfflineEngine } from "./engine";
import { OfflineProvider, useReloadWhenSent } from "./OfflineContext";
import { createMemoryStorage } from "./storage";

function Screen({ reload }: { readonly reload: () => void }): null {
  useReloadWhenSent(reload);

  return null;
}

/*
 * Found on a real flow: after a saved collect was sent, the job page kept its old
 * numbers until it was reloaded by hand, so a second collect looked necessary.
 */
describe("a screen that shows stock", () => {
  it("loads again once saved actions have reached the server, and not before", async () => {
    const api = new ApiClient(() =>
      Promise.resolve(new Response("{}", { headers: { "content-type": "application/json" } })),
    );
    const engine = new OfflineEngine({
      storage: createMemoryStorage(),
      api,
      browser: { isOnline: () => true, subscribe: () => () => undefined },
      probe: () => Promise.resolve(true),
    });
    api.attachOffline(engine);
    const reload = vi.fn();

    render(
      <AuthProvider client={createStubAuthClient({ role: "Engineer" })}>
        <OfflineProvider engine={engine}>
          <Screen reload={reload} />
        </OfflineProvider>
      </AuthProvider>,
    );
    await act(async () => {
      await engine.setUser("user-engineer");
      await engine.setEnabled(true);
    });
    expect(reload).not.toHaveBeenCalled();

    await act(async () => {
      await engine.enqueue({
        id: "11111111-1111-4111-8111-111111111111",
        kind: "collect",
        path: "/reservations/r-1/collect",
        body: {},
        summary: "Collect 1 to site",
        performedAt: "2026-12-19T10:00:00.000Z",
      });
      await engine.flush();
    });

    expect(reload).toHaveBeenCalledTimes(1);
  });
});
