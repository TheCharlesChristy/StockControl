import { addDays, monthStart, startOfDay, utcDay } from "./dates";
import type { RailwayBillingConfiguration } from "./billing-configuration";
import type { SettledDayStore } from "./railway-cache-store";
import type { DailyUsage, ServiceName, UsageRow } from "./railway-analysis";
import { RAILWAY_MEASUREMENT_NAMES } from "./railway-pricing";

/**
 * Fixed rather than configurable: the token is sent here, so letting an
 * environment variable choose the host would turn a typo, or a hostile
 * variable, into a way to send the token somewhere else.
 */
export const RAILWAY_GRAPHQL_URL = "https://backboard.railway.com/graphql/v2";

const REQUEST_TIMEOUT_MS = 20_000;

/*
 * Railway refuses a client more than 16 `usage` queries running at once
 * ("Too many usage queries are running at once. Please retry in 120 seconds.
 * Limit: 16 concurrent usage queries per client.").
 *
 * What it counts is not documented. Counting aliased `usage` fields was tried
 * and was not enough: staging was refused with only nine fields in flight, and
 * four measurements per field is what makes that 36. So the unit here is one
 * measurement of one field, and the budget is half the limit, which leaves room
 * for the Railway dashboard or a second reader of the same token. A two-day
 * request is exactly that budget, so usage is read one request at a time.
 */
const MAX_CONCURRENT_USAGE_UNITS = 8;

const DAYS_PER_REQUEST = 2;

/**
 * A finished day does not change, so it is read once and kept. Usage reaches
 * Railway a little after the minute it describes, so a day is only trusted once
 * it ended an hour ago.
 */
const SETTLE_MS = 3_600_000;

export type RailwayFailureKind =
  "unauthorised" | "rate-limited" | "unreachable" | "timed-out" | "rejected";

/**
 * `step` names which of our queries failed. `providerMessage` is Railway's own
 * error text for a refused request, shortened and with the token blanked out.
 *
 * It used to be dropped, on the worry that a GraphQL error can echo the
 * request. In practice Railway's messages describe the argument it did not
 * like, and without them "BAD_USER_INPUT" cannot be acted on: it cost a whole
 * round trip on staging. The token travels in a header, which Railway does not
 * echo, and is redacted anyway; the page that shows this is Admin-only.
 */
export class RailwayRequestError extends Error {
  public constructor(
    public readonly kind: RailwayFailureKind,
    public readonly step?: string,
    public readonly providerMessage?: string,
    /**
     * `extensions.code` of Railway's first error (`GRAPHQL_VALIDATION_FAILED`,
     * `BAD_USER_INPUT`, `INTERNAL_SERVER_ERROR`, ...), kept only when it looks
     * like an identifier. Railway's documented error object is
     * `{ message, extensions: { code }, traceId }`; the code says what kind of
     * refusal this was without carrying any of its text.
     */
    public readonly errorCode?: string,
    public readonly httpStatus?: number,
    /** Railway's trace id, which is what its support asks for. */
    public readonly traceId?: string,
    /** When Railway said how long to wait, in whole seconds. */
    public readonly retryAfterSeconds?: number,
  ) {
    super(kind);
    this.name = "RailwayRequestError";
  }
}

const IDENTIFIER = /^[A-Za-z0-9_.-]{1,64}$/u;

const identifierOf = (value: unknown): string | undefined =>
  typeof value === "string" && IDENTIFIER.test(value) ? value : undefined;

/** Railway's fixed wording for its concurrency limit, and a generic rate-limit message. */
const RATE_LIMIT_MESSAGE = /too many|rate.?limit|retry in \d+ seconds?/iu;
const RETRY_IN_SECONDS = /retry in (\d+) seconds?/iu;
const MAX_RETRY_AFTER_SECONDS = 900;

const retryAfterFrom = (value: unknown): number | undefined => {
  const seconds = Number(value);
  return Number.isInteger(seconds) && seconds > 0
    ? Math.min(seconds, MAX_RETRY_AFTER_SECONDS)
    : undefined;
};

const MAX_PROVIDER_MESSAGE = 300;

