import { CssBaseline, ThemeProvider } from "@mui/material";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AiBillingReady,
  BillingAiResponse,
  BillingRailwayResponse,
  RailwayBillingReady,
} from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiClient } from "../api/ApiClient";
import { ApiProvider } from "../api/ApiContext";
import { stockControlTheme } from "../theme";
import { BillingPage } from "./BillingPage";

const days = Array.from(
  { length: 10 },
  (_, index) => `2026-12-${String(index + 1).padStart(2, "0")}`,
);
const point = (cost: number) => (date: string, index: number) => ({
  date,
  costUsd: cost,
  partial: index === days.length - 1,
});

const window = { from: "2026-11-10", to: "2026-12-10", days: 31 };

const railwayReady: RailwayBillingReady = {
  state: "ready",
  projectName: "Christy Plumbing Stock Control",
  totalUsd: 10,
  byResource: [{ resource: "cpu", costUsd: 2, quantity: 4000, unit: "vCPU-minutes" }],
  byService: [],
  daily: days.map(point(1)),
  forecast: {
    periodStart: "2026-12-01",
    periodEnd: "2027-01-01",
    daysRemaining: 21,
    spentSoFarUsd: 10,
    expectedUsd: 31,
    lowUsd: 30,
    highUsd: 32,
    basis: "",
    confidence: "high",
  },
  railwayEstimateUsd: null,
  reconciliation: { reportedUsd: 10, calculatedUsd: 10, ratio: 1, agrees: true },
  usageLimits: null,
};

const aiReady: AiBillingReady = {
  state: "ready",
  totalUsd: 0.1,
  calls: 18,
  failedCalls: 2,
  failedCostUsd: 0.001,
  unpricedCalls: 1,
  inputTokens: 40_000,
  cachedInputTokens: 0,
  outputTokens: 2_000,
  byFeature: [],
  byModel: [],
  daily: days.map(point(0.01)),
  forecast: railwayReady.forecast,
  budget: null,
};

const aiResponse: BillingAiResponse = {
  generatedAt: "2026-12-10T12:00:00.000Z",
  window,
  currency: "USD",
  ai: aiReady,
  advice: [],
};

const railwayResponse: BillingRailwayResponse = {
  generatedAt: "2026-12-10T11:58:00.000Z",
  window,
  currency: "USD",
  railway: railwayReady,
  advice: [],
  refreshing: false,
  refreshDeclined: false,
  refreshFailure: null,
};

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });

function deferred<Value>(): {
  promise: Promise<Value>;
  resolve: (value: Value) => void;
} {
  let resolve: (value: Value) => void = () => undefined;
  const promise = new Promise<Value>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

interface Handlers {
  readonly ai?: () => Promise<Response> | Response;
  readonly railway?: (refresh: boolean) => Promise<Response> | Response;
}

/**
 * The two halves of the page are separate requests, so each test decides when,
 * and whether, each one answers. That is what shows what the Admin sees while
 * Railway is slow, which was the whole complaint.
 */
function renderPage(handlers: Handlers = {}, requests: string[] = []): void {
  const client = new ApiClient((input) => {
    const url = typeof input === "string" ? input : String((input as URL).href);
    const [path, query = ""] = url.replace("/api/v1", "").split("?");
    requests.push(`GET ${path ?? ""}${query === "" ? "" : `?${query}`}`);
    if (path === "/billing/ai") {
      return Promise.resolve(handlers.ai?.() ?? json(aiResponse));
    }
    if (path === "/billing/railway") {
      return Promise.resolve(
        handlers.railway?.(query.includes("refresh=true")) ?? json(railwayResponse),
      );
    }
    return Promise.resolve(json({}, 404));
  });
  render(
    <ThemeProvider theme={stockControlTheme}>
      <CssBaseline />
      <ApiProvider client={client}>
        <MemoryRouter>
          <BillingPage />
        </MemoryRouter>
      </ApiProvider>
    </ThemeProvider>,
  );
}

const tile = (name: RegExp): HTMLElement => screen.getByRole("group", { name });

afterEach(() => {
  vi.useRealTimers();
});

const monthChart = (): Promise<HTMLElement> =>
  screen.findByRole("img", { name: /added up across the month/u });

describe("BillingPage while it loads", () => {
  // The complaint: the page was a frozen blank until Railway answered.
  it("shows the whole page frame at once, with every figure marked as loading", () => {
    renderPage({
      ai: () => deferred<Response>().promise,
      railway: () => deferred<Response>().promise,
    });

    expect(screen.getByRole("heading", { name: "Costs" })).toBeInTheDocument();
    expect(screen.getByText(/not invoices/iu)).toBeInTheDocument();
    expect(tile(/This month so far/u)).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status", { name: "Loading costs" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
  });

  it("fills in the AI figure as soon as it arrives, without waiting for Railway", async () => {
    renderPage({ railway: () => deferred<Response>().promise });

    await waitFor(() => {
      expect(tile(/AI, this month/u)).toHaveTextContent("$0.10");
    });
    expect(tile(/Hosting, this month/u)).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status", { name: "Loading costs" })).toBeInTheDocument();
  });

  it("says what it is waiting for, and says more the longer Railway takes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage({ railway: () => deferred<Response>().promise });

    expect(screen.getByText(/Asking Railway for this month's usage/u)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(
      screen.getByText(/Still waiting on Railway.*first time can take a minute/u),
    ).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByText(/taking longer than usual/iu)).toBeInTheDocument();
  });

  it("offers Try again when the hosting request itself fails, and recovers", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    renderPage({
      railway: () => {
        attempts += 1;
        return attempts === 1
          ? json({ error: { code: "x", message: "Server error" } }, 502)
          : json(railwayResponse);
      },
    });

    expect(await screen.findByText("Could not load this")).toBeInTheDocument();
    expect(tile(/AI, this month/u)).toHaveTextContent("$0.10");
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await monthChart()).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it("reads nothing but the two cost summaries, so opening the page cannot start an AI request", async () => {
    const requests: string[] = [];
    renderPage({}, requests);
    await monthChart();

    expect(requests.sort()).toEqual(["GET /billing/ai", "GET /billing/railway"]);
  });
});

