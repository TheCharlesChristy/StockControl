import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type {
  ItemDetailView,
  JobResponse,
  StockOperationResponse,
  StockRequestListResponse,
  StockRequestResponse,
  TransactionListResponse,
} from "@stockcontrol/contracts";
import { capabilitiesForRole } from "@stockcontrol/contracts";
import {
  createMigratorDatabase,
  loadMigrationDatabaseRoles,
  loadMigratorDatabaseConfiguration,
  runMigrations,
  STOCKCONTROL_SCHEMA,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { hashPassword } from "../src/auth/password";
import { createApiApplication } from "../src/bootstrap";
import { listItems } from "../src/persistence/read-models";

/**
 * Exercises the real HTTP surface against a real PostgreSQL database. These are
 * the checks that cannot be faked: authorisation actually enforced server-side,
 * stock actually atomic, and two concurrent collections of one reservation
 * unable to over-issue.
 */

const PASSWORD = "integration-password";

interface Actor {
  readonly id: string;
  readonly username: string;
  readonly cookie: string;
}

let app: NestFastifyApplication;
let migrator: Kysely<StockControlDatabase>;
let admin: Actor;
let office: Actor;
let engineer: Actor;

const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
  migrator.withSchema(STOCKCONTROL_SCHEMA);

async function signIn(username: string): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/sign-in",
    payload: { username, password: PASSWORD },
  });

  expect(response.statusCode, `sign-in for ${username}: ${response.body}`).toBe(201);
  const cookie = response.cookies.find((candidate) => candidate.name === "stockcontrol.session");
  expect(cookie).toBeDefined();

  return `stockcontrol.session=${cookie?.value ?? ""}`;
}

async function createUser(
  username: string,
  role: "Engineer" | "Office" | "Admin",
): Promise<{ readonly id: string; readonly username: string }> {
  const id = randomUUID();

  await schema()
    .insertInto("users")
    .values({
      id,
      username,
      email: `${username}@example.com`,
      display_name: `${role} user`,
      role,
      password_hash: await hashPassword(PASSWORD),
      is_active: true,
    })
    .execute();

  return { id, username };
}

async function request(
  actor: Actor | null,
  method: "DELETE" | "GET" | "PATCH" | "POST",
  url: string,
  payload?: unknown,
): Promise<{ readonly status: number; readonly body: unknown }> {
  /* Built up rather than spread, so optional properties stay truly optional. */
  const options: InjectOptions = { method, url: `/api/v1${url}` };

  if (actor !== null) {
    options.headers = { cookie: actor.cookie };
  }

  if (payload !== undefined) {
    options.payload = payload as NonNullable<InjectOptions["payload"]>;
  }

  const response = await app.inject(options);

  return {
    status: response.statusCode,
    body: response.body.length === 0 ? undefined : (JSON.parse(response.body) as unknown),
  };
}

async function seedItem(reference: string): Promise<string> {
  const id = randomUUID();

  await schema()
    .insertInto("items")
    .values({
      id,
      reference,
      name: `${reference} test item`,
      unit: "ea",
      barcode: null,
      part_number: null,
      low_stock_threshold: null,
      is_active: true,
    })
    .execute();

  return id;
}

async function seedLocation(code: string): Promise<string> {
  const id = randomUUID();

  /*
   * A store that has not been drawn on a map yet. It holds stock and counts
   * towards availability all the same — placement only decides how it nests.
   */
  await schema()
    .insertInto("locations")
    .values({
      id,
      code,
      name: `${code} store`,
      kind: "Store",
      job_id: null,
      is_active: true,
      map_id: null,
      geometry: null,
      derived_parent_id: null,
    })
    .execute();

  return id;
}

async function clearBusinessData(): Promise<void> {
  /*
   * Order matters: stock requests and assignments reference items, jobs and
   * users with `on delete restrict`, so they come out before what they point at.
   * The assisted-capture tables reference items, transactions and locations
   * the same way, and other integration files leave rows behind by design —
   * each file cleans up after the last one — so they come out first of all.
   */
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
  await schema().deleteFrom("job_assignments").execute();
  await schema().deleteFrom("reservations").execute();
  await schema().deleteFrom("stock_levels").execute();
  await schema().deleteFrom("item_photos").execute();
  await schema().deleteFrom("items").execute();
  await schema().deleteFrom("map_edit_events").execute();
  await schema().deleteFrom("van_assignments").execute();
  await schema().deleteFrom("van_levels").execute();
  await schema().deleteFrom("locations").execute();
  await schema().deleteFrom("maps").execute();
  await schema().deleteFrom("jobs").execute();
}

beforeAll(async () => {
  const configuration = loadMigratorDatabaseConfiguration();
  const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
  migrator = createMigratorDatabase(configuration);
  await runMigrations(migrator, { runtimeRole });

  await clearBusinessData();
  await schema().deleteFrom("security_events").execute();
  await schema().deleteFrom("audit_events").execute();
  await schema().deleteFrom("sessions").execute();
  await schema().deleteFrom("user_profile_photos").execute();
  await schema().deleteFrom("alert_preferences").execute();
  await schema().deleteFrom("alerts").execute();
  await schema().deleteFrom("users").execute();

  const adminUser = await createUser("integration.admin", "Admin");
  const officeUser = await createUser("integration.office", "Office");
  const engineerUser = await createUser("integration.engineer", "Engineer");

  app = await createApiApplication();

  admin = { ...adminUser, cookie: await signIn(adminUser.username) };
  office = { ...officeUser, cookie: await signIn(officeUser.username) };
  engineer = { ...engineerUser, cookie: await signIn(engineerUser.username) };
});

