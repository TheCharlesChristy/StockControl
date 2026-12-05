import { createHash, randomUUID } from "node:crypto";

import type { Kysely } from "kysely";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { BackgroundJobEnvelope } from "@stockcontrol/contracts";
import { CorrelationContext, StructuredLogger } from "@stockcontrol/platform";
import { AiError, type AiClient, type AiRequest, type AiResponse } from "@stockcontrol/platform-ai";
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

import type { DownloadedObject, ImageStorage } from "../src/recognition/image-storage";
import { createRecognitionHandler } from "../src/recognition/recognition-handler";
import type { VisualShadow } from "../src/recognition/visual-shadow";

const REQUEST_HASH = "a".repeat(64);

const aiAnswer = (body: unknown): AiResponse => ({
  text: JSON.stringify(body),
  toolCalls: [],
  finishReason: "stop",
  usage: { inputTokens: 1_000, cachedInputTokens: 0, outputTokens: 100 },
  estimatedCostMicroUsd: 750,
  priced: true,
});

/** A provider stand-in. `answer` sees the request, so it can name an item by what was offered. */
const fakeAi = (
  answer: (request: AiRequest) => unknown,
): {
  readonly client: AiClient;
  readonly complete: ReturnType<typeof vi.fn<(request: AiRequest) => Promise<AiResponse>>>;
} => {
  const complete = vi
    .fn<(request: AiRequest) => Promise<AiResponse>>()
    .mockImplementation((request) => Promise.resolve(aiAnswer(answer(request))));
  return { client: { complete } as unknown as AiClient, complete };
};

const offeredCatalogue = (request: AiRequest): { n: number; name: string }[] => {
  const content = (request.messages[1] as unknown as { content: { text?: string }[] }).content;
  return (
    JSON.parse((content[0]?.text ?? "").replace("Evidence: ", "")) as {
      catalogue: { n: number; name: string }[];
    }
  ).catalogue;
};

const reading = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  photographs: [{ photograph: 1, textLines: ["ACME", "T-100"], codes: [], category: "Fitting" }],
  identified: true,
  catalogueNumber: null,
  manufacturer: "Acme",
  name: "Acme T-100 tee",
  partNumber: "T-100",
  barcode: null,
  variantAttributes: [{ label: "size", value: "22mm" }],
  evidencePhotographs: [1],
  ...overrides,
});

class FakeImageStorage implements ImageStorage {
  private readonly objects = new Map<string, DownloadedObject>();

  public put(key: string, bytes: Buffer, mediaType = "image/jpeg"): void {
    this.objects.set(key, { bytes, mediaType });
  }

  public async getObject(key: string): Promise<DownloadedObject> {
    const object = this.objects.get(key);
    if (object === undefined) throw new Error(`No fake object for ${key}`);
    return Promise.resolve(object);
  }

  public async putObject(key: string, bytes: Buffer, mediaType: string): Promise<void> {
    this.objects.set(key, { bytes, mediaType });
    return Promise.resolve();
  }

  public async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }
}

const silentLogger = (): StructuredLogger =>
  new StructuredLogger(new CorrelationContext(), "worker-test", { write: () => undefined });

