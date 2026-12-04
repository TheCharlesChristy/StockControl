import { CssBaseline, ThemeProvider } from "@mui/material";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AiBillingReady,
  BillingAdvice,
  BillingAiResponse,
  BillingRailwayResponse,
  CostForecast,
  RailwayBillingReady,
} from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiClient } from "../api/ApiClient";
import { ApiProvider } from "../api/ApiContext";
import { stockControlTheme } from "../theme";
import { BillingPage } from "./BillingPage";

const forecast: CostForecast = {
  periodStart: "2026-12-01",
  periodEnd: "2027-01-01",
  daysRemaining: 27,
  spentSoFarUsd: 3.1,
  expectedUsd: 14.2,
  lowUsd: 11,
  highUsd: 17.5,
  basis: "Average of the last 3 finished days, projected over the days left in the period.",
  confidence: "low",
};

const daily = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].map((date, index) => ({
  date,
  costUsd: 1 + index * 0.1,
  partial: index === 3,
}));

const window = { from: "2026-11-04", to: "2026-12-04", days: 31 };

const railwayReady: RailwayBillingReady = {
  state: "ready",
  projectName: "Christy Plumbing Stock Control",
  totalUsd: 12.34,
  byResource: [
    { resource: "cpu", costUsd: 2, quantity: 4000, unit: "vCPU-minutes" },
    { resource: "memory", costUsd: 8, quantity: 30000, unit: "GB-minutes" },
    { resource: "network", costUsd: 0.34, quantity: 6.8, unit: "GB sent" },
    { resource: "volume", costUsd: 2, quantity: 500, unit: "GB-minutes" },
  ],
  byService: [
    {
      serviceId: "s1",
      name: "recognition-fusion",
      costUsd: 9,
      byResource: [{ resource: "memory", costUsd: 7, quantity: 1, unit: "GB-minutes" }],
      dailyCostUsd: [],
      averageMemoryGb: 2.4,
    },
    {
      serviceId: "s2",
      name: "api",
      costUsd: 3.34,
      byResource: [{ resource: "cpu", costUsd: 2, quantity: 1, unit: "vCPU-minutes" }],
      dailyCostUsd: [],
      averageMemoryGb: 0.2,
    },
  ],
  daily,
  forecast,
  railwayEstimateUsd: 14.9,
  reconciliation: { reportedUsd: 3.2, calculatedUsd: 3.1, ratio: 0.97, agrees: true },
  usageLimits: { softLimitUsd: 20, hardLimitUsd: null },
};

const aiReady: AiBillingReady = {
  state: "ready",
  totalUsd: 0.0425,
  calls: 18,
  failedCalls: 2,
  failedCostUsd: 0.001,
  unpricedCalls: 1,
  inputTokens: 40_000,
  cachedInputTokens: 0,
  outputTokens: 2_000,
  byFeature: [
    {
      feature: "ask_stock",
      calls: 12,
      failedCalls: 0,
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 0.03,
      share: 0.7,
    },
  ],
  byModel: [{ model: "gpt-5-mini", calls: 18, costUsd: 0.0425, share: 1 }],
  daily,
  forecast: { ...forecast, expectedUsd: 0.2, lowUsd: 0.1, highUsd: 0.3, spentSoFarUsd: 0.04 },
  budget: { monthlyBudgetUsd: 5, monthToDateUsd: 0.04, fractionUsed: 0.008 },
};

const adviceList: BillingAdvice[] = [
  {
    id: "railway-memory-heavy",
    area: "railway",
    severity: "watch",
    title: "Memory is the biggest part of the hosting bill",
    detail: "Turn on Serverless for services used now and then.",
    estimatedMonthlySavingUsd: null,
  },
  {
    id: "ai-failures",
    area: "ai",
    severity: "saving",
    title: "Failed AI requests are wasting money",
    detail: "Fix the cause of the failures.",
    estimatedMonthlySavingUsd: 0.03,
  },
];

const aiResponse: BillingAiResponse = {
  generatedAt: "2026-12-04T12:00:00.000Z",
  window,
  currency: "USD",
  ai: aiReady,
  advice: adviceList.filter((item) => item.area === "ai"),
};

