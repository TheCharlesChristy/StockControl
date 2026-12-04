import type {
  AiBillingView,
  BillingOverviewResponse,
  RailwayBillingNotConfigured,
  RailwayBillingReady,
  RailwayBillingView,
  RailwayReconciliation,
} from "@stockcontrol/contracts";
import type { StructuredLogger } from "@stockcontrol/platform";

import { buildAdvice } from "./advice";
import { analyseAiUsage, budgetView, type AiUsageRow } from "./ai-analysis";
import type { BillingConfiguration } from "./billing-configuration";
import { addDays, monthStart, nextMonthStart, roundUsd, trailingDays, utcDay } from "./dates";
import { forecastPeriodEnd } from "./forecast";
import { analyseRailwayUsage, costOfRows } from "./railway-analysis";
import { RailwayClient, RailwayRequestError, type RailwayRawData } from "./railway-client";

/** Thirty-one days always covers the whole of the current calendar month so far. */
export const WINDOW_DAYS = 31;

/** Railway rate-limits its API, and spend moves slowly, so ten minutes is plenty fresh. */
const CACHE_MS = 10 * 60_000;
/** A refresh button must not become a way to hammer Railway. */
const MIN_REFRESH_MS = 60_000;

/** Within this, our arithmetic and Railway's total are talking about the same bill. */
const AGREEMENT_TOLERANCE = 0.25;

export interface AiUsageSource {
  rows(firstDay: string): Promise<readonly AiUsageRow[]>;
}

export interface RailwayUsageSource {
  load(days: readonly string[], now: Date): Promise<RailwayRawData>;
}

const setupSteps: RailwayBillingNotConfigured["steps"] = [
  {
    title: "Create a Railway API token",
    detail:
      "In Railway, open Account Settings, then Tokens, and create a workspace token for the workspace that holds this project. Read access is all the page needs.",
  },
  {
    title: "Add it to the API service",
    detail:
      "In the project's api service, add a variable named RAILWAY_API_TOKEN with the token as its value. Railway supplies RAILWAY_PROJECT_ID by itself.",
  },
  {
    title: "Optional: add the workspace ID",
    detail:
      "Adding RAILWAY_WORKSPACE_ID lets the page also show your billing period dates, Railway's own total, and any spending limits.",
  },
];

const reasonFor = (error: RailwayRequestError): string => {
  switch (error.kind) {
    case "unauthorised":
      return "Railway did not accept the API token for this project. RAILWAY_API_TOKEN must be an account or workspace token (a project token is refused) that can see the project; create one under Railway account settings, then Tokens.";
    case "rate-limited":
      return "Railway is limiting how often its API can be read. Try again in a few minutes.";
    case "unreachable":
      return "StockControl could not reach Railway's API just now. Try again in a few minutes.";
    case "rejected": {
      // Which query, and Railway's own error class, are what turn "something is
      // wrong" into something that can be fixed. Both are short identifiers
      // from Railway or from this code; neither can carry the token.
      const where = [
        ...(error.step === undefined ? [] : [`the "${error.step}" request`]),
        ...(error.errorCode === undefined ? [] : [error.errorCode]),
        ...(error.httpStatus === undefined ? [] : [`HTTP ${String(error.httpStatus)}`]),
      ];
      const detail =
        error.schemaProblem === undefined ? "" : ` Railway said: ${error.schemaProblem}`;
      return `Railway's API refused or did not understand a request${where.length === 0 ? "" : ` (${where.join(", ")})`}.${detail}${error.traceId === undefined ? "" : ` Trace ${error.traceId}.`}`;
    }
  }
};

function reconcile(
  reportedUsd: number | null,
  calculatedUsd: number,
): RailwayReconciliation | null {
  if (reportedUsd === null || reportedUsd <= 0 || calculatedUsd <= 0) {
    return null;
  }
  const ratio = calculatedUsd / reportedUsd;
  return {
    reportedUsd: roundUsd(reportedUsd),
    calculatedUsd: roundUsd(calculatedUsd),
    ratio: Math.round(ratio * 100) / 100,
    agrees: Math.abs(ratio - 1) <= AGREEMENT_TOLERANCE,
  };
}

export class BillingService {
  private cached: { readonly at: number; readonly value: BillingOverviewResponse } | null = null;
  private inFlight: Promise<BillingOverviewResponse> | null = null;

