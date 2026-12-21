import type { ReportColumn, ReportId, ReportQuery, ReportView } from "@stockcontrol/contracts";
import { MAX_REPORT_ROWS, describeOrderOption, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely } from "kysely";

import type { PurchasingService } from "../purchasing/purchasing.service";
import { formatMoney, parseMoney } from "../stock/money";

const SCHEMA = "stockcontrol";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 90;
const MAX_DAYS = 5 * 366;

/**
 * Two weeks of average use plus a fifth on top. A stockroom that runs to zero
 * between orders wants some slack, and a fifth is small enough that the figure
 * still reads as "about two weeks". It is a suggestion shown beside the level,
 * never applied to it.
 */
const SUGGESTED_WEEKS = 2;
const SUGGESTED_BUFFER = 1.2;

const col = (key: string, label: string, kind: ReportColumn["kind"] = "text"): ReportColumn => ({
  key,
  label,
  kind,
});

const refuse = (field: string, message: string): ApplicationFailureException =>
  new ApplicationFailureException(validationFailed({ [field]: [message] }));

const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

function parseDay(value: string | undefined, field: string, fallback: Date): Date {
  if (value === undefined || value.length === 0) return fallback;

  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw refuse(field, "Choose a date.");
  }

  return new Date(`${value}T00:00:00Z`);
}

/** Whole numbers stay whole and others lose trailing zeros: "7.5", not "7.500". */
const plain = (value: string): string =>
  value.includes(".") ? value.replace(/\.?0+$/u, "") || "0" : value;

/** The shared shape of every report, so each one only says what is different. */
function report(
  id: ReportId,
  title: string,
  description: string,
  range: { readonly from: string; readonly to: string } | null,
  columns: readonly ReportColumn[],
  rows: readonly (readonly string[])[],
  extras: {
    readonly totals?: readonly string[];
    readonly notes?: readonly string[];
    readonly truncated?: boolean;
  } = {},
): ReportView {
  return {
    id,
    title,
    description,
    from: range?.from ?? null,
    to: range?.to ?? null,
    columns,
    rows,
    totals: extras.totals ?? null,
    notes: extras.notes ?? [],
    truncated: extras.truncated ?? false,
  };
}

/**
 * Money is added in whole ten-thousandths, never as floats, so a column of costs
 * adds up to exactly what its rows show.
 */
function totalMoney(values: readonly (string | null)[]): string {
  return formatMoney(values.reduce((sum, value) => sum + (parseMoney(value ?? "0") ?? 0n), 0n));
}

