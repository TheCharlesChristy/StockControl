import { createHash, randomUUID } from "node:crypto";

import type { Kysely, Selectable } from "kysely";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { CorrelationContext, StructuredLogger } from "@stockcontrol/platform";
import {
  createMigratorDatabase,
  createRuntimeDatabase,
  databaseRoleFromConnectionString,
  loadMigratorDatabaseConfiguration,
  loadWorkerDatabaseConfiguration,
  runMigrations,
  STOCKCONTROL_SCHEMA,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";

import type { AnalyseSessionResult } from "../src/recognition/core-client";
import type { DownloadedObject, ImageStorage } from "../src/recognition/image-storage";
import {
  createItemPhotoEnroller,
  enrolItemPhotos,
  type ItemPhotoEnrolmentDependencies,
} from "../src/recognition/item-photo-enrolment";
import { decodeFloat16Buffer } from "../src/recognition/visual-index";

const MODEL = "test-model@1";

describe.sequential("enrolling item photographs as match references", () => {
  let migrator: Kysely<StockControlDatabase>;
  let database: Kysely<StockControlDatabase>;
  let userId: string;
  const itemIds: string[] = [];
  const objectKeys: string[] = [];
  const silent = new StructuredLogger(new CorrelationContext(), "worker-test", {
    write: () => undefined,
  });

  const stored = new Map<string, Buffer>();
  const imageStorage: ImageStorage = {
    getObject: (key) => {
      const bytes = stored.get(key);
      return bytes === undefined
        ? Promise.reject(new Error("no such object"))
        : Promise.resolve<DownloadedObject>({ bytes, mediaType: "image/jpeg" });
    },
    putObject: () => Promise.resolve(),
    deleteObject: () => Promise.resolve(),
  };

  const embedding = (vector: readonly number[]): AnalyseSessionResult => ({
    requestId: "r",
    modelManifestVersion: "m",
    photoResults: [
      { imageOrdinal: 1, embedding: { modelRevision: MODEL, vector } },
    ] as unknown as AnalyseSessionResult["photoResults"],
  });

  const insertItem = async (): Promise<string> => {
    const id = randomUUID();
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("items")
      .values({ id, reference: `ENR-${id}`, name: "Enrolment Test Item", unit: "each" })
      .execute();
    itemIds.push(id);
    return id;
  };

  const insertPhoto = async (itemId: string, bytes: Buffer, digest?: string): Promise<string> => {
    const objectKey = `item-photos/${randomUUID()}`;
    stored.set(objectKey, bytes);
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("item_photos")
      .values({
        id: randomUUID(),
        item_id: itemId,
        object_key: objectKey,
        original_file_name: "p.jpg",
        media_type: "image/jpeg",
        byte_length: bytes.length,
        sha256: digest ?? createHash("sha256").update(bytes).digest("hex"),
        display_order: 0,
        created_by_user_id: userId,
      })
      .execute();
    objectKeys.push(objectKey);
    return objectKey;
  };

  const examplesFor = (
    itemId: string,
  ): Promise<readonly Selectable<StockControlDatabase["item_visual_examples"]>[]> =>
    database
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("item_visual_examples")
      .selectAll()
      .where("item_id", "=", itemId)
      .execute();

  const dependencies = (
    analyseSession: ItemPhotoEnrolmentDependencies["core"]["analyseSession"],
    ready = true,
  ): ItemPhotoEnrolmentDependencies => ({
    database,
    imageStorage,
    logger: silent,
    core: { analyseSession },
    wake: () => Promise.resolve({ ready, attempts: 1, waitedMilliseconds: 0 }),
  });

  beforeAll(async () => {
    const workerConfiguration = loadWorkerDatabaseConfiguration();
    migrator = createMigratorDatabase(loadMigratorDatabaseConfiguration());
    await runMigrations(migrator, {
      runtimeRole: databaseRoleFromConnectionString(workerConfiguration.connectionString),
    });
    database = createRuntimeDatabase(workerConfiguration);
    userId = randomUUID();
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("users")
      .values({
        id: userId,
        username: `enrol.${userId.slice(0, 24)}`,
        email: `${userId}@example.invalid`,
        display_name: "Enrolment Test User",
        role: "Office",
        password_hash: "not-a-real-hash",
      })
      .execute();
  });

  afterEach(async () => {
    stored.clear();
    if (itemIds.length > 0) {
      await migrator
        .withSchema(STOCKCONTROL_SCHEMA)
        .deleteFrom("item_visual_examples")
        .where("item_id", "in", itemIds)
        .execute();
      await migrator
        .withSchema(STOCKCONTROL_SCHEMA)
        .deleteFrom("item_photos")
        .where("item_id", "in", itemIds)
        .execute();
      await migrator
        .withSchema(STOCKCONTROL_SCHEMA)
        .deleteFrom("items")
        .where("id", "in", itemIds)
        .execute();
      itemIds.length = 0;
    }
  });

  afterAll(async () => {
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .deleteFrom("users")
      .where("id", "=", userId)
      .execute();
    await database.destroy();
    await migrator.destroy();
  });

  it("turns an item photograph into a live reference, credited to whoever attached it", async () => {
    const itemId = await insertItem();
    const objectKey = await insertPhoto(itemId, Buffer.from("photo one"));
    const analyseSession = vi.fn().mockResolvedValue(embedding([1, 0.5, 0, 0.25]));

    const result = await enrolItemPhotos({ ...dependencies(analyseSession), batchSize: 100 });

    expect(result.enrolled).toBeGreaterThanOrEqual(1);
    const [example] = await examplesFor(itemId);
    expect(example).toMatchObject({
      embedding_model: MODEL,
      crop_object_key: objectKey,
      verified_by_user_id: userId,
      source_session_id: null,
      retired_at: null,
    });
    expect([...decodeFloat16Buffer(example?.embedding as Buffer)]).toEqual([1, 0.5, 0, 0.25]);
  });

  it("enrols a photograph once, however often it runs", async () => {
    const itemId = await insertItem();
    await insertPhoto(itemId, Buffer.from("photo one"));
    const analyseSession = vi.fn().mockResolvedValue(embedding([1, 0]));

    await enrolItemPhotos({ ...dependencies(analyseSession), batchSize: 100 });
    await enrolItemPhotos({ ...dependencies(analyseSession), batchSize: 100 });

    expect(await examplesFor(itemId)).toHaveLength(1);
  });

  // The core sleeps to save money, so a quiet sweep must not nudge it awake.
  it("does not wake the core when there is nothing to enrol", async () => {
    const itemId = await insertItem();
    await insertPhoto(itemId, Buffer.from("photo one"));
    await enrolItemPhotos({
      ...dependencies(vi.fn().mockResolvedValue(embedding([1, 0]))),
      batchSize: 100,
    });
    const wake = vi.fn().mockResolvedValue({ ready: true, attempts: 1, waitedMilliseconds: 0 });

    const result = await enrolItemPhotos({ ...dependencies(vi.fn()), wake, batchSize: 100 });

    expect(result.enrolled).toBe(0);
    expect(wake).not.toHaveBeenCalled();
  });

  it("leaves photographs waiting when the core does not wake", async () => {
    const itemId = await insertItem();
    await insertPhoto(itemId, Buffer.from("photo one"));
    const analyseSession = vi.fn();

    const result = await enrolItemPhotos({
      ...dependencies(analyseSession, false),
      batchSize: 100,
    });

    expect(result.enrolled).toBe(0);
    expect(analyseSession).not.toHaveBeenCalled();
    expect(await examplesFor(itemId)).toHaveLength(0);
  });

  it("skips a photograph whose stored bytes no longer match, and carries on with the rest", async () => {
    const itemId = await insertItem();
    await insertPhoto(itemId, Buffer.from("tampered"), "0".repeat(64));
    const goodItem = await insertItem();
    await insertPhoto(goodItem, Buffer.from("good"));
    const analyseSession = vi.fn().mockResolvedValue(embedding([1, 0]));

    await enrolItemPhotos({ ...dependencies(analyseSession), batchSize: 100 });

    expect(await examplesFor(itemId)).toHaveLength(0);
    expect(await examplesFor(goodItem)).toHaveLength(1);
  });

  it("skips a photograph that cannot be fetched or embedded, and carries on", async () => {
    const missing = await insertItem();
    const missingKey = await insertPhoto(missing, Buffer.from("will vanish"));
    stored.delete(missingKey);
    const noVector = await insertItem();
    await insertPhoto(noVector, Buffer.from("no vector"));
    const fine = await insertItem();
    await insertPhoto(fine, Buffer.from("fine"));
    const analyseSession = vi.fn().mockImplementation((_id: string, images: { bytes: Buffer }[]) =>
      Promise.resolve(
        images[0]?.bytes.toString() === "no vector"
          ? {
              requestId: "r",
              modelManifestVersion: "m",
              photoResults: [{ imageOrdinal: 1, embedding: null }],
            }
          : embedding([0, 1]),
      ),
    );

    await enrolItemPhotos({ ...dependencies(analyseSession), batchSize: 100 });

    expect(await examplesFor(missing)).toHaveLength(0);
    expect(await examplesFor(noVector)).toHaveLength(0);
    expect(await examplesFor(fine)).toHaveLength(1);
  });

  it("names a non-Error failure as Unknown and carries on", async () => {
    const itemId = await insertItem();
    await insertPhoto(itemId, Buffer.from("photo"));
    const analyseSession = vi.fn().mockRejectedValue("boom");

    await expect(
      enrolItemPhotos({ ...dependencies(analyseSession), batchSize: 100 }),
    ).resolves.toMatchObject({ enrolled: 0 });
  });

  it("retires a reference when its photograph is deleted, and keeps the row", async () => {
    const itemId = await insertItem();
    const objectKey = await insertPhoto(itemId, Buffer.from("photo one"));
    const analyseSession = vi.fn().mockResolvedValue(embedding([1, 0]));
    await enrolItemPhotos({ ...dependencies(analyseSession), batchSize: 100 });

    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .deleteFrom("item_photos")
      .where("object_key", "=", objectKey)
      .execute();
    const result = await enrolItemPhotos({ ...dependencies(analyseSession), batchSize: 100 });

    expect(result.retired).toBeGreaterThanOrEqual(1);
    const [example] = await examplesFor(itemId);
    expect(example?.retired_at).not.toBeNull();
  });

  it("does not retire a reference that did not come from an item photograph", async () => {
    const itemId = await insertItem();
    await database
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("item_visual_examples")
      .values({
        id: randomUUID(),
        item_id: itemId,
        embedding: Buffer.alloc(4),
        embedding_model: MODEL,
        crop_object_key: null,
        source_session_id: null,
        source_image_id: null,
        verified_by_user_id: userId,
        quality_score: 1,
        retired_at: null,
      })
      .execute();

    await enrolItemPhotos({ ...dependencies(vi.fn()), batchSize: 1 });

    const [example] = await examplesFor(itemId);
    expect(example?.retired_at).toBeNull();
  });

  it("runs one sweep at a time", async () => {
    const itemId = await insertItem();
    await insertPhoto(itemId, Buffer.from("photo one"));
    let release: () => void = () => undefined;
    const analyseSession = vi.fn().mockImplementation(
      () =>
        new Promise<AnalyseSessionResult>((resolve) => {
          release = () => {
            resolve(embedding([1, 0]));
          };
        }),
    );
    const sweep = createItemPhotoEnroller({ ...dependencies(analyseSession), batchSize: 100 });

    const first = sweep();
    await vi.waitFor(() => expect(analyseSession).toHaveBeenCalled());
    await sweep();
    expect(analyseSession).toHaveBeenCalledTimes(1);
    release();
    await first;
    await sweep();
  });
});