afterAll(async () => {
  await app.close();
  await migrator.destroy();
});

beforeEach(async () => {
  await clearBusinessData();
});

describe("authentication", () => {
  it("refuses a protected route without a session", async () => {
    const response = await request(null, "GET", "/items");

    expect(response.status).toBe(401);
  });

  it("leaves the health endpoints public", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/health/live" });

    expect(response.statusCode).toBe(200);
  });

  it("rejects a wrong password without saying which detail was wrong", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: { username: office.username, password: "not-the-password" },
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toContain("Those sign-in details were not recognised.");
  });

  it("gives the same answer for an unknown account", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: { username: "nobody", password: PASSWORD },
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toContain("Those sign-in details were not recognised.");
  });

  /*
   * The exact role table is pinned exhaustively in the permissions unit test.
   * What matters here is that the wire answer is the server's own map — and,
   * separately asserted because it is the property that actually protects
   * anything, that it withholds what an Engineer must not have.
   */
  it("returns the session and the role's capabilities", async () => {
    const response = await request(engineer, "GET", "/auth/session");
    const body = response.body as { session: { user: { role: string } }; capabilities: string[] };

    expect(response.status).toBe(200);
    expect(body.session.user.role).toBe("Engineer");
    expect(body.capabilities).toEqual([...capabilitiesForRole("Engineer")]);
    expect(body.capabilities).toContain("requestStock");
    expect(body.capabilities).not.toContain("viewAllActivity");
    expect(body.capabilities).not.toContain("reviewStockRequests");
    expect(body.capabilities).not.toContain("manageUsers");
  });

  it("ends the session on sign-out", async () => {
    const cookie = await signIn(office.username);
    const actor: Actor = { ...office, cookie };

    expect((await request(actor, "GET", "/items")).status).toBe(200);
    expect((await request(actor, "POST", "/auth/sign-out")).status).toBe(201);
    expect((await request(actor, "GET", "/items")).status).toBe(401);
  });
});

describe("authorisation is enforced on the server", () => {
  it.each([
    ["POST", "/stock/receive"],
    ["POST", "/stock/transfer"],
    ["POST", "/stock/adjust"],
    ["POST", "/items"],
    ["POST", "/maps"],
    ["POST", "/jobs"],
  ] as const)("refuses an Engineer %s %s", async (method, url) => {
    const response = await request(engineer, method, url, {});

    expect(response.status).toBe(403);
  });

  /*
   * Reading the list of people is a read — Office needs it to filter a log by
   * who did something. Changing anybody is still Admin's alone.
   */
  it("lets an Office user read the team but not change it", async () => {
    expect((await request(office, "GET", "/users")).status).toBe(200);
    expect((await request(office, "POST", "/users", {})).status).toBe(403);
    expect((await request(office, "PATCH", `/users/${engineer.id}`, {})).status).toBe(403);
    expect((await request(office, "DELETE", `/users/${engineer.id}`)).status).toBe(403);
  });

  it("refuses an Engineer the team list entirely", async () => {
    expect((await request(engineer, "GET", "/users")).status).toBe(403);
  });

  it("allows an Admin to manage users", async () => {
    expect((await request(admin, "GET", "/users")).status).toBe(200);
  });

  it("keeps what the service costs to the Admin, who is the one paying for it", async () => {
    // Each half is its own route, so each is checked: protecting one and
    // forgetting the other would leave the figures readable.
    for (const path of ["/billing/ai", "/billing/railway"]) {
      expect((await request(engineer, "GET", path)).status).toBe(403);
      expect((await request(office, "GET", path)).status).toBe(403);
      expect((await request(null, "GET", path)).status).toBe(401);
      expect((await request(admin, "GET", path)).status).toBe(200);
    }
  });

  it("lets every role read the inventory", async () => {
    for (const actor of [engineer, office, admin]) {
      expect((await request(actor, "GET", "/items")).status).toBe(200);
    }
  });
});

