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

const openReservations = (): Promise<{ quantity_reserved: string; quantity_collected: string }[]> =>
  schema()
    .selectFrom("reservations")
    .select(["quantity_reserved", "quantity_collected"])
    .where("job_id", "=", jobId)
    .execute();

describe("booking stock to a job from where it sits", () => {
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
    office = await createUser("book.office", "Office");
    engineer = await createUser("book.engineer", "Engineer");

    storeId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeId,
        code: "BK-STORE",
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
        reference: "BK-0001",
        name: "Booked elbow",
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
          quantity: "10",
        })
      ).status,
    ).toBe(201);

    const created = await post<JobResponse>(office, "/jobs", { name: "Oak Rd", customer: "Smith" });
    jobId = created.body.job.id;
    jobSiteId = created.body.job.jobSiteLocationId;
  });

  afterAll(async () => {
    await app.close();
    await migrator.destroy();
  });

  it("reserves and collects in one step, putting the stock on the job site", async () => {
    const response = await post<StockOperationResponse>(engineer, `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: storeId,
      quantity: "4",
    });

    expect(response.status).toBe(201);
    expect(await levelAt(storeId)).toBe("6.000");
    expect(await levelAt(jobSiteId)).toBe("4.000");
    expect(await openReservations()).toEqual([
      { quantity_reserved: "4.000", quantity_collected: "4.000" },
    ]);
  });

  it("uses up a reservation that already exists before reserving any more", async () => {
    await post(engineer, `/jobs/${jobId}/reservations`, { itemId, quantity: "3" });

    const response = await post<StockOperationResponse>(engineer, `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: storeId,
      quantity: "5",
    });

    expect(response.status).toBe(201);
    expect(await levelAt(jobSiteId)).toBe("9.000");
    const reservations = await openReservations();
    /* 3 that were already reserved plus 2 reserved for the shortfall, all collected. */
    expect(reservations.reduce((sum, row) => sum + Number(row.quantity_reserved), 0)).toBe(9);
    expect(reservations.every((row) => row.quantity_reserved === row.quantity_collected)).toBe(
      true,
    );
  });

  it("leaves no reservation behind when there is not enough to give", async () => {
    const before = (await openReservations()).length;

    const response = await post<unknown>(engineer, `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: storeId,
      quantity: "50",
    });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await openReservations()).toHaveLength(before);
    expect(await levelAt(storeId)).toBe("1.000");
  });

  it("refuses a quantity of zero rather than doing nothing and saying yes", async () => {
    const response = await post<unknown>(engineer, `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: storeId,
      quantity: "0",
    });

    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  /*
   * Closing a job leaves its site stock where it is. These exist because that
   * stock then belongs to nobody's list, so the office dashboard names it until
   * somebody returns it.
   */
  it("names a closed job that still has stock at its site, until it is returned", async () => {
    const dashboard = async (): Promise<{
      readonly closedJobsWithStock: readonly { jobId: string; itemCount: number }[];
    }> => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/dashboard",
        headers: { cookie: office.cookie },
      });
      return JSON.parse(response.body) as never;
    };

    expect((await post(office, `/jobs/${jobId}/close`, {})).status).toBe(201);
    expect((await dashboard()).closedJobsWithStock).toEqual([
      expect.objectContaining({ jobId, itemCount: 1 }),
    ]);

    const returned = await post(office, "/stock/transfer", {
      itemId,
      fromLocationId: jobSiteId,
      toLocationId: storeId,
      quantity: "9",
    });

    expect(returned.status).toBe(201);
    expect((await dashboard()).closedJobsWithStock).toEqual([]);
  });
});
