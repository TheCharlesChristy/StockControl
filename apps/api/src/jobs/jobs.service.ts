import { randomUUID } from "node:crypto";

import type {
  JobCostingView,
  JobDetailView,
  JobEventView,
  JobFinishView,
  JobSummaryView,
} from "@stockcontrol/contracts";
import { resourceUnavailable, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely, type Transaction } from "kysely";

import {
  assigneesForJobs,
  jobSiteStock,
  listReservationsForJob,
  listTransactions,
} from "../persistence/read-models";
import { withTransaction, type DatabaseExecutor as Database } from "../persistence/transaction";

import { formatMoney, parseMoney } from "../stock/money";
import { quantityFromDatabase } from "../stock/quantity";

const SCHEMA = "stockcontrol" as const;

export interface NewJob {
  readonly number: string | null;
  readonly name: string;
  readonly customer: string;
}

export interface JobFilter {
  readonly status?: "Open" | "Closed" | undefined;
  /** Free text over the number, name and customer. */
  readonly search?: string | undefined;
  readonly assignedTo?: string | undefined;
  readonly jobId?: string | undefined;
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
  /**
   * Puts this person's own jobs first. It has to happen in the query: a picker
   * that takes only the first few rows would otherwise cut their jobs off.
   */
  readonly mineFirstFor?: string | undefined;
}

export interface JobDetailOptions {
  readonly viewerUserId: string;
  readonly scopeActivityToViewer: boolean;
  readonly restrictToAssignedJobs?: boolean;
}

export class JobsService {
  public constructor(private readonly database: Kysely<StockControlDatabase>) {}

  public async list(filter: JobFilter = {}): Promise<readonly JobSummaryView[]> {
    let selection = this.database
      .withSchema(SCHEMA)
      .selectFrom("jobs")
      .innerJoin("locations", "locations.job_id", "jobs.id")
      .leftJoin("reservations", (join) =>
        join.onRef("reservations.job_id", "=", "jobs.id").on("reservations.status", "=", "Open"),
      );

    if (filter.status !== undefined) {
      selection = selection.where("jobs.status", "=", filter.status);
    }

    if (filter.jobId !== undefined) {
      selection = selection.where("jobs.id", "=", filter.jobId);
    }

    const search = filter.search?.trim();

    if (search !== undefined && search.length > 0) {
      /* A typed % or _ is a character to find, not a wildcard. */
      const pattern = `%${search.toLowerCase().replace(/[\\%_]/gu, "\\$&")}%`;
      selection = selection.where((builder) =>
        builder.or([
          builder(sql<string>`lower(jobs.number)`, "like", pattern),
          builder(sql<string>`lower(jobs.name)`, "like", pattern),
          builder(sql<string>`lower(jobs.customer)`, "like", pattern),
        ]),
      );
    }

    /*
     * Assignment is a separate table, so the filter is an exists check rather
     * than another join: joining would multiply the reservation count rows.
     */
    if (filter.assignedTo !== undefined) {
      const assignedTo = filter.assignedTo;

      selection = selection.where((builder) =>
        builder.exists(
          builder
            .selectFrom("job_assignments")
            .select("job_assignments.job_id")
            .whereRef("job_assignments.job_id", "=", "jobs.id")
            .where("job_assignments.user_id", "=", assignedTo),
        ),
      );
    }

    let rowsQuery = selection
      .select((builder) => [
        "jobs.id as id",
        "jobs.number as number",
        "jobs.name as name",
        "jobs.customer as customer",
        "jobs.status as status",
        "jobs.created_at as created_at",
        "jobs.closed_at as closed_at",
        "locations.id as job_site_location_id",
        /*
         * A subquery rather than a join: a job can have several finishes over
         * its life, and joining them would repeat the job once for each.
         */
        sql<Date | null>`(
          select max(f.finished_at)
          from ${sql.table(`${SCHEMA}.job_finishes`)} as f
          where f.job_id = jobs.id and not exists (
            select 1 from ${sql.table(`${SCHEMA}.job_events`)} as e
            where e.finish_id = f.id and e.kind in ('SentBack', 'Reopened')
          )
        )`.as("finished_at"),
        builder.fn.count<string>("reservations.id").as("open_reservations"),
      ])
      .groupBy([
        "jobs.id",
        "jobs.number",
        "jobs.name",
        "jobs.customer",
        "jobs.status",
        "jobs.created_at",
        "jobs.closed_at",
        "locations.id",
      ])
      .$if(filter.mineFirstFor !== undefined, (builder) =>
        builder.orderBy(
          sql`exists (
            select 1 from ${sql.table(`${SCHEMA}.job_assignments`)} as mine
            where mine.job_id = jobs.id and mine.user_id = ${filter.mineFirstFor}
          )`,
          "desc",
        ),
      )
      .orderBy("jobs.number");
    if (filter.limit !== undefined) rowsQuery = rowsQuery.limit(filter.limit);
    if (filter.offset !== undefined) rowsQuery = rowsQuery.offset(filter.offset);
    const rows = await rowsQuery.execute();

    const assignees = await assigneesForJobs(
      this.database,
      rows.map((row) => row.id),
    );

    return rows.map((row) => ({
      id: row.id,
      number: row.number,
      name: row.name,
      customer: row.customer,
      status: row.status,
      jobSiteLocationId: row.job_site_location_id,
      openReservationCount: Number(row.open_reservations),
      assignees: assignees.get(row.id) ?? [],
      createdAt: row.created_at.toISOString(),
      closedAt: row.closed_at?.toISOString() ?? null,
      finishedAt: row.finished_at === null ? null : new Date(row.finished_at).toISOString(),
    }));
  }

