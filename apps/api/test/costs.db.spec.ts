import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type {
  BookOutResponse,
  ItemDetailView,
  JobResponse,
  StockOperationResponse,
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
 * Run against a real PostgreSQL because the claim that matters is about the
 * ledger: a movement keeps the cost it had when it happened, so changing a
 * price later never rewrites what an old job cost.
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
let itemId: string;
let unpricedItemId: string;
let storeId: string;
let jobId: string;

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

async function call<Body>(
  actor: Actor,
  method: "GET" | "POST" | "PATCH",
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

const setCost = (actor: Actor, id: string, unitCost: string | null): ReturnType<typeof call> =>
  call(actor, "PATCH", `/items/${id}`, { unitCost });

const job = async (actor: Actor): Promise<JobResponse["job"]> =>
  (await call<JobResponse>(actor, "GET", `/jobs/${jobId}`)).body.job;

describe("item costs and what a job cost", () => {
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
      "job_events",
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
      "security_events",
      "audit_events",
      "sessions",
      "users",
    ] as const) {
      await schema().deleteFrom(table).execute();
    }

    app = await createApiApplication();
    office = await createUser("cost.office", "Office");
    engineer = await createUser("cost.engineer", "Engineer");

    storeId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeId,
        code: "CO-STORE",
        name: "Cost test store",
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
      await call(office, "POST", "/stock/receive", {
        itemId: id,
        locationId: storeId,
        quantity: "20",
      });

      return id;
    };

    itemId = await makeItem("CO-0001", "Cost valve");
    unpricedItemId = await makeItem("CO-0002", "Cost fittings kit");
    const created = await call<JobResponse>(office, "POST", "/jobs", {
      name: "Elm Rd",
      customer: "Jones",
    });
    jobId = created.body.job.id;
    await call(office, "POST", `/jobs/${jobId}/assignments`, { userId: engineer.id });
  });

  afterAll(async () => {
    await schema().deleteFrom("job_events").execute();
    await schema().deleteFrom("job_finish_lines").execute();
    await schema().deleteFrom("job_finishes").execute();
    /* Left behind, it stops a later spec clearing the users it created. */
    await schema().deleteFrom("job_assignments").execute();
    await app.close();
    await migrator.destroy();
  });

  it("lets the office set a usual cost and shows what the stock is worth", async () => {
    const saved = await setCost(office, itemId, "2.5");
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);

    const detail = (await call<{ item: ItemDetailView }>(office, "GET", `/items/${itemId}`)).body
      .item;
    expect(detail.cost).toMatchObject({
      unitCost: "2.5000",
      effectiveCost: "2.5000",
      stockWorth: "50.0000",
    });
  });

  /*
   * A figure rounded silently would make every stock-worth total slightly wrong
   * and nobody would know why, so the server refuses it instead.
   */
  it("refuses a cost that is not pounds with at most four decimals", async () => {
    for (const bad of ["1.23456", "-1", "abc", "1,50"]) {
      const response = await setCost(office, itemId, bad);
      expect(response.status, bad).toBe(422);
    }
  });

  it("keeps costs from an engineer, who also cannot set one", async () => {
    const detail = (await call<{ item: ItemDetailView }>(engineer, "GET", `/items/${itemId}`)).body
      .item;
    expect(detail.cost).toBeNull();
    expect((await setCost(engineer, itemId, "9")).status).toBe(403);
  });

  it("prices a job from the cost each movement had, not from today's price", async () => {
    const booked = await call<BookOutResponse>(engineer, "POST", `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: storeId,
      quantity: "6",
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const unpriced = await call(engineer, "POST", `/jobs/${jobId}/book-out`, {
      itemId: unpricedItemId,
      sourceLocationId: storeId,
      quantity: "1",
    });
    expect(unpriced.status).toBe(201);

    const finished = await call(engineer, "POST", `/jobs/${jobId}/finish`, {
      destinationLocationId: storeId,
      lines: [
        { itemId, used: "4", putBack: "1" },
        { itemId: unpricedItemId, used: "1", putBack: "0" },
      ],
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(201);

    /* Raise the price afterwards: the four already used must stay at 2.50. */
    expect((await setCost(office, itemId, "3")).status).toBe(200);

    const costing = (await job(office)).costing;
    expect(costing).not.toBeNull();
    expect(costing?.materialsUsed).toBe("10.0000");
    /* One valve is left on site, valued at the new price. */
    expect(costing?.stillOnSite).toBe("3.0000");
    const valve = costing?.lines.find((line) => line.itemId === itemId);
    expect(valve).toMatchObject({ quantity: "4.000", unitCost: "2.5000", cost: "10.0000" });
    expect(valve?.missingCost).toBe(false);

    /* A part with no cost is flagged and left out of the total, never counted as free. */
    const kit = costing?.lines.find((line) => line.itemId === unpricedItemId);
    expect(kit).toMatchObject({ unitCost: null, cost: null, missingCost: true });
    expect(costing?.partsWithoutCost).toBe(1);
  });

  it("gives an engineer no job costing at all", async () => {
    expect((await job(engineer)).costing).toBeNull();
  });

  /*
   * An undo is a new ledger line. If it took today's price instead of the
   * original's, undoing a book-out after a price change would leave the ledger
   * valued differently going out than coming back.
   */
  it("gives an undo the cost of the movement it takes back", async () => {
    await setCost(office, itemId, "2");
    const booked = await call<BookOutResponse>(engineer, "POST", `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: storeId,
      quantity: "1",
    });
    expect(booked.status).toBe(201);
    await setCost(office, itemId, "7");

    const undone = await call<StockOperationResponse>(engineer, "POST", "/stock/undo-book-out", {
      transactionIds: booked.body.undoTransactionIds,
    });
    expect(undone.status, JSON.stringify(undone.body)).toBe(201);

    const reversals = await schema()
      .selectFrom("transactions")
      .select(["kind", "unit_cost", "reverses_transaction_id"])
      .where("reverses_transaction_id", "in", [...booked.body.undoTransactionIds])
      .execute();
    expect(reversals).toHaveLength(1);
    const original = await schema()
      .selectFrom("transactions")
      .select("unit_cost")
      .where("id", "=", reversals[0]?.reverses_transaction_id ?? "")
      .executeTakeFirstOrThrow();

    expect(original.unit_cost).toBe("2.0000");
    expect(reversals[0]).toMatchObject({ kind: "Reversal", unit_cost: "2.0000" });
  });
});