export class ReportsService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly purchasing: PurchasingService,
  ) {}

  public async run(id: ReportId, query: ReportQuery, viewerUserId: string): Promise<ReportView> {
    switch (id) {
      case "stock-value":
        return this.stockValue(query.locationId);
      case "job-materials":
        return this.jobMaterials(this.range(query));
      case "usage":
        return this.usage(this.range(query));
      case "low-stock":
        return this.lowStock(viewerUserId);
      case "movements":
        return this.movements(this.range(query));
      case "closed-job-stock":
        return this.closedJobStock();
    }
  }

  /** The dates default to the last 90 days, and are inclusive at both ends. */
  private range(query: ReportQuery): {
    readonly from: string;
    readonly to: string;
    readonly start: Date;
    readonly end: Date;
    readonly days: number;
  } {
    const today = new Date(`${isoDay(new Date())}T00:00:00Z`);
    const to = parseDay(query.to, "to", today);
    const from = parseDay(query.from, "from", new Date(to.getTime() - (DEFAULT_DAYS - 1) * DAY_MS));

    if (from.getTime() > to.getTime()) {
      throw refuse("from", "The start date must not be after the end date.");
    }

    const days = Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;

    if (days > MAX_DAYS) throw refuse("from", "Choose a period of five years or less.");

    return {
      from: isoDay(from),
      to: isoDay(to),
      start: from,
      end: new Date(to.getTime() + DAY_MS),
      days,
    };
  }

  private async stockValue(locationId: string | undefined): Promise<ReportView> {
    let query = this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_levels")
      .innerJoin("items", "items.id", "stock_levels.item_id")
      .innerJoin("locations", "locations.id", "stock_levels.location_id")
      .select([
        "locations.code as location_code",
        "locations.name as location_name",
        "locations.kind as kind",
        "items.reference as reference",
        "items.name as name",
        "items.unit as unit",
        "stock_levels.quantity as quantity",
        sql<string | null>`coalesce(items.unit_cost, items.last_paid_cost)::text`.as("cost"),
        sql<
          string | null
        >`round(stock_levels.quantity * coalesce(items.unit_cost, items.last_paid_cost), 4)::text`.as(
          "worth",
        ),
      ])
      .where("stock_levels.quantity", ">", "0")
      /* Job sites hold stock that has already left the shelves; the closed-jobs report covers them. */
      .where("locations.kind", "in", ["Store", "Van"])
      .orderBy("locations.code")
      .orderBy("items.reference");

    if (locationId !== undefined) query = query.where("locations.id", "=", locationId);

    const rows = await query.execute();
    const unpriced = rows.filter((row) => row.worth === null).length;

    return report(
      "stock-value",
      "What the stock is worth",
      "What is on the shelves and in vans right now, at each part's usual cost, or its last-paid cost when no usual cost is set.",
      null,
      [
        col("location", "Location"),
        col("type", "Kind"),
        col("item", "Item"),
        col("name", "Name"),
        col("quantity", "Quantity", "quantity"),
        col("unitCost", "Unit cost (GBP)", "money"),
        col("worth", "Worth (GBP)", "money"),
      ],
      rows.map((row) => [
        `${row.location_code} ${row.location_name}`,
        row.kind === "Van" ? "Van" : "Store",
        row.reference,
        row.name,
        plain(row.quantity),
        row.cost ?? "",
        row.worth ?? "",
      ]),
      {
        totals: ["Total", "", "", "", "", "", totalMoney(rows.map((row) => row.worth))],
        notes:
          unpriced === 0
            ? []
            : [
                `${String(unpriced)} ${unpriced === 1 ? "line has" : "lines have"} no cost yet, so ${unpriced === 1 ? "it is" : "they are"} left out of the total. They are not counted as free.`,
              ],
      },
    );
  }

  private async jobMaterials(range: ReturnType<ReportsService["range"]>): Promise<ReportView> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("transactions")
      .innerJoin("jobs", "jobs.id", "transactions.job_id")
      .select([
        sql<string>`to_char(date_trunc('month', transactions.occurred_at), 'YYYY-MM')`.as("month"),
        "jobs.number as number",
        "jobs.name as name",
        "jobs.customer as customer",
        sql<string>`round(coalesce(sum(transactions.quantity * transactions.unit_cost), 0), 4)::text`.as(
          "cost",
        ),
        sql<string>`count(distinct transactions.item_id) filter (where transactions.unit_cost is null)`.as(
          "unpriced",
        ),
      ])
      .where("transactions.kind", "=", "Issue")
      .where("transactions.occurred_at", ">=", range.start)
      .where("transactions.occurred_at", "<", range.end)
      .groupBy([
        sql`date_trunc('month', transactions.occurred_at)`,
        "jobs.id",
        "jobs.number",
        "jobs.name",
        "jobs.customer",
      ])
      .orderBy(sql`date_trunc('month', transactions.occurred_at)`, "desc")
      .orderBy("jobs.number")
      .execute();

    const withoutCost = rows.reduce((sum, row) => sum + Number(row.unpriced), 0);

    return report(
      "job-materials",
      "Materials used on each job",
      "What each job used, by month, at the cost each part had when it was used. Materials only: no labour and no margin.",
      range,
      [
        col("month", "Month"),
        col("job", "Job"),
        col("name", "Name"),
        col("customer", "Customer"),
        col("cost", "Materials (GBP)", "money"),
        col("unpriced", "Parts with no cost", "quantity"),
      ],
      rows.map((row) => [row.month, row.number, row.name, row.customer, row.cost, row.unpriced]),
      {
        totals: ["Total", "", "", "", totalMoney(rows.map((row) => row.cost)), String(withoutCost)],
        notes:
          withoutCost === 0
            ? []
            : [
                "Parts used while they had no cost are flagged, not counted as free, so those jobs' totals are short.",
              ],
      },
    );
  }

  private async usage(range: ReturnType<ReportsService["range"]>): Promise<ReportView> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("transactions")
      .innerJoin("items", "items.id", "transactions.item_id")
      .select([
        "items.reference as reference",
        "items.name as name",
        "items.low_stock_threshold as level",
        sql<string>`sum(transactions.quantity)::text`.as("used"),
      ])
      .where("transactions.kind", "=", "Issue")
      .where("transactions.occurred_at", ">=", range.start)
      .where("transactions.occurred_at", "<", range.end)
      .groupBy(["items.id", "items.reference", "items.name", "items.low_stock_threshold"])
      .orderBy(sql`sum(transactions.quantity)`, "desc")
      .orderBy("items.reference")
      .execute();

    const weeks = range.days / 7;

    return report(
      "usage",
      "What gets used",
      "What was used in the period, how that works out per week, and a level you could set.",
      range,
      [
        col("item", "Item"),
        col("name", "Name"),
        col("used", "Used", "quantity"),
        col("perWeek", "Per week", "quantity"),
        col("level", "Level now", "quantity"),
        col("suggested", "Suggested level", "quantity"),
      ],
      rows.map((row) => {
        const used = Number(row.used);
        const perWeek = used / weeks;

        return [
          row.reference,
          row.name,
          plain(row.used),
          (Math.round(perWeek * 10) / 10).toString(),
          row.level === null ? "" : plain(row.level),
          String(Math.ceil(perWeek * SUGGESTED_WEEKS * SUGGESTED_BUFFER)),
        ];
      }),
      {
        notes: [
          "Suggested is two weeks of average use plus a fifth, rounded up. It is only a suggestion: change a level on the item itself.",
        ],
      },
    );
  }

  private async lowStock(viewerUserId: string): Promise<ReportView> {
    const entries = [...(await this.purchasing.lowStock(viewerUserId))].sort((left, right) =>
      left.supplierName === null
        ? right.supplierName === null
          ? left.line.itemReference.localeCompare(right.line.itemReference)
          : 1
        : right.supplierName === null
          ? -1
          : left.supplierName.localeCompare(right.supplierName) ||
            left.line.itemReference.localeCompare(right.line.itemReference),
    );
    const covered = entries.filter((entry) => entry.covered).length;

    return report(
      "low-stock",
      "Running low",
      "Every part below its minimum, with the cheapest way to buy it.",
      null,
      [
        col("supplier", "Supplier"),
        col("item", "Item"),
        col("name", "Name"),
        col("available", "Ready to use", "quantity"),
        col("level", "Minimum", "quantity"),
        col("onOrder", "On order", "quantity"),
        col("short", "Short by", "quantity"),
        col("order", "Recommended order"),
        col("cost", "Cost, before VAT (GBP)", "money"),
      ],
      entries.map(({ supplierName, line }) => [
        supplierName ?? "No supplier set",
        line.itemReference,
        line.itemName,
        plain(line.available),
        plain(line.level),
        plain(line.onOrder),
        plain(line.short),
        line.options[0] === undefined ? "" : describeOrderOption(line.options[0], line.packs),
        line.options[0]?.cost ?? "",
      ]),
      {
        notes:
          covered === 0
            ? []
            : [
                `${String(covered)} ${covered === 1 ? "part is" : "parts are"} low but already covered by an order on its way, so nothing more needs ordering.`,
              ],
      },
    );
  }

  private async movements(range: ReturnType<ReportsService["range"]>): Promise<ReportView> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("transactions")
      .innerJoin("items", "items.id", "transactions.item_id")
      .innerJoin("users", "users.id", "transactions.actor_user_id")
      .leftJoin("locations as source", "source.id", "transactions.from_location_id")
      .leftJoin("locations as target", "target.id", "transactions.to_location_id")
      .leftJoin("jobs", "jobs.id", "transactions.job_id")
      .select([
        sql<string>`to_char(transactions.occurred_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI')`.as(
          "when",
        ),
        "transactions.kind as kind",
        "items.reference as reference",
        "items.name as name",
        sql<string>`transactions.quantity::text`.as("quantity"),
        "source.code as from_code",
        "target.code as to_code",
        "jobs.number as job_number",
        "transactions.reason as reason",
        "users.display_name as by",
        sql<string | null>`transactions.unit_cost::text`.as("unit_cost"),
      ])
      .where("transactions.occurred_at", ">=", range.start)
      .where("transactions.occurred_at", "<", range.end)
      .orderBy("transactions.occurred_at", "desc")
      .orderBy("transactions.id")
      .limit(MAX_REPORT_ROWS + 1)
      .execute();

    const truncated = rows.length > MAX_REPORT_ROWS;

    return report(
      "movements",
      "Every stock change",
      "Every entry in the stock ledger for the dates chosen, in UTC, newest first.",
      range,
      [
        col("when", "When (UTC)"),
        col("kind", "Kind"),
        col("item", "Item"),
        col("name", "Name"),
        col("quantity", "Quantity", "quantity"),
        col("from", "From"),
        col("to", "To"),
        col("job", "Job"),
        col("reason", "Reason"),
        col("by", "By"),
        col("unitCost", "Unit cost (GBP)", "money"),
      ],
      rows
        .slice(0, MAX_REPORT_ROWS)
        .map((row) => [
          row.when,
          row.kind,
          row.reference,
          row.name,
          plain(row.quantity),
          row.from_code ?? "",
          row.to_code ?? "",
          row.job_number ?? "",
          row.reason ?? "",
          row.by,
          row.unit_cost ?? "",
        ]),
      {
        truncated,
        notes: truncated
          ? [
              `Only the newest ${String(MAX_REPORT_ROWS)} entries are shown. Choose a shorter period to see the rest.`,
            ]
          : [],
      },
    );
  }

  private async closedJobStock(): Promise<ReportView> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("jobs")
      .innerJoin("locations", "locations.job_id", "jobs.id")
      .innerJoin("stock_levels", "stock_levels.location_id", "locations.id")
      .innerJoin("items", "items.id", "stock_levels.item_id")
      .select([
        "jobs.number as number",
        "jobs.name as job_name",
        "jobs.customer as customer",
        sql<string>`to_char(jobs.closed_at at time zone 'UTC', 'YYYY-MM-DD')`.as("closed"),
        "items.reference as reference",
        "items.name as name",
        sql<string>`stock_levels.quantity::text`.as("quantity"),
        sql<
          string | null
        >`round(stock_levels.quantity * coalesce(items.unit_cost, items.last_paid_cost), 4)::text`.as(
          "worth",
        ),
      ])
      .where("jobs.status", "=", "Closed")
      .where("stock_levels.quantity", ">", "0")
      .orderBy("jobs.closed_at")
      .orderBy("jobs.number")
      .orderBy("items.reference")
      .execute();

    const unpriced = rows.filter((row) => row.worth === null).length;

    return report(
      "closed-job-stock",
      "Stock left on closed jobs",
      "Closing a job leaves its stock where it is. This is everything still at the site of a closed job, oldest first, so none of it is forgotten.",
      null,
      [
        col("job", "Job"),
        col("jobName", "Name"),
        col("customer", "Customer"),
        col("closed", "Closed", "date"),
        col("item", "Item"),
        col("name", "Part"),
        col("quantity", "Quantity", "quantity"),
        col("worth", "Worth (GBP)", "money"),
      ],
      rows.map((row) => [
        row.number,
        row.job_name,
        row.customer,
        row.closed,
        row.reference,
        row.name,
        plain(row.quantity),
        row.worth ?? "",
      ]),
      {
        totals: ["Total", "", "", "", "", "", "", totalMoney(rows.map((row) => row.worth))],
        notes:
          unpriced === 0
            ? []
            : [
                `${String(unpriced)} ${unpriced === 1 ? "line has" : "lines have"} no cost yet and ${unpriced === 1 ? "is" : "are"} left out of the total.`,
              ],
      },
    );
  }
}