describe("stock operations", () => {
  let itemId: string;
  let storeA: string;
  let storeB: string;

  beforeEach(async () => {
    itemId = await seedItem("ITM-9001");
    storeA = await seedLocation("TEST-A");
    storeB = await seedLocation("TEST-B");
  });

  const receive = async (quantity: string, locationId = storeA): Promise<void> => {
    const response = await request(office, "POST", "/stock/receive", {
      itemId,
      locationId,
      quantity,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
  };

  const detail = async (): Promise<ItemDetailView> => {
    const response = await request(office, "GET", `/items/${itemId}`);

    return (response.body as { item: ItemDetailView }).item;
  };

  it("receives stock and records a transaction", async () => {
    await receive("250");
    const item = await detail();

    expect(item.onHand).toBe("250.000");
    expect(item.available).toBe("250.000");
    expect(item.recentTransactions[0]?.kind).toBe("Receive");
    expect(item.recentTransactions[0]?.actorName).toBe("Office user");
  });

  it("refuses to issue more than is on hand and leaves the balance untouched", async () => {
    await receive("10");

    const response = await request(engineer, "POST", "/stock/issue", {
      itemId,
      locationId: storeA,
      quantity: "11",
    });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).toContain("stock.insufficient_stock");
    expect((await detail()).onHand).toBe("10.000");
  });

  it("transfers between locations without changing the total", async () => {
    await receive("100");

    const response = await request(office, "POST", "/stock/transfer", {
      itemId,
      fromLocationId: storeA,
      toLocationId: storeB,
      quantity: "40",
    });

    expect(response.status).toBe(201);
    const item = await detail();
    expect(item.onHand).toBe("100.000");
    expect(item.balances.find((balance) => balance.locationCode === "TEST-A")?.quantity).toBe(
      "60.000",
    );
    expect(item.balances.find((balance) => balance.locationCode === "TEST-B")?.quantity).toBe(
      "40.000",
    );
  });

  it("requires a reason to adjust", async () => {
    await receive("10");

    const response = await request(office, "POST", "/stock/adjust", {
      itemId,
      locationId: storeA,
      countedQuantity: "9",
    });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).toContain("reason");
  });

  it("adjusts to a counted figure and keeps the reason on the transaction", async () => {
    await receive("10");

    const response = await request(office, "POST", "/stock/adjust", {
      itemId,
      locationId: storeA,
      countedQuantity: "8",
      reason: "Cycle count",
    });

    expect(response.status).toBe(201);
    const item = (response.body as StockOperationResponse).item;
    expect(item.onHand).toBe("8.000");
    expect(item.recentTransactions[0]?.reason).toBe("Cycle count");
  });

  it("keeps fractional arithmetic exact across operations", async () => {
    await receive("0.1");
    await receive("0.2");

    expect((await detail()).onHand).toBe("0.300");
  });

  it("rejects a quantity with too many decimal places", async () => {
    const response = await request(office, "POST", "/stock/receive", {
      itemId,
      locationId: storeA,
      quantity: "1.2345",
    });

    expect(response.status).toBe(422);
  });
});

describe("jobs, reservations and collection", () => {
  let itemId: string;
  let storeA: string;
  let jobId: string;

  beforeEach(async () => {
    itemId = await seedItem("ITM-9002");
    storeA = await seedLocation("TEST-J");
    await request(office, "POST", "/stock/receive", {
      itemId,
      locationId: storeA,
      quantity: "100",
    });

    const created = await request(office, "POST", "/jobs", {
      name: "Integration job",
      customer: "Test customer",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    jobId = (created.body as JobResponse).job.id;
  });

  it("creates a job with exactly one job-site location", async () => {
    const rows = await schema()
      .selectFrom("locations")
      .select("id")
      .where("job_id", "=", jobId)
      .execute();

    expect(rows).toHaveLength(1);
  });

  it("reduces availability on reserve without moving stock", async () => {
    const response = await request(engineer, "POST", `/jobs/${jobId}/reservations`, {
      itemId,
      quantity: "30",
    });

    expect(response.status).toBe(201);
    const item = (response.body as StockOperationResponse).item;
    expect(item.onHand).toBe("100.000");
    expect(item.reserved).toBe("30.000");
    expect(item.available).toBe("70.000");
  });

  /*
   * Failure mode: a reserve counted stock in an archived store as free, though
   * the screens did not and a later collect refuses to take from it.
   */
  it("does not count stock in an archived store as available to reserve", async () => {
    const archived = await seedLocation("TEST-ARCHIVED");
    await request(office, "POST", "/stock/receive", {
      itemId,
      locationId: archived,
      quantity: "50",
    });
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .updateTable("locations")
      .set({ is_active: false })
      .where("id", "=", archived)
      .execute();

    const response = await request(engineer, "POST", `/jobs/${jobId}/reservations`, {
      itemId,
      quantity: "120",
    });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).toContain("stock.insufficient_availability");
  });

  it("refuses to reserve more than is available", async () => {
    await request(engineer, "POST", `/jobs/${jobId}/reservations`, { itemId, quantity: "80" });

    const response = await request(engineer, "POST", `/jobs/${jobId}/reservations`, {
      itemId,
      quantity: "21",
    });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).toContain("stock.insufficient_availability");
  });

  it("moves collected stock to the job site and leaves the remainder reserved", async () => {
    const reserved = await request(engineer, "POST", `/jobs/${jobId}/reservations`, {
      itemId,
      quantity: "20",
    });
    const reservationId = await openReservationId(jobId);
    expect(reserved.status).toBe(201);

    const collected = await request(engineer, "POST", `/reservations/${reservationId}/collect`, {
      sourceLocationId: storeA,
      quantity: "12",
    });

    expect(collected.status, JSON.stringify(collected.body)).toBe(201);
    const item = (collected.body as StockOperationResponse).item;
    expect(item.onHand).toBe("100.000");
    expect(item.inStores).toBe("88.000");
    expect(item.atJobSites).toBe("12.000");
    expect(item.reserved).toBe("8.000");
    expect(item.available).toBe("80.000");
  });

  it("refuses an Engineer releasing a reservation but allows Office", async () => {
    await request(engineer, "POST", `/jobs/${jobId}/reservations`, { itemId, quantity: "5" });
    const reservationId = await openReservationId(jobId);

    expect(
      (await request(engineer, "POST", `/reservations/${reservationId}/release`, { reason: "x" }))
        .status,
    ).toBe(403);
    expect(
      (
        await request(office, "POST", `/reservations/${reservationId}/release`, {
          reason: "No longer needed",
        })
      ).status,
    ).toBe(201);
  });

  it("releases uncollected reservations when the job closes", async () => {
    await request(engineer, "POST", `/jobs/${jobId}/reservations`, { itemId, quantity: "25" });

    const closed = await request(office, "POST", `/jobs/${jobId}/close`);

    expect(closed.status, JSON.stringify(closed.body)).toBe(201);
    const job = (closed.body as JobResponse).job;
    expect(job.status).toBe("Closed");
    expect(job.reservations.every((reservation) => reservation.status === "Released")).toBe(true);

    const item = await request(office, "GET", `/items/${itemId}`);
    expect((item.body as { item: ItemDetailView }).item.available).toBe("100.000");
  });
});

