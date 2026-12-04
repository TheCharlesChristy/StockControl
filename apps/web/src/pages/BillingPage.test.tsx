import { CssBaseline, ThemeProvider } from "@mui/material";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BillingOverviewResponse, CostForecast } from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { ApiProvider } from "../api/ApiContext";
import { createFakeApiClient } from "../test/fake-api";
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

const overview: BillingOverviewResponse = {
  generatedAt: "2026-12-04T12:00:00.000Z",
  window: { from: "2026-11-04", to: "2026-12-04", days: 31 },
  currency: "USD",
  railway: {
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
  },
  ai: {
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
  },
  combinedLastWindowUsd: 12.3825,
  combinedForecastUsd: 14.4,
  advice: [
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
  ],
};

function renderPage(payload: BillingOverviewResponse, requests: string[] = []): void {
  render(
    <ThemeProvider theme={stockControlTheme}>
      <CssBaseline />
      <ApiProvider
        client={createFakeApiClient({ "/billing": payload }, (request) => {
          requests.push(`${request.method} ${request.path}`);
        })}
      >
        <MemoryRouter>
          <BillingPage />
        </MemoryRouter>
      </ApiProvider>
    </ThemeProvider>,
  );
}

describe("BillingPage", () => {
  it("leads with the totals and says they are estimates, not invoices", async () => {
    renderPage(overview);

    expect(await screen.findByRole("heading", { name: "Costs" })).toBeInTheDocument();
    expect(
      screen.getByText(/estimates worked out from usage and published prices, not invoices/iu),
    ).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /Last 31 days, all/u })).toHaveTextContent("$12.38");
  });

  it("shows the advice with what it would save, where that is known", async () => {
    renderPage(overview);

    expect(
      await screen.findByText("Memory is the biggest part of the hosting bill"),
    ).toBeInTheDocument();
    expect(screen.getByText("Up to $0.03 a month")).toBeInTheDocument();
    // Status is never colour alone: each item carries a word as well.
    expect(screen.getByText("Saves money")).toBeInTheDocument();
    expect(screen.getByText("Worth checking")).toBeInTheDocument();
  });

  it("splits hosting by service and by resource, and the charts have text equivalents", async () => {
    renderPage(overview);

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
    renderPage(overview);

    await user.click(
      (await screen.findAllByRole("button", { name: /Show hosting costs as a table/u }))[0]!,
    );

    expect(await screen.findByRole("table", { name: "Hosting cost per day" })).toBeInTheDocument();
  });

  it("explains how to connect Railway instead of showing an empty chart", async () => {
    renderPage({
      ...overview,
      railway: {
        state: "not-configured",
        steps: [{ title: "Add it to the API service", detail: "Add RAILWAY_API_TOKEN." }],
      },
      combinedLastWindowUsd: null,
      combinedForecastUsd: null,
    });

    expect(await screen.findByText("Connect Railway to see hosting costs")).toBeInTheDocument();
    expect(screen.getByText(/Add RAILWAY_API_TOKEN/u)).toBeInTheDocument();
    expect(screen.getAllByText("Not known").length).toBeGreaterThan(0);
  });

  it("says plainly when Railway cannot be read, and still shows AI spend", async () => {
    renderPage({
      ...overview,
      railway: {
        state: "unavailable",
        reason: "Railway is limiting how often its API can be read.",
      },
    });

    expect(
      await screen.findByText(/Hosting costs are not available right now/u),
    ).toBeInTheDocument();
    expect(screen.getByText(/limiting how often/u)).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "AI cost by feature" })).toBeInTheDocument();
  });

  it("reassures the Admin that AI that has not been used has cost nothing", async () => {
    renderPage({ ...overview, ai: { state: "idle", budget: null } });

    expect(await screen.findByText("No AI use in the last month")).toBeInTheDocument();
    expect(screen.getByText(/opening this page never calls it/iu)).toBeInTheDocument();
  });

  it("warns that unpriced AI requests make the total too low", async () => {
    renderPage(overview);

    expect(
      await screen.findByText(/1 requests used a model with no known price/u),
    ).toBeInTheDocument();
  });

  it("asks Refresh for fresh figures rather than the remembered ones", async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    renderPage(overview, requests);

    await screen.findByRole("heading", { name: "Costs" });
    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await screen.findByRole("heading", { name: "Costs" });
    expect(requests.filter((entry) => entry === "GET /billing").length).toBeGreaterThanOrEqual(2);
  });
});
