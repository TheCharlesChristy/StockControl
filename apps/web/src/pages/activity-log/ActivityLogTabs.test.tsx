import { render, screen, within } from "@testing-library/react";
import { CssBaseline, ThemeProvider } from "@mui/material";
import type {
  AuditEventListResponse,
  AuthenticatedSession,
  OwnSignInsResponse,
  SecurityOverviewResponse,
  UsageResponse,
  UserRole,
} from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { ApiProvider } from "../../api/ApiContext";
import { AuthProvider } from "../../auth/AuthContext";
import type { AuthClient, SessionOutcome } from "../../auth/auth-types";
import { createFakeApiClient } from "../../test/fake-api";
import { stockControlTheme } from "../../theme";
import { ActivityLogOnly, ActivityPage } from "../ActivityPage";
import { OwnSignIns } from "../profile/OwnSignIns";
import { AuditTab } from "./AuditTab";
import { SecurityTab } from "./SecurityTab";
import { fillDays, UsageTab } from "./UsageTab";

const sessionFor = (role: UserRole): AuthenticatedSession => ({
  user: {
    id: `user-${role}`,
    username: role.toLowerCase(),
    email: null,
    displayName: "Sam Field",
    role,
    profilePhotoUrl: null,
    mustChangePassword: false,
  },
  issuedAt: "2026-12-09T09:00:00.000Z",
  expiresAt: "2026-12-09T21:00:00.000Z",
});

const authFor = (role: UserRole): AuthClient => ({
  getSession: (signal) => {
    signal.throwIfAborted();
    return Promise.resolve({
      session: sessionFor(role),
      features: { stockCapture: false },
    } as SessionOutcome);
  },
  signIn: () => Promise.resolve({ session: sessionFor(role), features: { stockCapture: false } }),
  signOut: () => Promise.resolve(),
});

const security: SecurityOverviewResponse = {
  days: 7,
  failedSignIns: 14,
  failedPeople: 3,
  newBrowserOrNetwork: 3,
  lockedOut: 1,
  accountChanges: 2,
  needsLook: [
    {
      kind: "FailedStreak",
      occurredAt: "2026-12-08T21:12:00.000Z",
      headline: "9 failed sign-ins from one address in 10 minutes",
      detail: "From 203.0.113.44 (Firefox on Windows). The account was locked.",
    },
  ],
  signIns: [
    {
      id: "e1",
      occurredAt: "2026-12-09T07:48:00.000Z",
      kind: "SignInSucceeded",
      personName: "Priya Shah",
      deviceLabel: "Safari on iPhone",
      ipAddress: "198.51.100.9",
      newBrowser: true,
      newNetwork: false,
      unusualHour: false,
    },
    {
      id: "e2",
      occurredAt: "2026-12-08T21:12:00.000Z",
      kind: "SignInFailed",
      personName: null,
      deviceLabel: "Firefox on Windows",
      ipAddress: "203.0.113.44",
      newBrowser: false,
      newNetwork: false,
      unusualHour: false,
    },
  ],
  truncated: false,
};

const audit: AuditEventListResponse = {
  total: 1,
  areas: ["jobs", "users"],
  rows: [
    {
      id: "a1",
      occurredAt: "2026-12-09T09:05:00.000Z",
      actorName: "Charles Christy",
      area: "users",
      action: "RoleChanged",
      summary: "Changed a role (Sam Okoye)",
      deviceLabel: "Chrome on Windows",
    },
  ],
};

const usage: UsageResponse = {
  days: 30,
  perDay: [
    { day: "2026-12-08", count: 40 },
    { day: "2026-12-09", count: 60 },
  ],
  features: [{ label: "purchase-orders", count: 12 }],
  phonePercent: 72,
  failedSignInPercent: null,
};

const own: OwnSignInsResponse = {
  rows: [
    { occurredAt: "2026-12-09T07:02:00.000Z", deviceLabel: "Chrome on Android", thisDevice: true },
    { occurredAt: "2026-12-08T07:05:00.000Z", deviceLabel: "Chrome on Android", thisDevice: false },
  ],
};

