import { sql, type Kysely, type RawBuilder, type SelectQueryBuilder } from "kysely";

import { loadMigratorDatabaseConfiguration, type DatabaseEnvironment } from "../configuration";
import { createMigratorDatabase } from "../connection";
import { STOCKCONTROL_SCHEMA, type StockControlDatabase } from "../schema";

import {
  DEFAULT_RETENTION_WINDOWS,
  FORMER_EMPLOYEE_NAME,
  FORMER_USERNAME_PREFIX,
  REMOVED_CUSTOMER_NAME,
  RETENTION_RULES,
  cutoffFor,
  loadRetentionWindows,
  recordKeepingCutoff,
  type RetentionExecutor,
  type RetentionParent,
  type RetentionRule,
  type RetentionWindows,
} from "./schedule";

const withSchema = (executor: RetentionExecutor): Kysely<StockControlDatabase> =>
  executor.withSchema(STOCKCONTROL_SCHEMA);

/**
 * The ids of the parent rows a `parent`-scoped rule follows, as a subquery the
 * delete can hand to `in` — not as SQL text. Compiling this to a string would
 * strip the bound cutoff and put a value into raw SQL, which is the one thing
 * the query builder is here to stop.
 *
 * A capture session only counts as expired once it has stopped moving. One
 * still in flight has an old `updated_at` only if something has gone wrong,
 * and taking its rows out from under the worker is worse than keeping them a
 * little longer.
 */
const expiredParentIds = (
  executor: RetentionExecutor,
  parent: RetentionParent,
  cutoff: Date,
): SelectQueryBuilder<StockControlDatabase, never, { id: string }> => {
  const database = withSchema(executor);

  if (parent === "conversations") {
    return database
      .selectFrom("assistant_conversations")
      .select("id")
      .where("updated_at", "<", cutoff);
  }

  if (parent === "toolCalls") {
    return database.selectFrom("mcp_tool_calls").select("id").where("received_at", "<", cutoff);
  }

  if (parent === "captureBatches") {
    /*
     * A batch still holding any session is excluded outright, whatever its
     * own status: that session's `batch_id` is a restrict FK, and deleting
     * the batch out from under it would throw and roll back the whole run —
     * the same reasoning `captureSessions` below applies to a session held
     * up by one of its own images.
     *
     * Beyond that, Open is not a reason to keep a batch forever. `startBatch`
     * can create a row before any session exists, and one that stays Open
     * with nothing ever created under it is not the app still working on
     * it — it is the app never having been told the batch was abandoned. A
     * batch genuinely in flight always has a session under it by the time it
     * is stale enough to reach this cutoff, so the "no session" check above
     * is what actually protects it, not its status.
     */
    return database
      .selectFrom("stock_capture_batches")
      .select("id")
      .where("updated_at", "<", cutoff)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("stock_recognition_sessions")
              .select("id")
              .whereRef("stock_recognition_sessions.batch_id", "=", "stock_capture_batches.id"),
          ),
        ),
      );
  }

  return database
    .selectFrom("stock_recognition_sessions")
    .select("id")
    .where("updated_at", "<", cutoff)
    .where("status", "in", ["Committed", "Cancelled", "Expired", "Failed"])
    .where((eb) =>
      /*
       * A session whose image rows survived the images rule above — because
       * the worker has not yet confirmed their bytes are gone — is not
       * finished either. Without this, the session (and its restrict FK from
       * `stock_recognition_images`) would be next in line to delete anyway,
       * which throws and rolls back the whole run, not just this session's
       * row: one slow cleanup would stall every other table's retention too.
       * Leaving the session a little longer costs nothing; a bucket object
       * nothing can find again does not.
       */
      eb.not(
        eb.exists(
          eb
            .selectFrom("stock_recognition_images")
            .select("id")
            .whereRef("stock_recognition_images.session_id", "=", "stock_recognition_sessions.id")
            .where("deleted_at", "is", null),
        ),
      ),
    );
};

/**
 * The column a rule filters on, as an identifier rather than a value. A
 * dynamic column name is precisely the case `sql.ref` exists for. A rule
 * scoped to two columns ages on whichever is populated — the row's explicit
 * end if there is one, otherwise its natural one.
 */
const scopeColumn = (rule: RetentionRule): RawBuilder<unknown> => {
  const { column } = rule.scope;

  if (typeof column === "string") {
    return sql.ref(column);
  }

  const [primary, fallback] = column;
  return sql`coalesce(${sql.ref(primary)}, ${sql.ref(fallback)})`;
};

