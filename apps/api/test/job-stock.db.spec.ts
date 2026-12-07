import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type { BookOutResponse, JobResponse, StockOperationResponse } from "@stockcontrol/contracts";
import {
  createMigratorDatabase,
  loadMigrationDatabaseRoles,
  loadMigratorDatabaseConfiguration,
  runMigrations,
  STOCKCONTROL_SCHEMA,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";
import { sql, type Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hashPassword } from "../src/auth/password";

/*
 * These run against a real PostgreSQL because the claims that matter are about
 * the ledger: that an undo is a new line beside the old one rather than an edit,
 * that it can only happen once and only soon after, and that finishing a job
 * issues and transfers real stock.
 */

const PASSWORD = "integration-password";

interface Actor {
  readonly id: string;
  readonly cookie: string;
}

let app: NestFastifyApplication;
let migrator: Kysely<StockControlDatabase>;
let office: Actor;
let engineer: Actor;
let otherEngineer: Actor;

const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
  migrator.withSchema(STOCKCONTROL_SCHEMA);

async function createUser(username: string, role: "Engineer" | "Office"): Promise<Actor> {
  const id = randomUUID();
  await schema()
    .insertInto("users")
    .values({
      id,
      username,
      email: `${username}@example.invalid`,
      display_name: `${username} (${role})`,
      role,
      password_hash: await hashPassword(PASSWORD),
      is_active: true,
    })
    .execute();

  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/sign-in",
    payload: { username, password: PASSWORD },
  });
  const cookie = response.cookies.find((candidate) => candidate.name === "stockcontrol.session");
  expect(cookie, response.body).toBeDefined();

  return { id, cookie: `stockcontrol.session=${cookie?.value ?? ""}` };
}

async function post<Body>(
  actor: Actor,
  url: string,
  payload: unknown,
): Promise<{ readonly status: number; readonly body: Body }> {
  const options: InjectOptions = {
    method: "POST",
    url: `/api/v1${url}`,
    headers: { cookie: actor.cookie },
    payload: payload as NonNullable<InjectOptions["payload"]>,
  };
  const response = await app.inject(options);

  return { status: response.statusCode, body: JSON.parse(response.body) as Body };
}

async function send<Body>(
  actor: Actor,
  method: "GET" | "PUT" | "PATCH",
  url: string,
  payload?: unknown,
): Promise<{ readonly status: number; readonly body: Body }> {
  const options: InjectOptions = {
    method,
    url: `/api/v1${url}`,
    headers: { cookie: actor.cookie },
    ...(payload === undefined ? {} : { payload: payload as NonNullable<InjectOptions["payload"]> }),
  };
  const response = await app.inject(options);

  return { status: response.statusCode, body: JSON.parse(response.body) as Body };
}

let itemId: string;
let otherItemId: string;
let storeId: string;
let jobId: string;
let jobSiteId: string;

const levelAt = async (locationId: string, item = itemId): Promise<string> =>
  (
    await schema()
      .selectFrom("stock_levels")
      .select("quantity")
      .where("item_id", "=", item)
      .where("location_id", "=", locationId)
      .executeTakeFirst()
  )?.quantity ?? "0";

const bookOut = async (actor: Actor, quantity: string): Promise<BookOutResponse> => {
  const response = await post<BookOutResponse>(actor, `/jobs/${jobId}/book-out`, {
    itemId,
    sourceLocationId: storeId,
    quantity,
  });
  expect(response.status, JSON.stringify(response.body)).toBe(201);

  return response.body;
};

const jobDetail = async (actor: Actor): Promise<JobResponse["job"]> =>
  (await send<JobResponse>(actor, "GET", `/jobs/${jobId}`)).body.job;

