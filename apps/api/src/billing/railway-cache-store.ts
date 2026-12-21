import type { RailwayBillingReady } from "@stockcontrol/contracts";
import {
  STOCKCONTROL_SCHEMA,
  type JsonObject,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import type { DailyUsage, UsageRow } from "./railway-analysis";

type Database = Kysely<StockControlDatabase>;

const DAY_PREFIX = "day:";
const VIEW_KEY = "view";

/** What Railway returned for finished days, kept across restarts. */
export interface SettledDayStore {
  /** Days from `firstDay` on, as far as they were kept. */
  load(firstDay: string): Promise<readonly DailyUsage[]>;
  save(usage: DailyUsage): Promise<void>;
  pruneBefore(firstDay: string): Promise<void>;
}

/** The last page that was built in full, and when. */
export interface StoredRailwayView {
  readonly view: RailwayBillingReady;
  readonly at: number;
}

export interface RailwayViewStore {
  load(): Promise<StoredRailwayView | null>;
  save(stored: StoredRailwayView): Promise<void>;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A row is only trusted if it still has the shape it was written with: a
 * damaged or hand-edited row is read as a gap, so the day is asked of Railway
 * again, never as a figure the page quietly draws.
 */
function parseDay(value: unknown): DailyUsage | null {
  if (!isRecord(value) || typeof value["date"] !== "string" || !Array.isArray(value["rows"])) {
    return null;
  }
  const rows: UsageRow[] = [];
  for (const row of value["rows"] as readonly unknown[]) {
    if (
      !isRecord(row) ||
      typeof row["measurement"] !== "string" ||
      typeof row["value"] !== "number" ||
      !Number.isFinite(row["value"]) ||
      (row["serviceId"] !== null && typeof row["serviceId"] !== "string")
    ) {
      return null;
    }
    rows.push({
      measurement: row["measurement"],
      serviceId: row["serviceId"],
      value: row["value"],
    });
  }
  return { date: value["date"], rows };
}

const asJson = (value: unknown): JsonObject => JSON.parse(JSON.stringify(value)) as JsonObject;

/**
 * Backed by `railway_usage_cache`. These are a shortcut, so callers treat a
 * failure as "nothing was kept" and never let it fail the page.
 */
export class RailwayDayStore implements SettledDayStore {
  public constructor(private readonly database: Database) {}

  public async load(firstDay: string): Promise<readonly DailyUsage[]> {
    const rows = await this.database
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("railway_usage_cache")
      .select("payload")
      .where("key", "like", `${DAY_PREFIX}%`)
      .where("key", ">=", `${DAY_PREFIX}${firstDay}`)
      .execute();
    return rows.flatMap((row) => {
      const day = parseDay(row.payload);
      return day === null ? [] : [day];
    });
  }

  public async save(usage: DailyUsage): Promise<void> {
    await upsert(this.database, `${DAY_PREFIX}${usage.date}`, asJson(usage));
  }

  /** Days that have left the window are of no further use. */
  public async pruneBefore(firstDay: string): Promise<void> {
    await this.database
      .withSchema(STOCKCONTROL_SCHEMA)
      .deleteFrom("railway_usage_cache")
      .where("key", "like", `${DAY_PREFIX}%`)
      .where("key", "<", `${DAY_PREFIX}${firstDay}`)
      .execute();
  }
}

export class RailwayViewCache implements RailwayViewStore {
  public constructor(private readonly database: Database) {}

  public async load(): Promise<StoredRailwayView | null> {
    const row = await this.database
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("railway_usage_cache")
      .select("payload")
      .where("key", "=", VIEW_KEY)
      .executeTakeFirst();
    const payload: unknown = row?.payload;
    if (
      !isRecord(payload) ||
      typeof payload["at"] !== "number" ||
      !isRecord(payload["view"]) ||
      payload["view"]["state"] !== "ready"
    ) {
      return null;
    }
    return { at: payload["at"], view: payload["view"] as unknown as RailwayBillingReady };
  }

  public async save(stored: StoredRailwayView): Promise<void> {
    await upsert(this.database, VIEW_KEY, asJson(stored));
  }
}

async function upsert(database: Database, key: string, payload: JsonObject): Promise<void> {
  await database
    .withSchema(STOCKCONTROL_SCHEMA)
    .insertInto("railway_usage_cache")
    .values({ key, payload })
    .onConflict((conflict) =>
      conflict.column("key").doUpdateSet({ payload, stored_at: new Date() }),
    )
    .execute();
}