async function openReservationId(jobId: string): Promise<string> {
  const row = await migrator
    .withSchema(STOCKCONTROL_SCHEMA)
    .selectFrom("reservations")
    .select("id")
    .where("job_id", "=", jobId)
    .where("status", "=", "Open")
    .orderBy("created_at", "desc")
    .executeTakeFirstOrThrow();

  return row.id;
}

describe("the low-stock list", () => {
  /*
   * Failure mode: the list was cut to a page in SQL and filtered afterwards, so
   * a page could come back short or empty while "more" was still true, and low
   * items on later pages were never reached unless every page was fetched.
   */
  it("pages over the items that really are low, with a total that matches", async () => {
    const store = await seedLocation("TEST-LOW");
    const lowOne = await seedItem("ITM-9501");
    const fine = await seedItem("ITM-9502");
    const lowTwo = await seedItem("ITM-9503");
    for (const id of [lowOne, fine, lowTwo]) {
      await schema()
        .updateTable("items")
        .set({ low_stock_threshold: "10" })
        .where("id", "=", id)
        .execute();
    }
    for (const [id, quantity] of [
      [lowOne, "2"],
      [fine, "50"],
      [lowTwo, "3"],
    ] as const) {
      await request(office, "POST", "/stock/receive", { itemId: id, locationId: store, quantity });
    }

    const all = await listItems(migrator, {
      limit: 500,
      offset: 0,
      belowThresholdOnly: true,
      viewerUserId: office.id,
    });
    const ids = all.rows.map((row) => row.id);
    expect(ids).toContain(lowOne);
    expect(ids).toContain(lowTwo);
    expect(ids).not.toContain(fine);
    expect(all.total).toBe(all.rows.length);

    const paged: string[] = [];
    for (let offset = 0; offset < all.total; offset += 1) {
      const page = await listItems(migrator, {
        limit: 1,
        offset,
        belowThresholdOnly: true,
        viewerUserId: office.id,
      });
      expect(page.rows, `page at ${String(offset)}`).toHaveLength(1);
      paged.push(...page.rows.map((row) => row.id));
    }
    expect(paged).toEqual(ids);
  });
});

