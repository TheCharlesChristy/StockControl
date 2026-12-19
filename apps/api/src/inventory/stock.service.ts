import type {
  BookOutResponse,
  ItemDetailView,
  StockOperationResponse,
} from "@stockcontrol/contracts";
import { resourceUnavailable, undoWindowSeconds, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import { currentFinish, recordJobEvent } from "../persistence/job-events-store";
import { runOnce, type OfflineIntent } from "../persistence/offline-commands";
import { findItemDetail, type ItemDetailOptions } from "../persistence/read-models";
import {
  applyEffect,
  lockItemSnapshot,
  lockJobRow,
  lockReservation,
  type StockTransaction,
} from "../persistence/stock-store";
import { adjust, closeJob, collect, issue, release, reserve, transfer } from "../stock/operations";
import {
  greaterThan,
  isPositive,
  parseQuantity,
  quantityFromDatabase,
  subtract,
  type Quantity,
} from "../stock/quantity";
import {
  commitDecision,
  notFound,
  receiveInTransaction,
  requireItem,
  requireJob,
  requireLocation,
  requireVanAccess,
  stockFailure,
  viewerFor,
  type ActorCommand,
  type ReceiveCommand,
} from "./stock-writer";

/**
 * Turns a validated command into a locked transaction, one engine decision and
 * one set of writes. The engine owns every rule; this class owns loading,
 * locking and persisting. The loading/locking/persisting primitives
 * themselves live in `stock-writer.ts`, so `StockCaptureService.commitEntry`
 * can run `receiveInTransaction` inside its own larger transaction.
 */

export function requireQuantity(value: string, field = "quantity"): Quantity {
  const quantity = parseQuantity(value);

  if (quantity === null) {
    throw new ApplicationFailureException(
      validationFailed({ [field]: ["Enter a quantity with at most three decimal places."] }),
    );
  }

  return quantity;
}

export type { ActorCommand, ReceiveCommand };

export interface IssueCommand extends ReceiveCommand {
  readonly jobId: string | null;
}

export interface TransferCommand extends ActorCommand {
  readonly itemId: string;
  readonly fromLocationId: string;
  readonly toLocationId: string;
  readonly quantity: Quantity;
}

export interface AdjustCommand extends ActorCommand {
  readonly itemId: string;
  readonly locationId: string;
  readonly countedQuantity: Quantity;
  readonly reason: string;
}

export interface ReserveCommand extends ActorCommand {
  readonly jobId: string;
  readonly itemId: string;
  readonly quantity: Quantity;
  /** The stock is about to be handed over from a van, not a store. */
  readonly fromVan?: boolean;
}

export interface CollectCommand extends ActorCommand {
  readonly reservationId: string;
  readonly sourceLocationId: string;
  readonly quantity: Quantity;
  /** Set when a phone queued this without signal and may send it more than once. */
  readonly offline?: OfflineIntent;
}

export interface ReleaseCommand extends ActorCommand {
  readonly reservationId: string;
  readonly reason: string;
}

export interface BookToJobCommand extends ActorCommand {
  readonly jobId: string;
  readonly itemId: string;
  readonly sourceLocationId: string;
  readonly quantity: Quantity;
  /** Set when a phone queued this without signal and may send it more than once. */
  readonly offline?: OfflineIntent;
}

export class StockService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async receive(command: ReceiveCommand): Promise<StockOperationResponse> {
    return this.database.transaction().execute((tx) => this.receiveInTransaction(tx, command));
  }

  public receiveInTransaction(
    tx: StockTransaction,
    command: ReceiveCommand,
  ): Promise<StockOperationResponse> {
    return receiveInTransaction(tx, command, this.now());
  }

  public async issue(command: IssueCommand): Promise<StockOperationResponse> {
    return this.database.transaction().execute((tx) => this.issueInTransaction(tx, command));
  }

  public async issueInTransaction(
    tx: StockTransaction,
    command: IssueCommand,
  ): Promise<StockOperationResponse> {
    const item = await requireItem(tx, command.itemId);
    const location = await requireLocation(tx, command.locationId);
    await requireVanAccess(tx, location, command);
    const job = command.jobId === null ? null : await requireJob(tx, command.jobId);
    const snapshot = await lockItemSnapshot(tx, item.id);

    return commitDecision(
      tx,
      issue({
        item,
        location,
        quantity: command.quantity,
        snapshot,
        job,
        actorUserId: command.actorUserId,
      }),
      item.id,
      viewerFor(command),
      this.now(),
    );
  }

  public async transfer(command: TransferCommand): Promise<StockOperationResponse> {
    return this.database.transaction().execute((tx) => this.transferInTransaction(tx, command));
  }

  public async transferInTransaction(
    tx: StockTransaction,
    command: TransferCommand,
  ): Promise<StockOperationResponse> {
    const item = await requireItem(tx, command.itemId);
    const from = await requireLocation(tx, command.fromLocationId, "The source location");
    const to = await requireLocation(tx, command.toLocationId, "The destination location");
    await requireVanAccess(tx, from, command);
    await requireVanAccess(tx, to, command);
    const snapshot = await lockItemSnapshot(tx, item.id);

    return commitDecision(
      tx,
      transfer({
        item,
        from,
        to,
        quantity: command.quantity,
        snapshot,
        actorUserId: command.actorUserId,
      }),
      item.id,
      viewerFor(command),
      this.now(),
    );
  }

  public async adjust(command: AdjustCommand): Promise<StockOperationResponse> {
    return this.database.transaction().execute((tx) => this.adjustInTransaction(tx, command));
  }

  public async adjustInTransaction(
    tx: StockTransaction,
    command: AdjustCommand,
  ): Promise<StockOperationResponse> {
    const item = await requireItem(tx, command.itemId);
    const location = await requireLocation(tx, command.locationId);
    const snapshot = await lockItemSnapshot(tx, item.id);

    return commitDecision(
      tx,
      adjust({
        item,
        location,
        countedQuantity: command.countedQuantity,
        snapshot,
        reason: command.reason,
        actorUserId: command.actorUserId,
      }),
      item.id,
      viewerFor(command),
      this.now(),
    );
  }

  public async reserve(command: ReserveCommand): Promise<StockOperationResponse> {
    return this.database.transaction().execute((tx) => this.reserveInTransaction(tx, command));
  }

  public async reserveInTransaction(
    tx: StockTransaction,
    command: ReserveCommand,
  ): Promise<StockOperationResponse> {
    await lockJobRow(tx, command.jobId, "share");
    const item = await requireItem(tx, command.itemId);
    const job = await requireJob(tx, command.jobId);
    const snapshot = await lockItemSnapshot(tx, item.id);

    return commitDecision(
      tx,
      reserve({
        item,
        job,
        quantity: command.quantity,
        snapshot,
        actorUserId: command.actorUserId,
        ...(command.fromVan === true ? { fromVan: true } : {}),
      }),
      item.id,
      viewerFor(command),
      this.now(),
    );
  }

  public async collect(command: CollectCommand): Promise<StockOperationResponse> {
    return runOnce(this.database, command.offline, command.actorUserId, "collect", (tx) =>
      this.collectInTransaction(tx, command),
    );
  }

  public async collectInTransaction(
    tx: StockTransaction,
    command: CollectCommand,
  ): Promise<StockOperationResponse> {
    /*
     * The reservation lock comes first and is what makes two concurrent
     * collections safe: the second waits here, then re-reads the collected
     * quantity the first committed.
     */
    const reservation = await lockReservation(tx, command.reservationId);

    if (reservation === undefined) {
      throw notFound("That reservation");
    }

    const item = await requireItem(tx, reservation.itemId);
    const job = await requireJob(tx, reservation.jobId);
    const source = await requireLocation(tx, command.sourceLocationId, "The source location");
    await requireVanAccess(tx, source, command);
    const snapshot = await lockItemSnapshot(tx, item.id);

    return commitDecision(
      tx,
      collect({
        item,
        job,
        reservation,
        source,
        quantity: command.quantity,
        snapshot,
        actorUserId: command.actorUserId,
      }),
      item.id,
      viewerFor(command),
      this.now(),
    );
  }

  public async bookToJob(command: BookToJobCommand): Promise<BookOutResponse> {
    return runOnce(this.database, command.offline, command.actorUserId, "book-out", (tx) =>
      this.bookToJobInTransaction(tx, command),
    );
  }

  /**
   * What "book this out to the job" means for somebody standing at a shelf: use
   * up whatever is already reserved for this job first, reserve only the
   * shortfall, and hand all of it over from the chosen store. It is the same
   * reserve and collect the job page offers, in one transaction, so a failure
   * part-way (not enough available, say) leaves no reservation behind.
   */
  public async bookToJobInTransaction(
    tx: StockTransaction,
    command: BookToJobCommand,
  ): Promise<BookOutResponse> {
    const startedAt = this.now();
    const transactionIds: string[] = [];
    /*
     * The job lock goes first, before the reservations: closing a job takes the
     * job exclusively and then its reservations, and this took them the other
     * way round, so a booking and a close on one job could deadlock.
     */
    await lockJobRow(tx, command.jobId, "share");
    const open = await tx
      .withSchema("stockcontrol")
      .selectFrom("reservations")
      .select(["id", "quantity_reserved", "quantity_collected"])
      .where("job_id", "=", command.jobId)
      .where("item_id", "=", command.itemId)
      .where("status", "=", "Open")
      .orderBy("created_at")
      .forUpdate()
      .execute();

    const source = await requireLocation(tx, command.sourceLocationId, "The source location");
    const fromVan = source.kind === "Van";
    let remaining = command.quantity;
    let last: StockOperationResponse | undefined;

    for (const reservation of open) {
      const outstanding = subtract(
        quantityFromDatabase(reservation.quantity_reserved),
        quantityFromDatabase(reservation.quantity_collected),
      );

      if (!isPositive(outstanding)) continue;

      const take = greaterThan(outstanding, remaining) ? remaining : outstanding;
      last = await this.collectInTransaction(tx, {
        actorUserId: command.actorUserId,
        scopeActivityToActor: command.scopeActivityToActor,
        reservationId: reservation.id,
        sourceLocationId: command.sourceLocationId,
        quantity: take,
      });
      transactionIds.push(last.transactionId);
      remaining = subtract(remaining, take);

      if (!isPositive(remaining)) break;
    }

    if (isPositive(remaining)) {
      const reserved = await this.reserveInTransaction(tx, {
        ...command,
        quantity: remaining,
        fromVan,
      });
      transactionIds.push(reserved.transactionId);

      if (reserved.reservationId === null) {
        throw new ApplicationFailureException(
          resourceUnavailable({ detail: "The reservation could not be read back." }),
        );
      }

      last = await this.collectInTransaction(tx, {
        actorUserId: command.actorUserId,
        scopeActivityToActor: command.scopeActivityToActor,
        reservationId: reserved.reservationId,
        sourceLocationId: command.sourceLocationId,
        quantity: remaining,
      });
      transactionIds.push(last.transactionId);
    }

    if (last === undefined) {
      throw new ApplicationFailureException(
        validationFailed({ quantity: ["Enter a quantity above zero."] }),
      );
    }

    return {
      ...last,
      undoTransactionIds: transactionIds,
      undoableUntil: new Date(startedAt.getTime() + undoWindowSeconds * 1_000).toISOString(),
    };
  }

  public async release(command: ReleaseCommand): Promise<StockOperationResponse> {
    return this.database.transaction().execute((tx) => this.releaseInTransaction(tx, command));
  }

  public async releaseInTransaction(
    tx: StockTransaction,
    command: ReleaseCommand,
  ): Promise<StockOperationResponse> {
    const reservation = await lockReservation(tx, command.reservationId);

    if (reservation === undefined) {
      throw notFound("That reservation");
    }

    const item = await requireItem(tx, reservation.itemId);

    return commitDecision(
      tx,
      release({
        item,
        reservation,
        reason: command.reason,
        actorUserId: command.actorUserId,
      }),
      item.id,
      viewerFor(command),
      this.now(),
    );
  }

  /** Closes a job, releasing every uncollected reservation on it. */
  public async closeJob(actorUserId: string, jobId: string): Promise<void> {
    await this.database
      .transaction()
      .execute((tx) => this.closeJobInTransaction(tx, actorUserId, jobId));
  }

  public async closeJobInTransaction(
    tx: StockTransaction,
    actorUserId: string,
    jobId: string,
  ): Promise<{ readonly jobId: string; readonly releasedReservationCount: number }> {
    await lockJobRow(tx, jobId, "update");
    const job = await requireJob(tx, jobId);
    const open = await tx
      .withSchema("stockcontrol")
      .selectFrom("reservations")
      .select("id")
      .where("job_id", "=", jobId)
      .where("status", "=", "Open")
      .orderBy("id")
      .forUpdate()
      .execute();

    const openReservations = [];

    for (const { id } of open) {
      const reservation = await lockReservation(tx, id);

      if (reservation !== undefined) {
        openReservations.push({
          reservation,
          item: await requireItem(tx, reservation.itemId),
        });
      }
    }

    const decision = closeJob({ job, openReservations, actorUserId });

    if (!decision.ok) {
      throw stockFailure(decision.error);
    }

    const now = this.now();

    for (const effect of decision.releases) {
      await applyEffect(tx, effect, now);
    }

    await tx
      .withSchema("stockcontrol")
      .updateTable("jobs")
      .set({ status: "Closed", closed_at: now, updated_at: now })
      .where("id", "=", jobId)
      .execute();

    /*
     * Closing a finished job is the office's sign-off, and is recorded as such
     * wherever the close came from. A job closed without a finish has nothing
     * to sign off.
     */
    const finish = await currentFinish(tx, jobId);

    if (finish !== undefined) {
      await recordJobEvent(tx, {
        jobId,
        finishId: finish.id,
        kind: "SignedOff",
        byUserId: actorUserId,
        note: null,
      });
    }

    return { jobId, releasedReservationCount: decision.releases.length };
  }

  public async itemDetail(itemId: string, viewer: ItemDetailOptions): Promise<ItemDetailView> {
    const item = await findItemDetail(this.database, itemId, viewer);

    if (item === undefined) {
      throw notFound("That item");
    }

    return item;
  }
}
