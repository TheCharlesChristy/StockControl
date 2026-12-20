import type {
  ActivityLogWindow,
  AuditEventListResponse,
  AuditEventQuery,
  NeedsLookItem,
  OwnSignInsResponse,
  SecurityEventRow,
  SecurityOverviewResponse,
  UsageResponse,
} from "@stockcontrol/contracts";
import type { STOCKCONTROL_SCHEMA, StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely } from "kysely";

import { isPhoneLabel } from "./device-label";

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";
const MILLISECONDS_PER_DAY = 86_400_000;
const MILLISECONDS_PER_MINUTE = 60_000;
/* Plenty for a business this size over ninety days; a screen full of more is not a screen anybody reads. */
const EVENT_CAP = 2_000;
const SIGN_IN_ROWS_SHOWN = 100;
const NEEDS_LOOK_SHOWN = 20;
const STREAK_FAILURES = 5;
const STREAK_MINUTES = 10;
const OWN_SIGN_INS_SHOWN = 10;
export const AUDIT_PAGE_SIZE = 50;

export class ActivityLogService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private since(days: number): Date {
    return new Date(this.now().getTime() - days * MILLISECONDS_PER_DAY);
  }

  public async security(days: ActivityLogWindow): Promise<SecurityOverviewResponse> {
    const since = this.since(days);
    const db = this.database.withSchema(SCHEMA);

    const events = await db
      .selectFrom("security_events")
      .leftJoin("users", "users.id", "security_events.user_id")
      .select([
        "security_events.id as id",
        "security_events.occurred_at as occurred_at",
        "security_events.kind as kind",
        "security_events.user_id as user_id",
        "security_events.ip_address as ip_address",
        "security_events.device_label as device_label",
        "security_events.new_browser as new_browser",
        "security_events.new_network as new_network",
        "security_events.unusual_hour as unusual_hour",
        "users.display_name as display_name",
      ])
      .where("security_events.occurred_at", ">=", since)
      .orderBy("security_events.occurred_at", "desc")
      .limit(EVENT_CAP)
      .execute();

    const changes = await db
      .selectFrom("audit_events")
      .innerJoin("users as actor", "actor.id", "audit_events.actor_user_id")
      .leftJoin("users as target", (join) =>
        join.on(
          sql<boolean>`audit_events.area = 'users' and audit_events.record_id = target.id::text`,
        ),
      )
      .select([
        "audit_events.occurred_at as occurred_at",
        "audit_events.action as action",
        "audit_events.summary as summary",
        "audit_events.device_label as device_label",
        "actor.display_name as actor_name",
        "target.display_name as target_name",
      ])
      .where("audit_events.occurred_at", ">=", since)
      .where("audit_events.action", "in", ["RoleChanged", "AccountChanged", "Exported"])
      .orderBy("audit_events.occurred_at", "desc")
      .limit(EVENT_CAP)
      .execute();

    const failures = events.filter((e) => e.kind === "SignInFailed" || e.kind === "SignInLocked");
    const failed = events.filter((e) => e.kind === "SignInFailed");
    const needsLook: NeedsLookItem[] = [];

    /* One item per address: five misses from one place in ten minutes, however many names were tried. */
    const byAddress = new Map<string, typeof failures>();
    for (const failure of failures) {
      byAddress.set(failure.ip_address, [...(byAddress.get(failure.ip_address) ?? []), failure]);
    }
    for (const [address, attempts] of byAddress) {
      const ordered = [...attempts].reverse();
      const window = STREAK_MINUTES * MILLISECONDS_PER_MINUTE;
      for (let index = 0; index + STREAK_FAILURES <= ordered.length; index += 1) {
        const first = ordered[index];
        const last = ordered[index + STREAK_FAILURES - 1];
        if (first === undefined || last === undefined) break;
        if (last.occurred_at.getTime() - first.occurred_at.getTime() > window) continue;

        const run = ordered.filter(
          (a) =>
            a.occurred_at.getTime() >= first.occurred_at.getTime() &&
            a.occurred_at.getTime() - first.occurred_at.getTime() <= window,
        );
        const names = new Set(run.map((a) => a.display_name ?? "an unknown name"));
        const locked = run.some((a) => a.kind === "SignInLocked");
        needsLook.push({
          kind: "FailedStreak",
          occurredAt: first.occurred_at.toISOString(),
          headline: `${run.length} failed sign-ins from one address in ${STREAK_MINUTES} minutes`,
          detail: `From ${address} (${first.device_label}), trying ${[...names].join(", ")}.${locked ? " The account was locked." : ""}`,
        });
        break;
      }
    }

    for (const event of events) {
      if (event.kind !== "SignInSucceeded") continue;
      const who = event.display_name ?? "Somebody";
      if (event.new_browser) {
        needsLook.push({
          kind: "NewBrowser",
          occurredAt: event.occurred_at.toISOString(),
          headline: `${who} signed in from a browser not seen before`,
          detail: `${event.device_label}, ${event.ip_address}.`,
        });
      }
      if (event.unusual_hour) {
        needsLook.push({
          kind: "UnusualHour",
          occurredAt: event.occurred_at.toISOString(),
          headline: `${who} signed in at night`,
          detail: `Between 11pm and 5am, which they had not done before. ${event.device_label}.`,
        });
      }
    }

    for (const change of changes) {
      needsLook.push({
        kind: change.action === "Exported" ? "Export" : "AccountChange",
        occurredAt: change.occurred_at.toISOString(),
        headline: `${change.actor_name}: ${change.summary.toLowerCase()}${change.target_name === null ? "" : ` (${change.target_name})`}`,
        detail: `${change.device_label}.`,
      });
    }

    needsLook.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

    return {
      days,
      failedSignIns: failed.length,
      failedPeople: new Set(failed.flatMap((e) => (e.user_id === null ? [] : [e.user_id]))).size,
      newBrowserOrNetwork: events.filter(
        (e) => e.kind === "SignInSucceeded" && (e.new_browser || e.new_network),
      ).length,
      lockedOut: new Set(
        events.flatMap((e) => (e.kind === "SignInLocked" && e.user_id !== null ? [e.user_id] : [])),
      ).size,
      accountChanges: changes.filter((c) => c.action !== "Exported").length,
      needsLook: needsLook.slice(0, NEEDS_LOOK_SHOWN),
      signIns: events.slice(0, SIGN_IN_ROWS_SHOWN).map((e): SecurityEventRow => ({
        id: e.id,
        occurredAt: e.occurred_at.toISOString(),
        kind: e.kind,
        personName: e.display_name,
        deviceLabel: e.device_label,
        ipAddress: e.ip_address,
        newBrowser: e.new_browser,
        newNetwork: e.new_network,
        unusualHour: e.unusual_hour,
      })),
      truncated: events.length >= EVENT_CAP,
    };
  }

  public async audit(query: AuditEventQuery): Promise<AuditEventListResponse> {
    const since = this.since(query.days ?? 30);
    const db = this.database.withSchema(SCHEMA);
    const { area, userId } = query;
    const filtered = db
      .selectFrom("audit_events")
      .innerJoin("users as actor", "actor.id", "audit_events.actor_user_id")
      .leftJoin("users as target", (join) =>
        join.on(
          sql<boolean>`audit_events.area = 'users' and audit_events.record_id = target.id::text`,
        ),
      )
      .where("audit_events.occurred_at", ">=", since)
      .$if(area !== undefined, (builder) => builder.where("audit_events.area", "=", area ?? ""))
      .$if(userId !== undefined, (builder) =>
        builder.where("audit_events.actor_user_id", "=", userId ?? ""),
      );

    const rows = await filtered
      .select([
        "audit_events.id as id",
        "audit_events.occurred_at as occurred_at",
        "audit_events.area as area",
        "audit_events.action as action",
        "audit_events.summary as summary",
        "audit_events.device_label as device_label",
        "actor.display_name as actor_name",
        "target.display_name as target_name",
      ])
      .orderBy("audit_events.occurred_at", "desc")
      .limit(query.limit ?? AUDIT_PAGE_SIZE)
      .offset(query.offset ?? 0)
      .execute();

    const total = await filtered
      .select((expression) => expression.fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow();

    const areas = await db
      .selectFrom("audit_events")
      .select("area")
      .distinct()
      .where("occurred_at", ">=", since)
      .orderBy("area")
      .execute();

    return {
      total: Number(total.count),
      areas: areas.map((a) => a.area),
      rows: rows.map((row) => ({
        id: row.id,
        occurredAt: row.occurred_at.toISOString(),
        actorName: row.actor_name,
        area: row.area,
        action: row.action,
        summary: row.target_name === null ? row.summary : `${row.summary} (${row.target_name})`,
        deviceLabel: row.device_label,
      })),
    };
  }

  /**
   * Team totals. No row here is about a person: counts per day, per area and
   * per kind of device, so there is nothing to rank anybody by.
   */
  public async usage(days: ActivityLogWindow): Promise<UsageResponse> {
    const since = this.since(days);
    const db = this.database.withSchema(SCHEMA);

    const perDay = await db
      .selectFrom("audit_events")
      .select([
        sql<string>`to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD')`.as("day"),
        (expression) => expression.fn.countAll<string>().as("count"),
      ])
      .where("occurred_at", ">=", since)
      .groupBy("day")
      .orderBy("day")
      .execute();

    const features = await db
      .selectFrom("audit_events")
      .select(["area", (expression) => expression.fn.countAll<string>().as("count")])
      .where("occurred_at", ">=", since)
      .groupBy("area")
      .orderBy("count", "desc")
      .limit(8)
      .execute();

    const attempts = await db
      .selectFrom("security_events")
      .select([
        "kind",
        "device_label",
        (expression) => expression.fn.countAll<string>().as("count"),
      ])
      .where("occurred_at", ">=", since)
      .where("kind", "in", ["SignInSucceeded", "SignInFailed"])
      .groupBy(["kind", "device_label"])
      .execute();

    const succeeded = attempts.filter((a) => a.kind === "SignInSucceeded");
    const succeededTotal = succeeded.reduce((sum, a) => sum + Number(a.count), 0);
    const phoneTotal = succeeded
      .filter((a) => isPhoneLabel(a.device_label))
      .reduce((sum, a) => sum + Number(a.count), 0);
    const failedTotal = attempts
      .filter((a) => a.kind === "SignInFailed")
      .reduce((sum, a) => sum + Number(a.count), 0);
    const percent = (part: number, whole: number): number | null =>
      whole === 0 ? null : Math.round((part / whole) * 100);

    return {
      days,
      perDay: perDay.map((d) => ({ day: d.day, count: Number(d.count) })),
      features: features.map((f) => ({ label: f.area, count: Number(f.count) })),
      phonePercent: percent(phoneTotal, succeededTotal),
      failedSignInPercent: percent(failedTotal, failedTotal + succeededTotal),
    };
  }

  public async ownSignIns(userId: string, currentDevice: string): Promise<OwnSignInsResponse> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("security_events")
      .select(["occurred_at", "device_label"])
      .where("user_id", "=", userId)
      .where("kind", "=", "SignInSucceeded")
      .orderBy("occurred_at", "desc")
      .limit(OWN_SIGN_INS_SHOWN)
      .execute();

    return {
      rows: rows.map((row) => ({
        occurredAt: row.occurred_at.toISOString(),
        deviceLabel: row.device_label,
        thisDevice: row.device_label === currentDevice,
      })),
    };
  }
}
