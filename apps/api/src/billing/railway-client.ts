import { addDays, startOfDay } from "./dates";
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
  ) {
    super(kind);
    this.name = "RailwayRequestError";
  }
}

const SCHEMA_COMPLAINT =
  /^(?:Cannot query field|Unknown argument|Unknown type|Unknown directive|Field "[A-Za-z_]+" argument|Variable "\$[A-Za-z0-9_]+")[^\n]{0,160}$/u;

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

export interface RailwayRawData {
  readonly projectName: string;
  readonly services: readonly ServiceName[];
  readonly days: readonly DailyUsage[];
  /** Railway's own current billing period, when it was not given dates. */
  readonly periodUsage: readonly UsageRow[];
  readonly estimate: readonly UsageRow[] | null;
  readonly customer: RailwayCustomerData | null;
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
      throw new RailwayRequestError(
        unauthorised ? "unauthorised" : "rejected",
        step,
        unauthorised ? undefined : schemaProblemIn(errors as readonly unknown[]),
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
   * One request for the whole month: each day is its own aliased `usage`
   * field, so loading the page costs one call against Railway's rate limit
   * instead of thirty-one.
   */
  private async loadUsage(
    days: readonly string[],
    now: Date,
  ): Promise<{
    days: DailyUsage[];
    periodUsage: UsageRow[];
    estimate: UsageRow[] | null;
  }> {
    const variableDefinitions = days.flatMap((_, index) => [
      `$s${String(index)}: DateTime!`,
      `$e${String(index)}: DateTime!`,
    ]);
    const dayFields = days.map(
      (_, index) =>
        `d${String(index)}: usage(projectId: $projectId, measurements: $measurements, groupBy: [SERVICE_ID], startDate: $s${String(index)}, endDate: $e${String(index)}) { measurement value tags { serviceId } }`,
    );
    const variables: Record<string, unknown> = {
      projectId: this.configuration.projectId,
      measurements: RAILWAY_MEASUREMENT_NAMES,
    };
    days.forEach((day, index) => {
      variables[`s${String(index)}`] = startOfDay(day).toISOString();
      const next = startOfDay(addDays(day, 1));
      variables[`e${String(index)}`] = new Date(
        Math.min(next.getTime(), now.getTime()),
      ).toISOString();
    });

    const data = await this.query(
      "usage",
      `query BillingUsage($projectId: String!, $measurements: [MetricMeasurement!]!, ${variableDefinitions.join(", ")}) {
        period: usage(projectId: $projectId, measurements: $measurements, groupBy: [SERVICE_ID]) { measurement value tags { serviceId } }
        ${dayFields.join("\n        ")}
      }`,
      variables,
    );

    let estimate: UsageRow[] | null = null;
    try {
      const estimateData = await this.query(
        "estimate",
        `query BillingEstimate($projectId: String!, $measurements: [MetricMeasurement!]!) {
          estimatedUsage(projectId: $projectId, measurements: $measurements) { measurement estimatedValue }
        }`,
        { projectId: this.configuration.projectId, measurements: RAILWAY_MEASUREMENT_NAMES },
      );
      estimate = parseEstimateRows(estimateData["estimatedUsage"]);
    } catch (error) {
      // The estimate is a bonus: losing it must not lose the usage already read.
      if (!(error instanceof RailwayRequestError)) {
        throw error;
      }
    }

    return {
      days: days.map((date, index) => ({
        date,
        rows: parseUsageRows(data[`d${String(index)}`]),
      })),
      periodUsage: parseUsageRows(data["period"]),
      estimate,
    };
  }

  public async load(days: readonly string[], now: Date): Promise<RailwayRawData> {
    const project = await this.loadProject();
    const workspaceId = this.configuration.workspaceId ?? project.workspaceId;
    const [usage, customer] = await Promise.all([
      this.loadUsage(days, now),
      workspaceId === null
        ? Promise.resolve(null)
        : this.loadCustomer(workspaceId).catch((error: unknown) => {
            // Billing-period and limit details are optional; the usage is the point.
            if (error instanceof RailwayRequestError) {
              return null;
            }
            throw error;
          }),
    ]);

    return {
      projectName: project.name,
      services: project.services,
      days: usage.days,
      periodUsage: usage.periodUsage,
      estimate: usage.estimate,
      customer,
    };
  }
}
