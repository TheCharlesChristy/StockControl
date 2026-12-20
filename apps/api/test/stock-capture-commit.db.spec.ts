import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type {
  CaptureIntakeSummary,
  CommitCaptureEntryResponse,
  RecognitionSessionSummaryView,
  StockCaptureBatchView,
} from "@stockcontrol/contracts";
import {
  createMigratorDatabase,
  loadMigrationDatabaseRoles,
  loadMigratorDatabaseConfiguration,
  runMigrations,
  STOCKCONTROL_SCHEMA,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hashPassword } from "../src/auth/password";

/*
 * Atomic commit, specification section 12: `StockCaptureService.commitEntry`
 * owns one transaction across the extracted `createItemInTransaction` and
 * `receiveInTransaction` writers. These tests exist because none of that is
 * true unless proven against a real PostgreSQL — a mocked query builder would
 * assert the SQL this code writes, not that it actually commits atomically,
 * rolls back cleanly, or serialises against a concurrent batch close.
 */
process.env.STOCK_CAPTURE_ENABLED = "true";
process.env.FLOOR_PLAN_S3_ENDPOINT ??= "http://127.0.0.1:9000";
process.env.FLOOR_PLAN_S3_BUCKET ??= "stockcontrol-test";
process.env.FLOOR_PLAN_S3_REGION ??= "us-east-1";
process.env.FLOOR_PLAN_S3_ACCESS_KEY ??= "test-access-key";
process.env.FLOOR_PLAN_S3_SECRET_KEY ??= "test-secret-key";
process.env.FLOOR_PLAN_S3_URL_STYLE ??= "path";

const PASSWORD = "integration-password";

interface Actor {
  readonly id: string;
  readonly username: string;
  readonly cookie: string;
}

const ACTIVE_ITEM_BARCODE = "5901234123457";

let app: NestFastifyApplication;
let migrator: Kysely<StockControlDatabase>;
let office: Actor;
let otherOffice: Actor;
let activeItemId: string;
let storeLocationId: string;
let inactiveLocationId: string;

const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
  migrator.withSchema(STOCKCONTROL_SCHEMA);

async function signIn(username: string): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/sign-in",
    payload: { username, password: PASSWORD },
  });
  const cookie = response.cookies.find((candidate) => candidate.name === "stockcontrol.session");
  expect(cookie, `sign-in for ${username}: ${response.body}`).toBeDefined();
  return `stockcontrol.session=${cookie?.value ?? ""}`;
}

async function createUser(username: string, role: "Engineer" | "Office" | "Admin"): Promise<Actor> {
  const id = randomUUID();
  await schema()
    .insertInto("users")
    .values({
      id,
      username,
      email: `${username}@example.invalid`,
      display_name: `${role} commit fixture`,
      role,
      password_hash: await hashPassword(PASSWORD),
      is_active: true,
    })
    .execute();
  return { id, username, cookie: await signIn(username) };
}

async function request(
  actor: Actor | null,
  method: "GET" | "POST" | "PATCH",
  url: string,
  payload?: unknown,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const options: InjectOptions = { method, url: `/api/v1${url}` };
  if (actor !== null) options.headers = { cookie: actor.cookie };
  if (payload !== undefined) options.payload = payload as NonNullable<InjectOptions["payload"]>;

  const response = await app.inject(options);
  return {
    status: response.statusCode,
    body: response.body.length === 0 ? undefined : (JSON.parse(response.body) as unknown),
  };
}

async function seedItem(input: {
  readonly reference: string;
  readonly barcode: string | null;
  readonly partNumber?: string | null;
  readonly isActive?: boolean;
}): Promise<string> {
  const id = randomUUID();
  await schema()
    .insertInto("items")
    .values({
      id,
      reference: input.reference,
      name: `${input.reference} test item`,
      unit: "ea",
      barcode: input.barcode,
      part_number: input.partNumber ?? null,
      low_stock_threshold: null,
      is_active: input.isActive ?? true,
    })
    .execute();
  return id;
}

const codeFor = (value: string, ordinal = 1): Record<string, unknown> => ({
  value,
  symbology: "EAN-13",
  imageOrdinal: ordinal,
  readerVersion: "test-reader-1.0",
});