/**
 * True once no row in `dependent.table` still points at `table`'s id through
 * `dependent.column`. The one check `blockedByDependents` needs: a rule aged
 * on its own clock cannot otherwise prove every restrict-FK child is already
 * gone the way a `parent`-scoped rule's ordering does.
 */
const notReferencedBy = (
  database: Kysely<StockControlDatabase>,
  table: keyof StockControlDatabase,
  dependent: { readonly table: keyof StockControlDatabase; readonly column: string },
): SelectQueryBuilder<StockControlDatabase, keyof StockControlDatabase, { present: number }> => {
  const outerId = sql.ref(`${table}.id`);
  const innerColumn = sql.ref(`${dependent.table}.${dependent.column}`);

  return withSchema(database)
    .selectFrom(dependent.table)
    .select(sql.lit(1).as("present"))
    .where(sql<boolean>`${innerColumn} = ${outerId}`);
};

export interface RetentionTableResult {
  readonly table: keyof StockControlDatabase;
  readonly window: keyof RetentionWindows;
  /** The moment before which a row is out of policy. */
  readonly cutoff: string;
  /** Rows removed, or — on a dry run — rows that would be. */
  readonly rows: number;
}

/** What the six-year step made anonymous. Rows are updated, never removed. */
export interface AnonymisationResult {
  readonly cutoff: string;
  /** Leavers whose name, username and settings were replaced. */
  readonly users: number;
  /** Closed jobs whose customer name was replaced. */
  readonly jobCustomers: number;
}

export interface RetentionRunResult {
  readonly dryRun: boolean;
  readonly windows: RetentionWindows;
  readonly ranAt: string;
  readonly tables: readonly RetentionTableResult[];
  readonly anonymised: AnonymisationResult;
  readonly totalRows: number;
}

export interface RunRetentionOptions {
  readonly windows?: RetentionWindows;
  /** Report what is out of policy without removing it. */
  readonly dryRun?: boolean;
  readonly now?: Date;
}

/*
 * Kysely types a query against a literal table name, and these rules carry the
 * name as data so the schedule reads as a policy rather than as twelve
 * near-identical queries. That trade costs one cast where a name becomes a
 * query. The filter itself stays parameterised: the column is an identifier
 * through `sql.ref`, and the cutoff is a bound value, never spliced text.
 */
type AnyTable = keyof StockControlDatabase;

interface FilterableQuery<Result> {
  where(left: unknown, operator: string, right: unknown): FilterableQuery<Result>;
  where(notExists: unknown): FilterableQuery<Result>;
  executeTakeFirst(): Promise<Result | undefined>;
  executeTakeFirstOrThrow(): Promise<Result>;
}

const scoped = <Result>(
  database: Kysely<StockControlDatabase>,
  query: unknown,
  rule: RetentionRule,
  cutoff: Date,
): FilterableQuery<Result> => {
  const filterable = query as FilterableQuery<Result>;

  const inScope =
    rule.scope.kind === "own"
      ? filterable.where(scopeColumn(rule), "<", cutoff)
      : filterable.where(
          scopeColumn(rule),
          "in",
          expiredParentIds(database, rule.scope.parent, cutoff),
        );

  const unblocked = (rule.blockedByDependents ?? []).reduce(
    (current, dependent) =>
      current.where(sql`not exists ${notReferencedBy(database, rule.table, dependent)}`),
    inScope,
  );

  return rule.requireColumnNotNull === undefined
    ? unblocked
    : unblocked.where(sql.ref(rule.requireColumnNotNull), "is not", null);
};

const countExpired = async (
  database: Kysely<StockControlDatabase>,
  rule: RetentionRule,
  cutoff: Date,
): Promise<number> => {
  const row = await scoped<{ readonly total: string }>(
    database,
    withSchema(database)
      .selectFrom<AnyTable>(rule.table)
      .select((builder) => builder.fn.countAll<string>().as("total")),
    rule,
    cutoff,
  ).executeTakeFirstOrThrow();

  return Number(row.total);
};

const deleteExpired = async (
  database: Kysely<StockControlDatabase>,
  rule: RetentionRule,
  cutoff: Date,
): Promise<number> => {
  const result = await scoped<{ readonly numDeletedRows: bigint }>(
    database,
    withSchema(database).deleteFrom<AnyTable>(rule.table),
    rule,
    cutoff,
  ).executeTakeFirst();

  return Number(result?.numDeletedRows ?? 0n);
};