describe("concurrency", () => {
  it("cannot over-issue when one reservation is collected twice at once", async () => {
    const itemId = await seedItem("ITM-9003");
    const storeA = await seedLocation("TEST-C");
    await request(office, "POST", "/stock/receive", {
      itemId,
      locationId: storeA,
      quantity: "100",
    });

    const created = await request(office, "POST", "/jobs", {
      name: "Concurrency job",
      customer: "Test customer",
    });
    const jobId = (created.body as JobResponse).job.id;
    await request(engineer, "POST", `/jobs/${jobId}/reservations`, { itemId, quantity: "10" });
    const reservationId = await openReservationId(jobId);

    /* Both ask for the whole reservation at the same moment. */
    const [first, second] = await Promise.all([
      request(engineer, "POST", `/reservations/${reservationId}/collect`, {
        sourceLocationId: storeA,
        quantity: "10",
      }),
      request(engineer, "POST", `/reservations/${reservationId}/collect`, {
        sourceLocationId: storeA,
        quantity: "10",
      }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses, `${JSON.stringify(first.body)} / ${JSON.stringify(second.body)}`).toEqual([
      201, 422,
    ]);

    const reservation = await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("reservations")
      .select(["quantity_collected", "status"])
      .where("id", "=", reservationId)
      .executeTakeFirstOrThrow();

    expect(reservation.quantity_collected).toBe("10.000");
    expect(reservation.status).toBe("Fulfilled");

    const item = await request(office, "GET", `/items/${itemId}`);
    const view = (item.body as { item: ItemDetailView }).item;
    expect(view.onHand).toBe("100.000");
    expect(view.atJobSites).toBe("10.000");
    expect(view.inStores).toBe("90.000");

    const collections = await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("transactions")
      .select("id")
      .where("reservation_id", "=", reservationId)
      .where("kind", "=", "Collect")
      .execute();

    expect(collections, "exactly one collection must have been recorded").toHaveLength(1);
  });

  /*
   * Failure mode: a reserve that landed just after a close had released the
   * job's reservations left an Open reservation on a Closed job, holding stock
   * nobody could collect.
   */
  it("never leaves an open reservation on a job that has been closed", async () => {
    const itemId = await seedItem("ITM-9005");
    const storeA = await seedLocation("TEST-CLOSE");
    await request(office, "POST", "/stock/receive", {
      itemId,
      locationId: storeA,
      quantity: "500",
    });

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const created = await request(office, "POST", "/jobs", {
        name: `Closing job ${String(attempt)}`,
        customer: "Test customer",
      });
      const jobId = (created.body as JobResponse).job.id;

      await Promise.all([
        request(office, "POST", `/jobs/${jobId}/reservations`, { itemId, quantity: "1" }),
        request(office, "POST", `/jobs/${jobId}/close`, {}),
      ]);

      const stranded = await schema()
        .selectFrom("reservations")
        .innerJoin("jobs", "jobs.id", "reservations.job_id")
        .select("reservations.id")
        .where("reservations.job_id", "=", jobId)
        .where("reservations.status", "=", "Open")
        .where("jobs.status", "=", "Closed")
        .execute();

      expect(stranded, `attempt ${String(attempt)}`).toHaveLength(0);
    }
  });

  it("cannot issue the same stock twice at once", async () => {
    const itemId = await seedItem("ITM-9004");
    const storeA = await seedLocation("TEST-D");
    await request(office, "POST", "/stock/receive", { itemId, locationId: storeA, quantity: "10" });

    const [first, second] = await Promise.all([
      request(engineer, "POST", "/stock/issue", { itemId, locationId: storeA, quantity: "10" }),
      request(engineer, "POST", "/stock/issue", { itemId, locationId: storeA, quantity: "10" }),
    ]);

    expect([first.status, second.status].sort()).toEqual([201, 422]);

    const item = await request(office, "GET", `/items/${itemId}`);
    expect((item.body as { item: ItemDetailView }).item.onHand).toBe("0.000");
  });
});

describe("users", () => {
  it("creates a user who can then sign in", async () => {
    const username = `new.user.${Date.now()}`;
    const created = await request(admin, "POST", "/users", {
      username,
      email: `${username}@example.com`,
      displayName: "New User",
      role: "Office",
      password: "another-long-password",
    });

    expect(created.status, JSON.stringify(created.body)).toBe(201);

    const signedIn = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: { username, password: "another-long-password" },
    });
    expect(signedIn.statusCode).toBe(201);
  });

  it("rejects a short password", async () => {
    const response = await request(admin, "POST", "/users", {
      username: "short",
      displayName: "Short",
      role: "Office",
      password: "short",
    });

    expect(response.status).toBe(422);
  });

  it("creates an account with no email address", async () => {
    const username = `no.address.${Date.now()}`;
    const created = await request(admin, "POST", "/users", {
      username,
      displayName: "No Address",
      role: "Engineer",
      password: "another-long-password",
    });

    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect((created.body as { user: { email: string | null } }).user.email).toBeNull();

    const signedIn = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: { username, password: "another-long-password" },
    });
    expect(signedIn.statusCode).toBe(201);
  });

  /* Emptying the field removes the address; it does not mean "leave it alone". */
  it("removes an email address when the field is emptied", async () => {
    const username = `clearable.${Date.now()}`;
    const created = await request(admin, "POST", "/users", {
      username,
      email: `${username}@example.com`,
      displayName: "Clearable",
      role: "Engineer",
      password: "another-long-password",
    });
    const userId = (created.body as { user: { id: string } }).user.id;

    const cleared = await request(admin, "PATCH", `/users/${userId}`, { email: "" });

    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect((cleared.body as { user: { email: string | null } }).user.email).toBeNull();
  });

  it("refuses a second account with the same username", async () => {
    const username = `taken.${Date.now()}`;
    const first = await request(admin, "POST", "/users", {
      username,
      displayName: "First",
      role: "Engineer",
      password: "another-long-password",
    });
    expect(first.status).toBe(201);

    const second = await request(admin, "POST", "/users", {
      username,
      displayName: "Second",
      role: "Engineer",
      password: "another-long-password",
    });

    expect(second.status).toBe(422);
    expect(JSON.stringify(second.body)).toContain("That username is already taken.");
  });

  /*
   * Sign-in takes a username only. Accepting an address here would give one
   * account two identifiers and reintroduce the mailbox requirement by the
   * back door.
   */
  it("refuses an email address at the sign-in field", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: { username: "integration.office@example.com", password: PASSWORD },
    });

    expect(response.statusCode).toBe(401);
  });

  it("ends active sessions when a user is disabled", async () => {
    const username = `disabled.${Date.now()}`;
    const created = await request(admin, "POST", "/users", {
      username,
      displayName: "To Disable",
      role: "Office",
      password: "another-long-password",
    });
    const userId = (created.body as { user: { id: string } }).user.id;
    const cookie = `stockcontrol.session=${await sessionValueFor(username)}`;
    const actor: Actor = { id: userId, username, cookie };

    await request(actor, "POST", "/auth/password", {
      currentPassword: "another-long-password",
      newPassword: "a-password-of-their-own",
    });
    expect((await request(actor, "GET", "/items")).status).toBe(200);

    await request(admin, "PATCH", `/users/${userId}`, { isActive: false });

    expect((await request(actor, "GET", "/items")).status).toBe(401);
  });

  /*
   * Failure mode: a leaver's account was switched off but their email address
   * and photograph stayed in the database for as long as the ledger did, which
   * is six years of holding contact details that nothing could ever use.
   */
  it("removes a leaver's email address and photograph when the account is disabled", async () => {
    const created = await request(admin, "POST", "/users", {
      username: `leaver.${Date.now()}`,
      email: "leaver@example.test",
      displayName: "Leaving Person",
      role: "Office",
      password: "another-long-password",
    });
    const userId = (created.body as { user: { id: string } }).user.id;
    await schema()
      .insertInto("user_profile_photos")
      .values({
        id: randomUUID(),
        user_id: userId,
        object_key: `leaver/${userId}`,
        original_file_name: "me.jpg",
        media_type: "image/jpeg",
        byte_length: 1,
        sha256: "b".repeat(64),
      })
      .execute();

    // Sending an address in the same request must not keep it.
    const disabled = await request(admin, "PATCH", `/users/${userId}`, {
      isActive: false,
      email: "still@example.test",
    });
    expect(disabled.status).toBeLessThan(300);

    const row = await schema()
      .selectFrom("users")
      .select(["display_name", "email", "deactivated_at"])
      .where("id", "=", userId)
      .executeTakeFirstOrThrow();
    expect(row.email).toBeNull();
    expect(row.deactivated_at).not.toBeNull();
    // The name stays: the ledger has to say who moved stock.
    expect(row.display_name).toBe("Leaving Person");
    expect(
      await schema()
        .selectFrom("user_profile_photos")
        .select("id")
        .where("user_id", "=", userId)
        .execute(),
    ).toEqual([]);

    const addBack = await request(admin, "PATCH", `/users/${userId}`, {
      email: "again@example.test",
    });
    expect(addBack.status).toBe(422);
    expect(JSON.stringify(addBack.body)).toContain("Switch the account back on");

    const reactivated = await request(admin, "PATCH", `/users/${userId}`, { isActive: true });
    expect(reactivated.status).toBeLessThan(300);
    const back = await schema()
      .selectFrom("users")
      .select(["email", "deactivated_at"])
      .where("id", "=", userId)
      .executeTakeFirstOrThrow();
    expect(back.email).toBeNull();
    expect(back.deactivated_at).toBeNull();
  });

  it("will not switch an anonymised account back on", async () => {
    const created = await request(admin, "POST", "/users", {
      username: `former.${Date.now()}`,
      displayName: "Made Anonymous",
      role: "Office",
      password: "another-long-password",
    });
    const userId = (created.body as { user: { id: string } }).user.id;
    await request(admin, "PATCH", `/users/${userId}`, { isActive: false });
    await schema()
      .updateTable("users")
      .set({ anonymised_at: new Date() })
      .where("id", "=", userId)
      .execute();

    const response = await request(admin, "PATCH", `/users/${userId}`, { isActive: true });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).toContain("Create a new account instead");
  });

  /*
   * Failure mode: "must change password" was only a browser redirect, so a
   * person holding an Admin-set password could use the whole API without ever
   * choosing their own.
   */
  it("keeps an Admin-set temporary password to the password change until it is changed", async () => {
    const username = `temporary.${Date.now()}`;
    const created = await request(admin, "POST", "/users", {
      username,
      displayName: "Temporary",
      role: "Office",
      password: "another-long-password",
    });
    const userId = (created.body as { user: { id: string } }).user.id;
    const cookie = `stockcontrol.session=${await sessionValueFor(username)}`;
    const actor: Actor = { id: userId, username, cookie };

    expect((await request(actor, "GET", "/items")).status).toBe(403);

    const changed = await request(actor, "POST", "/auth/password", {
      currentPassword: "another-long-password",
      newPassword: "a-password-of-their-own",
    });
    expect(changed.status).toBeLessThan(300);

    expect((await request(actor, "GET", "/items")).status).toBe(200);
  });

  it("will not let the last active Admin be demoted", async () => {
    const response = await request(admin, "PATCH", `/users/${admin.id}`, { role: "Office" });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).toContain("your own role");
  });
});

