import { CssBaseline, ThemeProvider } from "@mui/material";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AuthenticatedSession,
  UsageStatisticsResponse,
  UserRole,
} from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiProvider } from "../../api/ApiContext";
import { AuthProvider } from "../../auth/AuthContext";
import type { AuthClient, SessionOutcome } from "../../auth/auth-types";
import { createFakeApiClient } from "../../test/fake-api";
import { stockControlTheme } from "../../theme";
import { ActivityPage, UsageStatisticsOnly } from "../ActivityPage";
import { UsageStatisticsTab } from "./UsageStatisticsTab";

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
  issuedAt: "2026-12-21T09:00:00.000Z",
  expiresAt: "2026-12-21T21:00:00.000Z",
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

const report: UsageStatisticsResponse = {
  days: 30,
  audience: "all",
  available: true,
  visits: 1284,
  phonePercent: 71,
  tasksStarted: 475,
  tasksFinished: 412,
  gaveUpPercent: 13,
  previousGaveUpPercent: 9,
  slowestTask: { label: "Take stock to a job", seconds: 108 },
  suggestions: [
    {
      id: "leave-take-to-site",
      severity: "high",
      title: '25% of the time, "Take stock to a job" is left unfinished',
      seen: "Started 142 times, left 36 times, in 30 days.",
      suggestion: "Choose the store for them when the item is held in only one place.",
      brief: "Usage statistics for the last 30 days: the brief text.",
    },
    {
      id: "quiet-item.fix-count",
      severity: "low",
      title: '"Fix the count" is hardly ever pressed',
      seen: "Fewer than 10 presses in 30 days, across 1284 visits.",
      suggestion: "Probably fine for something rarely needed.",
      brief: "Another brief.",
    },
  ],
  tasks: [
    {
      task: "take-to-site",
      label: "Take stock to a job",
      started: 142,
      finished: 106,
      gaveUp: 36,
      medianSeconds: 108,
      phoneSeconds: 130,
      desktopSeconds: null,
      targetSeconds: 45,
    },
  ],
};

function renderAt(
  route: string,
  role: UserRole,
  responses: Record<string, unknown> = { "/usage-statistics/report": report },
  onRequest?: (path: string) => void,
): void {
  render(
    <ThemeProvider theme={stockControlTheme}>
      <CssBaseline />
      <AuthProvider client={authFor(role)}>
        <ApiProvider
          client={createFakeApiClient(responses, (request) => onRequest?.(request.path))}
        >
          <MemoryRouter initialEntries={[route]}>
            <Routes>
              <Route path="/activity" element={<ActivityPage />}>
                <Route index element={<p>Movements list</p>} />
                <Route
                  path="usage-statistics"
                  element={
                    <UsageStatisticsOnly>
                      <UsageStatisticsTab />
                    </UsageStatisticsOnly>
                  }
                />
              </Route>
            </Routes>
          </MemoryRouter>
        </ApiProvider>
      </AuthProvider>
    </ThemeProvider>,
  );
}

afterEach(() => vi.restoreAllMocks());

describe("the Usage statistics tab", () => {
  it("leads with what to fix, then the everyday jobs, and says what it hides", async () => {
    renderAt("/activity/usage-statistics", "Maintainer");

    expect(
      await screen.findByText('25% of the time, "Take stock to a job" is left unfinished'),
    ).toBeInTheDocument();
    expect(screen.getByText("Fix first")).toBeInTheDocument();
    expect(screen.getByText("Keep an eye on")).toBeInTheDocument();
    expect(screen.getByText("71% on phones")).toBeInTheDocument();
    expect(screen.getByText("was 9% before")).toBeInTheDocument();

    const table = screen.getByRole("table", {
      name: "How often everyday jobs are finished, and how long they take",
    });
    const row = within(table).getByRole("row", { name: /Take stock to a job/u });
    expect(within(row).getByText("1m 48s")).toBeInTheDocument();
    expect(within(row).getByText("2m 10s")).toBeInTheDocument();
    expect(within(row).getByText("45s")).toBeInTheDocument();
    expect(
      screen.getByText(/Anything counted fewer than 10 times is left out/u),
    ).toBeInTheDocument();
  });

  it("copies a suggestion as a brief to paste", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderAt("/activity/usage-statistics", "Maintainer");

    await user.click((await screen.findAllByRole("button", { name: "Copy as a brief" }))[0]!);

    expect(writeText).toHaveBeenCalledWith(
      "Usage statistics for the last 30 days: the brief text.",
    );
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("asks for the window and the audience chosen in the address", async () => {
    const paths: string[] = [];
    renderAt(
      "/activity/usage-statistics?days=90&audience=Engineer",
      "Maintainer",
      { "/usage-statistics/report": report },
      (path) => paths.push(path),
    );

    await screen.findByText("Fix these first");
    expect(paths).toContain("/usage-statistics/report");
    expect(screen.getByRole("combobox", { name: "Who" })).toHaveTextContent("Engineers");
    expect(screen.getByRole("combobox", { name: "Time" })).toHaveTextContent("Last 90 days");
  });

  it("says plainly when nothing stands out", async () => {
    renderAt("/activity/usage-statistics", "Maintainer", {
      "/usage-statistics/report": { ...report, suggestions: [], tasks: [] },
    });

    expect(await screen.findByText(/Nothing stands out/u)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("explains an empty page instead of showing zeros", async () => {
    renderAt("/activity/usage-statistics", "Maintainer", {
      "/usage-statistics/report": { ...report, available: false, visits: 0 },
    });

    expect(await screen.findByText("Nothing counted yet")).toBeInTheDocument();
  });

  it("shows a placeholder where there is not enough to give a figure", async () => {
    renderAt("/activity/usage-statistics", "Maintainer", {
      "/usage-statistics/report": {
        ...report,
        phonePercent: null,
        gaveUpPercent: null,
        previousGaveUpPercent: null,
        slowestTask: null,
      },
    });

    expect(await screen.findByText("Not enough yet")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  /*
   * The tab belongs to the Maintainer, not to the Admin, because the figures are
   * about the product rather than the stockroom. The server refuses the read too.
   */
  it.each<UserRole>(["Admin", "Office", "Engineer"])(
    "sends %s back to the movements",
    async (role) => {
      renderAt("/activity/usage-statistics", role);

      expect(await screen.findByText("Movements list")).toBeInTheDocument();
    },
  );
});
