import { addDays, monthStart, startOfDay, utcDay } from "./dates";
import type { RailwayBillingConfiguration } from "./billing-configuration";
import type { DailyUsage, ServiceName, UsageRow } from "./railway-analysis";
import { RAILWAY_MEASUREMENT_NAMES } from "./railway-pricing";

/**
 * Fixed rather than configurable: the token is sent here, so letting an
 * environment variable choose the host would turn a typo, or a hostile
 * variable, into a way to send the token somewhere else.
 */
export const RAILWAY_GRAPHQL_URL = "https://backboard.railway.com/graphql/v2";

const REQUEST_TIMEOUT_MS = 20_000;

const DAYS_PER_REQUEST = 8;

export type RailwayFailureKind = "unauthorised" | "rate-limited" | "unreachable" | "rejected";

/**
 * Carries a kind, never Railway's own message. A GraphQL error body can echo
 * the query, and the request carries a credential, so the text stays out of
 * responses entirely.
 *
 * `step` names which of our queries failed, and `schemaProblem` is kept only
 * when Railway's message is one of its fixed schema complaints ("Cannot query
 * field ..."), which names fields from our own query and nothing a person or
 * a token could have supplied. Without them "rejected" cannot be told from a
 * renamed field.
 */
export class RailwayRequestError extends Error {
  public constructor(
    public readonly kind: RailwayFailureKind,
    public readonly step?: string,
    public readonly schemaProblem?: string,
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
  ) {
    super(kind);
    this.name = "RailwayRequestError";
  }
}

const SCHEMA_COMPLAINT =
  /^(?:Cannot query field|Unknown argument|Unknown type|Unknown directive|Field "[A-Za-z_]+" argument|Variable "\$[A-Za-z0-9_]+")[^\n]{0,160}$/u;

const IDENTIFIER = /^[A-Za-z0-9_.-]{1,64}$/u;

const identifierOf = (value: unknown): string | undefined =>
  typeof value === "string" && IDENTIFIER.test(value) ? value : undefined;

/** The first GraphQL error that is a schema complaint, or nothing. */
const schemaProblemIn = (errors: readonly unknown[]): string | undefined => {
  for (const entry of errors) {
    const message = isRecord(entry) ? entry["message"] : undefined;
    if (typeof message === "string" && SCHEMA_COMPLAINT.test(message)) {
      return message;
    }
  }
  return undefined;
};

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

export class RailwayClient {
  public constructor(
    private readonly configuration: RailwayBillingConfiguration,
    private readonly fetchFunction: FetchFunction = globalThis.fetch.bind(globalThis),
  ) {}

  /** Runs one query. A partial answer with errors in it is treated as a failure. */
  private async query(
    step: string,
    query: string,
    variables: Record<string, unknown>,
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
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new RailwayRequestError("unreachable", step);
    }

    if (response.status === 401 || response.status === 403) {
      throw new RailwayRequestError("unauthorised", step);
    }
    if (response.status === 429) {
      throw new RailwayRequestError("rate-limited", step);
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
      throw new RailwayRequestError(
        unauthorised ? "unauthorised" : "rejected",
        step,
        unauthorised ? undefined : schemaProblemIn(errors as readonly unknown[]),
        identifierOf(extensions["code"]),
        response.status,
        isRecord(first) ? identifierOf(first["traceId"]) : undefined,
      );
    }

    if (!response.ok || !isRecord(body["data"])) {
      throw new RailwayRequestError(response.ok ? "rejected" : "unreachable", step);
    }

    return body["data"];
  }

  private async loadProject(): Promise<{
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

  private async loadCustomer(workspaceId: string): Promise<RailwayCustomerData> {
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
   * The month is read in batches of days, each day an aliased `usage` field.
   * One 31-field query was the original shape; Railway documents no limit on
   * aliases or query cost, so whether it hits one is unknown, and if it does
   * the whole page is lost with an error that cannot say so. Eight days a
   * request is four requests, sent one after another to stay inside Railway's
   * per-second limit (10 on Hobby, 50 on Pro).
   */
  private async loadDays(days: readonly string[], now: Date): Promise<DailyUsage[]> {
    const result: DailyUsage[] = [];
    for (let offset = 0; offset < days.length; offset += DAYS_PER_REQUEST) {
      const batch = days.slice(offset, offset + DAYS_PER_REQUEST);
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
        variables[`s${String(index)}`] = startOfDay(day).toISOString();
        const next = startOfDay(addDays(day, 1));
        variables[`e${String(index)}`] = new Date(
          Math.min(next.getTime(), now.getTime()),
        ).toISOString();
      });

      const data = await this.query(
        "usage",
        `query BillingUsage($projectId: String!, $measurements: [MetricMeasurement!]!, ${variableDefinitions.join(", ")}) {
        ${dayFields.join("\n        ")}
      }`,
        variables,
      );
      batch.forEach((date, index) => {
        result.push({ date, rows: parseUsageRows(data[`d${String(index)}`]) });
      });
    }
    return result;
  }

  /**
   * Railway's own total for the billing period, from an explicit start date
   * rather than whatever default the server picks when none is given.
   */
  private async loadPeriod(startIso: string): Promise<UsageRow[]> {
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
    );
    return parseUsageRows(data["usage"]);
  }

  private async loadEstimate(): Promise<UsageRow[]> {
    const data = await this.query(
      "estimate",
      `query BillingEstimate($projectId: String!, $measurements: [MetricMeasurement!]!) {
          estimatedUsage(projectId: $projectId, measurements: $measurements) { measurement estimatedValue }
        }`,
      { projectId: this.configuration.projectId, measurements: RAILWAY_MEASUREMENT_NAMES },
    );
    return parseEstimateRows(data["estimatedUsage"]);
  }

  public async load(days: readonly string[], now: Date): Promise<RailwayRawData> {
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

    const project = await this.loadProject();
    const workspaceId = this.configuration.workspaceId ?? project.workspaceId;
    const customer =
      workspaceId === null
        ? null
        : await optional("customer", () => this.loadCustomer(workspaceId));

    const periodStart = customer?.periodStart ?? startOfDay(monthStart(utcDay(now))).toISOString();
    const dailyUsage = await this.loadDays(days, now);
    const periodUsage = await optional("period", () => this.loadPeriod(periodStart));
    const estimate = await optional("estimate", () => this.loadEstimate());

    return {
      projectName: project.name,
      services: project.services,
      days: dailyUsage,
      periodUsage: periodUsage ?? [],
      estimate,
      customer,
      degraded,
    };
  }
}
