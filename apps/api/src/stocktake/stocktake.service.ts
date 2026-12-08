import { randomUUID } from "node:crypto";

import type {
  SetStocktakeCountResponse,
  StocktakeDetailView,
  StocktakeLineView,
  StocktakeStatus,
  StocktakeSummaryView,
  StocktakeUnderCountView,
} from "@stockcontrol/contracts";
import {
  MAX_STOCKTAKE_ITEMS,
  MAX_STOCKTAKE_NOTE,
  permissionDenied,
  validationFailed,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely, type Transaction } from "kysely";

import { notFound, requireItem, requireLocation, stockFailure } from "../inventory/stock-writer";
import { raiseAlert, officeUserIds } from "../persistence/alerts-store";
import { applyEffect, lockItemSnapshot } from "../persistence/stock-store";
import { quantityAt } from "../stock/availability";
import { costOf, formatMoney } from "../stock/money";
import { adjust } from "../stock/operations";
import {
  ZERO,
  formatQuantity,
  formatQuantityCompact,
  isZero,
  parseQuantity,
  quantityFromDatabase,
  subtract,
  type Quantity,
} from "../stock/quantity";

type Database = Kysely<StockControlDatabase> | Transaction<StockControlDatabase>;

const SCHEMA = "stockcontrol";

/** Held while the next reference is worked out, so two counts cannot both be ST-0008. */
const REFERENCE_LOCK_KEY = 1_847_206_393;

const RECENT_LIMIT = 100;

/**
 * Who is asking. The office sees and runs every count. An engineer sees only
 * the counts of a van they drive, and only as a counter: never the ledger's
 * figures, and never a way to post.
 */
export interface StocktakeViewer {
  readonly userId: string;
  readonly canManage: boolean;
  readonly isAdmin: boolean;
}

interface SummaryRow {
  readonly id: string;
  readonly reference: string;
  readonly location_id: string;
  readonly location_code: string;
  readonly location_name: string;
  readonly location_kind: "Store" | "JobSite" | "Van";
  readonly status: StocktakeStatus;
  readonly started_at: Date;
  readonly started_by_name: string;
  readonly finished_at: Date | null;
  readonly finished_by_name: string | null;
  readonly finished_by_user_id: string | null;
  readonly posted_at: Date | null;
  readonly note: string | null;
  readonly total: number;
  readonly counted: number;
}

interface LineRow {
  readonly item_id: string;
  readonly reference: string;
  readonly name: string;
  readonly unit: string;
  readonly counted_quantity: string | null;
  readonly expected_quantity: string | null;
  readonly first_counted_quantity: string | null;
  readonly adjustment_transaction_id: string | null;
  readonly live: string | null;
  readonly cost: string | null;
}

const refuse = (field: string, message: string): ApplicationFailureException =>
  new ApplicationFailureException(validationFailed({ [field]: [message] }));

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

/**
 * A stocktake is a worksheet. Counting writes only to it; the ledger is touched
 * once, by `post`, which turns each approved difference into the same Adjust
 * line a manual correction makes, so a count can never overwrite a balance.
 *
 * The count is blind for everybody while it is under way. The API never sends
 * an expected figure until the count has been finished, because a number that
 * is in the response is a number somebody can read, whatever the screen hides.
 */
export class StocktakeService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async list(viewer: StocktakeViewer): Promise<readonly StocktakeSummaryView[]> {
    const rows = await this.summaryRows(this.database, viewer, { recent: true });

