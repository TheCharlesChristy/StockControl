import { createHash, randomUUID } from "node:crypto";

import type {
  CaptureImageMediaType,
  CaptureUploadGrant,
  CaptureUploadGrantResponse,
  CommitCaptureEntryRequest,
  CommitCaptureEntryResponse,
  RecognitionFeedbackOutcome,
  RecognitionSessionSummaryView,
  RecognitionSessionView,
  StockCaptureBatchView,
  CaptureIntakeSummary,
  StockCaptureQueueSummary,
} from "@stockcontrol/contracts";
import { resourceUnavailable, validationFailed } from "@stockcontrol/contracts";
import {
  canonicalRequest,
  describeImageProblem,
  validateImageDeclarations,
  type CanonicalValue,
  type DeclaredImage,
} from "@stockcontrol/module-stock-capture";
import {
  enqueueJob,
  type STOCKCONTROL_SCHEMA,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { Kysely, Transaction } from "kysely";

import { createItemInTransaction } from "../inventory/catalogue-writer";
import {
  DAY_MILLISECONDS,
  DEFAULT_AI_PERSON_LIMITS,
  HOUR_MILLISECONDS,
  personLimitFailure,
  type PersonLimit,
  type RecentUse,
} from "../ai/person-limits";
import { matchesStoredPhoto } from "../media/photos.service";
import { requireQuantity } from "../inventory/stock.service";
import { receiveInTransaction, requireLocation } from "../inventory/stock-writer";
import { S3PrivateObjectStorage, type PresigningObjectStorage } from "../media/media-storage";
import { findItemDetail, type ItemDetailOptions } from "../persistence/read-models";
import { formatQuantity } from "../stock/quantity";
import { readLocalCodes } from "./barcode-resolution";
import type { StockCaptureConfiguration } from "./capture-configuration";
import {
  batchNotOpen,
  captureNotFound,
  idempotencyConflict,
  itemChanged,
  locationUnavailable,
  sessionExpired,
  sessionNotReady,
  uploadInvalid,
} from "./capture-failures";
import { countQueue, loadQueueExtras } from "./queue-rows";
import { presentRecognitionSession } from "./recognition-presenter";

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";

type CaptureTransaction = Transaction<StockControlDatabase>;

const hashOf = (canonical: string): string =>
  createHash("sha256").update(canonical, "utf8").digest("hex");

const canonicalSelection = (
  selection: CommitCaptureEntryRequest["selection"],
): Record<string, CanonicalValue> =>
  selection.kind === "ExistingItem"
    ? { kind: "ExistingItem", itemId: selection.itemId, candidateId: selection.candidateId }
    : {
        kind: "NewItem",
        candidateId: selection.candidateId,
        reference: selection.reference,
        name: selection.name,
        unit: selection.unit,
        barcode: selection.barcode,
        partNumber: selection.partNumber,
      };

export interface StartBatchCommand {
  readonly actorUserId: string;
  readonly clientBatchId: string;
  readonly defaultLocationId: string | null;
  readonly label?: string | null;
}

export interface UpdateBatchCommand {
  readonly actorUserId: string;
  readonly batchId: string;
  readonly label?: string | null;
  readonly defaultLocationId?: string | null;
}

/** How long a finished intake stays in the list; the stored record is kept as long as retention says. */
const INTAKE_HISTORY_DAYS = 30;

export interface StartSessionCommand {
  readonly actorUserId: string;
  readonly clientSessionId: string;
  readonly batchId: string;
  readonly photoCount: number;
  readonly localCodes: readonly unknown[];
}

export interface StartSessionResult {
  readonly session: RecognitionSessionSummaryView;
  /** Retained for wire compatibility; barcode evidence no longer skips photographs. */
  readonly exactItemId: string | null;
  readonly exactItemIsActive: boolean;
}

export interface RequestUploadsCommand {
  readonly actorUserId: string;
  readonly sessionId: string;
  readonly images: readonly DeclaredImage[];
}

export interface UploadCaptureImageCommand {
  readonly actorUserId: string;
  readonly sessionId: string;
  readonly imageId: string;
  readonly mediaType: CaptureImageMediaType;
  readonly bytes: Buffer;
}

export interface CommitEntryCommand {
  readonly actorUserId: string;
  readonly batchId: string;
  readonly clientEntryId: string;
  readonly sessionId: string;
  readonly selection: CommitCaptureEntryRequest["selection"];
  readonly openingCount?: true;
  readonly quantity: string;
  readonly locationId: string;
  readonly acknowledgedDuplicatePartNumber: boolean;
}

/**
 * Batches, sessions and uploads. Everything a browser can reach before a
 * person has confirmed anything, which is why every method takes the actor and
 * scopes its queries by it rather than trusting the UUID in the path.
 */
export class StockCaptureService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly configuration: StockCaptureConfiguration,
    private readonly storage: PresigningObjectStorage = new S3PrivateObjectStorage(),
    private readonly now: () => Date = () => new Date(),
    private readonly limit: PersonLimit = DEFAULT_AI_PERSON_LIMITS.identify,
  ) {}

  /**
   * Opens a batch, or returns the one this id already opened.
   *
   * The client picks the id so a lost response is not a lost batch. What makes
   * the replay safe is the hash: the same id with the same request returns the
   * original, and the same id with a different request is a conflict rather
   * than a silent overwrite of somebody's default location.
   */
  public async startBatch(command: StartBatchCommand): Promise<StockCaptureBatchView> {
    const requestHash = hashOf(
      canonicalRequest("start-batch", {
        actorUserId: command.actorUserId,
        defaultLocationId: command.defaultLocationId,
        // Only when named, so a batch started before names existed replays unchanged.
        ...(command.label === undefined || command.label === null ? {} : { label: command.label }),
      }),
    );

    await this.database
      .withSchema(SCHEMA)
      .insertInto("stock_capture_batches")
      .values({
        id: command.clientBatchId,
        actor_user_id: command.actorUserId,
        default_location_id: command.defaultLocationId,
        label: command.label ?? null,
        request_hash: requestHash,
      })
      .onConflict((conflict) => conflict.column("id").doNothing())
      .execute();

    const batch = await this.loadOwnedBatch(command.clientBatchId, command.actorUserId);

    if (batch.request_hash !== requestHash) throw idempotencyConflict();

    return this.presentBatch(command.clientBatchId, command.actorUserId);
  }

  public async getBatch(batchId: string, actorUserId: string): Promise<StockCaptureBatchView> {
    await this.loadOwnedBatch(batchId, actorUserId);
    return this.presentBatch(batchId, actorUserId);
  }

  /** The latest queue the actor can resume, if they have one. */
  public async getOpenBatch(actorUserId: string): Promise<StockCaptureBatchView | null> {
    const batch = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_capture_batches")
      .select("id")
      .where("actor_user_id", "=", actorUserId)
      .where("status", "=", "Open")
      .orderBy("created_at", "desc")
      .executeTakeFirst();

    return batch === undefined ? null : this.presentBatch(batch.id, actorUserId);
  }

  /**
   * The person's open intakes and the ones they finished recently. A finished
   * intake that added nothing is left out: it is the empty page somebody
   * opened and closed, and listing it would only be noise.
   */
  public async listIntakes(actorUserId: string): Promise<readonly CaptureIntakeSummary[]> {
    const since = new Date(this.now().getTime() - INTAKE_HISTORY_DAYS * 86_400_000);
    const batches = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_capture_batches")
      .select(["id", "status", "label", "default_location_id", "created_at", "closed_at"])
      .where("actor_user_id", "=", actorUserId)
      .where((eb) =>
        eb.or([
          eb("status", "=", "Open"),
          eb.and([eb("status", "=", "Completed"), eb("closed_at", ">=", since)]),
        ]),
      )
      .orderBy("created_at", "desc")
      .limit(100)
      .execute();

    const counts = new Map<string, number>();
    if (batches.length > 0) {
      const rows = await this.database
        .withSchema(SCHEMA)
        .selectFrom("stock_capture_entries")
        .select(["batch_id", (eb) => eb.fn.countAll<string>().as("added")])
        .where(
          "batch_id",
          "in",
          batches.map(({ id }) => id),
        )
        .where("status", "=", "Committed")
        .groupBy("batch_id")
        .execute();
      for (const row of rows) counts.set(row.batch_id, Number(row.added));
    }

    return batches
      .map((batch) => ({
        id: batch.id,
        status: batch.status,
        label: batch.label,
        defaultLocationId: batch.default_location_id,
        createdAt: batch.created_at.toISOString(),
        closedAt: batch.closed_at?.toISOString() ?? null,
        addedCount: counts.get(batch.id) ?? 0,
      }))
      .filter((intake) => intake.status === "Open" || intake.addedCount > 0);
  }

  /** Renames an intake or changes where it receives into. Only one still open can change. */
  public async updateBatch(command: UpdateBatchCommand): Promise<StockCaptureBatchView> {
    const batch = await this.loadOwnedBatch(command.batchId, command.actorUserId);
    if (batch.status !== "Open") throw batchNotOpen();

    await this.database
      .withSchema(SCHEMA)
      .updateTable("stock_capture_batches")
      .set({
        updated_at: this.now(),
        ...(command.label === undefined ? {} : { label: command.label }),
        ...(command.defaultLocationId === undefined
          ? {}
          : { default_location_id: command.defaultLocationId }),
      })
      .where("id", "=", command.batchId)
      .where("actor_user_id", "=", command.actorUserId)
      .execute();

    return this.presentBatch(command.batchId, command.actorUserId);
  }

  public getQueueSummary(actorUserId: string): Promise<StockCaptureQueueSummary> {
    return countQueue(this.database, actorUserId);
  }

  public async completeBatch(batchId: string, actorUserId: string): Promise<StockCaptureBatchView> {
    const batch = await this.loadOwnedBatch(batchId, actorUserId);

    if (batch.status === "Open") {
      const unresolved = await this.database
        .withSchema(SCHEMA)
        .selectFrom("stock_recognition_sessions")
        .select("id")
        .where("batch_id", "=", batchId)
        .where("status", "not in", ["Committed", "Cancelled", "Expired"])
        .executeTakeFirst();
      if (unresolved !== undefined) throw sessionNotReady();

      await this.database
        .withSchema(SCHEMA)
        .updateTable("stock_capture_batches")
        .set({ status: "Completed", closed_at: this.now(), updated_at: this.now() })
        .where("id", "=", batchId)
        .where("actor_user_id", "=", actorUserId)
        .where("status", "=", "Open")
        .execute();
    }

    return this.presentBatch(batchId, actorUserId);
  }

  /** A manual draft starts ready to review. Photographs always run through recognition. */
  public async startSession(command: StartSessionCommand): Promise<StartSessionResult> {
    const observations = readLocalCodes(command.localCodes);
    const requestHash = hashOf(
      canonicalRequest("start-session", {
        actorUserId: command.actorUserId,
        batchId: command.batchId,
        photoCount: command.photoCount,
        codes: observations.map((code) => `${code.symbology}:${code.value}`).sort(),
      }),
    );

    const batch = await this.loadOwnedBatch(command.batchId, command.actorUserId);
    if (batch.status !== "Open") throw batchNotOpen();

    const existing = await this.findSession(command.clientSessionId, command.actorUserId);
    if (existing !== undefined) {
      if (existing.request_hash !== requestHash) throw idempotencyConflict();
      return {
        session: this.presentSession(existing),
        exactItemId: null,
        exactItemIsActive: true,
      };
    }

    const expiresAt = new Date(
      this.now().getTime() + this.configuration.sessionLifetimeSeconds * 1_000,
    );

    const row = await this.database.transaction().execute(async (tx) => {
      const inserted = await tx
        .withSchema(SCHEMA)
        .insertInto("stock_recognition_sessions")
        .values({
          id: command.clientSessionId,
          batch_id: command.batchId,
          actor_user_id: command.actorUserId,
          request_hash: requestHash,
          status: command.photoCount === 0 ? "ReviewReady" : "AwaitingUpload",
          photo_count: command.photoCount,
          local_codes: JSON.stringify(observations),
          model_manifest: JSON.stringify({
            pipeline: command.photoCount === 0 ? "manual" : "full",
          }),
          expires_at: expiresAt,
        })
        .onConflict((conflict) => conflict.column("id").doNothing())
        .returningAll()
        .executeTakeFirst();

      if (inserted === undefined) return undefined;

      return inserted;
    });

    if (row === undefined) {
      /* Two requests raced on the same client id; the loser reads the winner. */
      const winner = await this.findSession(command.clientSessionId, command.actorUserId);
      if (winner === undefined) throw idempotencyConflict();
      if (winner.request_hash !== requestHash) throw idempotencyConflict();
      return { session: this.presentSession(winner), exactItemId: null, exactItemIsActive: true };
    }

    return {
      session: this.presentSession(row),
      exactItemId: null,
      exactItemIsActive: true,
    };
  }

  /**
   * Registers one same-origin upload route per declared photograph.
   *
   * Object keys are generated here and never accepted from the client. A
   * client-chosen key is a client-chosen destination, and a grant is a grant to
   * write wherever the key points.
   */
  public async requestUploads(command: RequestUploadsCommand): Promise<CaptureUploadGrantResponse> {
    const session = await this.requireSession(command.sessionId, command.actorUserId);

    if (session.status !== "AwaitingUpload") throw sessionNotReady();
    if (session.expires_at.getTime() <= this.now().getTime()) throw sessionExpired();

    const problems = validateImageDeclarations(command.images);
    if (problems.length > 0) {
      throw uploadInvalid(problems.map(describeImageProblem).join(" "));
    }

    if (command.images.length !== session.photo_count) {
      throw uploadInvalid("Those photographs do not match the ones this item started with.");
    }

    for (const image of command.images) {
      const imageId = randomUUID();
      const objectKey = `stock-capture/${command.sessionId}/${String(image.ordinal)}-${imageId}`;

      await this.database
        .withSchema(SCHEMA)
        .insertInto("stock_recognition_images")
        .values({
          id: imageId,
          session_id: command.sessionId,
          ordinal: image.ordinal,
          object_key: objectKey,
          sha256: image.sha256,
          media_type: image.mediaType === "image/webp" ? "image/webp" : "image/jpeg",
          byte_length: image.byteLength,
          width: image.width,
          height: image.height,
          /* Unfinished evidence remains available for the session's review window. */
          delete_after: session.expires_at,
        })
        .onConflict((conflict) => conflict.columns(["session_id", "ordinal"]).doNothing())
        .execute();
    }

    /*
     * Grants are read back rather than built from the ids minted above,
     * because the insert does nothing when a row for that ordinal already
     * exists. Handing back the id that was just generated therefore described
     * a row that had never been written, and a browser that asked twice —
     * a retry, a re-render, a resumed session — PUT every photograph to an
     * id the upload route could not find. The rows are the truth.
     */
    const stored = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_images")
      .select(["id", "ordinal", "media_type"])
      .where("session_id", "=", command.sessionId)
      .orderBy("ordinal")
      .execute();

    const grants: CaptureUploadGrant[] = stored.map((row) => ({
      imageId: row.id,
      ordinal: row.ordinal,
      url: `/api/v1/stock-capture/sessions/${command.sessionId}/uploads/${row.id}`,
      mediaType: row.media_type === "image/webp" ? "image/webp" : "image/jpeg",
      expiresAt: session.expires_at.toISOString(),
    }));

    return { session: this.presentSession(session), grants };
  }

  /**
   * Stores one declared capture photograph through the authenticated API
   * rather than exposing the browser to the object store. The declared size,
   * media type and digest bind this write to the image row created above; the
   * worker still performs the expensive image safety checks before inference.
   */
  public async uploadImage(command: UploadCaptureImageCommand): Promise<void> {
    const session = await this.requireSession(command.sessionId, command.actorUserId);
    if (session.status !== "AwaitingUpload") throw sessionNotReady();
    if (session.expires_at.getTime() <= this.now().getTime()) throw sessionExpired();

    const image = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_images")
      .select(["object_key", "sha256", "media_type", "byte_length"])
      .where("id", "=", command.imageId)
      .where("session_id", "=", command.sessionId)
      .executeTakeFirst();

    if (image === undefined) throw captureNotFound("That photograph");
    if (
      image.media_type !== command.mediaType ||
      !matchesStoredPhoto(command.bytes, image.byte_length, image.sha256)
    ) {
      throw uploadInvalid("That photograph no longer matches the declared upload.");
    }

    await this.storage.putObject({
      key: image.object_key,
      bytes: command.bytes,
      mediaType: command.mediaType,
    });
  }

  /**
   * Accepts the browser's word that the uploads finished, and queues the work.
   *
   * "Accepts the browser's word" is precise: this only moves the session into
   * the queue. Nothing here has seen the bytes, and the worker re-checks magic
   * bytes, dimensions, digest and decompression on what actually arrived
   * before any model is given it.
   */
  public async completeUploads(
    sessionId: string,
    actorUserId: string,
    uploadedImageIds: readonly string[] = [],
  ): Promise<RecognitionSessionSummaryView> {
    const session = await this.requireSession(sessionId, actorUserId);

    if (session.status === "Queued") return this.presentSession(session);
    if (session.status !== "AwaitingUpload") throw sessionNotReady();
    if (session.expires_at.getTime() <= this.now().getTime()) throw sessionExpired();

    const declared = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_images")
      .select("id")
      .where("session_id", "=", sessionId)
      .execute();

    if (declared.length !== session.photo_count || declared.length === 0) {
      throw uploadInvalid("Not every photograph finished uploading. Try again.");
    }

    /*
     * The browser's own account of what it sent. It is not evidence — the
     * worker still verifies the bytes — but a caller that names fewer
     * photographs than it declared is telling us plainly that this session
     * cannot succeed, and saying so now beats queueing work that fails on a
     * missing object several stages later. An empty list is every caller that
     * predates the check, and skips it.
     */
    if (uploadedImageIds.length > 0) {
      const reported = new Set(uploadedImageIds);
      if (declared.some((row) => !reported.has(row.id))) {
        throw uploadInvalid("Not every photograph finished uploading. Try again.");
      }
    }

    /*
     * Counted from the queue itself rather than from memory, so a deploy in the
     * middle of the day does not hand everybody a fresh allowance. The job row
     * exists the moment Identify is pressed, long before the provider is
     * called, which is what makes this a limit on spending and not a report of
     * it. Two presses landing in the same instant can both see room for one
     * more; that overshoots by one, and the monthly budget is the backstop.
     */
    const refused = personLimitFailure(this.limit, await this.recentIdentifies(actorUserId), {
      what: "pressed Identify",
      instead: "or type what the item is.",
    });
    if (refused !== undefined) throw refused;

    const updated = await this.database.transaction().execute(async (tx) => {
      const moved = await tx
        .withSchema(SCHEMA)
        .updateTable("stock_recognition_sessions")
        .set({ status: "Queued", updated_at: this.now() })
        .where("id", "=", sessionId)
        .where("actor_user_id", "=", actorUserId)
        .where("status", "=", "AwaitingUpload")
        .returningAll()
        .executeTakeFirst();

      if (moved === undefined) return undefined;

      await enqueueJob(tx, {
        id: randomUUID(),
        sessionId,
        jobType: "Recognize",
        payloadVersion: 1,
        payload: { sessionId },
        deduplicationKey: `recognize:${sessionId}`,
        /*
         * One attempt, and not configurable. The job makes a paid call to the AI
         * provider, and the person agreed to one press, not to however many
         * retries a setting allowed. A job that is lost and cannot finish ends
         * as a visible failure, and pressing again is their choice.
         */
        maxAttempts: 1,
      });

      return moved;
    });

    if (updated === undefined) {
      const current = await this.requireSession(sessionId, actorUserId);
      return this.presentSession(current);
    }

    return this.presentSession(updated);
  }

  private async recentIdentifies(actorUserId: string): Promise<RecentUse> {
    const now = this.now().getTime();
    const row = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_jobs")
      .innerJoin(
        "stock_recognition_sessions",
        "stock_recognition_sessions.id",
        "stock_recognition_jobs.session_id",
      )
      .select((eb) => [
        eb.fn
          .countAll<string>()
          .filterWhere("stock_recognition_jobs.created_at", ">", new Date(now - HOUR_MILLISECONDS))
          .as("last_hour"),
        eb.fn.countAll<string>().as("last_day"),
      ])
      .where("stock_recognition_sessions.actor_user_id", "=", actorUserId)
      .where("stock_recognition_jobs.job_type", "=", "Recognize")
      .where("stock_recognition_jobs.created_at", ">", new Date(now - DAY_MILLISECONDS))
      .executeTakeFirstOrThrow();

    return { lastHour: Number(row.last_hour), lastDay: Number(row.last_day) };
  }

  /** Cancels uncommitted work and schedules the photographs for deletion. */
  public async cancelSession(
    sessionId: string,
    actorUserId: string,
  ): Promise<RecognitionSessionSummaryView> {
    const session = await this.requireSession(sessionId, actorUserId);

    if (session.status === "Committed") throw sessionNotReady();
    if (session.status === "Cancelled") return this.presentSession(session);

    const cancelled = await this.database.transaction().execute(async (tx) => {
      const moved = await tx
        .withSchema(SCHEMA)
        .updateTable("stock_recognition_sessions")
        .set({ status: "Cancelled", updated_at: this.now() })
        .where("id", "=", sessionId)
        .where("actor_user_id", "=", actorUserId)
        .where("status", "!=", "Committed")
        .returningAll()
        .executeTakeFirst();

      if (moved === undefined) return undefined;

      await this.scheduleObjectDeletion(tx, sessionId);
      return moved;
    });

    if (cancelled === undefined) throw sessionNotReady();
    return this.presentSession(cancelled);
  }

  /** The full review view: candidates, evidence, and the manual-entry hint. */
  public async getSession(
    sessionId: string,
    actorUserId: string,
    viewer: ItemDetailOptions,
  ): Promise<RecognitionSessionView> {
    await this.requireSession(sessionId, actorUserId);
    return presentRecognitionSession(this.database, sessionId, viewer);
  }

  /** Reads one retained photograph after proving the session belongs to the actor. */
  public async getSessionImage(
    sessionId: string,
    imageId: string,
    actorUserId: string,
  ): Promise<{ readonly bytes: Buffer; readonly mediaType: CaptureImageMediaType }> {
    await this.requireSession(sessionId, actorUserId);
    const image = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_images")
      .select(["object_key", "media_type"])
      .where("id", "=", imageId)
      .where("session_id", "=", sessionId)
      .where("deleted_at", "is", null)
      .executeTakeFirst();

    if (image === undefined) throw captureNotFound("That photograph");
    const stored = await this.storage.getObject(image.object_key);
    return { bytes: stored.bytes, mediaType: image.media_type };
  }

  /**
   * The one place a recognition session is allowed to change stock. Section
   * 12's nine steps, one Kysely transaction: idempotent on
   * (actor, session, hash), locks the batch and session before touching
   * either, re-verifies the selected item has not moved since it was shown,
   * and never trusts a candidate's identity — only its id, to look up what
   * was actually published.
   */
  public async commitEntry(
    command: CommitEntryCommand,
    viewer: ItemDetailOptions,
  ): Promise<CommitCaptureEntryResponse> {
    const quantity = requireQuantity(command.quantity);

    const outcome = await this.database.transaction().execute(async (tx) => {
      const sessionLink = await tx
        .withSchema(SCHEMA)
        .selectFrom("stock_recognition_sessions")
        .select(["batch_id"])
        .where("id", "=", command.sessionId)
        .where("actor_user_id", "=", command.actorUserId)
        .executeTakeFirst();

      if (sessionLink === undefined || sessionLink.batch_id !== command.batchId) {
        throw captureNotFound("That item");
      }

      /*
       * The batch is locked before the entry row is written, not after. The
       * insert below takes a shared lock on the batch through its foreign key,
       * and asking for the exclusive lock later is an upgrade of that one: two
       * commits in the same batch each hold the shared lock and wait for the
       * other's to clear, and Postgres resolves that by killing one of them
       * with a 500. Adding a whole delivery at once is exactly that shape.
       */
      const batch = await tx
        .withSchema(SCHEMA)
        .selectFrom("stock_capture_batches")
        .select(["status"])
        .where("id", "=", sessionLink.batch_id)
        .forUpdate()
        .executeTakeFirstOrThrow();

      const requestHash = hashOf(
        canonicalRequest("commit-entry", {
          actorUserId: command.actorUserId,
          sessionId: command.sessionId,
          selection: canonicalSelection(command.selection),
          quantity: formatQuantity(quantity),
          locationId: command.locationId,
          ...(command.openingCount === true ? { openingCount: true } : {}),
        }),
      );

      await tx
        .withSchema(SCHEMA)
        .insertInto("stock_capture_entries")
        .values({
          id: command.clientEntryId,
          batch_id: sessionLink.batch_id,
          session_id: command.sessionId,
          actor_user_id: command.actorUserId,
          request_hash: requestHash,
        })
        .onConflict((conflict) => conflict.column("id").doNothing())
        .execute();

      const entry = await tx
        .withSchema(SCHEMA)
        .selectFrom("stock_capture_entries")
        .selectAll()
        .where("id", "=", command.clientEntryId)
        .executeTakeFirstOrThrow();

      if (
        entry.actor_user_id !== command.actorUserId ||
        entry.session_id !== command.sessionId ||
        entry.request_hash !== requestHash
      ) {
        throw idempotencyConflict();
      }

      /* A replay of an already-committed entry: nothing left to do or re-check. */
      if (entry.status === "Committed") {
        return {
          itemId: entry.item_id as string,
          transactionId: entry.transaction_id as string,
          createdItem: entry.created_item as boolean,
          batchId: sessionLink.batch_id,
        };
      }

      if (batch.status !== "Open") throw batchNotOpen();

      const session = await tx
        .withSchema(SCHEMA)
        .selectFrom("stock_recognition_sessions")
        .select(["status"])
        .where("id", "=", command.sessionId)
        .forUpdate()
        .executeTakeFirstOrThrow();

      if (session.status !== "ReviewReady") throw sessionNotReady();

      const location = await requireLocation(tx, command.locationId);
      if (!location.isActive || location.kind !== "Store") throw locationUnavailable();

      const { itemId, createdItem } = await this.resolveCommittedItem(tx, command);

      const receipt = await receiveInTransaction(
        tx,
        {
          actorUserId: command.actorUserId,
          scopeActivityToActor: viewer.scopeActivityToViewer,
          itemId,
          locationId: command.locationId,
          quantity,
          ...(command.openingCount === true ? { openingCount: true } : {}),
        },
        this.now(),
      );

      const now = this.now();

      await tx
        .withSchema(SCHEMA)
        .updateTable("stock_capture_entries")
        .set({
          status: "Committed",
          item_id: itemId,
          transaction_id: receipt.transactionId,
          created_item: createdItem,
          committed_at: now,
        })
        .where("id", "=", command.clientEntryId)
        .execute();

      await tx
        .withSchema(SCHEMA)
        .updateTable("stock_recognition_sessions")
        .set({ status: "Committed", committed_item_id: itemId, updated_at: now })
        .where("id", "=", command.sessionId)
        .execute();

      await this.recordFeedback(tx, command, itemId);

      // The photographs have done their job: the item is committed.
      await this.scheduleObjectDeletion(tx, command.sessionId);

      return {
        itemId,
        transactionId: receipt.transactionId,
        createdItem,
        batchId: sessionLink.batch_id,
      };
    });

    const item = await findItemDetail(this.database, outcome.itemId, viewer);

    if (item === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "The committed item could not be read back." }),
      );
    }

    return {
      item,
      transactionId: outcome.transactionId,
      createdItem: outcome.createdItem,
      batch: await this.presentBatch(outcome.batchId, command.actorUserId),
    };
  }

  /**
   * Existing-item selections are re-verified against what was actually
   * published, never against what the client claims: an archived or
   * materially changed item since the candidate was shown is refused rather
   * than silently received against. New-item selections go through the same
   * writer, and advisory lock, as the ordinary catalogue "create item" route.
   */
  private async resolveCommittedItem(
    tx: CaptureTransaction,
    command: CommitEntryCommand,
  ): Promise<{ readonly itemId: string; readonly createdItem: boolean }> {
    if (command.selection.kind === "ExistingItem") {
      const item = await tx
        .withSchema(SCHEMA)
        .selectFrom("items")
        .select(["id", "is_active", "updated_at"])
        .where("id", "=", command.selection.itemId)
        .executeTakeFirst();

      if (item === undefined || !item.is_active) throw itemChanged();

      if (command.selection.candidateId !== null) {
        const candidate = await tx
          .withSchema(SCHEMA)
          .selectFrom("stock_recognition_candidates")
          .select(["item_id", "created_at"])
          .where("id", "=", command.selection.candidateId)
          .where("session_id", "=", command.sessionId)
          .executeTakeFirst();

        if (candidate === undefined || candidate.item_id !== item.id) throw itemChanged();
        if (item.updated_at.getTime() > candidate.created_at.getTime()) throw itemChanged();
      }

      return { itemId: item.id, createdItem: false };
    }

    if (command.selection.partNumber !== null && !command.acknowledgedDuplicatePartNumber) {
      const duplicate = await tx
        .withSchema(SCHEMA)
        .selectFrom("items")
        .select("id")
        .where("part_number", "=", command.selection.partNumber)
        .where("is_active", "=", true)
        .executeTakeFirst();

      if (duplicate !== undefined) {
        throw new ApplicationFailureException(
          validationFailed({
            partNumber: [
              "Another active item already uses this part number. Confirm to create it anyway.",
            ],
          }),
        );
      }
    }

    const created = await createItemInTransaction(tx, {
      reference: command.selection.reference,
      name: command.selection.name,
      unit: command.selection.unit,
      barcode: command.selection.barcode,
      partNumber: command.selection.partNumber,
      lowStockThreshold: null,
    });

    return { itemId: created.id, createdItem: true };
  }

  /**
   * Best-effort telemetry for a later offline calibration release (section
   * 11.8). Holds no raw OCR or model text — only the rank the person picked,
   * what they did with it, and which candidate ids the session ever
   * published. Deduplicated per session so a replayed commit never writes a
   * second row.
   */
  private async recordFeedback(
    tx: CaptureTransaction,
    command: CommitEntryCommand,
    finalItemId: string,
  ): Promise<void> {
    const candidates = await tx
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_candidates")
      .select(["id", "rank"])
      .where("session_id", "=", command.sessionId)
      .execute();

    const selectedCandidate =
      command.selection.candidateId === null
        ? undefined
        : candidates.find((candidate) => candidate.id === command.selection.candidateId);

    const outcome: RecognitionFeedbackOutcome =
      command.selection.candidateId === null
        ? "RejectedAll"
        : command.selection.kind === "ExistingItem"
          ? "Accepted"
          : "Edited";

    await tx
      .withSchema(SCHEMA)
      .insertInto("recognition_feedback")
      .values({
        id: randomUUID(),
        session_id: command.sessionId,
        actor_user_id: command.actorUserId,
        outcome,
        selected_rank: selectedCandidate?.rank ?? null,
        final_item_id: finalItemId,
        shown_candidate_ids: JSON.stringify(candidates.map((candidate) => candidate.id)),
      })
      .onConflict((conflict) => conflict.column("session_id").doNothing())
      .execute();
  }

  /**
   * Queues the janitor. Deduplicated per session so cancelling twice, or
   * cancelling after a commit already queued it, does not create a second job.
   */
  public async scheduleObjectDeletion(tx: CaptureTransaction, sessionId: string): Promise<void> {
    await enqueueJob(tx, {
      id: randomUUID(),
      sessionId,
      jobType: "DeleteObjects",
      payloadVersion: 1,
      payload: { sessionId },
      deduplicationKey: `delete-objects:${sessionId}`,
      maxAttempts: 10,
    });
  }

  private async loadOwnedBatch(
    batchId: string,
    actorUserId: string,
  ): Promise<{
    readonly id: string;
    readonly status: string;
    readonly request_hash: string;
  }> {
    const batch = await this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_capture_batches")
      .select(["id", "status", "request_hash"])
      .where("id", "=", batchId)
      .where("actor_user_id", "=", actorUserId)
      .executeTakeFirst();

    /*
     * Another person's batch reads as missing rather than forbidden. Telling a
     * caller that a UUID exists but is not theirs is a way of confirming
     * records they cannot see.
     */
    if (batch === undefined) throw captureNotFound("That capture session");

    return batch;
  }

  private async findSession(
    sessionId: string,
    actorUserId: string,
  ): Promise<SessionRow | undefined> {
    return this.database
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_sessions")
      .selectAll()
      .where("id", "=", sessionId)
      .where("actor_user_id", "=", actorUserId)
      .executeTakeFirst();
  }

  private async requireSession(sessionId: string, actorUserId: string): Promise<SessionRow> {
    const session = await this.findSession(sessionId, actorUserId);
    if (session === undefined) throw captureNotFound("That item");
    return session;
  }

  private presentSession(row: SessionRow): RecognitionSessionSummaryView {
    return {
      id: row.id,
      status: row.status,
      photoCount: row.photo_count,
      createdAt: row.created_at.toISOString(),
      expiresAt: row.expires_at.toISOString(),
      committedItemId: row.committed_item_id,
      failureCode: row.failure_code,
    };
  }

  private async presentBatch(batchId: string, actorUserId: string): Promise<StockCaptureBatchView> {
    const [batch, sessions, entries] = await Promise.all([
      this.database
        .withSchema(SCHEMA)
        .selectFrom("stock_capture_batches")
        .selectAll()
        .where("id", "=", batchId)
        .where("actor_user_id", "=", actorUserId)
        .executeTakeFirstOrThrow(),
      this.database
        .withSchema(SCHEMA)
        .selectFrom("stock_recognition_sessions")
        .selectAll()
        .where("batch_id", "=", batchId)
        .orderBy("created_at", "desc")
        .limit(200)
        .execute(),
      this.database
        .withSchema(SCHEMA)
        .selectFrom("stock_capture_entries")
        .innerJoin("items", "items.id", "stock_capture_entries.item_id")
        .innerJoin("transactions", "transactions.id", "stock_capture_entries.transaction_id")
        .select([
          "items.id as itemId",
          "items.reference as reference",
          "items.name as name",
          "items.unit as unit",
          "transactions.quantity as quantity",
          "stock_capture_entries.created_item as createdItem",
          "stock_capture_entries.committed_at as committedAt",
        ])
        .where("stock_capture_entries.batch_id", "=", batchId)
        .where("stock_capture_entries.status", "=", "Committed")
        .orderBy("stock_capture_entries.committed_at", "desc")
        .limit(200)
        .execute(),
    ]);

    const extras = await loadQueueExtras(this.database, sessions);

    return {
      id: batch.id,
      status: batch.status,
      label: batch.label,
      defaultLocationId: batch.default_location_id,
      createdAt: batch.created_at.toISOString(),
      closedAt: batch.closed_at?.toISOString() ?? null,
      sessions: sessions.map((session) => ({
        ...this.presentSession(session),
        ...(session.review_suggestion === null ? {} : { hasReviewSuggestion: true }),
        ...(extras.get(session.id) ?? { thumbnailUrl: null, bestGuess: null, problem: null }),
      })),
      committedEntryCount: entries.length,
      entries: entries.map((entry) => ({
        itemId: entry.itemId,
        reference: entry.reference,
        name: entry.name,
        unit: entry.unit,
        quantity: entry.quantity,
        createdItem: entry.createdItem ?? false,
        committedAt: (entry.committedAt ?? new Date(0)).toISOString(),
      })),
    };
  }
}

interface SessionRow {
  readonly id: string;
  readonly batch_id: string;
  readonly actor_user_id: string;
  readonly request_hash: string;
  readonly status: RecognitionSessionSummaryView["status"];
  readonly photo_count: number;
  readonly committed_item_id: string | null;
  readonly failure_code: string | null;
  readonly model_manifest: unknown;
  readonly created_at: Date;
  readonly expires_at: Date;
}