describe("BillingPage", () => {
  it("shows month totals only, with the month chart above the daily bars", async () => {
    renderPage();

    const month = await monthChart();
    const daily = screen.getByRole("img", { name: /cost per day over 10 days/u });
    expect(month.compareDocumentPosition(daily) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tile(/This month so far/u)).toHaveTextContent("$10.10");
    expect(tile(/Hosting, this month/u)).toHaveTextContent("$10.00");
    expect(tile(/AI, this month/u)).toHaveTextContent("$0.10");
    expect(tile(/Expected by 31 Dec/u)).toHaveTextContent(/about \$3\d\.\d\d/u);
    // Admins asked not to see what the cost is made of.
    expect(
      screen.queryByText(/CPU|Memory|Network|Service by service|How to spend less/u),
    ).toBeNull();
    expect(screen.queryByText(/Which features|Which models/u)).toBeNull();
  });

  it("says in words where the month is likely to end", async () => {
    renderPage();

    expect(await screen.findByText(/Expected to finish 31 Dec at about/u)).toBeInTheDocument();
    expect(screen.getByText(/most likely between/u)).toBeInTheDocument();
  });

  it("explains the forecast method on request", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "How the forecast works" }));

    expect(screen.getByText(/plays the rest of the month out 2,000 times/u)).toBeInTheDocument();
  });

  it("offers each chart as a table of the same numbers", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /Show monthly costs as a table/u }));
    expect(
      await screen.findByRole("table", { name: /added up across the month/u }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Show daily costs as a table/u }));
    expect(
      await screen.findByRole("table", { name: "Hosting and AI cost per day" }),
    ).toBeInTheDocument();
  });

  // Few days of history make a band a guess; the page says so instead of drawing one.
  it("does not draw a forecast from too little history", async () => {
    const short = days.slice(0, 3);
    renderPage({
      ai: () => json({ ...aiResponse, ai: { ...aiReady, daily: short.map(point(0.01)) } }),
      railway: () =>
        json({
          ...railwayResponse,
          railway: { ...railwayReady, daily: short.map(point(1)) },
        }),
    });

    expect(await screen.findByText(/Not enough history to forecast/u)).toBeInTheDocument();
    expect(tile(/Expected by 31 Dec/u)).toHaveTextContent("Not known");
    expect(await monthChart()).toBeInTheDocument();
  });

  it("explains how to connect Railway instead of showing an empty chart", async () => {
    renderPage({
      railway: () =>
        json({
          ...railwayResponse,
          railway: {
            state: "not-configured",
            steps: [{ title: "Add it to the API service", detail: "Add RAILWAY_API_TOKEN." }],
          },
        }),
    });

    expect(await screen.findByText("Connect Railway to see hosting costs")).toBeInTheDocument();
    expect(screen.getByText(/Add RAILWAY_API_TOKEN/u)).toBeInTheDocument();
    expect(tile(/This month so far/u)).toHaveTextContent("Not known");
    expect(screen.queryByRole("img", { name: /across the month/u })).toBeNull();
  });

  it("says plainly when Railway cannot be read, and still shows the AI figure", async () => {
    renderPage({
      railway: () =>
        json({
          ...railwayResponse,
          railway: {
            state: "unavailable",
            reason: "Railway is limiting how often its API can be read.",
          },
        }),
    });

    expect(
      await screen.findByText(/Hosting costs are not available right now/u),
    ).toBeInTheDocument();
    expect(screen.getByText(/limiting how often/u)).toBeInTheDocument();
    expect(tile(/AI, this month/u)).toHaveTextContent("$0.10");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("treats AI that has not been used as costing nothing", async () => {
    renderPage({
      ai: () => json({ ...aiResponse, ai: { state: "idle", budget: null } }),
    });

    await monthChart();
    expect(tile(/AI, this month/u)).toHaveTextContent("$0.00");
    expect(tile(/This month so far/u)).toHaveTextContent("$10.00");
  });

  it("warns that unpriced AI requests make the AI figure too low", async () => {
    renderPage();

    expect(
      await screen.findByText(/1 AI requests used a model with no known price/u),
    ).toBeInTheDocument();
  });

  it("warns when Railway's own total disagrees with ours", async () => {
    renderPage({
      railway: () =>
        json({
          ...railwayResponse,
          railway: {
            ...railwayReady,
            reconciliation: { reportedUsd: 30, calculatedUsd: 10, ratio: 0.33, agrees: false },
          },
        }),
    });

    expect(await screen.findByText(/Treat the hosting figures as a guide/u)).toBeInTheDocument();
  });
});

