import { createHash, randomUUID } from "node:crypto";

import type { Kysely } from "kysely";

import type { StructuredLogger } from "@stockcontrol/platform";
import type { STOCKCONTROL_SCHEMA, StockControlDatabase } from "@stockcontrol/platform-database";

import type { ImageStorage } from "./image-storage";
import type { VisualShadowDependencies } from "./visual-shadow";
import { encodeFloat16Buffer } from "./visual-index";

/*
 * Builds the index the own-photo match searches, from photographs people have
 * already attached to items. An item photo is a person's own statement that
 * "this is what that item looks like", so it needs no further confirmation to
 * be a reference.
 *
 * The photo's object key is the link between the two tables: it is unique on
 * both sides, so a photo is enrolled at most once however often this runs, and
 * a deleted photo can be found by its key no longer existing.
 */

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";

/** A bounded batch per heartbeat keeps one sweep short and the core's memory load brief. */
const DEFAULT_BATCH = 5;

export interface ItemPhotoEnrolmentDependencies {
  readonly database: Kysely<StockControlDatabase>;
  readonly imageStorage: ImageStorage;
  readonly core: VisualShadowDependencies["core"];
  readonly wake: VisualShadowDependencies["wake"];
  readonly logger: StructuredLogger;
  readonly batchSize?: number;
}

export interface ItemPhotoEnrolmentResult {
  readonly enrolled: number;
  readonly retired: number;
}

/**
 * Examples whose photograph has been deleted stop counting. They are retired,
 * not deleted, so an earlier decision can still be traced to what it saw.
 * Only examples enrolled from item photos are touched: a session-sourced
 * example keeps its own lifecycle.
 */
const retireOrphans = async (database: Kysely<StockControlDatabase>): Promise<number> => {
  const result = await database
    .withSchema(SCHEMA)
    .updateTable("item_visual_examples")
    .set({ retired_at: new Date() })
    .where("retired_at", "is", null)
    .where("source_session_id", "is", null)
    .where("crop_object_key", "is not", null)
    .where((builder) =>
      builder.not(
        builder.exists(
          builder
            .selectFrom("item_photos")
            .select("item_photos.id")
            .whereRef("item_photos.object_key", "=", "item_visual_examples.crop_object_key"),
        ),
      ),
    )
    .executeTakeFirst();
  return Number(result.numUpdatedRows);
};

export const enrolItemPhotos = async (
  dependencies: ItemPhotoEnrolmentDependencies,
): Promise<ItemPhotoEnrolmentResult> => {
  const { database, imageStorage, core, wake, logger } = dependencies;
  const retired = await retireOrphans(database);

  const waiting = await database
    .withSchema(SCHEMA)
    .selectFrom("item_photos")
    .select([
      "item_photos.item_id as itemId",
      "item_photos.object_key as objectKey",
      "item_photos.sha256 as sha256",
      "item_photos.created_by_user_id as userId",
    ])
    .where((builder) =>
      builder.not(
        builder.exists(
          builder
            .selectFrom("item_visual_examples")
            .select("item_visual_examples.id")
            .whereRef("item_visual_examples.crop_object_key", "=", "item_photos.object_key"),
        ),
      ),
    )
    .orderBy("item_photos.created_at")
    .limit(dependencies.batchSize ?? DEFAULT_BATCH)
    .execute();

  // Nothing to do means the core is not woken: it sleeps to save money, and a
  // heartbeat that nudged it every minute would defeat that.
  if (waiting.length === 0) return { enrolled: 0, retired };

  if (!(await wake()).ready) {
    logger.log({ event: "recognition.enrolment_core_asleep", waiting: waiting.length });
    return { enrolled: 0, retired };
  }

  let enrolled = 0;
  for (const photo of waiting) {
    /*
     * One bad photograph is skipped, not fatal, but it is retried on the next
     * sweep because nothing records the failure. A full batch of permanently
     * unreadable photographs would therefore starve the rest; accepted, since
     * photos are validated on upload and a log line names the key each time.
     */
    try {
      const downloaded = await imageStorage.getObject(photo.objectKey);
      if (createHash("sha256").update(downloaded.bytes).digest("hex") !== photo.sha256) {
        logger.error({ event: "recognition.enrolment_digest_mismatch", key: photo.objectKey });
        continue;
      }

      const analysed = await core.analyseSession(randomUUID(), [
        { ordinal: 1, bytes: downloaded.bytes, mediaType: downloaded.mediaType },
      ]);
      const embedding = analysed.photoResults[0]?.embedding ?? null;
      if (embedding === null) {
        logger.error({ event: "recognition.enrolment_no_embedding", key: photo.objectKey });
        continue;
      }

      const inserted = await database
        .withSchema(SCHEMA)
        .insertInto("item_visual_examples")
        .values({
          id: randomUUID(),
          item_id: photo.itemId,
          embedding: encodeFloat16Buffer(embedding.vector),
          embedding_model: embedding.modelRevision,
          crop_object_key: photo.objectKey,
          source_session_id: null,
          source_image_id: null,
          verified_by_user_id: photo.userId,
          quality_score: 1,
          retired_at: null,
        })
        .onConflict((conflict) =>
          conflict.column("crop_object_key").where("crop_object_key", "is not", null).doNothing(),
        )
        .executeTakeFirst();
      enrolled += Number(inserted.numInsertedOrUpdatedRows ?? 0);
    } catch (error: unknown) {
      logger.error({
        event: "recognition.enrolment_failed",
        key: photo.objectKey,
        errorName: error instanceof Error ? error.name : "Unknown",
      });
    }
  }

  if (enrolled > 0 || retired > 0) {
    logger.log({ event: "recognition.enrolment", enrolled, retired });
  }
  return { enrolled, retired };
};

/**
 * One sweep at a time: a heartbeat that fires while the last sweep is still
 * waiting on a slow core must not start a second one over the same photos.
 */
export const createItemPhotoEnroller = (
  dependencies: ItemPhotoEnrolmentDependencies,
): (() => Promise<void>) => {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await enrolItemPhotos(dependencies);
    } finally {
      running = false;
    }
  };
};