const railwayResponse: BillingRailwayResponse = {
  generatedAt: "2026-12-04T11:58:00.000Z",
  window,
  currency: "USD",
  railway: railwayReady,
  advice: adviceList.filter((item) => item.area === "railway"),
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

describe("BillingPage while it loads", () => {
  // The complaint: the page was a frozen blank until Railway answered.
  it("shows the whole page frame at once, with every figure marked as loading", () => {
    const ai = deferred<Response>();
    const railway = deferred<Response>();
    renderPage({ ai: () => ai.promise, railway: () => railway.promise });

    expect(screen.getByRole("heading", { name: "Costs" })).toBeInTheDocument();
    expect(screen.getByText(/not invoices/iu)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Hosting on Railway" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "AI requests" })).toBeInTheDocument();
    expect(tile(/Last 31 days, all/u)).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status", { name: "Loading hosting costs" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading AI costs" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
  });

  it("fills in the AI half as soon as it arrives, without waiting for Railway", async () => {
    const railway = deferred<Response>();
    renderPage({ railway: () => railway.promise });

    expect(await screen.findByRole("table", { name: "AI cost by feature" })).toBeInTheDocument();
    expect(tile(/AI, last 31 days/u)).toHaveTextContent("$0.04");
    expect(tile(/AI, last 31 days/u)).toHaveAttribute("aria-busy", "false");
    // Hosting, and anything that needs it, is still honestly waiting.
    expect(screen.getByRole("status", { name: "Loading hosting costs" })).toBeInTheDocument();
    expect(tile(/Hosting, last 31 days/u)).toHaveAttribute("aria-busy", "true");
    expect(tile(/Last 31 days, all/u)).toHaveAttribute("aria-busy", "true");
    // AI's own advice is already useful.
    expect(screen.getByText("Failed AI requests are wasting money")).toBeInTheDocument();
    expect(screen.getByText(/Still working out suggestions about hosting/u)).toBeInTheDocument();
  });

  it("completes the totals and the advice when Railway arrives", async () => {
    const railway = deferred<Response>();
    renderPage({ railway: () => railway.promise });
    await screen.findByRole("table", { name: "AI cost by feature" });

    await act(async () => {
      railway.resolve(json(railwayResponse));
      await railway.promise;
    });

    expect(
      await screen.findByText("Memory is the biggest part of the hosting bill"),
    ).toBeInTheDocument();
    expect(tile(/Last 31 days, all/u)).toHaveTextContent("$12.38");
    expect(tile(/Forecast, this period/u)).toHaveTextContent("$14.40");
    expect(screen.queryByRole("status", { name: "Loading hosting costs" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  it("says what it is waiting for, and says more the longer Railway takes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const railway = deferred<Response>();
    renderPage({ railway: () => railway.promise });

    expect(screen.getByText(/Asking Railway for this month's usage/u)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(screen.getByText(/Still waiting on Railway.*up to 30 seconds/u)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByText(/taking longer than usual/iu)).toBeInTheDocument();
  });

  it("keeps the AI half and offers Try again when the Hosting request itself fails", async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    let attempts = 0;
    renderPage(
      {
        railway: () => {
          attempts += 1;
          return attempts === 1
            ? json({ error: { code: "x", message: "Server error" } }, 502)
            : json(railwayResponse);
        },
      },
      requests,
    );

    expect(await screen.findByText("Could not load this")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "AI cost by feature" })).toBeInTheDocument();
    expect(tile(/Hosting, last 31 days/u)).toHaveTextContent("Not known");

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("table", { name: "Hosting cost by service" }),
    ).toBeInTheDocument();
    expect(requests.filter((entry) => entry.startsWith("GET /billing/railway")).length).toBe(2);
  });

  it("reads nothing but the two cost summaries, so opening the page cannot start an AI request", async () => {
    const requests: string[] = [];
    renderPage({}, requests);
    await screen.findByRole("table", { name: "Hosting cost by service" });

    expect(requests.sort()).toEqual(["GET /billing/ai", "GET /billing/railway"]);
  });
});

describe("BillingPage keeping figures on screen", () => {
  const stale: BillingRailwayResponse = {
    ...railwayResponse,
    generatedAt: "2026-12-04T11:40:00.000Z",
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
                railway: { ...railwayReady, totalUsd: 20 },
                refreshing: false,
              },
        );
      },
    });

    expect(await screen.findByText("Updating…")).toBeInTheDocument();
    expect(tile(/Hosting, last 31 days/u)).toHaveTextContent("$12.34");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_500);
    });

    await waitFor(() => {
      expect(tile(/Hosting, last 31 days/u)).toHaveTextContent("$20.00");
    });
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
  });

  it("stops asking after a while rather than polling a struggling Railway for ever", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const requests: string[] = [];
    renderPage({ railway: () => json(stale) }, requests);
    await screen.findByText("Updating…");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });

    // The first request, then at most one every three seconds for forty seconds.
    expect(requests.filter((entry) => entry.includes("railway")).length).toBeLessThanOrEqual(13);
  });

  it("keeps showing the last hosting figures while Refresh is working, and asks for fresh ones", async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    const refreshed = deferred<Response>();
    let calls = 0;
    renderPage(
      {
        railway: () => {
          calls += 1;
          return calls === 1 ? json(railwayResponse) : refreshed.promise;
        },
      },
      requests,
    );
    await screen.findByRole("table", { name: "Hosting cost by service" });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    expect(screen.getByRole("table", { name: "Hosting cost by service" })).toBeInTheDocument();
    expect(screen.getByText("Updating…")).toBeInTheDocument();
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
      railway: () => {
        calls += 1;
        return json(calls === 1 ? railwayResponse : { ...railwayResponse, refreshDeclined: true });
      },
    });
    await screen.findByRole("table", { name: "Hosting cost by service" });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(
      await screen.findByText(/less than a minute ago, so they are already up to date/u),
    ).toBeInTheDocument();
  });

  it("says when a refresh could not reach Railway and the figures shown are older", async () => {
    renderPage({
      railway: () =>
        json({
          ...railwayResponse,
          refreshFailure: "Railway took too long to answer.",
        }),
    });

    expect(await screen.findByText(/Railway could not be read just now/u)).toBeInTheDocument();
    expect(screen.getByText(/took too long to answer/u)).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Hosting cost by service" })).toBeInTheDocument();
  });
});