async function openBatch(): Promise<string> {
  const response = await request(office, "POST", "/stock-capture/batches", {
    clientBatchId: randomUUID(),
    defaultLocationId: null,
  });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return (response.body as { readonly batch: StockCaptureBatchView }).batch.id;
}

/**
 * A review-ready session with a real published candidate. The recognition
 * worker is not running in this suite, so the worker's output is seeded after
 * exercising the API's photograph-required start-session boundary.
 */
async function reviewReadySessionForActiveItem(
  batchId: string,
): Promise<{ readonly sessionId: string; readonly candidateId: string }> {
  const response = await request(office, "POST", "/stock-capture/sessions", {
    clientSessionId: randomUUID(),
    batchId,
    photoCount: 1,
    localCodes: [codeFor(ACTIVE_ITEM_BARCODE)],
  });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  const sessionId = (response.body as { readonly session: RecognitionSessionSummaryView }).session
    .id;
  const candidateId = randomUUID();

  await schema()
    .insertInto("stock_recognition_candidates")
    .values({
      id: candidateId,
      session_id: sessionId,
      rank: 1,
      kind: "InternalItem",
      item_id: activeItemId,
      identity: JSON.stringify({ itemId: activeItemId, barcode: ACTIVE_ITEM_BARCODE }),
      confidence_band: "Strong",
      fusion_score: 1,
      evidence: JSON.stringify([]),
      model_manifest: JSON.stringify({ pipeline: "integration-test" }),
    })
    .execute();
  await schema()
    .updateTable("stock_recognition_sessions")
    .set({ status: "ReviewReady" })
    .where("id", "=", sessionId)
    .execute();

  return { sessionId, candidateId };
}

/**
 * No barcode and no worker running in this suite, so a session that must
 * reach `ReviewReady` without a candidate is moved there directly — the same
 * shortcut `stock-capture.db.spec.ts` uses for expiry, applied to status.
 */
async function reviewReadySessionWithoutCandidate(batchId: string): Promise<string> {
  const response = await request(office, "POST", "/stock-capture/sessions", {
    clientSessionId: randomUUID(),
    batchId,
    photoCount: 1,
    localCodes: [],
  });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  const sessionId = (response.body as { readonly session: RecognitionSessionSummaryView }).session
    .id;

  await schema()
    .updateTable("stock_recognition_sessions")
    .set({ status: "ReviewReady" })
    .where("id", "=", sessionId)
    .execute();

  return sessionId;
}

const newItemSelection = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: "NewItem",
  candidateId: null,
  reference: null,
  name: `Captured widget ${randomUUID()}`,
  unit: "ea",
  barcode: null,
  partNumber: null,
  ...overrides,
});

