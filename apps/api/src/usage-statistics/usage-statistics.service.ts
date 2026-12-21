import {
  USAGE_MINIMUM_GROUP,
  usageControls,
  usageErrorKinds,
  usageScreens,
  usageSearches,
  usageTasks,
  type UsageControl,
  type UsagePreference,
  type UsageScreen,
  type UsageStatisticsAudience,
  type UsageStatisticsResponse,
  type UsageStatisticsWindow,
  type UsageTask,
  type UsageTaskRow,
  type UserRole,
} from "@stockcontrol/contracts";
import type { STOCKCONTROL_SCHEMA, StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely } from "kysely";

import { isUsageStatisticsEnabled } from "./usage-statistics-configuration";
import type { ParsedUsageBatch } from "./usage-event-parsing";
import {
  buildSuggestions,
  type ErrorAggregate,
  type RepeatTapAggregate,
  type SearchAggregate,
  type TaskAggregate,
} from "./suggestions";

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";
const MILLISECONDS_PER_HOUR = 3_600_000;
const MILLISECONDS_PER_DAY = 86_400_000;

type Device = "phone" | "desktop";

const toNumber = (value: unknown): number => Number(value ?? 0);
const toNullableNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

const known = <Key extends string>(
  list: Readonly<Record<Key, unknown>>,
  value: unknown,
): value is Key => typeof value === "string" && Object.hasOwn(list, value);

/**
 * Anonymous counting of how the app is used, and the figures read back from it.
 *
 * Nothing here ever receives a user id for a row. The person is known for one
 * moment, to ask whether they have switched counting off and to put them in
 * "Engineer" or "Office", and is then forgotten.
 */
export class UsageStatisticsService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly enabled: () => boolean = isUsageStatisticsEnabled,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async preference(userId: string): Promise<UsagePreference> {
    const row = await this.database
      .withSchema(SCHEMA)
      .selectFrom("users")
      .select(["usage_statistics_enabled", "usage_notice_seen"])
      .where("id", "=", userId)
      .executeTakeFirst();