/**
 * Users who left more than six years ago and have not appeared on any
 * six-year record since. "Since" matters: somebody who was deactivated in 2020
 * after moving stock in 2019 is still named on a ledger line that has to be
 * kept until 2025, and making them anonymous in 2026 is right, but making
 * them anonymous because their account is old, while they appear on a
 * movement from last year, would not be.
 *
 * A profile photograph that is somehow still there holds the row back, the
 * same way an undeleted capture photograph does: the object is in storage,
 * where this job cannot reach it, so the row that points at it stays until an
 * Admin has removed it.
 */
const anonymisableUserIds = (
  executor: RetentionExecutor,
  cutoff: Date,
): SelectQueryBuilder<StockControlDatabase, "users", { id: string }> => {
  const database = withSchema(executor);

  return database
    .selectFrom("users")
    .select("users.id")
    .where("users.is_active", "=", false)
    .where("users.anonymised_at", "is", null)
    .where(sql<Date>`coalesce(users.deactivated_at, users.updated_at)`, "<", cutoff)
    .where((eb) =>
      eb.not(
        eb.or([
          eb.exists(
            database
              .selectFrom("transactions")
              .select(sql.lit(1).as("present"))
              .where("transactions.actor_user_id", "=", eb.ref("users.id"))
              .where("transactions.occurred_at", ">=", cutoff),
          ),
          eb.exists(
            database
              .selectFrom("job_finishes")
              .select(sql.lit(1).as("present"))
              .where("job_finishes.finished_by_user_id", "=", eb.ref("users.id"))
              .where("job_finishes.finished_at", ">=", cutoff),
          ),
          eb.exists(
            database
              .selectFrom("job_events")
              .select(sql.lit(1).as("present"))
              .where("job_events.by_user_id", "=", eb.ref("users.id"))
              .where("job_events.created_at", ">=", cutoff),
          ),
          eb.exists(
            database
              .selectFrom("purchase_orders")
              .select(sql.lit(1).as("present"))
              .where("purchase_orders.created_by_user_id", "=", eb.ref("users.id"))
              .where("purchase_orders.created_at", ">=", cutoff),
          ),
          eb.exists(
            database
              .selectFrom("stocktakes")
              .select(sql.lit(1).as("present"))
              .where((inner) =>
                inner.or([
                  inner("stocktakes.started_by_user_id", "=", eb.ref("users.id")),
                  inner("stocktakes.finished_by_user_id", "=", eb.ref("users.id")),
                  inner("stocktakes.posted_by_user_id", "=", eb.ref("users.id")),
                  inner("stocktakes.cancelled_by_user_id", "=", eb.ref("users.id")),
                ]),
              )
              .where("stocktakes.started_at", ">=", cutoff),
          ),
          eb.exists(
            database
              .selectFrom("supplier_invoices")
              .select(sql.lit(1).as("present"))
              .where((inner) =>
                inner.or([
                  inner("supplier_invoices.uploaded_by_user_id", "=", eb.ref("users.id")),
                  inner("supplier_invoices.read_by_user_id", "=", eb.ref("users.id")),
                  inner("supplier_invoices.checked_by_user_id", "=", eb.ref("users.id")),
                ]),
              )
              .where("supplier_invoices.uploaded_at", ">=", cutoff),
          ),
          eb.exists(
            database
              .selectFrom("reservations")
              .select(sql.lit(1).as("present"))
              .where("reservations.created_by_user_id", "=", eb.ref("users.id"))
              .where("reservations.created_at", ">=", cutoff),
          ),
          eb.exists(
            database
              .selectFrom("stock_requests")
              .select(sql.lit(1).as("present"))
              .where((inner) =>
                inner.or([
                  inner("stock_requests.requested_by_user_id", "=", eb.ref("users.id")),
                  inner("stock_requests.decided_by_user_id", "=", eb.ref("users.id")),
                ]),
              )
              .where("stock_requests.created_at", ">=", cutoff),
          ),
          eb.exists(
            database
              .selectFrom("user_profile_photos")
              .select(sql.lit(1).as("present"))
              .where("user_profile_photos.user_id", "=", eb.ref("users.id")),
          ),
        ]),
      ),
    );
};

/**
 * The six-year end of the stock ledger. Nothing in it is deleted: a count is
 * only true if every movement is still there. What goes is whatever made a
 * line about a person — a leaver's name, and the name of the customer a closed
 * job was for — so that what remains is quantities, places and dates.
 *
 * A closed job is aged on its own closing date. Its stock movements may be a
 * little older than that and are kept regardless; the customer's name is the
 * only part of the job that was ever about a person.
 *
 * Runs in the same transaction as the deletes, so one failure rolls back the
 * whole night rather than leaving half a policy applied.
 */