/** One line, no control characters, capped, and never the token. */
const readableMessage = (message: unknown, token: string): string | undefined => {
  if (typeof message !== "string") return undefined;
  const text = message
    .replaceAll(token, "[token]")
    // eslint-disable-next-line no-control-regex -- stripping them is the point
    .replace(/[\u0000-\u001f\u007f]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return text.length === 0 ? undefined : text.slice(0, MAX_PROVIDER_MESSAGE);
};

/**
 * Railway's DateTime is documented as RFC 3339 UTC, "2007-12-03T10:15:30Z".
 * Every example in its docs and support answers is written that way, with no
 * fractional seconds, so that is what is sent.
 */
export const railwayDateTime = (instant: Date): string => `${instant.toISOString().slice(0, 19)}Z`;

export interface RailwayCustomerData {
  readonly currentUsageUsd: number | null;
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly softLimitUsd: number | null;
  readonly hardLimitUsd: number | null;
}

/** A part of the page that Railway would not give us, and why, for the log. */
export interface RailwayDegradation {
  readonly step: string;
  readonly kind: RailwayFailureKind;
  readonly errorCode: string | undefined;
}

export interface RailwayRawData {
  readonly projectName: string;
  readonly services: readonly ServiceName[];
  readonly days: readonly DailyUsage[];
  /** Railway's own current billing period, when it was not given dates. */
  readonly periodUsage: readonly UsageRow[];
  readonly estimate: readonly UsageRow[] | null;
  readonly customer: RailwayCustomerData | null;
  /** Optional queries that failed. The page still renders from the rest. */
  readonly degraded: readonly RailwayDegradation[];
}

export type FetchFunction = (input: string, init: RequestInit) => Promise<Response>;

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const asString = (value: unknown): string | null => (typeof value === "string" ? value : null);

function parseUsageRows(value: unknown): UsageRow[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const rows: UsageRow[] = [];
  for (const entry of value as readonly unknown[]) {
    if (!isRecord(entry)) {
      continue;
    }
    const measurement = asString(entry["measurement"]);
    const amount = asNumber(entry["value"]);
    if (measurement === null || amount === null) {
      continue;
    }
    const tags = isRecord(entry["tags"]) ? entry["tags"] : {};
    rows.push({ measurement, serviceId: asString(tags["serviceId"]), value: amount });
  }
  return rows;
}

function parseEstimateRows(value: unknown): UsageRow[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const rows: UsageRow[] = [];
  for (const entry of value as readonly unknown[]) {
    if (!isRecord(entry)) {
      continue;
    }
    const measurement = asString(entry["measurement"]);
    const amount = asNumber(entry["estimatedValue"]);
    if (measurement !== null && amount !== null) {
      rows.push({ measurement, serviceId: null, value: amount });
    }
  }
  return rows;
}

/**
 * Lets at most `capacity` units of work run at once, a request weighing what
 * it asks for. First come, first served, so a large batch is not starved by
 * small ones.
 */
class ConcurrencyGate {
  private inUse = 0;
  private readonly waiting: { readonly weight: number; readonly start: () => void }[] = [];

  public constructor(private readonly capacity: number) {}

  public async run<T>(
    weight: number,
    step: string,
    signal: AbortSignal,
    task: () => Promise<T>,
  ): Promise<T> {
    if (weight > 0) {
      await this.acquire(weight, step, signal);
    }
    try {
      return await task();
    } finally {
      if (weight > 0) {
        this.inUse -= weight;
        this.drain();
      }
    }
  }

  private acquire(weight: number, step: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
      return Promise.reject(new RailwayRequestError("timed-out", step));
    }
    if (this.waiting.length === 0 && this.inUse + weight <= this.capacity) {
      this.inUse += weight;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const entry = {
        weight,
        start: (): void => {
          signal.removeEventListener("abort", onAbort);
          this.inUse += weight;
          resolve();
        },
      };
      const onAbort = (): void => {
        this.waiting.splice(this.waiting.indexOf(entry), 1);
        reject(new RailwayRequestError("timed-out", step));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.waiting.push(entry);
    });
  }

  private drain(): void {
    for (
      let next = this.waiting[0];
      next !== undefined && this.inUse + next.weight <= this.capacity;
      next = this.waiting[0]
    ) {
      this.waiting.shift();
      next.start();
    }
  }
}

export class RailwayClient {
  private readonly gate = new ConcurrencyGate(MAX_CONCURRENT_USAGE_UNITS);
  /**
   * Days already read in full, kept for the life of the process. It is what
   * lets a read that Railway cut short carry on from where it stopped, and
   * what makes every read after the first ask for a day or two, not thirty.
   */
  private readonly settledDays = new Map<string, DailyUsage>();