const responses = {
  "/activity-log/security": security,
  "/activity-log/audit": audit,
  "/activity-log/usage": usage,
  "/activity-log/mine": own,
};

function renderAt(route: string, role: UserRole = "Admin"): void {
  render(
    <ThemeProvider theme={stockControlTheme}>
      <CssBaseline />
      <AuthProvider client={authFor(role)}>
        <ApiProvider client={createFakeApiClient(responses)}>
          <MemoryRouter initialEntries={[route]}>
            <Routes>
              <Route path="/activity" element={<ActivityPage />}>
                <Route index element={<p>Movements list</p>} />
                <Route
                  path="security"
                  element={
                    <ActivityLogOnly>
                      <SecurityTab />
                    </ActivityLogOnly>
                  }
                />
                <Route
                  path="audit"
                  element={
                    <ActivityLogOnly>
                      <AuditTab />
                    </ActivityLogOnly>
                  }
                />
                <Route
                  path="usage"
                  element={
                    <ActivityLogOnly>
                      <UsageTab />
                    </ActivityLogOnly>
                  }
                />
              </Route>
              <Route path="/profile" element={<OwnSignIns />} />
            </Routes>
          </MemoryRouter>
        </ApiProvider>
      </AuthProvider>
    </ThemeProvider>,
  );
}

describe("the Security tab", () => {
  it("shows what needs a look and the sign-in record, naming an unknown name as one", async () => {
    renderAt("/activity/security");

    expect(
      await screen.findByText("9 failed sign-ins from one address in 10 minutes"),
    ).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Sign-in record" });
    const failed = within(table).getByText("Unknown name").closest("tr") as HTMLElement;
    expect(within(failed).getByText("Wrong details")).toBeInTheDocument();
    const fresh = within(table).getByText("Priya Shah").closest("tr") as HTMLElement;
    expect(within(fresh).getByText("New browser")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Failed sign-ins" })).toHaveTextContent("14");
  });
});

describe("the Audit trail tab", () => {
  it("lists who did what and offers the areas that have anything", async () => {
    renderAt("/activity/audit");

    const table = await screen.findByRole("table", { name: "Audit trail" });
    expect(within(table).getByText("Changed a role (Sam Okoye)")).toBeInTheDocument();
    expect(within(table).getByText("Charles Christy")).toBeInTheDocument();
  });
});

describe("the Usage tab", () => {
  it("shows team totals and says so when there is no sign-in data to share out", async () => {
    renderAt("/activity/usage");

    expect(await screen.findByText("72%")).toBeInTheDocument();
    expect(screen.getByText("No data yet")).toBeInTheDocument();
    expect(screen.getByText("purchase orders")).toBeInTheDocument();
    expect(screen.getByText(/no per-person ranking/u)).toBeInTheDocument();
  });
});

describe("the Changes per day chart", () => {
  // Failure mode: with a single busy day the API returns one row, and the chart
  // drew it as one bar filling the whole width.
  it("gives every day in the window a bar, with zero for quiet days", () => {
    const series = fillDays(
      [{ day: "2026-12-10", count: 138 }],
      7,
      new Date("2026-12-11T09:00:00Z"),
    );

    expect(series.map((entry) => entry.day)).toEqual([
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
    ]);
    expect(series.map((entry) => entry.count)).toEqual([0, 0, 0, 0, 0, 138, 0]);
  });
});

describe("who may open the log pages", () => {
  /*
   * The server refuses these reads; this checks the screen sends an Office user
   * back to the movements instead of showing them an error. Whether a tab is
   * offered at all is covered by navigation.test.tsx.
   */
  it("sends an Office user back to the movements", async () => {
    renderAt("/activity/security", "Office");

    expect(await screen.findByText("Movements list")).toBeInTheDocument();
  });
});

describe("your own sign-ins", () => {
  it("shows when and from what, and which one is this device", async () => {
    renderAt("/profile", "Engineer");

    expect(await screen.findByText(/Your Admin can see when and from what/u)).toBeInTheDocument();
    expect(await screen.findAllByText(/Chrome on Android/u)).toHaveLength(2);
    expect(screen.getByText("This device")).toBeInTheDocument();
  });
});