describe("BillingPage keeping figures on screen", () => {
  const stale: BillingRailwayResponse = {
    ...railwayResponse,
    generatedAt: "2026-12-10T11:40:00.000Z",
    refreshing: true,
  };

  it("shows older figures at once, marked as updating, then swaps in the new ones", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;
    renderPage({
      railway: () => {
        calls += 1;
        return json(
          calls === 1
            ? stale
            : {
                ...railwayResponse,
                railway: { ...railwayReady, daily: days.map(point(2)) },
                refreshing: false,
              },
        );
      },
    });

    expect(await screen.findByText("Updating…")).toBeInTheDocument();
    expect(tile(/Hosting, this month/u)).toHaveTextContent("$10.00");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_500);
    });

    await waitFor(() => {
      expect(tile(/Hosting, this month/u)).toHaveTextContent("$20.00");
    });
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
  });

  // The very first read after the table is empty: nothing to show yet, but
  // the server says so quickly instead of holding the request open.
  it("keeps waiting, and asking, while the server says the first read is still going", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;
    renderPage({
      railway: () =>
        json(
          ++calls < 3
            ? { ...railwayResponse, railway: { state: "loading" }, refreshing: true }
            : railwayResponse,
        ),
    });

    expect(await screen.findByText(/Asking Railway for this month's usage/u)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_500);
    });
    expect(screen.queryByText(/not available right now/u)).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading costs" })).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_500);
    });
    await monthChart();
    expect(screen.queryByRole("status", { name: "Loading costs" })).not.toBeInTheDocument();
  });

  it("stops asking after a while rather than polling a struggling Railway for ever", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const requests: string[] = [];
    renderPage({ railway: () => json(stale) }, requests);
    await screen.findByText("Updating…");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });

    expect(requests.filter((entry) => entry.includes("railway")).length).toBeLessThanOrEqual(31);
  });

  it("keeps the last figures on screen while Refresh works, and asks for fresh ones", async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    const refreshed = deferred<Response>();
    let calls = 0;
    renderPage(
      { railway: () => (++calls === 1 ? json(railwayResponse) : refreshed.promise) },
      requests,
    );
    await monthChart();

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    expect(screen.getByRole("img", { name: /added up across the month/u })).toBeInTheDocument();
    expect(requests).toContain("GET /billing/railway?refresh=true");

    await act(async () => {
      refreshed.resolve(json(railwayResponse));
      await refreshed.promise;
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
    });
  });

  it("explains a refresh that changed nothing because the figures were seconds old", async () => {
    const user = userEvent.setup();
    let calls = 0;
    renderPage({
      railway: () =>
        json(++calls === 1 ? railwayResponse : { ...railwayResponse, refreshDeclined: true }),
    });
    await monthChart();

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(
      await screen.findByText(/less than a minute ago, so they are already up to date/u),
    ).toBeInTheDocument();
  });

  it("says when a refresh could not reach Railway and the figures shown are older", async () => {
    renderPage({
      railway: () =>
        json({ ...railwayResponse, refreshFailure: "Railway took too long to answer." }),
    });

    expect(await screen.findByText(/Railway could not be read just now/u)).toBeInTheDocument();
    expect(await monthChart()).toBeInTheDocument();
  });
});