  public async detail(jobId: string, viewer: JobDetailOptions): Promise<JobDetailView> {
    const [summary] = await this.list({
      jobId,
      ...(viewer.restrictToAssignedJobs === true ? { assignedTo: viewer.viewerUserId } : {}),
    });

    if (summary === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That job was not found." }),
      );
    }

    const [reservations, siteStock, transactions, finish, events, costing] = await Promise.all([
      listReservationsForJob(this.database, jobId),
      jobSiteStock(this.database, summary.jobSiteLocationId),
      listTransactions(this.database, {
        jobId,
        limit: 20,
        offset: 0,
        ...(viewer.scopeActivityToViewer ? { actorUserId: viewer.viewerUserId } : {}),
      }),
      this.finishOf(jobId, summary.status),
      this.eventsOf(jobId),
      viewer.scopeActivityToViewer ? null : this.costingOf(jobId, summary.jobSiteLocationId),
    ]);

    return {
      ...summary,
      finish,
      events,
      costing,
      reservations,
      jobSiteStock: siteStock,
      recentTransactions: transactions.rows,
    };
  }

  /**
   * Materials used is every Issue that names the job, at the cost each had when
   * it was written. What is still on site is valued at today's cost, because it
   * has not been used yet and has no movement to take a cost from.
   */
  private async costingOf(jobId: string, siteLocationId: string): Promise<JobCostingView> {
    const used = await this.database
      .withSchema(SCHEMA)
      .selectFrom("transactions")
      .innerJoin("items", "items.id", "transactions.item_id")
      .select([
        "items.id as item_id",
        "items.reference as reference",
        "items.name as name",
        "items.unit as unit",
        sql<string>`sum(transactions.quantity)`.as("quantity"),
        /* Rounded by PostgreSQL's exact numeric arithmetic, never by a float here. */
        sql<string>`round(coalesce(sum(transactions.quantity * transactions.unit_cost), 0), 4)::text`.as(
          "cost",
        ),
        sql<string>`round(sum(transactions.quantity * transactions.unit_cost) / nullif(sum(transactions.quantity) filter (where transactions.unit_cost is not null), 0), 4)::text`.as(
          "average_cost",
        ),
        sql<string>`coalesce(sum(transactions.quantity) filter (where transactions.unit_cost is not null), 0)`.as(
          "costed_quantity",
        ),
      ])
      .where("transactions.job_id", "=", jobId)
      .where("transactions.kind", "=", "Issue")
      .groupBy(["items.id", "items.reference", "items.name", "items.unit"])
      .orderBy("items.reference")
      .execute();

    const site = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_levels")
      .innerJoin("items", "items.id", "stock_levels.item_id")
      .select([
        sql<string>`round(coalesce(sum(stock_levels.quantity * coalesce(items.unit_cost, items.last_paid_cost)), 0), 4)::text`.as(
          "worth",
        ),
        sql<string>`count(*) filter (where coalesce(items.unit_cost, items.last_paid_cost) is null)`.as(
          "unpriced",
        ),
      ])
      .where("stock_levels.location_id", "=", siteLocationId)
      .where("stock_levels.quantity", ">", "0")
      .executeTakeFirstOrThrow();

    const lines = used.map((row) => {
      const costed = quantityFromDatabase(row.costed_quantity);
      const hasCost = costed > 0;
      const cost = hasCost ? row.cost : null;

      return {
        itemId: row.item_id,
        itemReference: row.reference,
        itemName: row.name,
        unit: row.unit,
        quantity: row.quantity,
        unitCost: row.average_cost,
        cost,
        missingCost: costed < quantityFromDatabase(row.quantity),
      };
    });

    return {
      materialsUsed: formatMoney(
        lines.reduce((total, line) => total + (parseMoney(line.cost ?? "0") ?? 0n), 0n),
      ),
      stillOnSite: site.worth,
      partsWithoutCost: lines.filter((line) => line.missingCost).length + Number(site.unpriced),
      lines,
    };
  }

  /**
   * The job's current finish: the newest one that has not been sent back or
   * reopened. Open means the office has yet to sign it off, Closed means it
   * has been.
   */
  private async finishOf(
    jobId: string,
    jobStatus: "Open" | "Closed",
  ): Promise<JobFinishView | null> {
    const finish = await this.database
      .withSchema(SCHEMA)
      .selectFrom("job_finishes")
      .innerJoin("users", "users.id", "job_finishes.finished_by_user_id")
      .select([
        "job_finishes.id as id",
        "job_finishes.finished_at as finished_at",
        "users.id as user_id",
        "users.display_name as display_name",
      ])
      .where("job_finishes.job_id", "=", jobId)
      .where((builder) =>
        builder.not(
          builder.exists(
            builder
              .selectFrom("job_events")
              .select("job_events.id")
              .whereRef("job_events.finish_id", "=", "job_finishes.id")
              .where("job_events.kind", "in", ["SentBack", "Reopened"]),
          ),
        ),
      )
      .orderBy("job_finishes.finished_at", "desc")
      .limit(1)
      .executeTakeFirst();

    if (finish === undefined) return null;

    const signedOff = await this.database
      .withSchema(SCHEMA)
      .selectFrom("job_events")
      .innerJoin("users", "users.id", "job_events.by_user_id")
      .select(["job_events.created_at as at", "users.display_name as display_name"])
      .where("job_events.finish_id", "=", finish.id)
      .where("job_events.kind", "=", "SignedOff")
      .orderBy("job_events.created_at", "desc")
      .limit(1)
      .executeTakeFirst();

    const lines = await this.database
      .withSchema(SCHEMA)
      .selectFrom("job_finish_lines")
      .innerJoin("items", "items.id", "job_finish_lines.item_id")
      .select([
        "items.id as item_id",
        "items.reference as reference",
        "items.name as name",
        "items.unit as unit",
        "job_finish_lines.quantity_used as used",
        "job_finish_lines.quantity_put_back as put_back",
        "job_finish_lines.quantity_left as left",
      ])
      .where("job_finish_lines.finish_id", "=", finish.id)
      .orderBy("items.reference")
      .execute();

    return {
      status: jobStatus === "Open" ? "Waiting" : "SignedOff",
      finishedAt: finish.finished_at.toISOString(),
      finishedById: finish.user_id,
      finishedByName: finish.display_name,
      signedOff:
        signedOff === undefined
          ? null
          : { at: signedOff.at.toISOString(), actorName: signedOff.display_name },
      lines: lines.map((line) => ({
        itemId: line.item_id,
        itemReference: line.reference,
        itemName: line.name,
        unit: line.unit,
        quantityUsed: line.used,
        quantityPutBack: line.put_back,
        quantityLeft: line.left,
      })),
    };
  }

  private async eventsOf(jobId: string): Promise<readonly JobEventView[]> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("job_events")
      .innerJoin("users", "users.id", "job_events.by_user_id")
      .select([
        "job_events.kind as kind",
        "job_events.created_at as at",
        "job_events.note as note",
        "users.display_name as display_name",
      ])
      .where("job_events.job_id", "=", jobId)
      .orderBy("job_events.created_at", "desc")
      .orderBy("job_events.id")
      .execute();

    return rows.map((row) => ({
      kind: row.kind,
      at: row.at.toISOString(),
      actorName: row.display_name,
      note: row.note,
    }));
  }

  /** Creating a job also creates the one job-site location it owns. */
  public async create(input: NewJob, viewer: JobDetailOptions): Promise<JobDetailView> {
    const { id } = await withTransaction(this.database, undefined, (tx) =>
      this.createInTransaction(tx, input),
    );

    return this.detail(id, viewer);
  }

  /**
   * The compact shape a caller needs to reference the new job, rather than the
   * full detail view: an MCP write reads nothing back inside its own
   * transaction that the receipt does not already carry.
   */
  public async createInTransaction(
    tx: Transaction<StockControlDatabase>,
    input: NewJob,
  ): Promise<{ readonly id: string; readonly number: string; readonly locationId: string }> {
    const { name, customer } = input;
    const number = input.number ?? (await this.nextJobNumber(tx));
    const jobId = randomUUID();
    const locationId = randomUUID();

    try {
      await tx
        .withSchema(SCHEMA)
        .insertInto("jobs")
        .values({ id: jobId, number, name, customer, status: "Open", closed_at: null })
        .execute();

      await tx
        .withSchema(SCHEMA)
        .insertInto("locations")
        .values({
          id: locationId,
          code: number,
          name: `${name} site`,
          kind: "JobSite",
          job_id: jobId,
          is_active: true,
          /* A job site is somewhere stock sits, not somewhere you draw. */
          map_id: null,
          geometry: null,
          z_order: 0,
          search_aliases: JSON.stringify([]),
          derived_parent_id: null,
          archived_at: null,
        })
        .execute();
    } catch (error: unknown) {
      const candidate = error as { readonly code?: string; readonly constraint?: string };

      if (candidate.code === "23505") {
        throw new ApplicationFailureException(
          validationFailed({ number: ["That job number is already in use."] }),
        );
      }

      throw error;
    }

    return { id: jobId, number, locationId };
  }

  /**
   * Assignment is idempotent: pressing the button twice is not an error, it
   * just means that person is on the job.
   */
  public async assign(jobId: string, userId: string, assignedByUserId: string): Promise<void> {
    await this.assignInTransaction(this.database, jobId, userId, assignedByUserId);
  }

  public async assignInTransaction(
    database: Database,
    jobId: string,
    userId: string,
    assignedByUserId: string,
  ): Promise<void> {
    await this.requireJobExists(database, jobId);
    await this.requireUserExists(database, userId);

    await database
      .withSchema(SCHEMA)
      .insertInto("job_assignments")
      .values({ job_id: jobId, user_id: userId, assigned_by_user_id: assignedByUserId })
      .onConflict((conflict) => conflict.columns(["job_id", "user_id"]).doNothing())
      .execute();
  }

  public async unassign(jobId: string, userId: string): Promise<void> {
    await this.unassignInTransaction(this.database, jobId, userId);
  }

  public async unassignInTransaction(
    database: Database,
    jobId: string,
    userId: string,
  ): Promise<void> {
    await database
      .withSchema(SCHEMA)
      .deleteFrom("job_assignments")
      .where("job_id", "=", jobId)
      .where("user_id", "=", userId)
      .execute();
  }

  private async requireJobExists(database: Database, jobId: string): Promise<void> {
    const job = await database
      .withSchema(SCHEMA)
      .selectFrom("jobs")
      .select("id")
      .where("id", "=", jobId)
      .executeTakeFirst();

    if (job === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That job was not found." }),
      );
    }
  }

  private async requireUserExists(database: Database, userId: string): Promise<void> {
    const user = await database
      .withSchema(SCHEMA)
      .selectFrom("users")
      .select("id")
      .where("id", "=", userId)
      .where("is_active", "=", true)
      .executeTakeFirst();

    if (user === undefined) {
      throw new ApplicationFailureException(
        validationFailed({ userId: ["Choose someone with an active account."] }),
      );
    }
  }

  private async nextJobNumber(database: Database = this.database): Promise<string> {
    const row = await database
      .withSchema(SCHEMA)
      .selectFrom("jobs")
      .select((builder) => [
        builder.fn
          .max<number>(sql<number>`nullif(regexp_replace(number, '\\D', '', 'g'), '')::bigint`)
          .as("highest"),
      ])
      .where("number", "like", "J-%")
      .executeTakeFirst();

    return `J-${String(Number(row?.highest ?? 1000) + 1)}`;
  }
}