  /** Set once the stored days have been read, so a restart asks the database once, not per visit. */
  private hydrated = false;

  public constructor(
    private readonly configuration: RailwayBillingConfiguration,
    private readonly fetchFunction: FetchFunction = globalThis.fetch.bind(globalThis),
    /**
     * Where settled days outlive the process. Without it a restart forgets
     * them and the next read is thirty days of one-request-at-a-time, which
     * is what made the Costs page take longer than the web server waits.
     */
    private readonly dayStore: SettledDayStore | null = null,
  ) {}

  /**
   * A stored day is a shortcut, never a requirement: if the database cannot be
   * read the days are simply asked of Railway, as they were before it existed.
   */
  private async restoreStoredDays(days: readonly string[]): Promise<void> {
    if (this.dayStore === null || this.hydrated) {
      return;
    }
    const wanted = new Set(days);
    try {
      const first = days[0];
      if (first !== undefined) {
        for (const usage of await this.dayStore.load(first)) {
          if (wanted.has(usage.date) && !this.settledDays.has(usage.date)) {
            this.settledDays.set(usage.date, usage);
          }
        }
        await this.dayStore.pruneBefore(first);
      }
      this.hydrated = true;
    } catch {
      // Left unset so the next read tries again.
    }
  }

  private settle(usage: DailyUsage): void {
    this.settledDays.set(usage.date, usage);
    // Not awaited: the page does not wait on a copy made for the next restart.
    void this.dayStore?.save(usage).catch(() => undefined);
  }

  /**
   * Runs one query. A partial answer with errors in it is treated as a failure.
   * `usageFields` is how many `usage` fields it holds; each carries every
   * measurement, and the gate keeps the total in flight under Railway's limit.
   */
  private query(
    step: string,
    query: string,
    variables: Record<string, unknown>,
    signal: AbortSignal,
    usageFields = 0,
  ): Promise<Json> {
    return this.gate.run(usageFields * RAILWAY_MEASUREMENT_NAMES.length, step, signal, () =>
      this.send(step, query, variables, signal),
    );
  }

