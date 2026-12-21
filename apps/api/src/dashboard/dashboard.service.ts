import type {
  DashboardResponse,
  EngineerDashboardResponse,
  EngineerJobView,
  OfficeDashboardResponse,
  UserRole,
} from "@stockcontrol/contracts";
import { isAdminRole } from "@stockcontrol/contracts";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely } from "kysely";

import type { JobsService } from "../jobs/jobs.service";
import {
  jobSiteStock,
  listItems,
  listOpenReservations,
  listStockRequests,
  listTransactions,
} from "../persistence/read-models";

const SCHEMA = "stockcontrol" as const;
const LOW_STOCK_LIMIT = 10;
const RECENT_LIMIT = 10;
const RESERVATION_LIMIT = 20;
const REQUEST_LIMIT = 10;
const CLOSED_JOB_LIMIT = 10;

export interface DashboardViewer {
  readonly id: string;
  readonly role: UserRole;
}

/**
 * The dashboard is the one screen shaped by who is looking. An Engineer is
 * shown their own work — their jobs, their commitments, their requests — and no
 * business-wide totals. Office and Admin are shown what needs a decision.
 */
export class DashboardService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly jobs: JobsService,
  ) {}

  public forUser(viewer: DashboardViewer): Promise<DashboardResponse> {
    return viewer.role === "Engineer" ? this.forEngineer(viewer) : this.forOffice(viewer);
  }

  private async forEngineer(viewer: DashboardViewer): Promise<EngineerDashboardResponse> {
    const [myJobs, myReservations, myRequests] = await Promise.all([
      this.assignedJobs(viewer.id),
      listOpenReservations(this.database, {
        createdByUserId: viewer.id,
        limit: RESERVATION_LIMIT,
      }),
      listStockRequests(this.database, {
        requestedByUserId: viewer.id,
        limit: REQUEST_LIMIT,
        offset: 0,
      }),
    ]);

    return { role: "Engineer", myJobs, myReservations, myRequests: myRequests.rows };
  }

  private async forOffice(viewer: DashboardViewer): Promise<OfficeDashboardResponse> {
    const [
      lowStock,
      upcomingJobs,
      closedJobsWithStock,
      openReservations,
      myReservations,
      pendingRequests,
      recent,
      counts,
      setup,
    ] = await Promise.all([
      this.lowStock(viewer.id),
      this.jobs.list({ status: "Open" }),
      this.closedJobsWithStock(),
      listOpenReservations(this.database, { limit: RESERVATION_LIMIT }),
      /*
       * Queried rather than filtered out of the list above: that one is capped,
       * so filtering it would quietly hide this person's older commitments.
       */
      listOpenReservations(this.database, {
        createdByUserId: viewer.id,
        limit: RESERVATION_LIMIT,
      }),
      listStockRequests(this.database, {
        status: "Pending",
        limit: REQUEST_LIMIT,
        offset: 0,
      }),
      listTransactions(this.database, { limit: RECENT_LIMIT, offset: 0 }),
      this.counts(),
      this.setupProgress(),
    ]);

    return {
      role: isAdminRole(viewer.role) ? "Admin" : "Office",
      lowStock: lowStock.rows,
      upcomingJobs: upcomingJobs.slice(0, RECENT_LIMIT),
      closedJobsWithStock,
      openReservations,
      myReservations,
      pendingRequests: pendingRequests.rows,
      recentTransactions: recent.rows,
      counts: {
        ...counts,
        pendingRequests: pendingRequests.total,
        lowStock: lowStock.total,
        /* Counted from the full list of open jobs, before it is cut down to a few for display. */
        jobsAwaitingSignOff: upcomingJobs.filter((job) => job.finishedAt !== null).length,
      },
      setup,
    };
  }

  /** The jobs this person is on, each with whatever is sitting on its site. */
  private async assignedJobs(userId: string): Promise<readonly EngineerJobView[]> {
    const jobs = await this.jobs.list({ assignedTo: userId, status: "Open" });

    return Promise.all(
      jobs.map(async (job) => ({
        ...job,
        jobSiteStock: await jobSiteStock(this.database, job.jobSiteLocationId),
      })),
    );
  }

  /**
   * Only items that carry a threshold can be below it, so the scan is limited
   * to those rather than every item in the catalogue.
   */
  private async lowStock(viewerUserId: string): Promise<{
    readonly rows: OfficeDashboardResponse["lowStock"];
    readonly total: number;
  }> {
    const candidates = await this.database
      .withSchema(SCHEMA)
      .selectFrom("items")
      .select("id")
      .where("low_stock_threshold", "is not", null)
      .where("is_active", "=", true)
      .execute();

    if (candidates.length === 0) {
      return { rows: [], total: 0 };
    }

    const { rows } = await listItems(this.database, {
      limit: candidates.length,
      offset: 0,
      belowThresholdOnly: true,
      viewerUserId,
    });

    return { rows: rows.slice(0, LOW_STOCK_LIMIT), total: rows.length };
  }

  /**
   * Closing a job leaves whatever is at its site exactly where it is, so stock
   * can sit on a closed job for ever without anybody being told. Oldest first,
   * because those are the ones most likely to have been forgotten.
   */
  private async closedJobsWithStock(): Promise<OfficeDashboardResponse["closedJobsWithStock"]> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("jobs")
      .innerJoin("locations", "locations.job_id", "jobs.id")
      .innerJoin("stock_levels", "stock_levels.location_id", "locations.id")
      .select((builder) => [
        "jobs.id as id",
        "jobs.number as number",
        "jobs.name as name",
        "jobs.closed_at as closed_at",
        builder.fn.countAll<string>().as("item_count"),
      ])
      .where("jobs.status", "=", "Closed")
      .where("stock_levels.quantity", ">", "0")
      .groupBy(["jobs.id", "jobs.number", "jobs.name", "jobs.closed_at"])
      .orderBy("jobs.closed_at", "asc")
      .limit(CLOSED_JOB_LIMIT)
      .execute();

    return rows.map((row) => ({
      jobId: row.id,
      number: row.number,
      name: row.name,
      closedAt: row.closed_at?.toISOString() ?? null,
      itemCount: Number(row.item_count),
    }));
  }

  private async setupProgress(): Promise<OfficeDashboardResponse["setup"]> {
    const row = await sql<{
      has_store: boolean;
      has_items: boolean;
      has_stock: boolean;
      has_teammate: boolean;
    }>`select
        exists (select 1 from stockcontrol.locations where kind = 'Store' and is_active) as has_store,
        exists (select 1 from stockcontrol.items where is_active) as has_items,
        exists (select 1 from stockcontrol.stock_levels where quantity > 0) as has_stock,
        (select count(*) from stockcontrol.users where is_active) > 1 as has_teammate`
      .execute(this.database)
      .then((result) => result.rows[0]);

    return {
      hasStore: row?.has_store === true,
      hasItems: row?.has_items === true,
      hasStock: row?.has_stock === true,
      hasTeammate: row?.has_teammate === true,
    };
  }

  private async counts(): Promise<
    Omit<OfficeDashboardResponse["counts"], "pendingRequests" | "lowStock" | "jobsAwaitingSignOff">
  > {
    const row = await this.database
      .withSchema(SCHEMA)
      .selectFrom("items")
      .select((builder) => [
        builder.fn.countAll<string>().as("items"),
        sql<string>`(select count(*) from stockcontrol.jobs where status = 'Open')`.as("open_jobs"),
        sql<string>`(select count(*) from stockcontrol.reservations where status = 'Open')`.as(
          "open_reservations",
        ),
        sql<string>`(select count(*) from stockcontrol.purchase_orders where status in ('Sent', 'PartReceived'))`.as(
          "orders_on_the_way",
        ),
      ])
      .where("is_active", "=", true)
      .executeTakeFirst();

    return {
      items: Number(row?.items ?? 0),
      openJobs: Number(row?.open_jobs ?? 0),
      openReservations: Number(row?.open_reservations ?? 0),
      ordersOnTheWay: Number(row?.orders_on_the_way ?? 0),
    };
  }
}