async function sessionValueFor(username: string): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/sign-in",
    payload: { username, password: "another-long-password" },
  });

  return response.cookies.find((cookie) => cookie.name === "stockcontrol.session")?.value ?? "";
}

describe("dashboard", () => {
  /* The payload is shaped by the role, not filtered by the browser. */
  it("gives an Engineer their own work and no business-wide figures", async () => {
    const response = await request(engineer, "GET", "/dashboard");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      role: "Engineer",
      myJobs: expect.any(Array),
      myReservations: expect.any(Array),
      myRequests: expect.any(Array),
    });
    expect(response.body).not.toHaveProperty("lowStock");
    expect(response.body).not.toHaveProperty("counts");
  });

  it.each(["Office", "Admin"] as const)("gives %s what needs deciding", async (role) => {
    const response = await request(role === "Office" ? office : admin, "GET", "/dashboard");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      role,
      lowStock: expect.any(Array),
      upcomingJobs: expect.any(Array),
      openReservations: expect.any(Array),
      pendingRequests: expect.any(Array),
      recentTransactions: expect.any(Array),
      counts: {
        pendingRequests: expect.any(Number),
        lowStock: expect.any(Number),
        jobsAwaitingSignOff: expect.any(Number),
        ordersOnTheWay: expect.any(Number),
      },
    });
  });
});

