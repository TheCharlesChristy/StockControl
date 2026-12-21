import type {
  AiBillingView,
  BillingAiResponse,
  BillingRailwayResponse,
  BillingWindow,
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
import type { RailwayViewStore, SettledDayStore } from "./railway-cache-store";
import { RailwayClient, RailwayRequestError, type RailwayRawData } from "./railway-client";

/** Thirty-one days always covers the whole of the current calendar month so far. */
export const WINDOW_DAYS = 31;

/** Railway rate-limits its API, and spend moves slowly, so ten minutes is plenty fresh. */
const CACHE_MS = 10 * 60_000;
/** A refresh button must not become a way to hammer Railway. */
const MIN_REFRESH_MS = 60_000;
/**
 * The whole trip to Railway, across all its requests, for a read nobody is
 * holding a request open for. A first-ever read has thirty days to fetch two at
 * a time, and each day is kept as it arrives, so a read that runs out of time
 * still moves the next one forward.
 */
const RAILWAY_DEADLINE_MS = 90_000;
/**
 * How long a visit waits for a read that is under way. Past this the page is
 * handed what there is (older figures, or "still loading") and asks again,
 * because the web server in front gives up on a request after about a minute.
 */
const VISIT_WAIT_MS = 8_000;
/** Older than this, the saved page is further from the truth than a short wait is worth. */
const SNAPSHOT_MAX_AGE_MS = 7 * 86_400_000;

/** Within this, our arithmetic and Railway's total are talking about the same bill. */
const AGREEMENT_TOLERANCE = 0.25;

export interface AiUsageSource {
  rows(firstDay: string): Promise<readonly AiUsageRow[]>;
}

export interface RailwayUsageSource {
  load(days: readonly string[], now: Date, signal: AbortSignal): Promise<RailwayRawData>;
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

const waitFor = (seconds: number): string => {
  if (seconds < 90) return `${String(seconds)} seconds`;
  const minutes = Math.round(seconds / 60);
  return `${String(minutes)} ${minutes === 1 ? "minute" : "minutes"}`;
};

const reasonFor = (error: RailwayRequestError): string => {
  switch (error.kind) {
    case "unauthorised":
      return "Railway did not accept the API token for this project. RAILWAY_API_TOKEN must be an account or workspace token (a project token is refused) that can see the project; create one under Railway account settings, then Tokens.";
    case "rate-limited":
      return error.retryAfterSeconds === undefined
        ? "Railway is limiting how often its API can be read. Try again in a few minutes."
        : `Railway is limiting how often its API can be read and asked us to wait about ${waitFor(error.retryAfterSeconds)}. The page will try again after that; the AI figures are not affected.`;
    case "unreachable":
      return "StockControl could not reach Railway's API just now. Try again in a few minutes.";
    case "timed-out":
      return "Railway took too long to answer, so hosting costs could not be loaded. Try again in a minute; the AI figures are not affected.";
    case "rejected": {
      // Which query, Railway's error class and its own words are what turn
      // "something is wrong" into something that can be fixed. The words are
      // shortened and have the token blanked out (see RailwayRequestError).
      const where = [
        ...(error.step === undefined ? [] : [`the "${error.step}" request`]),
        ...(error.errorCode === undefined ? [] : [error.errorCode]),
        ...(error.httpStatus === undefined ? [] : [`HTTP ${String(error.httpStatus)}`]),
      ];
      const detail =
        error.providerMessage === undefined ? "" : ` Railway said: "${error.providerMessage}"`;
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

interface RailwayOutcome {
  readonly view: RailwayBillingView;
  readonly at: number;
}

interface CachedRailway {
  readonly view: RailwayBillingReady;
  readonly at: number;
}

export class BillingService {
  private cached: CachedRailway | null = null;
  private inFlight: Promise<RailwayOutcome> | null = null;
  private lastAttemptAt = Number.NEGATIVE_INFINITY;
  /**
   * Set when Railway says how long to wait. Until then nothing asks it again,
   * not a visit, not the page polling, not the refresh button: its own answer
   * to being asked too often is not made better by asking again.
   */
  private retryNotBefore = Number.NEGATIVE_INFINITY;
  private lastFailure: RailwayOutcome | null = null;
  private snapshotRestored = false;

  public constructor(
    private readonly configuration: BillingConfiguration,
    private readonly railwaySource: RailwayUsageSource | null,
    private readonly aiSource: AiUsageSource,
    private readonly logger: Pick<StructuredLogger, "warn" | "log">,
    private readonly now: () => Date = () => new Date(),
    private readonly railwayDeadlineMs: number = RAILWAY_DEADLINE_MS,
    /** Where the last good page is kept across restarts; without it every restart starts cold. */
    private readonly viewStore: RailwayViewStore | null = null,
    private readonly visitWaitMs: number = VISIT_WAIT_MS,
  ) {}

  public static forConfiguration(
    configuration: BillingConfiguration,
    ai: AiUsageSource,
    logger: Pick<StructuredLogger, "warn" | "log">,
    stores: { readonly days: SettledDayStore; readonly view: RailwayViewStore } | null = null,
  ): BillingService {
    return new BillingService(
      configuration,
      configuration.railway === null
        ? null
        : new RailwayClient(configuration.railway, undefined, stores?.days ?? null),
      ai,
      logger,
      undefined,
      undefined,
      stores?.view ?? null,
    );
  }

  /**
   * Called once at start-up so the first visit after a deploy finds figures
   * ready instead of beginning the trip to Railway itself. Never throws.
   */
  public async warm(): Promise<void> {
    if (this.railwaySource === null) {
      return;
    }
    try {
      const now = this.now();
      await this.restoreSnapshot(now);
      const age = this.cached === null ? Number.POSITIVE_INFINITY : now.getTime() - this.cached.at;
      if (age >= CACHE_MS) {
        void this.startRailwayRead(this.railwaySource, this.window(now).days, now);
      }
    } catch {
      // A visit will do the same work; start-up must not depend on it.
    }
  }

  /** Reads the saved page once, so a restart begins with what the last process knew. */
  private async restoreSnapshot(now: Date): Promise<void> {
    if (this.viewStore === null || this.snapshotRestored) {
      return;
    }
    this.snapshotRestored = true;
    try {
      const stored = await this.viewStore.load();
      if (
        stored !== null &&
        this.cached === null &&
        now.getTime() - stored.at < SNAPSHOT_MAX_AGE_MS
      ) {
        this.cached = stored;
      }
    } catch (error) {
      this.logger.warn({
        event: "billing.railway_snapshot_unreadable",
        error: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  /** The read's answer, or null if it is still going after a visitor's patience. */
  private async waitFor(read: Promise<RailwayOutcome>): Promise<RailwayOutcome | null> {
    let timer: NodeJS.Timeout | undefined;
    const patience = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        resolve(null);
      }, this.visitWaitMs);
    });
    try {
      return await Promise.race([read, patience]);
    } finally {
      clearTimeout(timer);
    }
  }

  private window(now: Date): { days: readonly string[]; window: BillingWindow } {
    const days = trailingDays(now, WINDOW_DAYS);
    const today = utcDay(now);
    return { days, window: { from: days[0] ?? today, to: today, days: WINDOW_DAYS } };
  }

  /** Our own ledger only: fast enough to answer on every visit, and it never calls an AI provider. */
  public async ai(): Promise<BillingAiResponse> {
    const now = this.now();
    const { days, window } = this.window(now);
    const ai = await this.buildAi(days, now);
    return {
      generatedAt: now.toISOString(),
      window,
      currency: "USD",
      ai,
      advice: buildAdvice({ railway: null, ai, windowDays: WINDOW_DAYS }),
    };
  }

  /**
   * Hosting costs, kept in memory so a visit rarely waits on Railway at all:
   * fresh figures are returned as they are, older ones are returned at once
   * while a new read happens behind them, and only the very first visit after a
   * restart has to wait for the whole trip. An explicit refresh waits, because
   * the person asked for new figures, but is limited to one a minute.
   */
  public async railway(refresh: boolean): Promise<BillingRailwayResponse> {
    const now = this.now();
    const { days, window } = this.window(now);
    const respond = (
      outcome: RailwayOutcome,
      extra: {
        readonly refreshing?: boolean;
        readonly refreshDeclined?: boolean;
        readonly refreshFailure?: string | null;
      } = {},
    ): BillingRailwayResponse => ({
      generatedAt: new Date(outcome.at).toISOString(),
      window,
      currency: "USD",
      railway: outcome.view,
      advice:
        outcome.view.state === "ready"
          ? buildAdvice({ railway: outcome.view, ai: null, windowDays: WINDOW_DAYS })
          : [],
      refreshing: extra.refreshing ?? false,
      refreshDeclined: extra.refreshDeclined ?? false,
      refreshFailure: extra.refreshFailure ?? null,
    });

    if (this.railwaySource === null) {
      return respond({ view: { state: "not-configured", steps: setupSteps }, at: now.getTime() });
    }

    await this.restoreSnapshot(now);
    const cached = this.cached;
    const age = cached === null ? Number.POSITIVE_INFINITY : now.getTime() - cached.at;

    const standing = cached ?? this.lastFailure;
    if (now.getTime() < this.retryNotBefore && standing !== null) {
      return respond(standing, { refreshDeclined: refresh });
    }

    if (cached !== null && age < (refresh ? MIN_REFRESH_MS : CACHE_MS)) {
      return respond(cached, { refreshDeclined: refresh });
    }

    if (cached !== null && !refresh) {
      // A read that just failed is not retried by every visit, or by the page
      // polling for the new figures: that would turn one outage into a steady
      // stream of requests to a service that is already struggling.
      if (this.inFlight === null && now.getTime() - this.lastAttemptAt >= MIN_REFRESH_MS) {
        void this.startRailwayRead(this.railwaySource, days, now);
      }
      return respond(cached, { refreshing: this.inFlight !== null });
    }

    const outcome = await this.waitFor(this.startRailwayRead(this.railwaySource, days, now));
    if (outcome === null) {
      // Still going. The read carries on without this request, and the page asks again.
      return cached === null
        ? respond({ view: { state: "loading" }, at: now.getTime() }, { refreshing: true })
        : respond(cached, { refreshing: true });
    }
    if (outcome.view.state !== "ready" && cached !== null) {
      // Older figures are more use than an error where there were figures.
      return respond(cached, {
        refreshFailure:
          outcome.view.state === "unavailable"
            ? outcome.view.reason
            : "Railway could not be read just now.",
      });
    }
    return respond(outcome);
  }

  /** Two Admins opening the page together, or a refresh during a background read, share one trip. */
  private startRailwayRead(
    source: RailwayUsageSource,
    days: readonly string[],
    now: Date,
  ): Promise<RailwayOutcome> {
    if (this.inFlight === null) {
      this.lastAttemptAt = now.getTime();
      this.inFlight = this.readRailway(source, days, now).finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  private async readRailway(
    source: RailwayUsageSource,
    days: readonly string[],
    now: Date,
  ): Promise<RailwayOutcome> {
    const startedAt = Date.now();
    const view = await this.buildRailway(source, days, now);
    if (view.state !== "ready") {
      this.lastFailure = { view, at: now.getTime() };
    }
    if (view.state === "ready") {
      this.lastFailure = null;
      this.cached = { view, at: now.getTime() };
      void this.viewStore?.save(this.cached).catch((error: unknown) => {
        this.logger.warn({
          event: "billing.railway_snapshot_unsaved",
          error: error instanceof Error ? error.name : "UnknownError",
        });
      });
      // The real figure for how long Railway takes, which nothing else records.
      this.logger.log({ event: "billing.railway_loaded", durationMs: Date.now() - startedAt });
    }
    return { view, at: now.getTime() };
  }

  private async buildAi(days: readonly string[], now: Date): Promise<AiBillingView> {
    try {
      const rows = await this.aiSource.rows(days[0] ?? utcDay(now));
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

  private async buildRailway(
    source: RailwayUsageSource,
    days: readonly string[],
    now: Date,
  ): Promise<RailwayBillingView> {
    try {
      const raw = await source.load(days, now, AbortSignal.timeout(this.railwayDeadlineMs));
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
          ...(error.providerMessage === undefined
            ? {}
            : { providerMessage: error.providerMessage }),
          ...(error.errorCode === undefined ? {} : { errorCode: error.errorCode }),
          ...(error.httpStatus === undefined ? {} : { httpStatus: error.httpStatus }),
          ...(error.traceId === undefined ? {} : { traceId: error.traceId }),
        });
        if (error.kind === "rate-limited" && error.retryAfterSeconds !== undefined) {
          this.retryNotBefore = now.getTime() + error.retryAfterSeconds * 1000;
        }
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