    return rows.map((row) => this.summaryOf(row));
  }

  /** Everyone may know a place is being counted; nobody learns anything else from it. */
  public async underCount(): Promise<readonly StocktakeUnderCountView[]> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stocktakes")
      .select(["id", "reference", "location_id", "status"])
      .where("status", "in", ["Counting", "InReview"])
      .execute();

    return rows.map((row): StocktakeUnderCountView => ({
      stocktakeId: row.id,
      reference: row.reference,
      locationId: row.location_id,
      status: row.status === "Counting" ? "Counting" : "InReview",
    }));
  }

  public async detail(id: string, viewer: StocktakeViewer): Promise<StocktakeDetailView> {
    return this.detailOf(this.database, id, viewer);
  }

  public async start(locationId: string, viewer: StocktakeViewer): Promise<StocktakeDetailView> {
    const id = await this.database.transaction().execute(async (tx) => {
      const location = await requireLocation(tx, locationId, "That place");

      if (location.kind === "JobSite") {
        throw refuse("locationId", "Only a store or a van can be counted.");
      }
      if (!location.isActive) {
        throw refuse("locationId", "That place is no longer in use.");
      }

      const open = await tx
        .withSchema(SCHEMA)
        .selectFrom("stocktakes")
        .select("reference")
        .where("location_id", "=", locationId)
        .where("status", "in", ["Counting", "InReview"])
        .executeTakeFirst();

      if (open !== undefined) {
        throw refuse(
          "locationId",
          `${open.reference} is already counting that place. Finish or cancel it first.`,
        );
      }

      const held = await tx
        .withSchema(SCHEMA)
        .selectFrom("stock_levels")
        .select(sql<number>`count(*)::int`.as("n"))
        .where("location_id", "=", locationId)
        .where("quantity", ">", "0")
        .executeTakeFirstOrThrow();

      if (held.n > MAX_STOCKTAKE_ITEMS) {
        throw refuse(
          "locationId",
          `That place holds more than ${String(MAX_STOCKTAKE_ITEMS)} different parts, which is too many to count at once.`,
        );
      }

      await sql`select pg_advisory_xact_lock(1398034255, ${REFERENCE_LOCK_KEY})`.execute(tx);
      const reference = await this.nextReference(tx);
      const stocktakeId = randomUUID();

      await tx
        .withSchema(SCHEMA)
        .insertInto("stocktakes")
        .values({
          id: stocktakeId,
          reference,
          location_id: locationId,
          status: "Counting",
          started_by_user_id: viewer.userId,
          finished_by_user_id: null,
          finished_at: null,
          posted_by_user_id: null,
          posted_at: null,
          cancelled_by_user_id: null,
          cancelled_at: null,
          note: null,
        })
        .execute();

      /*
       * The list is every part the ledger says is here, so a part nobody
       * remembers to look for still has to be counted. Its quantity is not
       * copied: what counts is the balance when the line is counted.
       */
      await tx
        .withSchema(SCHEMA)
        .insertInto("stocktake_lines")
        .columns(["stocktake_id", "item_id"])
        .expression((eb) =>
          eb
            .selectFrom("stock_levels")
            .select([sql<string>`${stocktakeId}::uuid`.as("stocktake_id"), "item_id"])
            .where("location_id", "=", locationId)
            .where("quantity", ">", "0"),
        )
        .execute();

      return stocktakeId;
    });

    return this.detailOf(this.database, id, viewer);
  }

  /** Records one count. Anything not yet on the list (a part found on the shelf) is added to it. */
  public async setCount(
    id: string,
    itemId: string,
    rawQuantity: string,
    viewer: StocktakeViewer,
  ): Promise<SetStocktakeCountResponse> {
    const quantity = parseQuantity(rawQuantity);

    if (quantity === null || quantity < ZERO) {
      throw refuse("quantity", "Enter how many there are, as a number of zero or more.");
    }

    return this.database.transaction().execute(async (tx) => {
      const stocktake = await this.lockOpen(tx, id, viewer, "Counting");
      await requireItem(tx, itemId);

      /*
       * Share-locking the balance makes a booking that is half way through
       * finish first, and holds the next one until this line is written, so the
       * figure recorded as expected is the one the count was really made against.
       */
      const level = await tx
        .withSchema(SCHEMA)
        .selectFrom("stock_levels")
        .select("quantity")
        .where("item_id", "=", itemId)
        .where("location_id", "=", stocktake.location_id)
        .forShare()
        .executeTakeFirst();
      const expected = level === undefined ? ZERO : quantityFromDatabase(level.quantity);

      const updated = await tx
        .withSchema(SCHEMA)
        .updateTable("stocktake_lines")
        .set({
          counted_quantity: formatQuantity(quantity),
          expected_quantity: formatQuantity(expected),
          counted_by_user_id: viewer.userId,
          counted_at: sql<Date>`now()`,
        })
        .where("stocktake_id", "=", id)
        .where("item_id", "=", itemId)
        .executeTakeFirst();

      if (Number(updated.numUpdatedRows) === 0) {
        const total = await tx
          .withSchema(SCHEMA)
          .selectFrom("stocktake_lines")
          .select(sql<number>`count(*)::int`.as("n"))
          .where("stocktake_id", "=", id)
          .executeTakeFirstOrThrow();

        if (total.n >= MAX_STOCKTAKE_ITEMS) {
          throw refuse("itemId", "This count already has as many parts as it can hold.");
        }

        await tx
          .withSchema(SCHEMA)
          .insertInto("stocktake_lines")
          .values({
            stocktake_id: id,
            item_id: itemId,
            counted_quantity: formatQuantity(quantity),
            expected_quantity: formatQuantity(expected),
            counted_by_user_id: viewer.userId,
            counted_at: sql<Date>`now()`,
            first_counted_quantity: null,
            adjustment_transaction_id: null,
          })
          .execute();
      }

      const row = await this.lineRows(tx, id, stocktake.location_id, itemId);
      const [line] = row;

      if (line === undefined) {
        throw notFound("That part");
      }

      const totals = await tx
        .withSchema(SCHEMA)
        .selectFrom("stocktake_lines")
        .select([
          sql<number>`count(*)::int`.as("total"),
          sql<number>`count(counted_quantity)::int`.as("counted"),
        ])
        .where("stocktake_id", "=", id)
        .executeTakeFirstOrThrow();

      return {
        line: this.lineOf(line, "Counting", false),
        countedLines: totals.counted,
        totalLines: totals.total,
      };
    });
  }

  /** The counter says they are done. From here the office sees the ledger's figures. */
  public async finish(id: string, viewer: StocktakeViewer): Promise<StocktakeDetailView> {
    await this.database.transaction().execute(async (tx) => {
      const stocktake = await this.lockOpen(tx, id, viewer, "Counting");

      const counted = await tx
        .withSchema(SCHEMA)
        .selectFrom("stocktake_lines")
        .select(sql<number>`count(counted_quantity)::int`.as("n"))
        .where("stocktake_id", "=", id)
        .executeTakeFirstOrThrow();

      if (counted.n === 0) {
        throw refuse("stocktake", "Count at least one part before finishing.");
      }

      const now = this.now();
      await tx
        .withSchema(SCHEMA)
        .updateTable("stocktakes")
        .set({
          status: "InReview",
          finished_by_user_id: viewer.userId,
          finished_at: now,
          updated_at: now,
        })
        .where("id", "=", id)
        .execute();

      const name = await tx
        .withSchema(SCHEMA)
        .selectFrom("users")
        .select("display_name")
        .where("id", "=", viewer.userId)
        .executeTakeFirst();

      await raiseAlert(
        tx,
        (await officeUserIds(tx)).filter((userId) => userId !== viewer.userId),
        {
          kind: "StocktakeReady",
          title: `${stocktake.reference} is ready to review`,
          body: `${name?.display_name ?? "Somebody"} has finished counting ${stocktake.location_name}.`,
          link: `/stocktakes/${id}`,
        },
        now,
      );
    });

    return this.detailOf(this.database, id, viewer);
  }

  /**
   * Sends lines back to be counted again. The earlier figure is kept on the
   * line, so asking for a recount can never be used to lose a bad count.
   */
  public async requestRecount(
    id: string,
    itemIds: readonly string[],
    viewer: StocktakeViewer,
  ): Promise<StocktakeDetailView> {
    this.requireManager(viewer);

    await this.database.transaction().execute(async (tx) => {
      await this.lockOpen(tx, id, viewer, "InReview");

      if (itemIds.length === 0) {
        throw refuse("itemIds", "Choose the parts to count again.");
      }

      const changed = await tx
        .withSchema(SCHEMA)
        .updateTable("stocktake_lines")
        .set({
          first_counted_quantity: sql<string>`coalesce(first_counted_quantity, counted_quantity)`,
          counted_quantity: null,
          expected_quantity: null,
          counted_by_user_id: null,
          counted_at: null,
        })
        .where("stocktake_id", "=", id)
        .where("item_id", "in", itemIds)
        .where("counted_quantity", "is not", null)
        .where("adjustment_transaction_id", "is", null)
        .executeTakeFirst();

      if (Number(changed.numUpdatedRows) === 0) {
        throw refuse("itemIds", "None of those parts have been counted.");
      }

      await tx
        .withSchema(SCHEMA)
        .updateTable("stocktakes")
        .set({
          status: "Counting",
          finished_by_user_id: null,
          finished_at: null,
          updated_at: this.now(),
        })
        .where("id", "=", id)
        .execute();
    });

    return this.detailOf(this.database, id, viewer);
  }

  /**
   * Posts the ticked differences as Adjust lines and closes the count. A line
   * whose balance has moved since it was counted is refused, not posted: its
   * difference was measured against a figure that is no longer true.
   */
  public async post(
    id: string,
    itemIds: readonly string[],
    rawNote: string | null,
    viewer: StocktakeViewer,
  ): Promise<StocktakeDetailView> {
    this.requireManager(viewer);
    const note = rawNote === null || rawNote.trim().length === 0 ? null : rawNote.trim();

    if (note !== null && note.length > MAX_STOCKTAKE_NOTE) {
      throw refuse("note", `Keep the note under ${String(MAX_STOCKTAKE_NOTE)} characters.`);
    }

    await this.database.transaction().execute(async (tx) => {
      const stocktake = await this.lockOpen(tx, id, viewer, "InReview");

      if (!viewer.isAdmin && (await this.countedByViewer(tx, id, viewer.userId))) {
        throw new ApplicationFailureException(
          permissionDenied({
            detail: "You counted this yourself, so somebody else has to post it.",
          }),
        );
      }

      const wanted = new Set(itemIds);
      const lines = (await this.lineRows(tx, id, stocktake.location_id)).filter((line) =>
        wanted.has(line.item_id),
      );
      const moved: string[] = [];
      const ready: LineRow[] = [];

      for (const line of lines) {
        if (line.counted_quantity === null || line.adjustment_transaction_id !== null) continue;
        if (line.expected_quantity === line.counted_quantity) continue;
        ready.push(line);
      }

      /*
       * Lowest item id first, the same order everything else takes item locks
       * in, so two posts or a post and a booking cannot wait on each other.
       */
      ready.sort((left, right) => left.item_id.localeCompare(right.item_id));
      const now = this.now();

      for (const line of ready) {
        const item = await requireItem(tx, line.item_id);
        const location = await requireLocation(tx, stocktake.location_id);
        const snapshot = await lockItemSnapshot(tx, item.id);
        const live = quantityAt(snapshot, location.id);
        const expected = quantityFromDatabase(line.expected_quantity ?? "0");

        if (live !== expected) {
          moved.push(line.name);
          continue;
        }

        const counted = quantityFromDatabase(line.counted_quantity ?? "0");
        const decision = adjust({
          item,
          location,
          countedQuantity: counted,
          snapshot,
          reason: this.reasonFor(stocktake.reference, counted, expected, note),
          actorUserId: viewer.userId,
        });

        if (!decision.ok) {
          throw stockFailure(decision.error);
        }

        const applied = await applyEffect(tx, decision.effect, now);

        await tx
          .withSchema(SCHEMA)
          .updateTable("stocktake_lines")
          .set({ adjustment_transaction_id: applied.transactionId })
          .where("stocktake_id", "=", id)
          .where("item_id", "=", line.item_id)
          .execute();
      }

      if (moved.length > 0) {
        throw refuse(
          "itemIds",
          `Stock moved after these were counted, so count them again first: ${moved.slice(0, 5).join(", ")}${moved.length > 5 ? " and more" : ""}.`,
        );
      }

      await tx
        .withSchema(SCHEMA)
        .updateTable("stocktakes")
        .set({
          status: "Posted",
          posted_by_user_id: viewer.userId,
          posted_at: now,
          note,
          updated_at: now,
        })
        .where("id", "=", id)
        .execute();
    });

    return this.detailOf(this.database, id, viewer);
  }

  public async cancel(id: string, viewer: StocktakeViewer): Promise<StocktakeDetailView> {
    this.requireManager(viewer);

    await this.database.transaction().execute(async (tx) => {
      await this.lockOpen(tx, id, viewer, undefined);
      const now = this.now();

      await tx
        .withSchema(SCHEMA)
        .updateTable("stocktakes")
        .set({
          status: "Cancelled",
          cancelled_by_user_id: viewer.userId,
          cancelled_at: now,
          updated_at: now,
        })
        .where("id", "=", id)
        .execute();
    });

    return this.detailOf(this.database, id, viewer);
  }

  private requireManager(viewer: StocktakeViewer): void {
    if (!viewer.canManage) {
      throw new ApplicationFailureException(
        permissionDenied({ detail: "Only the office can do that to a stock count." }),
      );
    }
  }

  /**
   * Row-locks the count, so two people finishing or posting it cannot both
   * proceed, and refuses if the viewer may not touch it or it is in the wrong
   * state. A count the viewer cannot reach is reported as missing, not forbidden.
   */
  private async lockOpen(
    tx: Transaction<StockControlDatabase>,
    id: string,
    viewer: StocktakeViewer,
    expected: "Counting" | "InReview" | undefined,
  ): Promise<{
    readonly reference: string;
    readonly location_id: string;
    readonly location_name: string;
    readonly status: StocktakeStatus;
  }> {
    const row = await tx
      .withSchema(SCHEMA)
      .selectFrom("stocktakes")
      .select(["reference", "location_id", "status"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();

    if (row === undefined || !(await this.mayReach(tx, row.location_id, viewer))) {
      throw notFound("That count");
    }

    const open = row.status === "Counting" || row.status === "InReview";

    if (!open || (expected !== undefined && row.status !== expected)) {
      throw refuse(
        "stocktake",
        row.status === "Posted"
          ? `${row.reference} has already been posted.`
          : row.status === "Cancelled"
            ? `${row.reference} was cancelled.`
            : expected === "Counting"
              ? `${row.reference} has been finished. Ask the office to send parts back for another count.`
              : `${row.reference} is still being counted.`,
      );
    }

    const location = await tx
      .withSchema(SCHEMA)
      .selectFrom("locations")
      .select("name")
      .where("id", "=", row.location_id)
      .executeTakeFirstOrThrow();

    return { ...row, location_name: location.name };
  }

  private async mayReach(
    database: Database,
    locationId: string,
    viewer: StocktakeViewer,
  ): Promise<boolean> {
    if (viewer.canManage) return true;

    const driven = await database
      .withSchema(SCHEMA)
      .selectFrom("van_assignments")
      .select("user_id")
      .where("van_location_id", "=", locationId)
      .where("user_id", "=", viewer.userId)
      .executeTakeFirst();

    return driven !== undefined;
  }

  private async summaryRows(
    database: Database,
    viewer: StocktakeViewer,
    which: { readonly id: string } | { readonly recent: true },
  ): Promise<readonly SummaryRow[]> {
    const query = database
      .withSchema(SCHEMA)
      .selectFrom("stocktakes as s")
      .innerJoin("locations as l", "l.id", "s.location_id")
      .innerJoin("users as su", "su.id", "s.started_by_user_id")
      .leftJoin("users as fu", "fu.id", "s.finished_by_user_id")
      .select([
        "s.id as id",
        "s.reference as reference",
        "s.location_id as location_id",
        "l.code as location_code",
        "l.name as location_name",
        "l.kind as location_kind",
        "s.status as status",
        "s.started_at as started_at",
        "su.display_name as started_by_name",
        "s.finished_at as finished_at",
        "fu.display_name as finished_by_name",
        "s.finished_by_user_id as finished_by_user_id",
        "s.posted_at as posted_at",
        "s.note as note",
        sql<number>`(select count(*) from stockcontrol.stocktake_lines x where x.stocktake_id = s.id)::int`.as(
          "total",
        ),
        sql<number>`(select count(*) from stockcontrol.stocktake_lines x where x.stocktake_id = s.id and x.counted_quantity is not null)::int`.as(
          "counted",
        ),
      ]);

    const reachable = viewer.canManage
      ? query
      : query.where(
          sql<boolean>`exists (select 1 from stockcontrol.van_assignments va where va.van_location_id = s.location_id and va.user_id = ${viewer.userId})`,
        );

    return "id" in which
      ? reachable.where("s.id", "=", which.id).execute()
      : reachable
          .orderBy(sql`case s.status when 'Counting' then 0 when 'InReview' then 1 else 2 end`)
          .orderBy("s.started_at", "desc")
          .limit(RECENT_LIMIT)
          .execute();
  }

  private summaryOf(row: SummaryRow): StocktakeSummaryView {
    return {
      id: row.id,
      reference: row.reference,
      locationId: row.location_id,
      locationCode: row.location_code,
      locationName: row.location_name,
      locationKind: row.location_kind === "Van" ? "Van" : "Store",
      status: row.status,
      startedAt: row.started_at.toISOString(),
      startedByName: row.started_by_name,
      finishedAt: iso(row.finished_at),
      finishedByName: row.finished_by_name,
      postedAt: iso(row.posted_at),
      countedLines: row.counted,
      totalLines: row.total,
    };
  }

  private async lineRows(
    database: Database,
    id: string,
    locationId: string,
    itemId?: string,
  ): Promise<readonly LineRow[]> {
    let query = database
      .withSchema(SCHEMA)
      .selectFrom("stocktake_lines as sl")
      .innerJoin("items as i", "i.id", "sl.item_id")
      .leftJoin("stock_levels as lv", (join) =>
        join.onRef("lv.item_id", "=", "sl.item_id").on("lv.location_id", "=", locationId),
      )
      .select([
        "sl.item_id as item_id",
        "i.reference as reference",
        "i.name as name",
        "i.unit as unit",
        "sl.counted_quantity as counted_quantity",
        "sl.expected_quantity as expected_quantity",
        "sl.first_counted_quantity as first_counted_quantity",
        "sl.adjustment_transaction_id as adjustment_transaction_id",
        "lv.quantity as live",
        sql<string | null>`coalesce(i.unit_cost, i.last_paid_cost)::text`.as("cost"),
      ])
      .where("sl.stocktake_id", "=", id);

    if (itemId !== undefined) {
      query = query.where("sl.item_id", "=", itemId);
    }

    return query.orderBy("i.name").orderBy("i.reference").execute();
  }

  private lineOf(row: LineRow, status: StocktakeStatus, showFigures: boolean): StocktakeLineView {
    const counted =
      row.counted_quantity === null ? null : quantityFromDatabase(row.counted_quantity);
    const expected =
      row.expected_quantity === null ? null : quantityFromDatabase(row.expected_quantity);
    const live = quantityFromDatabase(row.live ?? "0");
    const reviewing = showFigures && (status === "InReview" || status === "Posted");
    const difference = counted !== null && expected !== null ? subtract(counted, expected) : null;
    const value =
      reviewing && difference !== null && row.cost !== null && !isZero(difference)
        ? formatMoney(costOf(difference, row.cost))
        : null;

    return {
      itemId: row.item_id,
      itemReference: row.reference,
      itemName: row.name,
      unit: row.unit,
      counted: counted === null ? null : formatQuantityCompact(counted),
      expected: !reviewing ? null : formatQuantityCompact(expected ?? live),
      difference: !reviewing || difference === null ? null : formatQuantityCompact(difference),
      value,
      movedSinceCounted:
        reviewing && status === "InReview" && expected !== null && live !== expected,
      firstCounted:
        !reviewing || row.first_counted_quantity === null
          ? null
          : formatQuantityCompact(quantityFromDatabase(row.first_counted_quantity)),
      adjusted: row.adjustment_transaction_id !== null,
    };
  }

  private async detailOf(
    database: Database,
    id: string,
    viewer: StocktakeViewer,
  ): Promise<StocktakeDetailView> {
    const [summary] = await this.summaryRows(database, viewer, { id });

    if (summary === undefined) {
      throw notFound("That count");
    }

    const lineRows = await this.lineRows(database, id, summary.location_id);
    const lines = lineRows.map((row) => this.lineOf(row, summary.status, viewer.canManage));
    const reviewing =
      viewer.canManage && (summary.status === "InReview" || summary.status === "Posted");

    let net = 0n;
    let unpriced = 0;
    let priced = 0;
    if (reviewing) {
      for (const row of lineRows) {
        if (row.counted_quantity === null || row.expected_quantity === null) continue;
        const difference = subtract(
          quantityFromDatabase(row.counted_quantity),
          quantityFromDatabase(row.expected_quantity),
        );
        if (isZero(difference)) continue;
        if (row.cost === null) {
          unpriced += 1;
        } else {
          net += costOf(difference, row.cost);
          priced += 1;
        }
      }
    }

    const counter = !viewer.isAdmin && (await this.countedByViewer(database, id, viewer.userId));

    return {
      ...this.summaryOf(summary),
      note: summary.note,
      lines,
      canReview: viewer.canManage,
      /* A total of nothing priced would read as a real £0.00, so none is given. */
      netValue: reviewing && priced > 0 ? formatMoney(net) : null,
      unpricedCount: unpriced,
      canPost: viewer.canManage && summary.status === "InReview" && !counter,
    };
  }

  /** Whoever finished a count, or counted any line of it, may not be the one who posts it. */
  private async countedByViewer(database: Database, id: string, userId: string): Promise<boolean> {
    const row = await database
      .withSchema(SCHEMA)
      .selectFrom("stocktakes")
      .select("id")
      .where("id", "=", id)
      .where(
        sql<boolean>`(finished_by_user_id = ${userId} or exists (select 1 from stockcontrol.stocktake_lines x where x.stocktake_id = stocktakes.id and x.counted_by_user_id = ${userId}))`,
      )
      .executeTakeFirst();

    return row !== undefined;
  }

  private reasonFor(
    reference: string,
    counted: Quantity,
    expected: Quantity,
    note: string | null,
  ): string {
    const base = `Stocktake ${reference}: counted ${formatQuantityCompact(counted)}, ledger said ${formatQuantityCompact(expected)}`;

    return note === null ? base : `${base}. ${note}`;
  }

  private async nextReference(tx: Transaction<StockControlDatabase>): Promise<string> {
    const row = await tx
      .withSchema(SCHEMA)
      .selectFrom("stocktakes")
      .select(
        sql<string | null>`max(nullif(regexp_replace(reference, '\\D', '', 'g'), '')::bigint)`.as(
          "highest",
        ),
      )
      .executeTakeFirst();

    return `ST-${String(Number(row?.highest ?? 0) + 1).padStart(4, "0")}`;
  }
}
