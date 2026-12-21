import { CssBaseline, ThemeProvider } from "@mui/material";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthenticatedSession, UsagePreference } from "@stockcontrol/contracts";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { API_FAILURE_EVENT } from "../api/ApiClient";
import { ApiProvider } from "../api/ApiContext";
import { AuthProvider } from "../auth/AuthContext";
import type { AuthClient, SessionOutcome } from "../auth/auth-types";
import { UsageSwitch } from "../pages/profile/UsageSwitch";
import { createFakeApiClient, type RecordedRequest } from "../test/fake-api";
import { stockControlTheme } from "../theme";
import { usage } from "./tracker";
import { UsageProvider } from "./UsageProvider";

const session: AuthenticatedSession = {
  user: {
    id: "user-1",
    username: "sam",
    email: null,
    displayName: "Sam Field",
    role: "Engineer",
    profilePhotoUrl: null,
    mustChangePassword: false,
  },
  issuedAt: "2026-12-21T09:00:00.000Z",
  expiresAt: "2026-12-21T21:00:00.000Z",
};

const auth: AuthClient = {
  getSession: (signal) => {
    signal.throwIfAborted();
    return Promise.resolve({ session, features: { stockCapture: false } } as SessionOutcome);
  },
  signIn: () => Promise.resolve({ session, features: { stockCapture: false } }),
  signOut: () => Promise.resolve(),
};

let requests: RecordedRequest[] = [];
let goTo: (path: string) => void = () => undefined;

function Pages(): ReturnType<typeof UsageSwitch> {
  const navigate = useNavigate();
  useEffect(() => {
    goTo = (path) => void navigate(path);
  }, [navigate]);
  return (
    <>
      <button type="button" data-track="job.finish">
        I&apos;ve finished this job
      </button>
      <button type="button">Something not counted</button>
      <UsageSwitch />
    </>
  );
}

function renderApp(
  preference: UsagePreference,
  route = "/jobs/8f14e45f-ceea-467f-a8a3-1f2b3c4d5e6f",
): void {
  requests = [];
  render(
    <ThemeProvider theme={stockControlTheme}>
      <CssBaseline />
      <AuthProvider client={auth}>
        <ApiProvider
          client={createFakeApiClient(
            {
              "/usage-statistics/preference": preference,
              "/usage-statistics/events": { recorded: 1 },
            },
            (request) => requests.push(request),
          )}
        >
          <MemoryRouter initialEntries={[route]}>
            <UsageProvider>
              <Pages />
            </UsageProvider>
          </MemoryRouter>
        </ApiProvider>
      </AuthProvider>
    </ThemeProvider>,
  );
}

const eventsSent = (): readonly { kind: string; screen: string; control?: string }[] =>
  requests
    .filter((request) => request.path === "/usage-statistics/events")
    .flatMap((request) => (request.body as { events: { kind: string; screen: string }[] }).events);

beforeEach(() => usage.configure(null, false));
afterEach(() => usage.configure(null, false));

describe("counting how the app is used", () => {
  it("counts the screen and the tagged buttons pressed, and nothing else", async () => {
    const user = userEvent.setup();
    renderApp({ enabled: true, available: true, noticeSeen: true });

    await waitFor(() => expect(usage.isActive).toBe(true));
    await user.click(screen.getByRole("button", { name: "I've finished this job" }));
    await user.click(screen.getByRole("button", { name: "Something not counted" }));
    act(() => usage.flush());

    expect(eventsSent()).toEqual([
      { kind: "view", screen: "/jobs/:jobId" },
      { kind: "tap", screen: "/jobs/:jobId", control: "job.finish" },
    ]);
    expect(JSON.stringify(requests)).not.toMatch(/8f14e45f|sam|Sam Field/u);
  });

  it("counts each screen visited, and notes a refused request on the screen it happened on", async () => {
    renderApp({ enabled: true, available: true, noticeSeen: true });
    await waitFor(() => expect(usage.isActive).toBe(true));

    act(() => goTo("/stock"));
    act(() => {
      window.dispatchEvent(new CustomEvent(API_FAILURE_EVENT, { detail: { status: 409 } }));
      usage.flush();
    });

    expect(eventsSent()).toEqual([
      { kind: "view", screen: "/jobs/:jobId" },
      { kind: "view", screen: "/stock" },
      { kind: "error", screen: "/stock", errorKind: "conflict" },
    ]);
  });

  it("counts nothing for somebody who has switched it off", async () => {
    const user = userEvent.setup();
    renderApp({ enabled: false, available: true, noticeSeen: true });

    await screen.findByRole("checkbox", { name: "Count how I use the app" });
    await user.click(screen.getByRole("button", { name: "I've finished this job" }));
    act(() => usage.flush());

    expect(usage.isActive).toBe(false);
    expect(eventsSent()).toEqual([]);
  });

  it("counts nothing, and offers no switch, where the installation has turned it off", async () => {
    renderApp({ enabled: true, available: false, noticeSeen: true });

    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    expect(usage.isActive).toBe(false);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("stops at once when somebody switches it off, sending nothing more", async () => {
    const user = userEvent.setup();
    renderApp({ enabled: true, available: true, noticeSeen: true });
    await waitFor(() => expect(usage.isActive).toBe(true));
    await user.click(screen.getByRole("button", { name: "I've finished this job" }));

    await user.click(screen.getByRole("checkbox", { name: "Count how I use the app" }));

    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === "PUT" && (request.body as { enabled?: boolean }).enabled === false,
        ),
      ).toBe(true),
    );
    expect(usage.isActive).toBe(false);
    expect(eventsSent()).toEqual([]);
  });

  describe("the one-line notice", () => {
    it("is shown to somebody who has not seen it, and can be dismissed once for good", async () => {
      const user = userEvent.setup();
      renderApp({ enabled: true, available: true, noticeSeen: false });

      expect(
        await screen.findByText(/it counts which screens and buttons are used/u),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "OK" }));

      await waitFor(() =>
        expect(
          requests.some(
            (request) =>
              request.method === "PUT" &&
              (request.body as { noticeSeen?: boolean }).noticeSeen === true,
          ),
        ).toBe(true),
      );
    });

    it("lets them switch it off from the notice itself", async () => {
      const user = userEvent.setup();
      renderApp({ enabled: true, available: true, noticeSeen: false });

      await user.click(await screen.findByRole("button", { name: "Switch off" }));

      await waitFor(() => expect(usage.isActive).toBe(false));
      expect(
        requests.some(
          (request) =>
            request.method === "PUT" && (request.body as { enabled?: boolean }).enabled === false,
        ),
      ).toBe(true);
    });

    it("is not shown again to somebody who has seen it, or when counting is off", async () => {
      renderApp({ enabled: true, available: true, noticeSeen: true });
      await waitFor(() => expect(usage.isActive).toBe(true));
      expect(screen.queryByText(/it counts which screens/u)).not.toBeInTheDocument();
    });
  });
});