/**
 * Requirements section 9.2: an Engineer sees their own activity and nobody
 * else's. The narrowing is the server's, so a hand-built request that asks for
 * somebody else's log has to come back with the caller's own instead.
 */
describe("who can see whose activity", () => {
  let itemId: string;
  let storeId: string;

  beforeEach(async () => {
    itemId = await seedItem("ITM-9100");
    storeId = await seedLocation("TEST-SCOPE");

    /* One movement by Office, one by the Engineer. */
    await request(office, "POST", "/stock/receive", {
      itemId,
      locationId: storeId,
      quantity: "50",
    });
    await request(engineer, "POST", "/stock/issue", { itemId, locationId: storeId, quantity: "5" });
  });

  it("shows an Office user both movements", async () => {
    const response = await request(office, "GET", "/transactions");
    const actors = new Set(
      (response.body as TransactionListResponse).rows.map((row) => row.actorUserId),
    );

    expect(actors).toContain(office.id);
    expect(actors).toContain(engineer.id);
  });

  it("shows an Engineer only their own, even when they ask for someone else's", async () => {
    const response = await request(engineer, "GET", `/transactions?actorUserId=${office.id}`);
    const rows = (response.body as TransactionListResponse).rows;

    expect(response.status).toBe(200);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.actorUserId === engineer.id)).toBe(true);
  });

  it("narrows an item's own history the same way", async () => {
    const officeView = await request(office, "GET", `/items/${itemId}`);
    const engineerView = await request(engineer, "GET", `/items/${itemId}`);

    const officeActors = new Set(
      (officeView.body as { item: ItemDetailView }).item.recentTransactions.map(
        (row) => row.actorUserId,
      ),
    );
    const engineerActors = new Set(
      (engineerView.body as { item: ItemDetailView }).item.recentTransactions.map(
        (row) => row.actorUserId,
      ),
    );

    expect(officeActors.size).toBe(2);
    expect([...engineerActors]).toEqual([engineer.id]);
  });
});

/** The demand loop the MVP left out: ask, then have somebody decide. */
describe("stock requests", () => {
  let itemId: string;
  let storeId: string;
  let jobId: string;

  beforeEach(async () => {
    itemId = await seedItem("ITM-9200");
    storeId = await seedLocation("TEST-REQ");
    await request(office, "POST", "/stock/receive", {
      itemId,
      locationId: storeId,
      quantity: "100",
    });

    const created = await request(office, "POST", "/jobs", {
      name: "Request job",
      customer: "Test customer",
    });
    jobId = (created.body as JobResponse).job.id;
  });

  const raise = async (payload: Record<string, unknown>): Promise<StockRequestResponse> => {
    const response = await request(engineer, "POST", "/stock-requests", payload);

    expect(response.status, JSON.stringify(response.body)).toBe(201);

    return response.body as StockRequestResponse;
  };

  it("approving a request that names a job creates the reservation", async () => {
    const { request: raised } = await raise({ itemId, jobId, quantity: "10" });

    expect(raised.status).toBe("Pending");
    expect(raised.reservationId).toBeNull();

    const approved = await request(admin, "POST", `/stock-requests/${raised.id}/approve`, {});
    const decided = (approved.body as StockRequestResponse).request;

    expect(approved.status).toBe(201);
    expect(decided.status).toBe("Approved");
    expect(decided.reservationId).not.toBeNull();

    /* Availability moved, because the reservation is a real one. */
    const item = await request(office, "GET", `/items/${itemId}`);
    expect((item.body as { item: ItemDetailView }).item.reserved).toBe("10.000");
  });

  const openReservations = async (): Promise<number> =>
    (
      await schema()
        .selectFrom("reservations")
        .select("id")
        .where("job_id", "=", jobId)
        .where("status", "=", "Open")
        .execute()
    ).length;

  /*
   * Failure mode: the request was read without a lock, so two approvals at once
   * both saw "Pending" and both reserved, leaving one reservation open with
   * nothing pointing at it and the stock committed twice.
   */
  it("reserves once when the same request is approved twice at the same moment", async () => {
    const { request: raised } = await raise({ itemId, jobId, quantity: "10" });

    const [first, second] = await Promise.all([
      request(admin, "POST", `/stock-requests/${raised.id}/approve`, {}),
      request(office, "POST", `/stock-requests/${raised.id}/approve`, {}),
    ]);

    expect([first.status, second.status].sort()).toEqual([201, 422]);
    expect(await openReservations()).toBe(1);
  });

  it("never leaves stock reserved for a request that was withdrawn as it was approved", async () => {
    const { request: raised } = await raise({ itemId, jobId, quantity: "10" });

    await Promise.all([
      request(admin, "POST", `/stock-requests/${raised.id}/approve`, {}),
      request(engineer, "POST", `/stock-requests/${raised.id}/cancel`, {}),
    ]);

    const listed = await request(admin, "GET", "/stock-requests");
    const final = (listed.body as StockRequestListResponse).rows.find(
      (row) => row.id === raised.id,
    );

    expect(["Approved", "Cancelled"]).toContain(final?.status);
    expect(await openReservations()).toBe(final?.status === "Approved" ? 1 : 0);
  });

  it("leaves a request pending when the stock is not there to commit", async () => {
    const { request: raised } = await raise({ itemId, jobId, quantity: "999999" });
    const approved = await request(admin, "POST", `/stock-requests/${raised.id}/approve`, {});

    expect(approved.status).toBe(422);

    const listed = await request(admin, "GET", "/stock-requests?status=Pending");
    const rows = (listed.body as StockRequestListResponse).rows;

    expect(rows.some((row) => row.id === raised.id)).toBe(true);
  });

  it("requires a reason to turn one down", async () => {
    const { request: raised } = await raise({ itemId, quantity: "5" });

    expect((await request(office, "POST", `/stock-requests/${raised.id}/reject`, {})).status).toBe(
      422,
    );

    const rejected = await request(office, "POST", `/stock-requests/${raised.id}/reject`, {
      decisionNote: "Plenty in the main store.",
    });

    expect((rejected.body as StockRequestResponse).request.status).toBe("Rejected");
  });

  it("refuses an Engineer the decision, and shows them only their own", async () => {
    const { request: raised } = await raise({ itemId, quantity: "5" });

    expect(
      (await request(engineer, "POST", `/stock-requests/${raised.id}/approve`, {})).status,
    ).toBe(403);

    const otherPersons = await request(office, "POST", "/stock-requests", {
      itemId,
      quantity: "3",
    });
    expect(otherPersons.status).toBe(201);

    const listed = await request(engineer, "GET", "/stock-requests");
    const rows = (listed.body as StockRequestListResponse).rows;

    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.requestedById === engineer.id)).toBe(true);
  });

  it("lets the person who asked withdraw it, and nobody else", async () => {
    const { request: raised } = await raise({ itemId, quantity: "5" });

    expect((await request(office, "POST", `/stock-requests/${raised.id}/cancel`)).status).toBe(422);

    const cancelled = await request(engineer, "POST", `/stock-requests/${raised.id}/cancel`);

    expect((cancelled.body as StockRequestResponse).request.status).toBe("Cancelled");
  });
});