describe("assisted stock capture: commitEntry", () => {
  beforeAll(async () => {
    const { createApiApplication } = await import("../src/bootstrap");

    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });

    await schema().deleteFrom("recognition_feedback").execute();
    await schema().deleteFrom("stock_capture_entries").execute();
    await schema().deleteFrom("item_visual_examples").execute();
    await schema().deleteFrom("stock_recognition_jobs").execute();
    await schema().deleteFrom("stock_recognition_candidates").execute();
    await schema().deleteFrom("stock_recognition_images").execute();
    await schema().deleteFrom("stock_recognition_sessions").execute();
    await schema().deleteFrom("stock_capture_batches").execute();
    await schema().deleteFrom("transactions").execute();
    await schema().deleteFrom("stock_requests").execute();
    await schema().deleteFrom("reservations").execute();
    await schema().deleteFrom("stock_levels").execute();
    await schema().deleteFrom("item_photos").execute();
    await schema().deleteFrom("items").execute();
    await schema().deleteFrom("van_assignments").execute();
    await schema().deleteFrom("van_levels").execute();
    await schema().deleteFrom("locations").execute();
    await schema().deleteFrom("security_events").execute();
    await schema().deleteFrom("audit_events").execute();
    await schema().deleteFrom("sessions").execute();
    await schema().deleteFrom("alert_preferences").execute();
    await schema().deleteFrom("alerts").execute();
    await schema().deleteFrom("users").execute();

    app = await createApiApplication();

    office = await createUser("commit.office", "Office");
    otherOffice = await createUser("commit.other", "Office");

    activeItemId = await seedItem({ reference: "COMMIT-ACTIVE", barcode: ACTIVE_ITEM_BARCODE });

    storeLocationId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeLocationId,
        code: "COMMIT-STORE",
        name: "Commit test store",
        kind: "Store",
        job_id: null,
        is_active: true,
        map_id: null,
        geometry: null,
        derived_parent_id: null,
      })
      .execute();

    inactiveLocationId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: inactiveLocationId,
        code: "COMMIT-CLOSED",
        name: "Closed commit test store",
        kind: "Store",
        job_id: null,
        is_active: false,
        map_id: null,
        geometry: null,
        derived_parent_id: null,
      })
      .execute();
  });

  afterAll(async () => {
    await app.close();

    const actorIds = [office.id, otherOffice.id];
    const capturedSessions = schema()
      .selectFrom("stock_recognition_sessions")
      .select("id")
      .where("actor_user_id", "in", actorIds);
    const capturedBatches = schema()
      .selectFrom("stock_capture_batches")
      .select("id")
      .where("actor_user_id", "in", actorIds);

    await schema()
      .deleteFrom("recognition_feedback")
      .where("session_id", "in", capturedSessions)
      .execute();
    await schema()
      .deleteFrom("stock_capture_entries")
      .where("batch_id", "in", capturedBatches)
      .execute();
    await schema()
      .deleteFrom("stock_recognition_candidates")
      .where("session_id", "in", capturedSessions)
      .execute();
    await schema()
      .deleteFrom("stock_recognition_jobs")
      .where("session_id", "in", capturedSessions)
      .execute();
    await schema()
      .deleteFrom("stock_recognition_sessions")
      .where("actor_user_id", "in", actorIds)
      .execute();
    await schema()
      .deleteFrom("stock_capture_batches")
      .where("actor_user_id", "in", actorIds)
      .execute();
    await schema().deleteFrom("transactions").where("actor_user_id", "in", actorIds).execute();
    await schema().deleteFrom("stock_levels").execute();
    await schema().deleteFrom("items").execute();
    await schema().deleteFrom("locations").execute();
    await schema().deleteFrom("security_events").where("user_id", "in", actorIds).execute();
    await schema().deleteFrom("audit_events").where("actor_user_id", "in", actorIds).execute();
    await schema().deleteFrom("sessions").where("user_id", "in", actorIds).execute();
    await schema().deleteFrom("alert_preferences").execute();
    await schema().deleteFrom("alerts").execute();
    await schema().deleteFrom("users").where("id", "in", actorIds).execute();

    await migrator.destroy();
  });

  it("books only one concurrent opening count for an item at the same shelf", async () => {
    const itemId = await seedItem({ reference: "COMMIT-OPENING", barcode: null });
    const firstBatch = await openBatch();
    const secondBatch = await openBatch();
    const start = async (batchId: string): Promise<string> => {
      const response = await request(office, "POST", "/stock-capture/sessions", {
        manual: true,
        clientSessionId: randomUUID(),
        batchId,
        photoCount: 0,
        localCodes: [],
      });
      expect(response.status).toBe(201);
      return (response.body as { session: RecognitionSessionSummaryView }).session.id;
    };
    const [first, second] = await Promise.all([start(firstBatch), start(secondBatch)]);
    const commit = (batchId: string, sessionId: string): ReturnType<typeof request> =>
      request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
        clientEntryId: sessionId,
        sessionId,
        openingCount: true,
        quantity: "7",
        locationId: storeLocationId,
        selection: { kind: "ExistingItem", itemId, candidateId: null },
      });
    const results = await Promise.all([commit(firstBatch, first), commit(secondBatch, second)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const saved =
      results[0].status === 201
        ? await commit(firstBatch, first)
        : await commit(secondBatch, second);
    expect(saved.status).toBe(201);
    const balances = await schema()
      .selectFrom("stock_levels")
      .select("quantity")
      .where("item_id", "=", itemId)
      .execute();
    expect(balances).toEqual([{ quantity: "7.000" }]);
  });

  it("receives stock against an existing item, writing exactly one entry and one transaction", async () => {
    const batchId = await openBatch();
    const { sessionId, candidateId } = await reviewReadySessionForActiveItem(batchId);
    const clientEntryId = randomUUID();

    const response = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId,
      sessionId,
      selection: { kind: "ExistingItem", itemId: activeItemId, candidateId },
      quantity: "12",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    });

    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const body = response.body as CommitCaptureEntryResponse;
    expect(body.createdItem).toBe(false);
    expect(body.item.id).toBe(activeItemId);
    expect(body.batch.committedEntryCount).toBe(1);

    const entries = await schema()
      .selectFrom("stock_capture_entries")
      .selectAll()
      .where("session_id", "=", sessionId)
      .execute();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.status).toBe("Committed");
    expect(entries[0]?.transaction_id).toBe(body.transactionId);

    const transactions = await schema()
      .selectFrom("transactions")
      .select("id")
      .where("item_id", "=", activeItemId)
      .where("id", "=", body.transactionId)
      .execute();
    expect(transactions).toHaveLength(1);

    const session = await schema()
      .selectFrom("stock_recognition_sessions")
      .select(["status", "committed_item_id"])
      .where("id", "=", sessionId)
      .executeTakeFirstOrThrow();
    expect(session.status).toBe("Committed");
    expect(session.committed_item_id).toBe(activeItemId);

    const feedback = await schema()
      .selectFrom("recognition_feedback")
      .select(["outcome", "selected_rank", "final_item_id"])
      .where("session_id", "=", sessionId)
      .executeTakeFirstOrThrow();
    expect(feedback.outcome).toBe("Accepted");
    expect(feedback.final_item_id).toBe(activeItemId);
  });

  it("creates item, balance, transaction, and feedback atomically for a new item", async () => {
    const batchId = await openBatch();
    const sessionId = await reviewReadySessionWithoutCandidate(batchId);
    const clientEntryId = randomUUID();
    const partNumber = `PN-${randomUUID().slice(0, 8)}`;

    const response = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId,
      sessionId,
      selection: newItemSelection({ partNumber }),
      quantity: "5",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    });

    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const body = response.body as CommitCaptureEntryResponse;
    expect(body.createdItem).toBe(true);

    const items = await schema()
      .selectFrom("items")
      .select(["id", "part_number"])
      .where("id", "=", body.item.id)
      .execute();
    expect(items).toHaveLength(1);
    expect(items[0]?.part_number).toBe(partNumber);

    const levels = await schema()
      .selectFrom("stock_levels")
      .select("quantity")
      .where("item_id", "=", body.item.id)
      .where("location_id", "=", storeLocationId)
      .executeTakeFirstOrThrow();
    expect(Number(levels.quantity)).toBe(5);

    // The similarity model that learned from committed photographs is retired,
    // so nothing is queued for it any more.
    const exemplarJobs = await schema()
      .selectFrom("stock_recognition_jobs")
      .select("job_type")
      .where("session_id", "=", sessionId)
      .where("job_type", "=", "BuildExemplars")
      .execute();
    expect(exemplarJobs).toEqual([]);

    // A committed session no longer needs its photographs — the capture
    // janitor is queued in the same transaction as the receipt itself.
    const deletionJobs = await schema()
      .selectFrom("stock_recognition_jobs")
      .select(["job_type", "deduplication_key"])
      .where("session_id", "=", sessionId)
      .where("job_type", "=", "DeleteObjects")
      .execute();
    expect(deletionJobs).toHaveLength(1);

    const feedback = await schema()
      .selectFrom("recognition_feedback")
      .select("outcome")
      .where("session_id", "=", sessionId)
      .executeTakeFirstOrThrow();
    expect(feedback.outcome).toBe("RejectedAll");
  });

  it("replays an identical commit exactly once, never creating a second item or transaction", async () => {
    const batchId = await openBatch();
    const sessionId = await reviewReadySessionWithoutCandidate(batchId);
    const clientEntryId = randomUUID();
    const payload = {
      clientEntryId,
      sessionId,
      selection: newItemSelection(),
      quantity: "3",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    };

    const first = await request(
      office,
      "POST",
      `/stock-capture/batches/${batchId}/entries`,
      payload,
    );
    expect(first.status).toBe(201);
    const firstBody = first.body as CommitCaptureEntryResponse;

    const second = await request(
      office,
      "POST",
      `/stock-capture/batches/${batchId}/entries`,
      payload,
    );
    expect(second.status).toBe(201);
    const secondBody = second.body as CommitCaptureEntryResponse;

    expect(secondBody.item.id).toBe(firstBody.item.id);
    expect(secondBody.transactionId).toBe(firstBody.transactionId);

    const items = await schema()
      .selectFrom("items")
      .select("id")
      .where("id", "=", firstBody.item.id)
      .execute();
    expect(items).toHaveLength(1);

    const transactions = await schema()
      .selectFrom("transactions")
      .select("id")
      .where("item_id", "=", firstBody.item.id)
      .execute();
    expect(transactions).toHaveLength(1);

    const entries = await schema()
      .selectFrom("stock_capture_entries")
      .select("id")
      .where("id", "=", clientEntryId)
      .execute();
    expect(entries).toHaveLength(1);
  });

  it("refuses the same entry id sent with different details", async () => {
    const batchId = await openBatch();
    const sessionId = await reviewReadySessionWithoutCandidate(batchId);
    const clientEntryId = randomUUID();

    const first = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId,
      sessionId,
      selection: newItemSelection(),
      quantity: "1",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    });
    expect(first.status).toBe(201);

    const second = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId,
      sessionId,
      selection: newItemSelection(),
      quantity: "2",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    });
    expect(second.status).toBe(409);
    expect((second.body as { readonly code: string }).code).toBe("capture.idempotency_conflict");
  });

  it("rolls back entirely when the selected item was archived since the candidate was shown", async () => {
    const batchId = await openBatch();
    const { sessionId, candidateId } = await reviewReadySessionForActiveItem(batchId);

    const archivedId = await seedItem({
      reference: `COMMIT-ARCHIVED-${randomUUID().slice(0, 8)}`,
      barcode: null,
      isActive: false,
    });
    await schema()
      .updateTable("stock_recognition_candidates")
      .set({ item_id: archivedId })
      .where("id", "=", candidateId)
      .execute();

    const response = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId: randomUUID(),
      sessionId,
      selection: { kind: "ExistingItem", itemId: archivedId, candidateId },
      quantity: "1",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    });

    expect(response.status).toBe(422);
    expect((response.body as { readonly code: string }).code).toBe("capture.item_changed");

    /* The whole transaction rolled back: no stray Pending entry, no stock movement. */
    const entries = await schema()
      .selectFrom("stock_capture_entries")
      .select("id")
      .where("session_id", "=", sessionId)
      .execute();
    expect(entries).toHaveLength(0);

    const transactions = await schema()
      .selectFrom("transactions")
      .select("id")
      .where("item_id", "=", archivedId)
      .execute();
    expect(transactions).toHaveLength(0);

    const session = await schema()
      .selectFrom("stock_recognition_sessions")
      .select("status")
      .where("id", "=", sessionId)
      .executeTakeFirstOrThrow();
    expect(session.status).toBe("ReviewReady");
  });

  it("rolls back a newly created item when the receive step itself refuses the quantity", async () => {
    const batchId = await openBatch();
    const sessionId = await reviewReadySessionWithoutCandidate(batchId);
    const partNumber = `PN-ROLLBACK-${randomUUID().slice(0, 8)}`;

    const response = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId: randomUUID(),
      sessionId,
      /* Passes canonicalisation (a well-formed number) but `receive()`'s own
       * decision engine refuses a non-positive quantity — the failure this
       * test needs happens inside the writer, after the item already exists
       * in this transaction, not before it. */
      selection: newItemSelection({ partNumber }),
      quantity: "0",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    });

    expect(response.status, JSON.stringify(response.body)).toBe(422);
    expect((response.body as { readonly code: string }).code).toBe("stock.quantity_not_positive");

    const items = await schema()
      .selectFrom("items")
      .select("id")
      .where("part_number", "=", partNumber)
      .execute();
    expect(items).toHaveLength(0);

    const entries = await schema()
      .selectFrom("stock_capture_entries")
      .select("id")
      .where("session_id", "=", sessionId)
      .execute();
    expect(entries).toHaveLength(0);

    const session = await schema()
      .selectFrom("stock_recognition_sessions")
      .select("status")
      .where("id", "=", sessionId)
      .executeTakeFirstOrThrow();
    expect(session.status).toBe("ReviewReady");
  });

  it("refuses to commit into a location that is not an active store", async () => {
    const batchId = await openBatch();
    const sessionId = await reviewReadySessionWithoutCandidate(batchId);

    const response = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId: randomUUID(),
      sessionId,
      selection: newItemSelection(),
      quantity: "1",
      locationId: inactiveLocationId,
      acknowledgedDuplicatePartNumber: false,
    });

    expect(response.status).toBe(422);
    expect((response.body as { readonly code: string }).code).toBe("capture.location_unavailable");
  });

  it("refuses a batch that has already been completed", async () => {
    const batchId = await openBatch();
    const sessionId = await reviewReadySessionWithoutCandidate(batchId);

    await schema()
      .updateTable("stock_capture_batches")
      .set({ status: "Completed", closed_at: new Date() })
      .where("id", "=", batchId)
      .execute();

    const response = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId: randomUUID(),
      sessionId,
      selection: newItemSelection(),
      quantity: "1",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    });

    expect(response.status).toBe(422);
    expect((response.body as { readonly code: string }).code).toBe("capture.batch_not_open");
  });

  it("refuses a session that has not reached ReviewReady", async () => {
    const batchId = await openBatch();
    const response = await request(office, "POST", `/stock-capture/sessions`, {
      clientSessionId: randomUUID(),
      batchId,
      photoCount: 1,
      localCodes: [],
    });
    const sessionId = (response.body as { readonly session: RecognitionSessionSummaryView }).session
      .id;

    const commit = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId: randomUUID(),
      sessionId,
      selection: newItemSelection(),
      quantity: "1",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    });

    expect(commit.status).toBe(422);
    expect((commit.body as { readonly code: string }).code).toBe("capture.session_not_ready");
  });

  it("blocks a duplicate part number until the person acknowledges it, then allows it", async () => {
    const partNumber = `DUP-${randomUUID().slice(0, 8)}`;
    await seedItem({
      reference: `COMMIT-DUP-${randomUUID().slice(0, 8)}`,
      barcode: null,
      partNumber,
    });

    const batchId = await openBatch();
    const sessionId = await reviewReadySessionWithoutCandidate(batchId);

    const blocked = await request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
      clientEntryId: randomUUID(),
      sessionId,
      selection: newItemSelection({ partNumber }),
      quantity: "1",
      locationId: storeLocationId,
      acknowledgedDuplicatePartNumber: false,
    });
    expect(blocked.status).toBe(422);

    const acknowledged = await request(
      office,
      "POST",
      `/stock-capture/batches/${batchId}/entries`,
      {
        clientEntryId: randomUUID(),
        sessionId,
        selection: newItemSelection({ partNumber }),
        quantity: "1",
        locationId: storeLocationId,
        acknowledgedDuplicatePartNumber: true,
      },
    );
    expect(acknowledged.status, JSON.stringify(acknowledged.body)).toBe(201);
  });

  it("generates distinct references for two concurrently committed new items", async () => {
    const batchA = await openBatch();
    const batchB = await openBatch();
    const sessionA = await reviewReadySessionWithoutCandidate(batchA);
    const sessionB = await reviewReadySessionWithoutCandidate(batchB);

    const [responseA, responseB] = await Promise.all([
      request(office, "POST", `/stock-capture/batches/${batchA}/entries`, {
        clientEntryId: randomUUID(),
        sessionId: sessionA,
        selection: newItemSelection(),
        quantity: "1",
        locationId: storeLocationId,
        acknowledgedDuplicatePartNumber: false,
      }),
      request(office, "POST", `/stock-capture/batches/${batchB}/entries`, {
        clientEntryId: randomUUID(),
        sessionId: sessionB,
        selection: newItemSelection(),
        quantity: "1",
        locationId: storeLocationId,
        acknowledgedDuplicatePartNumber: false,
      }),
    ]);

    expect(responseA.status, JSON.stringify(responseA.body)).toBe(201);
    expect(responseB.status, JSON.stringify(responseB.body)).toBe(201);
    const bodyA = responseA.body as CommitCaptureEntryResponse;
    const bodyB = responseB.body as CommitCaptureEntryResponse;

    expect(bodyA.item.id).not.toBe(bodyB.item.id);
    expect(bodyA.item.reference).not.toBe(bodyB.item.reference);

    const references = await schema()
      .selectFrom("items")
      .select("reference")
      .where("id", "in", [bodyA.item.id, bodyB.item.id])
      .execute();
    expect(new Set(references.map((row) => row.reference)).size).toBe(2);
  });

  /*
   * Goods in adds a whole delivery to one batch at once, which is a shape the
   * tests above never had: each used a batch of its own. Two commits in the
   * same batch used to deadlock, because the entry insert takes a shared lock
   * on the batch row through its foreign key and the exclusive lock the commit
   * asks for next is an upgrade of it. Postgres answers that by killing one of
   * them, which reached the person as a 500 on one line of a delivery.
   */
  it("commits several entries into one batch at the same time without deadlocking", async () => {
    const batch = await openBatch();
    const sessions = await Promise.all(
      Array.from({ length: 6 }, () => reviewReadySessionWithoutCandidate(batch)),
    );

    const responses = await Promise.all(
      sessions.map((sessionId) =>
        request(office, "POST", `/stock-capture/batches/${batch}/entries`, {
          clientEntryId: randomUUID(),
          sessionId,
          selection: newItemSelection(),
          quantity: "1",
          locationId: storeLocationId,
          acknowledgedDuplicatePartNumber: false,
        }),
      ),
    );

    expect(responses.map(({ status }) => status)).toEqual(sessions.map(() => 201));
    const view = await request(office, "GET", `/stock-capture/batches/${batch}`);
    expect((view.body as { batch: StockCaptureBatchView }).batch.committedEntryCount).toBe(6);
  });

  it("serialises a batch close racing a concurrent commit rather than corrupting either", async () => {
    const batchId = await openBatch();
    const sessionId = await reviewReadySessionWithoutCandidate(batchId);

    const [commitResult, closeResult] = await Promise.all([
      request(office, "POST", `/stock-capture/batches/${batchId}/entries`, {
        clientEntryId: randomUUID(),
        sessionId,
        selection: newItemSelection(),
        quantity: "1",
        locationId: storeLocationId,
        acknowledgedDuplicatePartNumber: false,
      }),
      request(office, "POST", `/stock-capture/batches/${batchId}/complete`),
    ]);

    /* Closing cannot overtake an unresolved session. The commit always wins;
     * the concurrent close either observes it or asks the caller to retry. */
    expect(commitResult.status, JSON.stringify(commitResult.body)).toBe(201);
    expect([201, 422]).toContain(closeResult.status);

    const entries = await schema()
      .selectFrom("stock_capture_entries")
      .select(["status"])
      .where("session_id", "=", sessionId)
      .execute();
    const batch = await schema()
      .selectFrom("stock_capture_batches")
      .select("status")
      .where("id", "=", batchId)
      .executeTakeFirstOrThrow();

    expect(entries).toHaveLength(1);
    expect(entries[0]?.status).toBe("Committed");
    if (closeResult.status === 201) {
      expect(batch.status).toBe("Completed");
    } else {
      expect((closeResult.body as { readonly code: string }).code).toBe(
        "capture.session_not_ready",
      );
      expect(batch.status).toBe("Open");
    }
  });
  describe("intakes", () => {
    const start = (
      body: Record<string, unknown>,
      actor: Actor = office,
    ): ReturnType<typeof request> =>
      request(actor, "POST", "/stock-capture/batches", { clientBatchId: randomUUID(), ...body });
    const listed = async (actor: Actor = office): Promise<readonly CaptureIntakeSummary[]> =>
      (
        (await request(actor, "GET", "/stock-capture/intakes")).body as {
          readonly intakes: readonly CaptureIntakeSummary[];
        }
      ).intakes;

    it("names an intake, lists it, and lets the name and the store change while it is open", async () => {
      const created = await start({
        defaultLocationId: storeLocationId,
        label: "  Wolseley delivery ",
      });
      expect(created.status).toBe(201);
      const batch = (created.body as { readonly batch: StockCaptureBatchView }).batch;
      expect(batch).toMatchObject({
        label: "Wolseley delivery",
        defaultLocationId: storeLocationId,
        entries: [],
      });
      expect((await listed()).find(({ id }) => id === batch.id)).toMatchObject({
        status: "Open",
        label: "Wolseley delivery",
        addedCount: 0,
      });

      const renamed = await request(office, "PATCH", `/stock-capture/batches/${batch.id}`, {
        label: "Van restock",
        defaultLocationId: null,
      });
      expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
      expect((renamed.body as { readonly batch: StockCaptureBatchView }).batch).toMatchObject({
        label: "Van restock",
        defaultLocationId: null,
      });

      // Absent leaves a field alone; blank clears the name.
      const untouched = await request(office, "PATCH", `/stock-capture/batches/${batch.id}`, {});
      expect((untouched.body as { readonly batch: StockCaptureBatchView }).batch.label).toBe(
        "Van restock",
      );
      const cleared = await request(office, "PATCH", `/stock-capture/batches/${batch.id}`, {
        label: "   ",
      });
      expect((cleared.body as { readonly batch: StockCaptureBatchView }).batch.label).toBeNull();
    });

    it("refuses a name that is too long", async () => {
      const tooLong = await start({ defaultLocationId: null, label: "x".repeat(81) });
      expect(tooLong.status).toBe(422);
    });

    it("keeps one person's intakes from another", async () => {
      const mine = (
        (await start({ defaultLocationId: null, label: "Mine" })).body as {
          readonly batch: StockCaptureBatchView;
        }
      ).batch;

      expect((await listed(otherOffice)).some(({ id }) => id === mine.id)).toBe(false);
      const stranger = await request(otherOffice, "PATCH", `/stock-capture/batches/${mine.id}`, {
        label: "Not yours",
      });
      expect(stranger.status).toBe(404);
    });

    it("moves a finished intake to history with what it added, and drops one that added nothing", async () => {
      const worked = await openBatch();
      const { sessionId, candidateId } = await reviewReadySessionForActiveItem(worked);
      const commit = await request(office, "POST", `/stock-capture/batches/${worked}/entries`, {
        clientEntryId: sessionId,
        sessionId,
        selection: { kind: "ExistingItem", itemId: activeItemId, candidateId },
        quantity: "4",
        locationId: storeLocationId,
      });
      expect(commit.status, JSON.stringify(commit.body)).toBe(201);
      const empty = await openBatch();

      for (const id of [worked, empty]) {
        expect(
          (await request(office, "POST", `/stock-capture/batches/${id}/complete`)).status,
        ).toBe(201);
      }

      const intakes = await listed();
      expect(intakes.find(({ id }) => id === worked)).toMatchObject({
        status: "Completed",
        addedCount: 1,
      });
      expect(intakes.some(({ id }) => id === empty)).toBe(false);

      const detail = (
        (await request(office, "GET", `/stock-capture/batches/${worked}`)).body as {
          readonly batch: StockCaptureBatchView;
        }
      ).batch;
      expect(detail.entries).toEqual([
        expect.objectContaining({
          itemId: activeItemId,
          reference: "COMMIT-ACTIVE",
          quantity: "4.000",
          createdItem: false,
        }),
      ]);

      const rename = await request(office, "PATCH", `/stock-capture/batches/${worked}`, {
        label: "Too late",
      });
      expect((rename.body as { readonly code: string }).code).toBe("capture.batch_not_open");
    });

    it("leaves a finished intake out of the list once it is older than the history window", async () => {
      const old = await openBatch();
      const { sessionId, candidateId } = await reviewReadySessionForActiveItem(old);
      await request(office, "POST", `/stock-capture/batches/${old}/entries`, {
        clientEntryId: sessionId,
        sessionId,
        selection: { kind: "ExistingItem", itemId: activeItemId, candidateId },
        quantity: "1",
        locationId: storeLocationId,
      });
      await request(office, "POST", `/stock-capture/batches/${old}/complete`);
      await schema()
        .updateTable("stock_capture_batches")
        .set({ closed_at: new Date(Date.now() - 31 * 86_400_000) })
        .where("id", "=", old)
        .execute();

      expect((await listed()).some(({ id }) => id === old)).toBe(false);
    });
  });
});