const anonymiseExpiredRecords = async (
  transaction: Kysely<StockControlDatabase>,
  cutoff: Date,
  dryRun: boolean,
  now: Date,
): Promise<AnonymisationResult> => {
  const database = withSchema(transaction);
  const userIds = (await anonymisableUserIds(transaction, cutoff).execute()).map((row) => row.id);

  const staleJobs = database
    .selectFrom("jobs")
    .where("jobs.status", "=", "Closed")
    .where("jobs.closed_at", "<", cutoff)
    .where("jobs.customer", "<>", REMOVED_CUSTOMER_NAME);

  if (dryRun) {
    const jobs = await staleJobs
      .select((builder) => builder.fn.countAll<string>().as("total"))
      .executeTakeFirstOrThrow();

    return {
      cutoff: cutoff.toISOString(),
      users: userIds.length,
      jobCustomers: Number(jobs.total),
    };
  }

  if (userIds.length > 0) {
    /*
     * Settings that only mean something for a person are deleted; the user row
     * itself stays, because the ledger points at it. The username is made
     * unique from the id rather than numbered, so two runs cannot disagree
     * about who is "former-2", and it stays inside the 32 characters the
     * column allows. The password hash is replaced with something no password
     * can match, not left behind as a crackable remnant of who the person was.
     */
    await database.deleteFrom("alert_preferences").where("user_id", "in", userIds).execute();
    await database
      .updateTable("users")
      .set({
        username: sql<string>`${FORMER_USERNAME_PREFIX} || left(replace(id::text, '-', ''), 24)`,
        display_name: FORMER_EMPLOYEE_NAME,
        email: null,
        password_hash: "!",
        anonymised_at: now,
        updated_at: now,
      })
      .where("id", "in", userIds)
      .execute();
  }

  const jobs = await database
    .updateTable("jobs")
    .set({ customer: REMOVED_CUSTOMER_NAME })
    .where("status", "=", "Closed")
    .where("closed_at", "<", cutoff)
    .where("customer", "<>", REMOVED_CUSTOMER_NAME)
    .executeTakeFirst();

  return {
    cutoff: cutoff.toISOString(),
    users: userIds.length,
    jobCustomers: Number(jobs.numUpdatedRows),
  };
};

/**
 * Applies the retention schedule.
 *
 * Runs under the migrator role, not the API's. The audit tables are
 * append-only to the runtime role on purpose — granting it delete so that a
 * nightly sweep could work would hand an attacker who reached the API the
 * ability to erase the record of what they did. Ageing records out is a
 * maintenance step with its own credential, like a migration.
 *
 * The whole run is one transaction. A half-applied purge would leave children
 * whose parents survived, and the next run would then fail on the restrict
 * constraint rather than repair itself.
 */
export const runRetention = async (
  database: Kysely<StockControlDatabase>,
  options: RunRetentionOptions = {},
): Promise<RetentionRunResult> => {
  const windows = options.windows ?? DEFAULT_RETENTION_WINDOWS;
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;

  const { tables, anonymised } = await database.transaction().execute(async (transaction) => {
    const results: RetentionTableResult[] = [];

    for (const rule of RETENTION_RULES) {
      const cutoff = cutoffFor(rule, windows, now);
      const rows = dryRun
        ? await countExpired(transaction, rule, cutoff)
        : await deleteExpired(transaction, rule, cutoff);

      results.push({
        table: rule.table,
        window: rule.window,
        cutoff: cutoff.toISOString(),
        rows,
      });
    }

    return {
      tables: results,
      anonymised: await anonymiseExpiredRecords(transaction, recordKeepingCutoff(now), dryRun, now),
    };
  });

  return {
    dryRun,
    windows,
    ranAt: now.toISOString(),
    tables,
    anonymised,
    totalRows:
      tables.reduce((total, table) => total + table.rows, 0) +
      anonymised.users +
      anonymised.jobCustomers,
  };
};

export interface ApplyRetentionOptions {
  readonly dryRun?: boolean;
  readonly now?: Date;
}

/**
 * Applies the retention schedule against the configured database, under the
 * migrator credential. The pool is always closed, including on failure.
 */
export const applyConfiguredRetention = async (
  environment: DatabaseEnvironment = process.env,
  options: ApplyRetentionOptions = {},
): Promise<RetentionRunResult> => {
  const windows = loadRetentionWindows(environment);
  const database = createMigratorDatabase(loadMigratorDatabaseConfiguration(environment));

  try {
    return await runRetention(database, {
      windows,
      ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  } finally {
    await database.destroy();
  }
};
