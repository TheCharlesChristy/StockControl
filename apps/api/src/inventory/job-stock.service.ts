import { randomUUID } from "node:crypto";

import type {
  FinishJobRequest,
  StockOperationResponse,
  UndoBookOutRequest,
} from "@stockcontrol/contracts";
import { undoWindowSeconds, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import { officeUserIds, raiseAlert } from "../persistence/alerts-store";
import {
  lockItemSnapshot,
  lockJobRow,
  lockReservation,
  type StockTransaction,
} from "../persistence/stock-store";
import { locationNotStore, undoNotAllowed } from "../stock/errors";
import {
  release,
  reverseCollect,
  reverseIssue,
  undoRefusal,
  type UndoableTransaction,
} from "../stock/operations";
import {
  add,
  atLeast,
  formatQuantity,
  isPositive,
  parseQuantity,
  quantityFromDatabase,
  subtract,
  ZERO,
  type Quantity,
} from "../stock/quantity";
import {
  commitDecision,
  notFound,
  requireItem,
  requireJob,
  requireLocation,
  requireVanAccess,
  stockFailure,
  viewerFor,
  type ActorCommand,
} from "./stock-writer";
import type { StockService } from "./stock.service";

const SCHEMA = "stockcontrol" as const;

export interface UndoBookOutCommand extends ActorCommand {
  readonly transactionIds: UndoBookOutRequest["transactionIds"];
}

export interface PutBackCommand extends ActorCommand {
  readonly jobId: string;
  readonly itemId: string;
  readonly quantity: Quantity;
  readonly destinationLocationId: string;
}

export interface FinishJobCommand extends ActorCommand {
  readonly jobId: string;
  readonly destinationLocationId: string | null;
  readonly lines: FinishJobRequest["lines"];
}

/**
 * The ways stock comes back off a job: an undo straight after booking it out,
 * a put-back of something still on site, and finishing the job, which settles
 * everything on site in one go. They live beside `StockService` rather than in
 * it because each is several of its primitives under one lock, and none of them
 * is a rule of its own: the rules are in `stock/operations.ts`.
 */
export class JobStockService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly stock: StockService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Takes back one book-out: every ledger line it made, newest first, so the
   * reservation and the job site end exactly where they started.
   */
  public async undoBookOut(command: UndoBookOutCommand): Promise<StockOperationResponse> {
    try {
      return await this.database
        .transaction()
        .execute((tx) => this.undoBookOutInTransaction(tx, command));
    } catch (error: unknown) {
      /*
       * The unique index on `reverses_transaction_id` is the backstop for two
       * people pressing Undo together. The loser gets the same plain answer as
       * someone pressing it a second later.
       */
      if ((error as { readonly code?: string }).code === "23505") {
        throw stockFailure(undoNotAllowed("That has already been undone."));
      }

      throw error;
    }
  }

  private async undoBookOutInTransaction(
    tx: StockTransaction,
    command: UndoBookOutCommand,
  ): Promise<StockOperationResponse> {
    const ids = [...new Set(command.transactionIds)];

    if (ids.length === 0) {
      throw new ApplicationFailureException(
        validationFailed({ transactionIds: ["Say which booking to undo."] }),
      );
    }

    const rows = await tx
      .withSchema(SCHEMA)
      .selectFrom("transactions")
      .select([
        "id",
        "kind",
        "item_id",
        "quantity",
        "from_location_id",
        "to_location_id",
        "job_id",
        "reservation_id",
        "actor_user_id",
        "occurred_at",
      ])
      .where("id", "in", ids)
      .orderBy("occurred_at", "desc")
      .orderBy("id", "desc")
      .execute();

    if (rows.length !== ids.length) {
      throw notFound("That booking");
    }

    const originals: UndoableTransaction[] = rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      itemId: row.item_id,
      quantity: quantityFromDatabase(row.quantity),
      fromLocationId: row.from_location_id,
      toLocationId: row.to_location_id,
      jobId: row.job_id,
      reservationId: row.reservation_id,
      actorUserId: row.actor_user_id,
      occurredAt: row.occurred_at,
    }));
    const [only] = originals;

    if (only !== undefined && originals.length === 1 && only.kind === "Issue") {
      return this.undoIssue(tx, command, only);
    }

    const jobIds = new Set(originals.map((original) => original.jobId));
    const reservationIds = [
      ...new Set(originals.map((original) => original.reservationId)),
    ] as readonly (string | null)[];

    if (
      jobIds.size !== 1 ||
      originals.some((original) => original.kind !== "Collect" && original.kind !== "Reserve") ||
      reservationIds.includes(null)
    ) {
      throw stockFailure(undoNotAllowed("Only a booking out can be undone here."));
    }

    /*
     * The job comes before any reservation, as it does in closing a job. Undoing
     * a collect can reopen a reservation, and without this an undo racing a
     * close could leave an Open reservation on a Closed job.
     */
    await lockJobRow(tx, [...jobIds][0] ?? "", "share");

    /* Reservation locks first and in id order, as everywhere else. */
    const locked = new Map<string, Awaited<ReturnType<typeof lockReservation>>>();

    for (const reservationId of [...(reservationIds as readonly string[])].sort()) {
      locked.set(reservationId, await lockReservation(tx, reservationId));
    }

    const reversed = await tx
      .withSchema(SCHEMA)
      .selectFrom("transactions")
      .select("reverses_transaction_id")
      .where("reverses_transaction_id", "in", ids)
      .execute();
    const alreadyUndone = new Set(reversed.map((row) => row.reverses_transaction_id));
    const now = this.now();
    let last: StockOperationResponse | undefined;

    for (const original of originals.filter(({ kind }) => kind === "Collect")) {
      const reservation = locked.get(original.reservationId ?? "");

      if (reservation === undefined || original.fromLocationId === null) {
        throw notFound("That reservation");
      }

      const item = await requireItem(tx, original.itemId);
      const job = await requireJob(tx, original.jobId ?? "");
      const source = await requireLocation(tx, original.fromLocationId, "The source location");
      await requireVanAccess(tx, source, command);
      const snapshot = await lockItemSnapshot(tx, item.id);

      last = await commitDecision(
        tx,
        reverseCollect({
          item,
          job,
          reservation,
          original,
          source,
          snapshot,
          undo: {
            now,
            actorUserId: command.actorUserId,
            seconds: undoWindowSeconds,
            alreadyUndone: alreadyUndone.has(original.id),
          },
        }),
        item.id,
        viewerFor(command),
        now,
      );

      /* Later lines in this loop decide against what this one just did. */
      locked.set(reservation.id, await lockReservation(tx, reservation.id));
    }

    /*
     * A reservation made only to be handed over has nothing to wait for once
     * the hand-over is undone, so it is released rather than left holding
     * stock back from everybody else. One that was already there stays.
     */
    for (const original of originals.filter(({ kind }) => kind === "Reserve")) {
      const refusal = undoRefusal(original, {
        now,
        actorUserId: command.actorUserId,
        seconds: undoWindowSeconds,
        alreadyUndone: false,
      });

      if (refusal !== null) throw stockFailure(refusal);

      const reservation = await lockReservation(tx, original.reservationId ?? "");

      if (reservation === undefined || reservation.status !== "Open") continue;

      const item = await requireItem(tx, original.itemId);
      last = await commitDecision(
        tx,
        release({ item, reservation, reason: "Booking undone", actorUserId: command.actorUserId }),
        item.id,
        viewerFor(command),
        now,
      );
    }

    if (last === undefined) {
      throw notFound("That booking");
    }

    return last;
  }

  /** Stock taken with no job against it is undone by putting it back where it was taken from. */
  private async undoIssue(
    tx: StockTransaction,
    command: UndoBookOutCommand,
    original: UndoableTransaction,
  ): Promise<StockOperationResponse> {
    const item = await requireItem(tx, original.itemId);
    const location = await requireLocation(
      tx,
      original.fromLocationId ?? "",
      "The place it came from",
    );
    await requireVanAccess(tx, location, command);
    await lockItemSnapshot(tx, item.id);
    const reversed = await tx
      .withSchema(SCHEMA)
      .selectFrom("transactions")
      .select("id")
      .where("reverses_transaction_id", "=", original.id)
      .executeTakeFirst();
    const now = this.now();

    return commitDecision(
      tx,
      reverseIssue({
        item,
        original,
        location,
        undo: {
          now,
          actorUserId: command.actorUserId,
          seconds: undoWindowSeconds,
          alreadyUndone: reversed !== undefined,
        },
      }),
      item.id,
      viewerFor(command),
      now,
    );
  }

  /** Moves stock still on a job site back to a store, or to a van the person drives. */
  public async putBack(command: PutBackCommand): Promise<StockOperationResponse> {
    return this.database.transaction().execute((tx) => this.putBackInTransaction(tx, command));
  }

  private async putBackInTransaction(
    tx: StockTransaction,
    command: PutBackCommand,
  ): Promise<StockOperationResponse> {
    const job = await requireJob(tx, command.jobId);
    const destination = await requireLocation(
      tx,
      command.destinationLocationId,
      "The place to put it back",
    );

    if (destination.kind === "JobSite") {
      throw stockFailure(locationNotStore(destination.code));
    }

    return this.stock.transferInTransaction(tx, {
      actorUserId: command.actorUserId,
      scopeActivityToActor: command.scopeActivityToActor,
      itemId: command.itemId,
      fromLocationId: job.jobSiteLocationId,
      toLocationId: destination.id,
      quantity: command.quantity,
    });
  }

  /**
   * Says a job is done. What was used is issued, what goes back is transferred,
   * and what is left stays on site; each part's answer is recorded so the office
   * can read it before closing. The job itself stays open: only the office
   * closes one, because closing releases what nobody collected.
   */
  public async finish(command: FinishJobCommand): Promise<void> {
    try {
      await this.database.transaction().execute((tx) => this.finishInTransaction(tx, command));
    } catch (error: unknown) {
      if ((error as { readonly code?: string }).code === "23505") {
        throw new ApplicationFailureException(
          validationFailed({ jobId: ["That job has already been marked as finished."] }),
        );
      }

      throw error;
    }
  }

  private async finishInTransaction(
    tx: StockTransaction,
    command: FinishJobCommand,
  ): Promise<void> {
    /* Shared, so a close that is part-way through finishes first and this then sees Closed. */
    await lockJobRow(tx, command.jobId, "share");
    const job = await requireJob(tx, command.jobId);

    if (job.status !== "Open") {
      throw new ApplicationFailureException(validationFailed({ jobId: ["That job is closed."] }));
    }

    const onSite = await tx
      .withSchema(SCHEMA)
      .selectFrom("stock_levels")
      .select(["item_id", "quantity"])
      .where("location_id", "=", job.jobSiteLocationId)
      .where("quantity", ">", "0")
      .orderBy("item_id")
      .forUpdate()
      .execute();
    const onSiteByItem = new Map(
      onSite.map((row) => [row.item_id, quantityFromDatabase(row.quantity)]),
    );
    const answers = new Map<string, { used: Quantity; putBack: Quantity }>();

    for (const line of command.lines) {
      const used = parseQuantity(line.used);
      const putBack = parseQuantity(line.putBack);

      if (!onSiteByItem.has(line.itemId) || answers.has(line.itemId)) {
        throw new ApplicationFailureException(
          validationFailed({ lines: ["Each part on site needs exactly one line."] }),
        );
      }

      if (used === null || putBack === null || used < ZERO || putBack < ZERO) {
        throw new ApplicationFailureException(
          validationFailed({ lines: ["Enter quantities of zero or more, up to three decimals."] }),
        );
      }

      answers.set(line.itemId, { used, putBack });
    }

    let putBackNeeded = false;

    for (const [itemId, onSiteQuantity] of onSiteByItem) {
      const answer = answers.get(itemId) ?? { used: ZERO, putBack: ZERO };

      if (!atLeast(onSiteQuantity, add(answer.used, answer.putBack))) {
        throw new ApplicationFailureException(
          validationFailed({
            lines: ["Used and put back come to more than is on site. Check the quantities."],
          }),
        );
      }

      putBackNeeded ||= isPositive(answer.putBack);
    }

    if (putBackNeeded && command.destinationLocationId === null) {
      throw new ApplicationFailureException(
        validationFailed({ destinationLocationId: ["Choose where the parts are going back to."] }),
      );
    }

    const finishId = randomUUID();
    const lines: {
      readonly finish_id: string;
      readonly item_id: string;
      readonly quantity_used: string;
      readonly quantity_put_back: string;
      readonly quantity_left: string;
    }[] = [];

    for (const [itemId, onSiteQuantity] of onSiteByItem) {
      const answer = answers.get(itemId) ?? { used: ZERO, putBack: ZERO };

      if (isPositive(answer.used)) {
        await this.stock.issueInTransaction(tx, {
          actorUserId: command.actorUserId,
          scopeActivityToActor: command.scopeActivityToActor,
          itemId,
          locationId: job.jobSiteLocationId,
          quantity: answer.used,
          jobId: job.id,
        });
      }

      if (isPositive(answer.putBack) && command.destinationLocationId !== null) {
        await this.putBackInTransaction(tx, {
          actorUserId: command.actorUserId,
          scopeActivityToActor: command.scopeActivityToActor,
          jobId: job.id,
          itemId,
          quantity: answer.putBack,
          destinationLocationId: command.destinationLocationId,
        });
      }

      lines.push({
        finish_id: finishId,
        item_id: itemId,
        quantity_used: formatQuantity(answer.used),
        quantity_put_back: formatQuantity(answer.putBack),
        quantity_left: formatQuantity(
          subtract(subtract(onSiteQuantity, answer.used), answer.putBack),
        ),
      });
    }

    await tx
      .withSchema(SCHEMA)
      .insertInto("job_finishes")
      .values({ id: finishId, job_id: job.id, finished_by_user_id: command.actorUserId })
      .execute();

    if (lines.length > 0) {
      await tx.withSchema(SCHEMA).insertInto("job_finish_lines").values(lines).execute();
    }

    const finisher = await tx
      .withSchema(SCHEMA)
      .selectFrom("users")
      .select("display_name")
      .where("id", "=", command.actorUserId)
      .executeTakeFirst();
    const details = await tx
      .withSchema(SCHEMA)
      .selectFrom("jobs")
      .select(["number", "name"])
      .where("id", "=", job.id)
      .executeTakeFirst();

    await raiseAlert(
      tx,
      await officeUserIds(tx),
      {
        kind: "JobFinished",
        title: `${details?.number ?? "A job"} is ready to close`,
        body: `${finisher?.display_name ?? "An engineer"} finished ${details?.name ?? "the job"}.`,
        link: `/jobs/${job.id}`,
      },
      this.now(),
    );
  }
}