    return {
      enabled: row?.usage_statistics_enabled ?? true,
      available: this.enabled(),
      noticeSeen: row?.usage_notice_seen ?? false,
    };
  }

  /** Either choice means the person has seen the notice, so it is marked seen with it. */
  public async setPreference(
    userId: string,
    change: { readonly enabled?: boolean; readonly noticeSeen?: true },
  ): Promise<UsagePreference> {
    await this.database
      .withSchema(SCHEMA)
      .updateTable("users")
      .set({
        ...(change.enabled === undefined
          ? {}
          : { usage_statistics_enabled: change.enabled, usage_notice_seen: true }),
        ...(change.noticeSeen === true ? { usage_notice_seen: true } : {}),
      })
      .where("id", "=", userId)
      .execute();

    return this.preference(userId);
  }

  /** Returns how many events were kept. */
  public async record(
    user: { readonly id: string; readonly role: UserRole },
    device: Device,
    batch: ParsedUsageBatch,
  ): Promise<number> {
    if (!this.enabled() || batch.events.length === 0) return 0;

    const preference = await this.preference(user.id);
    if (!preference.enabled) return 0;

    /* Admin and Maintainer are one or two people, so a row saying so would name them. */
    const role = user.role === "Engineer" ? "Engineer" : "Office";
    const hour = new Date(
      Math.floor(this.now().getTime() / MILLISECONDS_PER_HOUR) * MILLISECONDS_PER_HOUR,
    );

    await this.database
      .withSchema(SCHEMA)
      .insertInto("usage_events")
      .values(
        batch.events.map((event) => ({
          occurred_hour: hour,
          visit_id: batch.visit,
          role,
          device,
          kind: event.kind,
          screen: event.screen,
          control: event.control ?? event.search ?? null,
          task: event.task ?? null,
          duration_ms: event.durationMs ?? null,
          error_kind: event.errorKind ?? null,
        })),
      )
      .execute();

    return batch.events.length;
  }

  public async report(
    days: UsageStatisticsWindow,
    audience: UsageStatisticsAudience,
  ): Promise<UsageStatisticsResponse> {
    const now = this.now();
    const since = new Date(now.getTime() - days * MILLISECONDS_PER_DAY);
    const before = new Date(since.getTime() - days * MILLISECONDS_PER_DAY);
    const role = audience === "all" ? null : audience;
    const db = this.database;

    const [
      visitRows,
      taskRows,
      tapRows,
      errorRows,
      searchRows,
      viewRows,
      controlRows,
      previousRows,
    ] = await Promise.all([
      sql<{ visits: string; phone_visits: string }>`
          select count(distinct visit_id) as visits,
                 count(distinct visit_id) filter (where device = 'phone') as phone_visits
          from stockcontrol.usage_events
          where occurred_hour >= ${since} and (${role}::text is null or role = ${role})
        `.execute(db),
      sql<{
        task: string;
        started: string;
        done: string;
        abandoned: string;
        median_ms: string | null;
        phone_done: string;
        phone_ms: string | null;
        desktop_done: string;
        desktop_ms: string | null;
      }>`
          select task,
                 count(*) filter (where kind = 'task_start') as started,
                 count(*) filter (where kind = 'task_done') as done,
                 count(*) filter (where kind = 'task_abandon') as abandoned,
                 percentile_cont(0.5) within group (order by duration_ms)
                   filter (where kind = 'task_done') as median_ms,
                 count(*) filter (where kind = 'task_done' and device = 'phone') as phone_done,
                 percentile_cont(0.5) within group (order by duration_ms)
                   filter (where kind = 'task_done' and device = 'phone') as phone_ms,
                 count(*) filter (where kind = 'task_done' and device = 'desktop') as desktop_done,
                 percentile_cont(0.5) within group (order by duration_ms)
                   filter (where kind = 'task_done' and device = 'desktop') as desktop_ms
          from stockcontrol.usage_events
          where occurred_hour >= ${since} and task is not null
            and (${role}::text is null or role = ${role})
          group by task
        `.execute(db),
      sql<{ screen: string; control: string; total: string; phones: string }>`
          select screen, control, count(*) as total,
                 count(*) filter (where device = 'phone') as phones
          from stockcontrol.usage_events
          where occurred_hour >= ${since} and kind = 'repeat_tap'
            and (${role}::text is null or role = ${role})
          group by screen, control
        `.execute(db),
      sql<{ screen: string; error_kind: string; total: string }>`
          select screen, error_kind, count(*) as total
          from stockcontrol.usage_events
          where occurred_hour >= ${since} and kind = 'error'
            and (${role}::text is null or role = ${role})
          group by screen, error_kind
        `.execute(db),
      sql<{ control: string; found: string; empty: string }>`
          select control,
                 count(*) filter (where kind = 'search_found') as found,
                 count(*) filter (where kind = 'search_empty') as empty
          from stockcontrol.usage_events
          where occurred_hour >= ${since} and kind in ('search_found', 'search_empty')
            and (${role}::text is null or role = ${role})
          group by control
        `.execute(db),
      sql<{ screen: string; total: string }>`
          select screen, count(*) as total
          from stockcontrol.usage_events
          where occurred_hour >= ${since} and kind = 'view'
            and (${role}::text is null or role = ${role})
          group by screen
        `.execute(db),
      sql<{ control: string; total: string }>`
          select control, count(*) as total
          from stockcontrol.usage_events
          where occurred_hour >= ${since} and kind = 'tap'
            and (${role}::text is null or role = ${role})
          group by control
        `.execute(db),
      sql<{ started: string; abandoned: string }>`
          select count(*) filter (where kind = 'task_start') as started,
                 count(*) filter (where kind = 'task_abandon') as abandoned
          from stockcontrol.usage_events
          where occurred_hour >= ${before} and occurred_hour < ${since}
            and (${role}::text is null or role = ${role})
        `.execute(db),
    ]);

    const visits = toNumber(visitRows.rows[0]?.visits);
    const phoneVisits = toNumber(visitRows.rows[0]?.phone_visits);

    const taskAggregates: TaskAggregate[] = taskRows.rows
      .filter((row): row is typeof row & { task: UsageTask } => known(usageTasks, row.task))
      .map((row) => ({
        task: row.task,
        started: toNumber(row.started),
        done: toNumber(row.done),
        abandoned: toNumber(row.abandoned),
        medianMs: toNullableNumber(row.median_ms),
        phoneDone: toNumber(row.phone_done),
        phoneMedianMs: toNullableNumber(row.phone_ms),
        desktopDone: toNumber(row.desktop_done),
        desktopMedianMs: toNullableNumber(row.desktop_ms),
      }));

    const repeatTaps: RepeatTapAggregate[] = [];
    for (const row of tapRows.rows) {
      if (known(usageScreens, row.screen) && known(usageControls, row.control)) {
        repeatTaps.push({
          screen: row.screen,
          control: row.control,
          count: toNumber(row.total),
          phoneCount: toNumber(row.phones),
        });
      }
    }

    const errors: ErrorAggregate[] = [];
    for (const row of errorRows.rows) {
      if (known(usageScreens, row.screen) && known(usageErrorKinds, row.error_kind)) {
        errors.push({
          screen: row.screen,
          errorKind: row.error_kind,
          count: toNumber(row.total),
        });
      }
    }

    const searches: SearchAggregate[] = [];
    for (const row of searchRows.rows) {
      if (known(usageSearches, row.control)) {
        searches.push({
          control: row.control,
          found: toNumber(row.found),
          empty: toNumber(row.empty),
        });
      }
    }

    const screenViews = new Map<UsageScreen, number>();
    for (const row of viewRows.rows) {
      if (known(usageScreens, row.screen)) screenViews.set(row.screen, toNumber(row.total));
    }

    const controlTaps = new Map<UsageControl, number>();
    for (const row of controlRows.rows) {
      if (known(usageControls, row.control)) controlTaps.set(row.control, toNumber(row.total));
    }

    const started = taskAggregates.reduce((sum, task) => sum + task.started, 0);
    const finished = taskAggregates.reduce((sum, task) => sum + task.done, 0);
    const gaveUp = taskAggregates.reduce((sum, task) => sum + task.abandoned, 0);
    const previousStarted = toNumber(previousRows.rows[0]?.started);
    const previousGaveUp = toNumber(previousRows.rows[0]?.abandoned);

    const tasks: UsageTaskRow[] = taskAggregates
      .filter((task) => task.started >= USAGE_MINIMUM_GROUP)
      .map((task) => ({
        task: task.task,
        label: usageTasks[task.task].label,
        started: task.started,
        finished: task.done,
        gaveUp: task.abandoned,
        medianSeconds:
          task.done >= USAGE_MINIMUM_GROUP && task.medianMs !== null
            ? Math.round(task.medianMs / 1000)
            : null,
        phoneSeconds:
          task.phoneDone >= USAGE_MINIMUM_GROUP && task.phoneMedianMs !== null
            ? Math.round(task.phoneMedianMs / 1000)
            : null,
        desktopSeconds:
          task.desktopDone >= USAGE_MINIMUM_GROUP && task.desktopMedianMs !== null
            ? Math.round(task.desktopMedianMs / 1000)
            : null,
        targetSeconds: usageTasks[task.task].targetSeconds,
      }));

    const slowest = tasks
      .filter((task) => task.medianSeconds !== null)
      .sort((left, right) => (right.medianSeconds ?? 0) - (left.medianSeconds ?? 0))[0];

    return {
      days,
      audience,
      available: this.enabled() && visits > 0,
      visits,
      phonePercent: visits >= USAGE_MINIMUM_GROUP ? Math.round((phoneVisits / visits) * 100) : null,
      tasksStarted: started,
      tasksFinished: finished,
      gaveUpPercent: started >= USAGE_MINIMUM_GROUP ? Math.round((gaveUp / started) * 100) : null,
      previousGaveUpPercent:
        previousStarted >= USAGE_MINIMUM_GROUP
          ? Math.round((previousGaveUp / previousStarted) * 100)
          : null,
      slowestTask:
        slowest?.medianSeconds === null || slowest === undefined
          ? null
          : { label: slowest.label, seconds: slowest.medianSeconds },
      suggestions: buildSuggestions({
        days,
        visits,
        tasks: taskAggregates,
        repeatTaps,
        errors,
        searches,
        screenViews,
        controlTaps,
      }),
      tasks,
    };
  }
}