describe.sequential("recognition handler", () => {
  let migrator: Kysely<StockControlDatabase>;
  let database: Kysely<StockControlDatabase>;
  const createdUserIds: string[] = [];
  const createdBatchIds: string[] = [];
  const createdItemIds: string[] = [];

  const insertUser = async (): Promise<string> => {
    const id = randomUUID();
    await database
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("users")
      .values({
        id,
        username: `worker.${id.slice(0, 23)}`,
        email: `${id}@example.invalid`,
        display_name: "Recognition Handler Test User",
        role: "Office",
        password_hash: "not-a-real-hash",
      })
      .execute();
    createdUserIds.push(id);
    return id;
  };

  const insertBatch = async (actorUserId: string): Promise<string> => {
    const id = randomUUID();
    await database
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("stock_capture_batches")
      .values({ id, actor_user_id: actorUserId, request_hash: REQUEST_HASH })
      .execute();
    createdBatchIds.push(id);
    return id;
  };

  const insertSession = async (input: {
    readonly batchId: string;
    readonly actorUserId: string;
    readonly status: string;
    readonly photoCount: number;
    readonly localCodes?: readonly { value: string; symbology: string }[];
  }): Promise<string> => {
    const id = randomUUID();
    await database
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("stock_recognition_sessions")
      .values({
        id,
        batch_id: input.batchId,
        actor_user_id: input.actorUserId,
        request_hash: REQUEST_HASH,
        status: input.status as never,
        photo_count: input.photoCount,
        local_codes: JSON.stringify(input.localCodes ?? []),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1_000),
      })
      .execute();
    return id;
  };

  const insertImage = async (input: {
    readonly sessionId: string;
    readonly ordinal: number;
    readonly bytes: Buffer;
    readonly correctDigest: boolean;
  }): Promise<string> => {
    const id = randomUUID();
    const realDigest = createHash("sha256").update(input.bytes).digest("hex");
    const declaredDigest = input.correctDigest ? realDigest : "f".repeat(64);
    await database
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("stock_recognition_images")
      .values({
        id,
        session_id: input.sessionId,
        ordinal: input.ordinal,
        object_key: `stock-capture/${input.sessionId}/${String(input.ordinal)}`,
        sha256: declaredDigest,
        media_type: "image/jpeg",
        byte_length: input.bytes.length,
        width: 100,
        height: 100,
        delete_after: new Date(Date.now() + 24 * 60 * 60 * 1_000),
      })
      .execute();
    return id;
  };

  const sessionStatus = async (sessionId: string): Promise<string> => {
    const row = await database
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("stock_recognition_sessions")
      .select(["status", "failure_code"])
      .where("id", "=", sessionId)
      .executeTakeFirstOrThrow();
    return row.status;
  };

  const sessionModelManifest = async (sessionId: string): Promise<unknown> => {
    const row = await database
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("stock_recognition_sessions")
      .select("model_manifest")
      .where("id", "=", sessionId)
      .executeTakeFirstOrThrow();
    return row.model_manifest;
  };

  const imageStatus = async (imageId: string): Promise<string> => {
    const row = await database
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("stock_recognition_images")
      .select(["status"])
      .where("id", "=", imageId)
      .executeTakeFirstOrThrow();
    return row.status;
  };

  const candidatesFor = async (
    sessionId: string,
  ): Promise<
    readonly { readonly rank: number; readonly kind: string; readonly item_id: string | null }[]
  > =>
    database
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("stock_recognition_candidates")
      .select(["rank", "kind", "item_id"])
      .where("session_id", "=", sessionId)
      .orderBy("rank")
      .execute();

  const runHandler = (
    imageStorage: ImageStorage,
    sessionId: string,
    ai?: AiClient,
    visualShadow?: VisualShadow,
  ): Promise<void> => {
    const handler = createRecognitionHandler({
      database,
      imageStorage,
      configuration: {
        braveSearchApiKey: undefined,
        webFetchTimeoutMilliseconds: 1_000,
        recognitionCoreUrl: undefined,
        recognitionCoreTimeoutMilliseconds: 1_000,
        recognitionServiceWakeMilliseconds: 1_000,
      },
      ai,
      logger: silentLogger(),
      visualShadow,
    });
    const job: BackgroundJobEnvelope<{ readonly sessionId: string }> = {
      id: randomUUID(),
      type: "Recognize",
      payload: { sessionId },
      attempt: 1,
      createdAt: new Date().toISOString(),
    };
    return handler(job);
  };

  beforeAll(async () => {
    const workerConfiguration = loadWorkerDatabaseConfiguration();
    migrator = createMigratorDatabase(loadMigratorDatabaseConfiguration());
    await runMigrations(migrator, {
      runtimeRole: databaseRoleFromConnectionString(workerConfiguration.connectionString),
    });
    database = createRuntimeDatabase(workerConfiguration);
  });

  afterEach(async () => {
    if (createdBatchIds.length > 0) {
      const sessions = await migrator
        .withSchema(STOCKCONTROL_SCHEMA)
        .selectFrom("stock_recognition_sessions")
        .select(["id"])
        .where("batch_id", "in", createdBatchIds)
        .execute();
      const sessionIds = sessions.map((row) => row.id);
      if (sessionIds.length > 0) {
        await migrator
          .withSchema(STOCKCONTROL_SCHEMA)
          .deleteFrom("stock_recognition_candidates")
          .where("session_id", "in", sessionIds)
          .execute();
        await migrator
          .withSchema(STOCKCONTROL_SCHEMA)
          .deleteFrom("stock_recognition_images")
          .where("session_id", "in", sessionIds)
          .execute();
        await migrator
          .withSchema(STOCKCONTROL_SCHEMA)
          .deleteFrom("stock_recognition_sessions")
          .where("id", "in", sessionIds)
          .execute();
      }
      await migrator
        .withSchema(STOCKCONTROL_SCHEMA)
        .deleteFrom("stock_capture_batches")
        .where("id", "in", createdBatchIds)
        .execute();
      createdBatchIds.length = 0;
    }
    if (createdItemIds.length > 0) {
      await migrator
        .withSchema(STOCKCONTROL_SCHEMA)
        .deleteFrom("items")
        .where("id", "in", createdItemIds)
        .execute();
      createdItemIds.length = 0;
    }
    if (createdUserIds.length > 0) {
      await migrator
        .withSchema(STOCKCONTROL_SCHEMA)
        .deleteFrom("users")
        .where("id", "in", createdUserIds)
        .execute();
      createdUserIds.length = 0;
    }
  });

  afterAll(async () => {
    await database.destroy();
    await migrator.destroy();
  });

  it("reaches ReviewReady from Queued with a local code but no AI provider configured", async () => {
    const userId = await insertUser();
    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Queued",
      photoCount: 0,
      localCodes: [{ value: "not-a-valid-code", symbology: "Code128" }],
    });

    await runHandler(new FakeImageStorage(), sessionId);

    expect(await sessionStatus(sessionId)).toBe("ReviewReady");
  });

  it("marks the session Failed when there are no images and no local codes", async () => {
    const userId = await insertUser();
    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Queued",
      photoCount: 0,
      localCodes: [],
    });

    await runHandler(new FakeImageStorage(), sessionId);

    expect(await sessionStatus(sessionId)).toBe("Failed");
  });

  it("verifies an image whose downloaded bytes match the declared digest", async () => {
    const userId = await insertUser();
    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Queued",
      photoCount: 1,
    });
    const bytes = Buffer.from("real image bytes");
    const imageId = await insertImage({ sessionId, ordinal: 1, bytes, correctDigest: true });
    const storage = new FakeImageStorage();
    storage.put(`stock-capture/${sessionId}/1`, bytes);

    await runHandler(storage, sessionId);

    expect(await imageStatus(imageId)).toBe("Verified");
    expect(await sessionStatus(sessionId)).toBe("ReviewReady");
    await expect(sessionModelManifest(sessionId)).resolves.toMatchObject({
      stageReports: expect.arrayContaining([
        expect.objectContaining({ stage: "Vlm", outcome: "Unavailable", imageOrdinal: null }),
      ]),
    });
  });

  it("records the photo match beside the other stages without letting it change the outcome", async () => {
    const userId = await insertUser();
    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Queued",
      photoCount: 1,
    });
    const bytes = Buffer.from("real image bytes");
    await insertImage({ sessionId, ordinal: 1, bytes, correctDigest: true });
    const storage = new FakeImageStorage();
    storage.put(`stock-capture/${sessionId}/1`, bytes);
    const shadow = vi.fn<VisualShadow>().mockResolvedValue([
      {
        stage: "VisualExample",
        outcome: "Succeeded",
        imageOrdinal: 1,
        observations: ["Indeterminate NoExamples"],
      },
    ]);

    await runHandler(storage, sessionId, undefined, shadow);

    expect(shadow).toHaveBeenCalledWith(sessionId, [expect.objectContaining({ ordinal: 1 })]);
    expect(await sessionStatus(sessionId)).toBe("ReviewReady");
    expect(await candidatesFor(sessionId)).toEqual([]);
    await expect(sessionModelManifest(sessionId)).resolves.toMatchObject({
      stageReports: expect.arrayContaining([
        expect.objectContaining({ stage: "VisualExample", outcome: "Succeeded" }),
      ]),
    });
  });

  it("does not run the photo match for a session with no photographs", async () => {
    const userId = await insertUser();
    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Queued",
      photoCount: 0,
      localCodes: [{ value: "not-a-valid-code", symbology: "Code128" }],
    });
    const shadow = vi.fn<VisualShadow>().mockResolvedValue([]);

    await runHandler(new FakeImageStorage(), sessionId, undefined, shadow);

    expect(shadow).not.toHaveBeenCalled();
  });

  it("rejects an image whose downloaded bytes do not match the declared digest", async () => {
    const userId = await insertUser();
    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Queued",
      photoCount: 1,
    });
    const bytes = Buffer.from("tampered image bytes");
    const imageId = await insertImage({ sessionId, ordinal: 1, bytes, correctDigest: false });
    const storage = new FakeImageStorage();
    storage.put(`stock-capture/${sessionId}/1`, bytes);

    await runHandler(storage, sessionId);

    expect(await imageStatus(imageId)).toBe("Rejected");
    // No verified image and no local code — the same "nothing to review" path.
    expect(await sessionStatus(sessionId)).toBe("Failed");
  });

  it("does nothing for a session that is not in a processing status", async () => {
    const userId = await insertUser();
    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Cancelled",
      photoCount: 0,
    });

    await runHandler(new FakeImageStorage(), sessionId);

    expect(await sessionStatus(sessionId)).toBe("Cancelled");
  });

  it("does nothing for a session that does not exist", async () => {
    // Only proves the handler returns cleanly rather than throwing; there is
    // no row to assert against.
    await expect(runHandler(new FakeImageStorage(), randomUUID())).resolves.toBeUndefined();
  });

  it("resumes a session left mid-pipeline by a crashed, retried job", async () => {
    const userId = await insertUser();
    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Enriching",
      photoCount: 0,
      localCodes: [{ value: "not-a-valid-code", symbology: "Code128" }],
    });

    await runHandler(new FakeImageStorage(), sessionId);

    expect(await sessionStatus(sessionId)).toBe("ReviewReady");
  });

  it("matches a validated barcode local code against the catalogue and publishes a candidate", async () => {
    const userId = await insertUser();
    const itemId = await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("items")
      .values({
        id: randomUUID(),
        reference: `RH-${randomUUID()}`,
        name: "Recognition Handler Test Item",
        unit: "each",
        barcode: "5012345678900",
      })
      .returning("id")
      .executeTakeFirstOrThrow()
      .then((row) => row.id);
    createdItemIds.push(itemId);

    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Queued",
      photoCount: 0,
      localCodes: [{ value: "5012345678900", symbology: "EAN-13" }],
    });

    await runHandler(new FakeImageStorage(), sessionId);

    expect(await sessionStatus(sessionId)).toBe("ReviewReady");
    const candidates = await candidatesFor(sessionId);
    expect(candidates.some((candidate) => candidate.item_id === itemId)).toBe(true);
  });

  it("writes no candidates for an already-cancelled session", async () => {
    const userId = await insertUser();
    const batchId = await insertBatch(userId);
    const sessionId = await insertSession({
      batchId,
      actorUserId: userId,
      status: "Cancelled",
      photoCount: 0,
      localCodes: [],
    });

    await runHandler(new FakeImageStorage(), sessionId);

    expect(await sessionStatus(sessionId)).toBe("Cancelled");
    expect(await candidatesFor(sessionId)).toEqual([]);
  });

  describe("reading the photographs with the AI provider", () => {
    const sessionWithPhoto = async (): Promise<{
      sessionId: string;
      storage: FakeImageStorage;
      userId: string;
    }> => {
      const userId = await insertUser();
      const batchId = await insertBatch(userId);
      const sessionId = await insertSession({
        batchId,
        actorUserId: userId,
        status: "Queued",
        photoCount: 1,
      });
      const bytes = Buffer.from("real image bytes");
      await insertImage({ sessionId, ordinal: 1, bytes, correctDigest: true });
      const storage = new FakeImageStorage();
      storage.put(`stock-capture/${sessionId}/1`, bytes);
      return { sessionId, storage, userId };
    };

    // One press is one paid call; nothing in the handler may add a second.
    it("makes exactly one provider call, for the person who pressed, and offers a draft for review", async () => {
      const { sessionId, storage, userId } = await sessionWithPhoto();
      const ai = fakeAi(() => reading());

      await runHandler(storage, sessionId, ai.client);

      expect(ai.complete).toHaveBeenCalledTimes(1);
      expect(ai.complete.mock.calls[0]?.[0]).toMatchObject({
        feature: "stock_capture_identify",
        actorUserId: userId,
      });
      expect(await sessionStatus(sessionId)).toBe("ReviewReady");
      const candidates = await candidatesFor(sessionId);
      expect(candidates[0]).toMatchObject({ kind: "ExternalDraft", item_id: null });
      await expect(sessionModelManifest(sessionId)).resolves.toMatchObject({
        suggestedDraft: { manufacturer: "Acme", name: "Acme T-100 tee", partNumber: "T-100" },
        stageReports: expect.arrayContaining([
          expect.objectContaining({
            stage: "Ocr",
            outcome: "Succeeded",
            imageOrdinal: 1,
            observations: ["ACME", "T-100"],
          }),
          expect.objectContaining({ stage: "Vlm", outcome: "Succeeded" }),
        ]),
      });
    });

    it("recognises an item the firm already stocks when the model names it from the offered list", async () => {
      const { sessionId, storage } = await sessionWithPhoto();
      const name = `Reader Test Elbow ${randomUUID().slice(0, 8)}`;
      const itemId = await migrator
        .withSchema(STOCKCONTROL_SCHEMA)
        .insertInto("items")
        .values({ id: randomUUID(), reference: `RT-${randomUUID()}`, name, unit: "each" })
        .returning("id")
        .executeTakeFirstOrThrow()
        .then((row) => row.id);
      createdItemIds.push(itemId);
      // An item nothing has moved yet sorts last, so make sure it is offered.
      const ai = fakeAi((request) => {
        const entry = offeredCatalogue(request).find((candidate) => candidate.name === name);
        return reading({ catalogueNumber: entry?.n ?? null, identified: entry !== undefined });
      });

      await runHandler(storage, sessionId, ai.client);

      expect(
        (await candidatesFor(sessionId)).some((candidate) => candidate.item_id === itemId),
      ).toBe(true);
    });

    // The reading failing must not cost the person the barcode and catalogue
    // evidence they already had, nor spend a second time to try again.
    it.each([
      [new AiError("ai.budget_exhausted", "limit"), /spending limit/u],
      [new AiError("ai.timed_out", "slow"), /took too long/u],
      // The reported staging failure: the key had expired, and the line said only
      // that the request was "refused", so nobody knew to replace the key.
      [
        new AiError("ai.provider_rejected", "no", 401, "expired_secret_key, invalid_request_error"),
        /API key has expired \(error 401: expired_secret_key, invalid_request_error\).*replace the key/u,
      ],
      [new AiError("ai.provider_rejected", "no", 401), /did not accept the API key \(error 401\)/u],
      [
        new AiError("ai.provider_rejected", "no", 404, "model_not_found"),
        /does not know the model/u,
      ],
      [new AiError("ai.provider_rejected", "no", 400), /refused the request \(error 400\)/u],
      [
        new AiError("ai.rate_limited", "no", 429, "insufficient_quota"),
        /run out of credit \(error 429: insufficient_quota\)/u,
      ],
      [new AiError("ai.rate_limited", "no", 429), /busy \(error 429\)/u],
      [new AiError("ai.unreachable", "down"), /could not be reached/u],
      [new Error("socket hang up"), /could not complete/u],
    ])(
      "still reaches review, saying so, when the provider call fails (%s)",
      async (failure, note) => {
        const { sessionId, storage } = await sessionWithPhoto();
        const complete = vi
          .fn<(request: AiRequest) => Promise<AiResponse>>()
          .mockRejectedValue(failure);

        await runHandler(storage, sessionId, { complete } as unknown as AiClient);

        expect(complete).toHaveBeenCalledTimes(1);
        expect(await sessionStatus(sessionId)).toBe("ReviewReady");
        const manifest = (await sessionModelManifest(sessionId)) as {
          stageReports: { stage: string; outcome: string; observations: string[] }[];
        };
        const report = manifest.stageReports.find((entry) => entry.stage === "Vlm");
        expect(report).toMatchObject({ outcome: "Unavailable" });
        expect(report?.observations[0]).toMatch(note);
      },
    );

    it("says an unusable answer was unusable, and still reaches review", async () => {
      const { sessionId, storage } = await sessionWithPhoto();
      const ai = fakeAi(() => ({ nonsense: true }));

      await runHandler(storage, sessionId, ai.client);

      expect(ai.complete).toHaveBeenCalledTimes(1);
      expect(await sessionStatus(sessionId)).toBe("ReviewReady");
      await expect(sessionModelManifest(sessionId)).resolves.toMatchObject({
        stageReports: [
          expect.objectContaining({
            stage: "Vlm",
            observations: ["The AI gave an answer that could not be used. Try again."],
          }),
        ],
      });
    });

    it("does not call the provider for a session with no photographs, only a scan", async () => {
      const userId = await insertUser();
      const batchId = await insertBatch(userId);
      const sessionId = await insertSession({
        batchId,
        actorUserId: userId,
        status: "Queued",
        photoCount: 0,
        localCodes: [{ value: "5012345678900", symbology: "EAN-13" }],
      });
      const ai = fakeAi(() => reading());

      await runHandler(new FakeImageStorage(), sessionId, ai.client);

      expect(ai.complete).not.toHaveBeenCalled();
      expect(await sessionStatus(sessionId)).toBe("ReviewReady");
    });
  });
});
