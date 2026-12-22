import { act, render, screen, waitFor } from "@testing-library/react";
import { useCallback, useState, type ReactElement } from "react";
import { describe, expect, it } from "vitest";

import { AuthProvider, useAuth } from "../auth/AuthContext";
import { createStubAuthClient } from "../test/auth";
import { ApiClient } from "./ApiClient";
import { ApiProvider, useApi, useResource } from "./ApiContext";

interface Pending {
  readonly resolve: (value: string) => void;
}

function Probe({
  pending,
  name,
}: {
  readonly pending: Pending[];
  readonly name: string;
}): ReactElement {
  const load = useCallback(
    () =>
      new Promise<string>((resolve) => {
        pending.push({ resolve });
      }),
    [pending],
  );
  const resource = useResource(load, { rememberAs: name });

  return <p>{resource.status === "ready" ? `showing ${resource.data ?? ""}` : "loading"}</p>;
}

function Switcher({
  pending,
  onApi,
}: {
  readonly pending: Pending[];
  readonly onApi: (api: ApiClient) => void;
}): ReactElement {
  const [open, setOpen] = useState(true);
  onApi(useApi());
  const { user } = useAuth();

  /* The real app draws nothing behind the sign-in guard until it knows who this is. */
  if (user === null) {
    return <p>waiting</p>;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        toggle
      </button>
      {open && <Probe pending={pending} name="list" />}
    </>
  );
}

function stubClient(): ApiClient {
  return new ApiClient(() => Promise.resolve(new Response("{}", { status: 200 })));
}

async function toggle(): Promise<void> {
  await act(async () => {
    screen.getByRole("button", { name: "toggle" }).click();
    await Promise.resolve();
  });
}

describe("remembering what a list showed last time", () => {
  // Failure mode: every move between pages started from a blank skeleton, so
  // the app felt slow on a connection that was merely ordinary.
  it("paints the previous answer at once on coming back, and replaces it when the server replies", async () => {
    const pending: Pending[] = [];
    render(
      <AuthProvider client={createStubAuthClient()}>
        <ApiProvider client={stubClient()}>
          <Switcher pending={pending} onApi={() => undefined} />
        </ApiProvider>
      </AuthProvider>,
    );
    expect(await screen.findByText("loading")).toBeInTheDocument();
    // The request is made in an effect, after "loading" is already on screen. Resolving
    // before it exists silently did nothing, and the test then waited in vain on a slow runner.
    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => {
      pending[0]?.resolve("first");
      await Promise.resolve();
    });
    // One microtask is not always enough for React to flush the state this resolve causes.
    expect(await screen.findByText("showing first")).toBeInTheDocument();

    await toggle();
    await toggle();
    expect(screen.getByText("showing first")).toBeInTheDocument();
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => {
      pending[1]?.resolve("second");
      await Promise.resolve();
    });
    // One microtask is not always enough for React to flush the state this resolve causes.
    expect(await screen.findByText("showing second")).toBeInTheDocument();
  });

  // Failure mode to avoid: booking stock out and then seeing the old number
  // until the refresh lands. Anything this browser has changed makes every
  // remembered answer untrustworthy.
  it("does not show an answer from before this browser changed something", async () => {
    const pending: Pending[] = [];
    const client = stubClient();
    render(
      <AuthProvider client={createStubAuthClient()}>
        <ApiProvider client={client}>
          <Switcher pending={pending} onApi={() => undefined} />
        </ApiProvider>
      </AuthProvider>,
    );
    await screen.findByText("loading");
    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => {
      pending[0]?.resolve("before");
      await Promise.resolve();
    });
    await toggle();

    await act(async () => {
      await client.createItem({} as never).catch(() => undefined);
    });
    expect(client.writeCount).toBeGreaterThan(0);
    await toggle();

    expect(screen.getByText("loading")).toBeInTheDocument();
  });

  // Failure mode to avoid: one person's lists painted for the next person who
  // signs in on the same browser tab.
  it("starts empty for a different signed-in person", async () => {
    const pending: Pending[] = [];
    const client = stubClient();
    const office = createStubAuthClient({ role: "Office" });
    const engineer = createStubAuthClient({ role: "Engineer" });
    const view = (auth: typeof office): ReactElement => (
      <AuthProvider key={auth === office ? "a" : "b"} client={auth}>
        <ApiProvider client={client}>
          <Switcher pending={pending} onApi={() => undefined} />
        </ApiProvider>
      </AuthProvider>
    );
    const { rerender } = render(view(office));
    await screen.findByText("loading");
    /* On a loaded runner the first request can start after "loading" is on screen, and resolving nothing leaves the page loading for good. */
    await waitFor(() => expect(pending[0]).toBeDefined());
    await act(async () => {
      pending[0]?.resolve("office data");
      await Promise.resolve();
    });
    // One microtask is not always enough for React to flush the state this resolve causes.
    expect(await screen.findByText("showing office data")).toBeInTheDocument();

    rerender(view(engineer));

    expect(await screen.findByText("loading")).toBeInTheDocument();
    expect(screen.queryByText("showing office data")).not.toBeInTheDocument();
  });
});