describe("undo, put back and finishing a job", () => {
  beforeAll(async () => {
    const { createApiApplication } = await import("../src/bootstrap");

    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });

    for (const table of [
      "recognition_feedback",
      "stock_capture_entries",
      "item_visual_examples",
      "stock_recognition_jobs",
      "stock_recognition_candidates",
      "stock_recognition_images",
      "stock_recognition_sessions",
      "stock_capture_batches",
      "job_finish_lines",
      "job_finishes",
      "transactions",
      "stock_requests",
      "reservations",
      "stock_levels",
      "item_photos",
      "van_levels",
      "van_assignments",
      "items",
      "job_assignments",
      "locations",
      "jobs",
      "alerts",
      "alert_preferences",
      "sessions",
      "users",
    ] as const) {
      await schema().deleteFrom(table).execute();
    }

    app = await createApiApplication();
    office = await createUser("undo.office", "Office");
    engineer = await createUser("undo.engineer", "Engineer");
    otherEngineer = await createUser("undo.other", "Engineer");

    storeId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeId,
        code: "UN-STORE",
        name: "Undo test store",
        kind: "Store",
        job_id: null,
        is_active: true,
        map_id: null,
        geometry: null,
        derived_parent_id: null,
      })
      .execute();

    const makeItem = async (reference: string, name: string): Promise<string> => {
      const id = randomUUID();
      await schema()
        .insertInto("items")
        .values({
          id,
          reference,
          name,
          unit: "ea",
          barcode: null,
          part_number: null,
          low_stock_threshold: null,
          is_active: true,
        })
        .execute();
      await post(office, "/stock/receive", { itemId: id, locationId: storeId, quantity: "20" });

      return id;
    };

    itemId = await makeItem("UN-0001", "Undo valve");
    otherItemId = await makeItem("UN-0002", "Undo elbow");
    const created = await post<JobResponse>(office, "/jobs", { name: "Elm Rd", customer: "Jones" });
    jobId = created.body.job.id;
    jobSiteId = created.body.job.jobSiteLocationId;
  });

  afterAll(async () => {
    /* Other specs delete jobs and items, which these tables would otherwise block. */
    await schema().deleteFrom("job_finish_lines").execute();
    await schema().deleteFrom("job_finishes").execute();
    await app.close();
    await migrator.destroy();
  });

  it("takes a book-out back as new ledger lines, leaving the originals alone", async () => {
    const booked = await bookOut(engineer, "5");
    expect(await levelAt(storeId)).toBe("15.000");
    expect(await levelAt(jobSiteId)).toBe("5.000");

    const undone = await post<StockOperationResponse>(engineer, "/stock/undo-book-out", {
      transactionIds: booked.undoTransactionIds,
    });
    expect(undone.status, JSON.stringify(undone.body)).toBe(201);
    expect(await levelAt(storeId)).toBe("20.000");
    expect(await levelAt(jobSiteId)).toBe("0.000");

    const reversals = await schema()
      .selectFrom("transactions")
      .select(["kind", "reverses_transaction_id"])
      .where("reverses_transaction_id", "in", [...booked.undoTransactionIds])
      .execute();
    expect(reversals).toEqual([{ kind: "Reversal", reverses_transaction_id: expect.any(String) }]);

    /* The reservation made only for this booking no longer holds stock back. */
    const open = await schema()
      .selectFrom("reservations")
      .select("status")
      .where("job_id", "=", jobId)
      .execute();
    expect(open.map((row) => row.status)).toEqual(["Released"]);
    expect(
      (
        await schema()
          .selectFrom("transactions")
          .select("id")
          .where("id", "in", [...booked.undoTransactionIds])
          .execute()
      ).length,
    ).toBe(booked.undoTransactionIds.length);
  });

  it("takes back stock that was taken with no job against it", async () => {
    const taken = await post<StockOperationResponse>(engineer, "/stock/issue", {
      itemId,
      locationId: storeId,
      quantity: "3",
    });
    expect(await levelAt(storeId)).toBe("17.000");

    const undone = await post(engineer, "/stock/undo-book-out", {
      transactionIds: [taken.body.transactionId],
    });
    expect(undone.status).toBe(201);
    expect(await levelAt(storeId)).toBe("20.000");

    const again = await post(engineer, "/stock/undo-book-out", {
      transactionIds: [taken.body.transactionId],
    });
    expect(again.status).toBe(422);
  });

  it("refuses to undo the same booking twice", async () => {
    const booked = await bookOut(engineer, "2");
    const first = await post(engineer, "/stock/undo-book-out", {
      transactionIds: booked.undoTransactionIds,
    });
    expect(first.status).toBe(201);

    const second = await post<{ detail: string }>(engineer, "/stock/undo-book-out", {
      transactionIds: booked.undoTransactionIds,
    });
    expect(second.status).toBe(422);
    expect(second.body.detail).toMatch(/already been undone/u);
    expect(await levelAt(storeId)).toBe("20.000");
  });

  it("lets only the person who booked it undo it", async () => {
    const booked = await bookOut(engineer, "2");
    const refused = await post<{ detail: string }>(otherEngineer, "/stock/undo-book-out", {
      transactionIds: booked.undoTransactionIds,
    });
    expect(refused.status).toBe(422);
    expect(refused.body.detail).toMatch(/Only the person who booked/u);
    expect(await levelAt(jobSiteId)).toBe("2.000");

    await post(engineer, "/stock/undo-book-out", { transactionIds: booked.undoTransactionIds });
  });

  it("refuses an undo once the window has passed, whatever the screen says", async () => {
    const booked = await bookOut(engineer, "2");
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .updateTable("transactions")
      .set({ occurred_at: sql`now() - interval '120 seconds'` })
      .where("id", "in", [...booked.undoTransactionIds])
      .execute();

    const late = await post<{ detail: string }>(engineer, "/stock/undo-book-out", {
      transactionIds: booked.undoTransactionIds,
    });
    expect(late.status).toBe(422);
    expect(late.body.detail).toMatch(/too late/u);
    expect(await levelAt(jobSiteId)).toBe("2.000");
  });

  it("puts stock back from the job site into a store as an ordinary transfer", async () => {
    const response = await post<StockOperationResponse>(engineer, `/jobs/${jobId}/put-back`, {
      itemId,
      quantity: "1",
      destinationLocationId: storeId,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(await levelAt(jobSiteId)).toBe("1.000");

    const line = await schema()
      .selectFrom("transactions")
      .select(["kind", "from_location_id", "to_location_id", "job_id"])
      .where("id", "=", response.body.transactionId)
      .executeTakeFirstOrThrow();
    expect(line).toEqual({
      kind: "Transfer",
      from_location_id: jobSiteId,
      to_location_id: storeId,
      job_id: jobId,
    });

    const tooMany = await post(engineer, `/jobs/${jobId}/put-back`, {
      itemId,
      quantity: "5",
      destinationLocationId: storeId,
    });
    expect(tooMany.status).toBe(422);
  });

  it("refuses an undo when the stock has already left the site", async () => {
    await post(office, "/stock/transfer", {
      itemId,
      fromLocationId: jobSiteId,
      toLocationId: storeId,
      quantity: "1",
    });
    expect(await levelAt(jobSiteId)).toBe("0.000");
    const booked = await bookOut(engineer, "1");
    await post(office, "/stock/transfer", {
      itemId,
      fromLocationId: jobSiteId,
      toLocationId: storeId,
      quantity: "1",
    });

    const refused = await post(engineer, "/stock/undo-book-out", {
      transactionIds: booked.undoTransactionIds,
    });
    expect(refused.status).toBe(422);
  });

  it("records what was used, put back and left when an engineer finishes a job", async () => {
    await bookOut(engineer, "6");
    await post(engineer, `/jobs/${jobId}/book-out`, {
      itemId: otherItemId,
      sourceLocationId: storeId,
      quantity: "3",
    });
    const storeBefore = await levelAt(storeId);

    const finished = await post<JobResponse>(engineer, `/jobs/${jobId}/finish`, {
      destinationLocationId: storeId,
      lines: [
        { itemId, used: "4", putBack: "1" },
        { itemId: otherItemId, used: "0", putBack: "0" },
      ],
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(201);
    expect(finished.body.job.status).toBe("Open");
    expect(finished.body.job.finishedAt).not.toBeNull();
    expect(finished.body.job.finish?.lines).toMatchObject([
      {
        itemReference: "UN-0001",
        quantityUsed: "4.000",
        quantityPutBack: "1.000",
        quantityLeft: "1.000",
      },
      {
        itemReference: "UN-0002",
        quantityUsed: "0.000",
        quantityPutBack: "0.000",
        quantityLeft: "3.000",
      },
    ]);

    expect(Number(await levelAt(storeId))).toBe(Number(storeBefore) + 1);
    expect(await levelAt(jobSiteId)).toBe("1.000");
    expect(await levelAt(jobSiteId, otherItemId)).toBe("3.000");

    /* Used parts leave the system with an Issue naming the job. */
    const issues = await schema()
      .selectFrom("transactions")
      .select(["quantity", "job_id"])
      .where("kind", "=", "Issue")
      .where("from_location_id", "=", jobSiteId)
      .execute();
    expect(issues).toEqual([{ quantity: "4.000", job_id: jobId }]);
  });

  it("shows the office the finished job and lets it close", async () => {
    const detail = await jobDetail(office);
    expect(detail.finish?.finishedByName).toContain("undo.engineer");

    const closed = await post<JobResponse>(office, `/jobs/${jobId}/close`, {});
    expect(closed.body.job.status).toBe("Closed");
    expect(closed.body.job.finish).not.toBeNull();
  });

  it("only lets a job be finished once, and not with more than is on site", async () => {
    const created = await post<JobResponse>(office, "/jobs", { name: "Ash Rd", customer: "Lee" });
    const second = created.body.job;
    await post(engineer, `/jobs/${second.id}/book-out`, {
      itemId,
      sourceLocationId: storeId,
      quantity: "2",
    });

    const tooMuch = await post(engineer, `/jobs/${second.id}/finish`, {
      destinationLocationId: storeId,
      lines: [{ itemId, used: "2", putBack: "1" }],
    });
    expect(tooMuch.status).toBe(422);

    const noDestination = await post(engineer, `/jobs/${second.id}/finish`, {
      lines: [{ itemId, used: "1", putBack: "1" }],
    });
    expect(noDestination.status).toBe(422);

    const ok = await post(engineer, `/jobs/${second.id}/finish`, {
      lines: [{ itemId, used: "2", putBack: "0" }],
    });
    expect(ok.status).toBe(201);

    const again = await post(engineer, `/jobs/${second.id}/finish`, { lines: [] });
    expect(again.status).toBe(422);
  });
});
