import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type { JobResponse, StockOperationResponse } from "@stockcontrol/contracts";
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
 * These run against a real PostgreSQL because the claim that matters is about
 * the database: a phone that never saw the reply sends the same command again,
 * and the stock must have moved once. A mocked query builder would prove none
 * of that.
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
      display_name: `${role} import fixture`,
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

let itemId: string;
let storeId: string;
let jobId: string;
let jobSiteId: string;

const levelAt = async (locationId: string): Promise<string> =>
  (
    await schema()
      .selectFrom("stock_levels")
      .select("quantity")
      .where("item_id", "=", itemId)
      .where("location_id", "=", locationId)
      .executeTakeFirst()
  )?.quantity ?? "0";

describe("a command queued on a phone without signal", () => {
  beforeAll(async () => {
    const { createApiApplication } = await import("../src/bootstrap");

    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });

    for (const table of [
      "command_receipts",
      "job_events",
      "job_finish_lines",
      "job_finishes",
      "recognition_feedback",
      "stock_capture_entries",
      "item_visual_examples",
      "stock_recognition_jobs",
      "stock_recognition_candidates",
      "stock_recognition_images",
      "stock_recognition_sessions",
      "stock_capture_batches",
      "transactions",
      "stock_requests",
      "reservations",
      "stock_levels",
      "item_photos",
      "items",
      "job_assignments",
      "van_assignments",
      "van_levels",
      "locations",
      "jobs",
      "alerts",
      "alert_preferences",
      "security_events",
      "audit_events",
      "sessions",
      "users",
    ] as const) {
      await schema().deleteFrom(table).execute();
    }

    app = await createApiApplication();
    office = await createUser("offline.office", "Office");
    engineer = await createUser("offline.engineer", "Engineer");

    storeId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeId,
        code: "OF-STORE",
        name: "Book store",
        kind: "Store",
        job_id: null,
        is_active: true,
        map_id: null,
        geometry: null,
        derived_parent_id: null,
      })
      .execute();
    itemId = randomUUID();
    await schema()
      .insertInto("items")
      .values({
        id: itemId,
        reference: "OF-0001",
        name: "Offline elbow",
        unit: "ea",
        barcode: null,
        part_number: null,
        low_stock_threshold: null,
        is_active: true,
      })
      .execute();
    expect(
      (
        await post<StockOperationResponse>(office, "/stock/receive", {
          itemId,
          locationId: storeId,
          quantity: "50",
        })
      ).status,
    ).toBe(201);

    const created = await post<JobResponse>(office, "/jobs", { name: "Oak Rd", customer: "Smith" });
    jobId = created.body.job.id;
    jobSiteId = created.body.job.jobSiteLocationId;
  });

  afterAll(async () => {
    /* Other suites remove users with the migrator and a receipt would stop them. */
    await schema().deleteFrom("command_receipts").execute();
    await schema().deleteFrom("job_events").execute();
    await schema().deleteFrom("job_finish_lines").execute();
    await schema().deleteFrom("job_finishes").execute();
    await app.close();
    await migrator.destroy();
  });

  const bookOut = (
    payload: Record<string, unknown>,
  ): Promise<{ readonly status: number; readonly body: { readonly transactionId: string } }> =>
    post<{ readonly transactionId: string }>(engineer, `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: storeId,
      quantity: "2",
      ...payload,
    });

  /*
   * The failure this exists for: the first send reached the server and moved
   * the stock, the reply was lost in a tunnel, and the phone sends it again.
   */
  it("moves the stock once when the same command arrives twice", async () => {
    const clientCommandId = randomUUID();
    const performedAt = new Date(Date.now() - 3_600_000).toISOString();

    const first = await bookOut({ clientCommandId, performedAt });
    const second = await bookOut({ clientCommandId, performedAt });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.transactionId).toBe(first.body.transactionId);
    expect(await levelAt(storeId)).toBe("48.000");
    expect(await levelAt(jobSiteId)).toBe("2.000");
  });

  it("moves the stock once when two copies arrive at the same moment", async () => {
    const clientCommandId = randomUUID();
    const results = await Promise.all([
      bookOut({ clientCommandId, quantity: "1" }),
      bookOut({ clientCommandId, quantity: "1" }),
      bookOut({ clientCommandId, quantity: "1" }),
    ]);

    expect(results.map((result) => result.status)).toEqual([201, 201, 201]);
    expect(await levelAt(jobSiteId)).toBe("3.000");
  });

  it("records when it was really done without moving its place in the ledger", async () => {
    const performedAt = new Date(Date.now() - 7_200_000);
    const sent = await bookOut({
      clientCommandId: randomUUID(),
      performedAt: performedAt.toISOString(),
    });
    const line = await schema()
      .selectFrom("transactions")
      .select(["occurred_at", "performed_offline_at"])
      .where("id", "=", sent.body.transactionId)
      .executeTakeFirstOrThrow();

    expect(line.performed_offline_at?.toISOString()).toBe(performedAt.toISOString());
    expect(Date.now() - line.occurred_at.getTime()).toBeLessThan(60_000);
  });

  it("does not mark an ordinary online booking as offline", async () => {
    const sent = await bookOut({});
    const line = await schema()
      .selectFrom("transactions")
      .select("performed_offline_at")
      .where("id", "=", sent.body.transactionId)
      .executeTakeFirstOrThrow();

    expect(line.performed_offline_at).toBeNull();
  });

  it("refuses the same id with different details instead of guessing which was meant", async () => {
    const clientCommandId = randomUUID();
    await bookOut({ clientCommandId, quantity: "1" });
    const changed = await bookOut({ clientCommandId, quantity: "2" });

    expect(changed.status).toBe(409);
  });

  it("will not let one person's id stand in for another's", async () => {
    const clientCommandId = randomUUID();
    await bookOut({ clientCommandId, quantity: "1" });
    const other = await post(office, `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: storeId,
      quantity: "1",
      clientCommandId,
    });
    const officeLine = await schema()
      .selectFrom("command_receipts")
      .select("actor_user_id")
      .where("client_command_id", "=", clientCommandId)
      .execute();

    expect(other.status).toBe(201);
    expect(officeLine.map((row) => row.actor_user_id).sort()).toEqual(
      [engineer.id, office.id].sort(),
    );
  });

  it("does not keep a receipt for a command that failed, so a later retry can still work", async () => {
    const clientCommandId = randomUUID();
    const refused = await bookOut({ clientCommandId, quantity: "500" });
    const kept = await schema()
      .selectFrom("command_receipts")
      .select("id")
      .where("client_command_id", "=", clientCommandId)
      .execute();

    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(kept).toEqual([]);
  });

  it("refuses a time that is more than a month old, and forgives a clock a little ahead", async () => {
    const tooOld = await bookOut({
      clientCommandId: randomUUID(),
      performedAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
      quantity: "1",
    });
    const ahead = await bookOut({
      clientCommandId: randomUUID(),
      performedAt: new Date(Date.now() + 86_400_000).toISOString(),
      quantity: "1",
    });
    const line = await schema()
      .selectFrom("transactions")
      .select("performed_offline_at")
      .where("id", "=", ahead.body.transactionId)
      .executeTakeFirstOrThrow();

    expect(tooOld.status).toBe(422);
    expect(ahead.status).toBe(201);
    /* A day ahead is not believed: it is recorded as now. */
    expect(Date.now() - (line.performed_offline_at?.getTime() ?? 0)).toBeLessThan(60_000);
  });

  /*
   * Collect to site from the job page has no "reserve" step to make a second
   * send harmless: without the receipt it would collect twice, or be refused
   * as exceeding what was reserved, and the phone would show it as failed.
   */
  it("collects to site once however many times it is sent", async () => {
    const reserved = await post<StockOperationResponse>(office, `/jobs/${jobId}/reservations`, {
      itemId,
      quantity: "3",
    });
    const reservationId = (
      await schema()
        .selectFrom("reservations")
        .select("id")
        .where("job_id", "=", jobId)
        .where("item_id", "=", itemId)
        .where("status", "=", "Open")
        .orderBy("created_at", "desc")
        .executeTakeFirstOrThrow()
    ).id;
    const clientCommandId = randomUUID();
    const sendCollect = (quantity = "3"): Promise<{ readonly status: number }> =>
      post(engineer, `/reservations/${reservationId}/collect`, {
        sourceLocationId: storeId,
        quantity,
        clientCommandId,
        performedAt: new Date(Date.now() - 600_000).toISOString(),
      });
    const siteBefore = Number(await levelAt(jobSiteId));

    expect(reserved.status).toBe(201);
    expect((await sendCollect()).status).toBe(201);
    expect((await sendCollect()).status).toBe(201);
    expect(Number(await levelAt(jobSiteId))).toBe(siteBefore + 3);
    /* The same id with other details is a different request and is refused. */
    expect((await sendCollect("2")).status).toBe(409);
  });

  it("puts back once however many times it is sent", async () => {
    const clientCommandId = randomUUID();
    const sendPutBack = (): Promise<{ readonly status: number }> =>
      post(engineer, `/jobs/${jobId}/put-back`, {
        itemId,
        quantity: "1",
        destinationLocationId: storeId,
        clientCommandId,
        performedAt: new Date().toISOString(),
      });
    const siteBefore = Number(await levelAt(jobSiteId));

    expect((await sendPutBack()).status).toBe(201);
    expect((await sendPutBack()).status).toBe(201);
    expect(Number(await levelAt(jobSiteId))).toBe(siteBefore - 1);
  });

  it("finishes a job once however many times it is sent", async () => {
    const clientCommandId = randomUUID();
    const onSite = Number(await levelAt(jobSiteId));
    const sendFinish = (): Promise<{ readonly status: number }> =>
      post(office, `/jobs/${jobId}/finish`, {
        lines: [{ itemId, used: String(onSite), putBack: "0" }],
        clientCommandId,
        performedAt: new Date().toISOString(),
      });

    expect((await sendFinish()).status).toBe(201);
    /* Without the receipt this second send would be refused as "already finished". */
    expect((await sendFinish()).status).toBe(201);
    expect(Number(await levelAt(jobSiteId))).toBe(0);
  });
});