  public constructor(
    private readonly configuration: BillingConfiguration,
    private readonly railway: RailwayUsageSource | null,
    private readonly ai: AiUsageSource,
    private readonly logger: Pick<StructuredLogger, "warn">,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public static forConfiguration(
    configuration: BillingConfiguration,
    ai: AiUsageSource,
    logger: Pick<StructuredLogger, "warn">,
  ): BillingService {
    return new BillingService(
      configuration,
      configuration.railway === null ? null : new RailwayClient(configuration.railway),
      ai,
      logger,
    );
  }

  public async overview(refresh: boolean): Promise<BillingOverviewResponse> {
    const age =
      this.cached === null ? Number.POSITIVE_INFINITY : this.now().getTime() - this.cached.at;
    const maximumAge = refresh ? MIN_REFRESH_MS : CACHE_MS;
    if (this.cached !== null && age < maximumAge) {
      return this.cached.value;
    }
    // Two Admins opening the page together share one trip to Railway.
    this.inFlight ??= this.build().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async build(): Promise<BillingOverviewResponse> {
    const now = this.now();
    const days = trailingDays(now, WINDOW_DAYS);
    const today = utcDay(now);
    const [railway, ai] = await Promise.all([
      this.buildRailway(days, now),
      this.buildAi(days, now),
    ]);

    const railwayTotal = railway.state === "ready" ? railway.totalUsd : null;
    const aiTotal = ai.state === "ready" ? ai.totalUsd : ai.state === "idle" ? 0 : null;
    const railwayForecast = railway.state === "ready" ? railway.forecast.expectedUsd : null;
    const aiForecast =
      ai.state === "ready" ? ai.forecast.expectedUsd : ai.state === "idle" ? 0 : null;

    const value: BillingOverviewResponse = {
      generatedAt: now.toISOString(),
      window: { from: days[0] ?? today, to: today, days: WINDOW_DAYS },
      currency: "USD",
      railway,
      ai,
      combinedLastWindowUsd:
        railwayTotal === null || aiTotal === null ? null : roundUsd(railwayTotal + aiTotal),
      combinedForecastUsd:
        railwayForecast === null || aiForecast === null
          ? null
          : roundUsd(railwayForecast + aiForecast),
      advice: buildAdvice({ railway, ai, windowDays: WINDOW_DAYS }),
    };
    this.cached = { at: now.getTime(), value };
    return value;
  }

  private async buildAi(days: readonly string[], now: Date): Promise<AiBillingView> {
    try {
      const rows = await this.ai.rows(days[0] ?? utcDay(now));
      const analysed = analyseAiUsage({
        rows,
        days,
        now,
        monthlyBudgetUsd: this.configuration.aiMonthlyBudgetUsd,
      });
      return (
        analysed ?? { state: "idle", budget: budgetView(0, this.configuration.aiMonthlyBudgetUsd) }
      );
    } catch (error) {
      // The error's name only: a driver error can carry a connection string.
      this.logger.warn({
        event: "billing.ai_usage_unavailable",
        error: error instanceof Error ? error.name : "UnknownError",
      });
      return { state: "unavailable", reason: "The AI usage record could not be read just now." };
    }
  }

  private async buildRailway(days: readonly string[], now: Date): Promise<RailwayBillingView> {
    if (this.railway === null) {
      return { state: "not-configured", steps: setupSteps };
    }
    try {
      const raw = await this.railway.load(days, now);
      if (raw.degraded.length > 0) {
        this.logger.warn({
          event: "billing.railway_partial",
          steps: raw.degraded.map((entry) =>
            entry.errorCode === undefined
              ? `${entry.step}:${entry.kind}`
              : `${entry.step}:${entry.kind}:${entry.errorCode}`,
          ),
        });
      }
      return this.assembleRailway(raw, days, now);
    } catch (error) {
      if (error instanceof RailwayRequestError) {
        this.logger.warn({
          event: "billing.railway_unavailable",
          kind: error.kind,
          ...(error.step === undefined ? {} : { step: error.step }),
          ...(error.schemaProblem === undefined ? {} : { schemaProblem: error.schemaProblem }),
          ...(error.errorCode === undefined ? {} : { errorCode: error.errorCode }),
          ...(error.httpStatus === undefined ? {} : { httpStatus: error.httpStatus }),
          ...(error.traceId === undefined ? {} : { traceId: error.traceId }),
        });
        return { state: "unavailable", reason: reasonFor(error) };
      }
      this.logger.warn({
        event: "billing.railway_failed",
        error: error instanceof Error ? error.name : "UnknownError",
      });
      return {
        state: "unavailable",
        reason: "Something went wrong reading Railway's usage. Try again in a few minutes.",
      };
    }
  }

  private assembleRailway(
    raw: RailwayRawData,
    days: readonly string[],
    now: Date,
  ): RailwayBillingReady {
    const today = utcDay(now);
    const analysis = analyseRailwayUsage(raw.days, raw.services, today);

    const periodStart = raw.customer?.periodStart?.slice(0, 10) ?? monthStart(today);
    const periodEnd = raw.customer?.periodEnd?.slice(0, 10) ?? nextMonthStart(today);

    // Railway's own current-period usage is the better "spent so far" because
    // it follows the real billing cycle; the daily series only covers 31 days.
    const periodRows = raw.periodUsage.length > 0 ? raw.periodUsage : null;
    const spentSoFar =
      periodRows === null
        ? analysis.daily
            .filter((day) => day.date >= periodStart)
            .reduce((sum, day) => sum + day.costUsd, 0)
        : costOfRows(periodRows);

    const estimate =
      raw.estimate === null || raw.estimate.length === 0 ? null : costOfRows(raw.estimate);

    return {
      state: "ready",
      projectName: raw.projectName,
      totalUsd: analysis.totalUsd,
      byResource: analysis.byResource,
      byService: analysis.byService,
      daily: analysis.daily,
      forecast: forecastPeriodEnd({
        daily: analysis.daily,
        periodStart,
        periodEnd: periodEnd > addDays(today, 0) ? periodEnd : nextMonthStart(today),
        spentSoFarUsd: spentSoFar,
        now,
      }),
      railwayEstimateUsd: estimate === null ? null : roundUsd(estimate),
      reconciliation: reconcile(raw.customer?.currentUsageUsd ?? null, spentSoFar),
      usageLimits:
        raw.customer === null
          ? null
          : { softLimitUsd: raw.customer.softLimitUsd, hardLimitUsd: raw.customer.hardLimitUsd },
    };
  }
}