  private async send(
    step: string,
    query: string,
    variables: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Json> {
    let response: Response;
    try {
      response = await this.fetchFunction(RAILWAY_GRAPHQL_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.configuration.token}`,
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
    } catch (error) {
      // A timeout is worth telling apart from a network failure: the first
      // says "Railway is slow, try again", the second "something is broken".
      throw new RailwayRequestError(
        error instanceof Error && error.name === "TimeoutError" ? "timed-out" : "unreachable",
        step,
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new RailwayRequestError("unauthorised", step);
    }
    if (response.status === 429) {
      throw new RailwayRequestError(
        "rate-limited",
        step,
        undefined,
        undefined,
        429,
        undefined,
        retryAfterFrom(response.headers.get("retry-after")),
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new RailwayRequestError(response.ok ? "rejected" : "unreachable", step);
    }

    if (!isRecord(body)) {
      throw new RailwayRequestError("rejected", step);
    }

    const errors = body["errors"];
    if (Array.isArray(errors) && errors.length > 0) {
      // Railway answers 200 with "Not Authorized" when the token cannot see
      // the project, so the status code alone does not say.
      const unauthorised = (errors as readonly unknown[]).some(
        (entry) =>
          isRecord(entry) &&
          typeof entry["message"] === "string" &&
          /not authori[sz]ed|unauthori[sz]ed/iu.test(entry["message"]),
      );
      const first = (errors as readonly unknown[])[0];
      const extensions =
        isRecord(first) && isRecord(first["extensions"]) ? first["extensions"] : {};
      const message = isRecord(first) ? first["message"] : undefined;
      // Railway reports its concurrency limit as BAD_USER_INPUT in a 200, so
      // the code and status say "your request was wrong" when the request was
      // fine and only the timing was not.
      const limited =
        !unauthorised && typeof message === "string" && RATE_LIMIT_MESSAGE.test(message);
      throw new RailwayRequestError(
        unauthorised ? "unauthorised" : limited ? "rate-limited" : "rejected",
        step,
        unauthorised
          ? undefined
          : readableMessage(
              isRecord(first) ? first["message"] : undefined,
              this.configuration.token,
            ),
        identifierOf(extensions["code"]),
        response.status,
        isRecord(first) ? identifierOf(first["traceId"]) : undefined,
        limited && typeof message === "string"
          ? retryAfterFrom(RETRY_IN_SECONDS.exec(message)?.[1])
          : undefined,
      );
    }

    if (!response.ok || !isRecord(body["data"])) {
      throw new RailwayRequestError(response.ok ? "rejected" : "unreachable", step);
    }

    return body["data"];
  }

  private async loadProject(signal: AbortSignal): Promise<{
    name: string;
    workspaceId: string | null;
    services: ServiceName[];
  }> {
    const data = await this.query(
      "project",
      `query ProjectServices($projectId: String!) {
        project(id: $projectId) {
          name
          workspaceId
          services { edges { node { id name } } }
        }
      }`,
      { projectId: this.configuration.projectId },
      signal,
    );
    const project = data["project"];
    if (!isRecord(project)) {
      throw new RailwayRequestError("rejected", "project");
    }
    const services: ServiceName[] = [];
    const connection = project["services"];
    const edges = isRecord(connection) ? connection["edges"] : undefined;
    for (const edge of Array.isArray(edges) ? (edges as readonly unknown[]) : []) {
      const node = isRecord(edge) ? edge["node"] : undefined;
      if (isRecord(node)) {
        const id = asString(node["id"]);
        const name = asString(node["name"]);
        if (id !== null && name !== null) {
          services.push({ id, name });
        }
      }
    }
    return {
      name: asString(project["name"]) ?? "Railway project",
      workspaceId: asString(project["workspaceId"]),
      services,
    };
  }

  private async loadCustomer(
    workspaceId: string,
    signal: AbortSignal,
  ): Promise<RailwayCustomerData> {
    const data = await this.query(
      "customer",
      `query BillingCustomer($workspaceId: String!) {
        workspace(workspaceId: $workspaceId) {
          customer {
            currentUsage
            billingPeriod { start end }
            usageLimit { softLimit hardLimit }
          }
        }
      }`,
      { workspaceId },
      signal,
    );
    const workspace = data["workspace"];
    const customer = isRecord(workspace) ? workspace["customer"] : undefined;
    if (!isRecord(customer)) {
      throw new RailwayRequestError("rejected", "customer");
    }
    const period = isRecord(customer["billingPeriod"]) ? customer["billingPeriod"] : {};
    const limit = isRecord(customer["usageLimit"]) ? customer["usageLimit"] : {};
    return {
      currentUsageUsd: asNumber(customer["currentUsage"]),
      periodStart: asString(period["start"]),
      periodEnd: asString(period["end"]),
      softLimitUsd: asNumber(limit["softLimit"]),
      hardLimitUsd: asNumber(limit["hardLimit"]),
    };
  }

  /**
   * Only the days not already settled are asked for, two to a request and one
   * request at a time (see `MAX_CONCURRENT_USAGE_UNITS`). Each batch is kept as
   * it arrives, so when Railway refuses part-way through, the next read starts
   * where this one stopped instead of from the beginning.
   */
  private async loadDays(
    days: readonly string[],
    now: Date,
    signal: AbortSignal,
  ): Promise<DailyUsage[]> {
    // Only awaited when there is something to wait for: a tick of delay here
    // would let the later requests queue ahead of the days.
    if (this.dayStore !== null && !this.hydrated) {
      await this.restoreStoredDays(days);
    }
    const wanted = new Set(days);
    for (const date of this.settledDays.keys()) {
      if (!wanted.has(date)) {
        this.settledDays.delete(date);
      }
    }
    const missing = days.filter((day) => !this.settledDays.has(day));
    const batches: (readonly string[])[] = [];
    for (let offset = 0; offset < missing.length; offset += DAYS_PER_REQUEST) {
      batches.push(missing.slice(offset, offset + DAYS_PER_REQUEST));
    }
    const fresh = new Map<string, DailyUsage>();
    await Promise.all(
      batches.map(async (batch): Promise<void> => {
        const variableDefinitions = batch.flatMap((_, index) => [
          `$s${String(index)}: DateTime!`,
          `$e${String(index)}: DateTime!`,
        ]);
        const dayFields = batch.map(
          (_, index) =>
            `d${String(index)}: usage(projectId: $projectId, measurements: $measurements, groupBy: [SERVICE_ID], startDate: $s${String(index)}, endDate: $e${String(index)}) { measurement value tags { serviceId } }`,
        );
        const variables: Record<string, unknown> = {
          projectId: this.configuration.projectId,
          measurements: RAILWAY_MEASUREMENT_NAMES,
        };
        batch.forEach((day, index) => {
          variables[`s${String(index)}`] = railwayDateTime(startOfDay(day));
          const next = startOfDay(addDays(day, 1));
          variables[`e${String(index)}`] = railwayDateTime(
            new Date(Math.min(next.getTime(), now.getTime())),
          );
        });

        const data = await this.query(
          "usage",
          `query BillingUsage($projectId: String!, $measurements: [MetricMeasurement!]!, ${variableDefinitions.join(", ")}) {
        ${dayFields.join("\n        ")}
      }`,
          variables,
          signal,
          batch.length,
        );
        batch.forEach((date, index) => {
          const usage = { date, rows: parseUsageRows(data[`d${String(index)}`]) };
          fresh.set(date, usage);
          if (startOfDay(addDays(date, 1)).getTime() + SETTLE_MS <= now.getTime()) {
            this.settle(usage);
          }
        });
      }),
    );
    return days.flatMap((day) => {
      const usage = this.settledDays.get(day) ?? fresh.get(day);
      return usage === undefined ? [] : [usage];
    });
  }

  /**
   * Railway's own total for the billing period, from an explicit start date
   * rather than whatever default the server picks when none is given.
   */
  private async loadPeriod(startIso: string, signal: AbortSignal): Promise<UsageRow[]> {
    const data = await this.query(
      "period",
      `query BillingPeriodUsage($projectId: String!, $measurements: [MetricMeasurement!]!, $start: DateTime!) {
        usage(projectId: $projectId, measurements: $measurements, groupBy: [SERVICE_ID], startDate: $start) { measurement value tags { serviceId } }
      }`,
      {
        projectId: this.configuration.projectId,
        measurements: RAILWAY_MEASUREMENT_NAMES,
        start: startIso,
      },
      signal,
      1,
    );
    return parseUsageRows(data["usage"]);
  }

  private async loadEstimate(signal: AbortSignal): Promise<UsageRow[]> {
    const data = await this.query(
      "estimate",
      `query BillingEstimate($projectId: String!, $measurements: [MetricMeasurement!]!) {
          estimatedUsage(projectId: $projectId, measurements: $measurements) { measurement estimatedValue }
        }`,
      { projectId: this.configuration.projectId, measurements: RAILWAY_MEASUREMENT_NAMES },
      signal,
      1,
    );
    return parseEstimateRows(data["estimatedUsage"]);
  }

  /**
   * Three round trips deep instead of eight: the project (which names the
   * workspace), then the customer-then-period chain, the day batches and the
   * estimate side by side. `signal` is the caller's overall deadline.
   */
  public async load(
    days: readonly string[],
    now: Date,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<RailwayRawData> {
    const degraded: RailwayDegradation[] = [];
    // Billing-period details, the period total and the estimate are extras: the
    // daily usage is the point, so losing one of them must not lose the page.
    const optional = async <T>(step: string, run: () => Promise<T>): Promise<T | null> => {
      try {
        return await run();
      } catch (error) {
        if (!(error instanceof RailwayRequestError)) {
          throw error;
        }
        degraded.push({ step, kind: error.kind, errorCode: error.errorCode });
        return null;
      }
    };

    // If the days cannot be read nothing else is worth waiting for, so the
    // sibling requests are called off rather than left to finish unseen.
    const abandon = new AbortController();
    const linked = AbortSignal.any([signal, abandon.signal]);

    const project = await this.loadProject(linked);
    const workspaceId = this.configuration.workspaceId ?? project.workspaceId;

    const billingPeriod = async (): Promise<{
      customer: RailwayCustomerData | null;
      periodUsage: UsageRow[] | null;
    }> => {
      const customer =
        workspaceId === null
          ? null
          : await optional("customer", () => this.loadCustomer(workspaceId, linked));
      const periodStart =
        customer?.periodStart ?? railwayDateTime(startOfDay(monthStart(utcDay(now))));
      return {
        customer,
        periodUsage: await optional("period", () => this.loadPeriod(periodStart, linked)),
      };
    };

    try {
      const [dailyUsage, period, estimate] = await Promise.all([
        this.loadDays(days, now, linked),
        billingPeriod(),
        optional("estimate", () => this.loadEstimate(linked)),
      ]);
      return {
        projectName: project.name,
        services: project.services,
        days: dailyUsage,
        periodUsage: period.periodUsage ?? [],
        estimate,
        customer: period.customer,
        degraded,
      };
    } catch (error) {
      abandon.abort();
      throw error;
    }
  }
}