describe("BillingPage", () => {
  it("leads with the totals and says they are estimates, not invoices", async () => {
    renderPage();

    expect(await screen.findByRole("heading", { name: "Costs" })).toBeInTheDocument();
    expect(
      screen.getByText(/estimates worked out from usage and published prices, not invoices/iu),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(tile(/Last 31 days, all/u)).toHaveTextContent("$12.38");
    });
  });

  it("shows the advice with what it would save, where that is known", async () => {
    renderPage();

    expect(
      await screen.findByText("Memory is the biggest part of the hosting bill"),
    ).toBeInTheDocument();
    expect(await screen.findByText("Up to $0.03 a month")).toBeInTheDocument();
    // Status is never colour alone: each item carries a word as well.
    expect(screen.getByText("Saves money")).toBeInTheDocument();
    expect(screen.getByText("Worth checking")).toBeInTheDocument();
  });

  it("puts the money-saving advice first even though the two halves arrive separately", async () => {
    renderPage();

    await screen.findByText("Memory is the biggest part of the hosting bill");
    const titles = screen
      .getAllByRole("heading", { level: 4 })
      .map((heading) => heading.textContent);
    expect(titles.indexOf("Failed AI requests are wasting money")).toBeLessThan(
      titles.indexOf("Memory is the biggest part of the hosting bill"),
    );
  });

  it("splits hosting by service and by resource, and the charts have text equivalents", async () => {
    renderPage();

    const services = await screen.findByRole("table", { name: "Hosting cost by service" });
    expect(within(services).getByText("recognition-fusion")).toBeInTheDocument();
    expect(within(services).getByText("2.40 GB")).toBeInTheDocument();
    expect(
      screen.getByRole("img", {
        name: /Hosting spend this billing period.*forecast to end near \$14\.20/u,
      }),
    ).toBeInTheDocument();
  });

  it("offers every daily chart as a table of the same numbers", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      (await screen.findAllByRole("button", { name: /Show hosting costs as a table/u }))[0]!,
    );

    expect(await screen.findByRole("table", { name: "Hosting cost per day" })).toBeInTheDocument();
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
          advice: [],
        }),
    });

    expect(await screen.findByText("Connect Railway to see hosting costs")).toBeInTheDocument();
    expect(screen.getByText(/Add RAILWAY_API_TOKEN/u)).toBeInTheDocument();
    expect(tile(/Last 31 days, all/u)).toHaveTextContent("Not known");
  });

  it("says plainly when Railway cannot be read, and still shows AI spend", async () => {
    renderPage({
      railway: () =>
        json({
          ...railwayResponse,
          railway: {
            state: "unavailable",
            reason: "Railway is limiting how often its API can be read.",
          },
          advice: [],
        }),
    });

    expect(
      await screen.findByText(/Hosting costs are not available right now/u),
    ).toBeInTheDocument();
    expect(screen.getByText(/limiting how often/u)).toBeInTheDocument();
    expect(await screen.findByRole("table", { name: "AI cost by feature" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    // Half the evidence is not "nothing stands out".
    expect(
      screen.getByText(/Suggestions about hosting need Railway's figures/u),
    ).toBeInTheDocument();
  });

  it("reassures the Admin that AI that has not been used has cost nothing", async () => {
    renderPage({
      ai: () => json({ ...aiResponse, ai: { state: "idle", budget: null }, advice: [] }),
    });

    expect(await screen.findByText("No AI use in the last month")).toBeInTheDocument();
    expect(screen.getByText(/opening this page never calls it/iu)).toBeInTheDocument();
  });

  it("warns that unpriced AI requests make the total too low", async () => {
    renderPage();

    expect(
      await screen.findByText(/1 requests used a model with no known price/u),
    ).toBeInTheDocument();
  });
});