describe("job assignment", () => {
  let jobId: string;

  beforeEach(async () => {
    const created = await request(office, "POST", "/jobs", {
      name: "Assignment job",
      customer: "Test customer",
    });
    jobId = (created.body as JobResponse).job.id;
  });

  it("puts a job on the assigned engineer's dashboard and nobody else's", async () => {
    const assigned = await request(office, "POST", `/jobs/${jobId}/assignments`, {
      userId: engineer.id,
    });

    expect(assigned.status).toBe(201);
    expect((assigned.body as JobResponse).job.assignees).toEqual([
      expect.objectContaining({ userId: engineer.id, role: "Engineer" }),
    ]);

    const dashboard = await request(engineer, "GET", "/dashboard");
    const myJobs = (dashboard.body as { myJobs: readonly { id: string }[] }).myJobs;

    expect(myJobs.some((job) => job.id === jobId)).toBe(true);
  });

  it("is idempotent, and removable", async () => {
    await request(office, "POST", `/jobs/${jobId}/assignments`, { userId: engineer.id });
    const again = await request(office, "POST", `/jobs/${jobId}/assignments`, {
      userId: engineer.id,
    });

    expect(again.status).toBe(201);
    expect((again.body as JobResponse).job.assignees).toHaveLength(1);

    const removed = await request(office, "DELETE", `/jobs/${jobId}/assignments/${engineer.id}`);

    expect((removed.body as JobResponse).job.assignees).toEqual([]);
  });

  it("refuses an Engineer the ability to assign themselves", async () => {
    const response = await request(engineer, "POST", `/jobs/${jobId}/assignments`, {
      userId: engineer.id,
    });

    expect(response.status).toBe(403);
  });
});

describe("finding an item by a scanned code", () => {
  it("resolves a reference, a barcode and a part number alike", async () => {
    const itemId = await seedItem("ITM-9300");

    await request(office, "PATCH", `/items/${itemId}`, {
      barcode: "5010000009300",
      partNumber: "PN-9300",
    });

    for (const code of ["ITM-9300", "itm-9300", "5010000009300", "PN-9300"]) {
      const response = await request(engineer, "GET", `/items/lookup?code=${code}`);

      expect(response.status, code).toBe(200);
      expect((response.body as { item: ItemDetailView }).item.id).toBe(itemId);
    }
  });

  /*
   * Found by recording a training video: a scanner reads the EAN-13 label
   * 0050100079192 as the 12-digit 050100079192, which is the same product, and
   * the app said "not recognised" for a barcode that was in the catalogue.
   */
  it("treats a 12-digit and a 13-digit form of one barcode as the same product", async () => {
    const stored13 = await seedItem("ITM-9301");
    const stored12 = await seedItem("ITM-9302");

    await request(office, "PATCH", `/items/${stored13}`, { barcode: "0050100079192" });
    await request(office, "PATCH", `/items/${stored12}`, { barcode: "012345678905" });

    for (const [code, expected] of [
      ["050100079192", stored13],
      ["0050100079192", stored13],
      ["0012345678905", stored12],
      ["012345678905", stored12],
    ] as const) {
      const response = await request(engineer, "GET", `/items/lookup?code=${code}`);

      expect(response.status, code).toBe(200);
      expect((response.body as { item: ItemDetailView }).item.id, code).toBe(expected);
    }
  });

  it("says so plainly when nothing matches", async () => {
    const response = await request(engineer, "GET", "/items/lookup?code=NOT-A-CODE");

    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).toContain("No item matches that code");
  });
});
