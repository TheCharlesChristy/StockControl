import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type { StockRequestBasketResponse, StockRequestListResponse } from "@stockcontrol/contracts";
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
 * These run against a real PostgreSQL because the claims that matter are about
 * the database: that a file imports in one transaction or not at all, that an
 * opening quantity becomes a real ledger line, and that a second import of the
 * same file adds nothing. A mocked query builder would prove none of that.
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

let firstItem: string;
let secondItem: string;
let archivedItem: string;

async function seedItem(reference: string, isActive = true): Promise<string> {
  const id = randomUUID();
  await schema()
    .insertInto("items")
    .values({
      id,
      reference,
      name: `${reference} part`,
      unit: "ea",
      barcode: null,
      part_number: null,
      low_stock_threshold: null,
      is_active: isActive,
    })
    .execute();
  return id;
}

const requestCount = async (): Promise<number> =>
  (await schema().selectFrom("stock_requests").select("id").execute()).length;

describe("asking for several parts at once", () => {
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
    office = await createUser("basket.office", "Office");
    engineer = await createUser("basket.engineer", "Engineer");
    firstItem = await seedItem("BS-0001");
    secondItem = await seedItem("BS-0002");
    archivedItem = await seedItem("BS-0003", false);
  });

  afterAll(async () => {
    await app.close();
    await migrator.destroy();
  });

  it("records one request per part and ties them together", async () => {
    const response = await post<StockRequestBasketResponse>(engineer, "/stock-requests/basket", {
      note: "For the boiler swap",
      lines: [
        { itemId: firstItem, quantity: "4" },
        { itemId: secondItem, quantity: "2" },
      ],
    });

    expect(response.status).toBe(201);
    const [first, second] = response.body.requests;
    expect(response.body.requests).toHaveLength(2);
    expect(first?.batchId).not.toBeNull();
    expect(second?.batchId).toBe(first?.batchId);
    expect(first?.status).toBe("Pending");
    expect(first?.note).toBe("For the boiler swap");
  });

  it("shows the office both lines with the same batch id", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/stock-requests?status=Pending",
      headers: { cookie: office.cookie },
    });
    const list = JSON.parse(response.body) as StockRequestListResponse;

    expect(list.rows).toHaveLength(2);
    expect(new Set(list.rows.map((row) => row.batchId)).size).toBe(1);
  });

  it("lets a single part still be asked for on its own, with no batch", async () => {
    const response = await post<{ request: { batchId: string | null } }>(
      engineer,
      "/stock-requests",
      { itemId: firstItem, quantity: "1" },
    );

    expect(response.status).toBe(201);
    expect(response.body.request.batchId).toBeNull();
  });

  it("refuses the whole basket when one line is not valid, so half a request is never sent", async () => {
    const before = await requestCount();

    const response = await post<unknown>(engineer, "/stock-requests/basket", {
      lines: [
        { itemId: firstItem, quantity: "1" },
        { itemId: archivedItem, quantity: "1" },
      ],
    });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await requestCount()).toBe(before);
  });

  it("refuses an empty basket, a repeated part and an oversized basket", async () => {
    const before = await requestCount();
    const empty = await post<unknown>(engineer, "/stock-requests/basket", { lines: [] });
    const repeated = await post<unknown>(engineer, "/stock-requests/basket", {
      lines: [
        { itemId: firstItem, quantity: "1" },
        { itemId: firstItem, quantity: "2" },
      ],
    });
    const huge = await post<unknown>(engineer, "/stock-requests/basket", {
      lines: Array.from({ length: 26 }, () => ({ itemId: firstItem, quantity: "1" })),
    });

    expect([empty.status, repeated.status, huge.status].every((status) => status >= 400)).toBe(
      true,
    );
    expect(await requestCount()).toBe(before);
  });
});
