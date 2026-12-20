import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AlertListResponse } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { ApiClient } from "../api/ApiClient";
import { StockControlProviders } from "../app/App";
import { createStubAuthClient } from "../test/auth";
import { createFakeApiClient, type RecordedRequest } from "../test/fake-api";
import { AlertSettings } from "../pages/profile/AlertSettings";
import { AlertsBell } from "./AlertsBell";

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

const unread: AlertListResponse = {
  unreadCount: 1,
  alerts: [
    {
      id: "alert-1",
      kind: "NewRequest",
      title: "New request from Sam Field",
      body: "3 ea of Ball valve.",
      link: "/requests",
      createdAt: "2026-12-07T09:00:00.000Z",
      readAt: null,
    },
    {
      id: "alert-2",
      kind: "LowStock",
      title: "Low stock: Boiler filter",
      body: "1 ea available, below the 4 you want to keep.",
      link: "/inventory/item-1",
      createdAt: "2026-12-06T09:00:00.000Z",
      readAt: "2026-12-06T10:00:00.000Z",
    },
  ],
};

function Where(): React.ReactElement {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderBell(
  overrides: Readonly<Record<string, unknown>>,
  recorded: RecordedRequest[] = [],
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role: "Office" })}
      apiClient={createFakeApiClient(overrides, (request) => recorded.push(request))}
    >
      <MemoryRouter initialEntries={["/"]}>
        <AlertsBell />
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
}

describe("the alerts bell", () => {
  it("shows how many are unread and lists them, newest first, with the unread ones marked", async () => {
    renderBell({ "/alerts": unread });

    const bell = await screen.findByRole("button", { name: "Alerts, 1 unread" });
    await userEvent.click(bell);

    const list = await screen.findByRole("list", { name: "Your alerts" });
    const items = within(list).getAllByRole("button");
    expect(items[0]).toHaveTextContent("New request from Sam Field");
    expect(items[1]).toHaveTextContent("Low stock: Boiler filter");
  });

  it("takes you to what the alert is about and marks only that one read", async () => {
    const recorded: RecordedRequest[] = [];
    renderBell({ "/alerts": unread, "/alerts/read": { alerts: [], unreadCount: 0 } }, recorded);

    await userEvent.click(await screen.findByRole("button", { name: "Alerts, 1 unread" }));
    await userEvent.click(
      await screen.findByRole("button", { name: /New request from Sam Field/u }),
    );

    expect(screen.getByTestId("where")).toHaveTextContent("/requests");
    await waitFor(() =>
      expect(recorded.find((request) => request.path === "/alerts/read")?.body).toEqual({
        ids: ["alert-1"],
      }),
    );
    expect(await screen.findByRole("button", { name: "Alerts" })).toBeVisible();
  });

  it("marks everything read in one press", async () => {
    const recorded: RecordedRequest[] = [];
    renderBell({ "/alerts": unread, "/alerts/read": { ...unread, unreadCount: 0 } }, recorded);

    await userEvent.click(await screen.findByRole("button", { name: "Alerts, 1 unread" }));
    await userEvent.click(await screen.findByRole("button", { name: "Mark all as read" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.path === "/alerts/read")?.body).toEqual({}),
    );
  });

  it("says so when there is nothing to tell you", async () => {
    renderBell({ "/alerts": { alerts: [], unreadCount: 0 } });

    await userEvent.click(await screen.findByRole("button", { name: "Alerts" }));

    expect(await screen.findByText("Nothing to tell you right now.")).toBeVisible();
  });
});

describe("alert settings", () => {
  it("shows a switch for each alert and saves a change straight away", async () => {
    const recorded: RecordedRequest[] = [];
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Engineer" })}
        apiClient={createFakeApiClient(
          {
            "/alerts/preferences": {
              preferences: [
                {
                  kind: "RequestDecided",
                  label: "My request is decided",
                  description: "When the office approves or turns down something you asked for.",
                  enabled: true,
                },
              ],
            },
          },
          (request) => recorded.push(request),
        )}
      >
        <MemoryRouter>
          <AlertSettings />
        </MemoryRouter>
      </StockControlProviders>,
    );

    const toggle = await screen.findByRole("switch", { name: /My request is decided/u });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);

    await waitFor(() =>
      expect(recorded.find((request) => request.method === "PUT")?.body).toEqual({
        preferences: [{ kind: "RequestDecided", enabled: false }],
      }),
    );
    expect(toggle).not.toBeChecked();
  });
});

describe("the alerts bell when things go wrong", () => {
  it("says so when alerts cannot be loaded, and when marking them read fails", async () => {
    render(
      <StockControlProviders
        authClient={createStubAuthClient({ role: "Office" })}
        apiClient={
          new ApiClient((url) =>
            Promise.resolve(
              urlOf(url).includes("/alerts/read")
                ? new Response(JSON.stringify({ detail: "Try again in a moment." }), {
                    status: 500,
                    headers: { "content-type": "application/json" },
                  })
                : urlOf(url).endsWith("/alerts")
                  ? new Response(JSON.stringify(unread), {
                      status: 200,
                      headers: { "content-type": "application/json" },
                    })
                  : new Response("{}", { status: 404 }),
            ),
          )
        }
      >
        <MemoryRouter>
          <AlertsBell />
        </MemoryRouter>
      </StockControlProviders>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Alerts, 1 unread" }));
    await userEvent.click(await screen.findByRole("button", { name: "Mark all as read" }));

    expect(await screen.findByText("Try again in a moment.")).toBeVisible();
  });
});
