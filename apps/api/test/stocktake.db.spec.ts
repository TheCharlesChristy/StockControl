import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type {
  AlertListResponse,
  JobResponse,
  SetStocktakeCountResponse,
  StocktakeListResponse,
  StocktakeResponse,
  StocktakeUnderCountResponse,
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
 * These run against a real PostgreSQL because every claim that matters is about
 * the ledger: that a count never moves a balance by itself, that posting it
 * adds ordinary Adjust lines, that a line counted before somebody booked stock
 * cannot be posted, and that nobody can approve their own count.
 */

const PASSWORD = "integration-password";

interface Actor {
  readonly id: string;
  readonly cookie: string;
}

type Role = "Engineer" | "Office" | "Admin";

let app: NestFastifyApplication;
let migrator: Kysely<StockControlDatabase>;
let office: Actor;
let secondOffice: Actor;
let admin: Actor;
let engineer: Actor;
let otherEngineer: Actor;
let storeId: string;
let vanId: string;
let valveId: string;
let pipeId: string;
let tapeId: string;

const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
  migrator.withSchema(STOCKCONTROL_SCHEMA);

async function createUser(username: string, role: Role): Promise<Actor> {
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

async function send<Body>(
  actor: Actor,
  method: "GET" | "POST" | "PUT" | "PATCH",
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

const post = <Body>(
  actor: Actor,
  url: string,
  payload: unknown = {},
): ReturnType<typeof send<Body>> => send<Body>(actor, "POST", url, payload);

async function createItem(reference: string, name: string, cost: string | null): Promise<string> {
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
      unit_cost: cost,
      is_active: true,
    })
    .execute();

  return id;
}

const balance = async (itemId: string, locationId: string): Promise<string> =>
  (
    await schema()
      .selectFrom("stock_levels")
      .select("quantity")
      .where("item_id", "=", itemId)
      .where("location_id", "=", locationId)
      .executeTakeFirst()
  )?.quantity ?? "0";

const count = (
  actor: Actor,
  id: string,
  itemId: string,
  quantity: string,
): ReturnType<typeof send<SetStocktakeCountResponse>> =>
  send<SetStocktakeCountResponse>(actor, "PUT", `/stocktakes/${id}/lines/${itemId}`, { quantity });

describe("stocktake", () => {
  beforeAll(async () => {
    const { createApiApplication } = await import("../src/bootstrap");

    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });

    for (const table of [
      "stocktake_lines",
      "stocktakes",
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
    office = await createUser("count.office", "Office");
    secondOffice = await createUser("count.office2", "Office");
    admin = await createUser("count.admin", "Admin");
    engineer = await createUser("count.engineer", "Engineer");
    otherEngineer = await createUser("count.other", "Engineer");

    storeId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeId,
        code: "CT-STORE",
        name: "Count test store",
        kind: "Store",
        job_id: null,
        is_active: true,
        map_id: null,
        geometry: null,
        derived_parent_id: null,
      })
      .execute();
    valveId = await createItem("CT-0001", "Count valve", "29");
    pipeId = await createItem("CT-0002", "Count pipe", "4.9");
    tapeId = await createItem("CT-0003", "Count tape", null);
    await send(office, "POST", "/stock/receive", {
      itemId: valveId,
      locationId: storeId,
      quantity: "7",
    });
    await send(office, "POST", "/stock/receive", {
      itemId: pipeId,
      locationId: storeId,
      quantity: "26",
    });

    const van = await post<{ van: { id: string } }>(office, "/vans", { name: "Count van" });
    vanId = van.body.van.id;
    await send(office, "PUT", `/vans/${vanId}/drivers`, { userIds: [engineer.id] });
    await send(office, "POST", "/stock/transfer", {
      itemId: pipeId,
      fromLocationId: storeId,
      toLocationId: vanId,
      quantity: "6",
    });
  });

  afterAll(async () => {
    /* Other specs delete users, items and locations, which a count would otherwise block. */
    await schema().deleteFrom("stocktake_lines").execute();
    await schema().deleteFrom("stocktakes").execute();
    await schema().deleteFrom("van_levels").execute();
    await schema().deleteFrom("van_assignments").execute();
    await app.close();
    await migrator.destroy();
  });

  let storeCount: string;

  it("lets only the office start a count, and lists every part the ledger says is there", async () => {
    expect((await post(engineer, "/stocktakes", { locationId: vanId })).status).toBe(403);

    const started = await post<StocktakeResponse>(office, "/stocktakes", { locationId: storeId });
    expect(started.status).toBe(201);
    storeCount = started.body.stocktake.id;
    expect(started.body.stocktake).toMatchObject({
      reference: "ST-0001",
      status: "Counting",
      totalLines: 2,
      countedLines: 0,
    });
    expect(started.body.stocktake.lines.map((line) => line.itemReference)).toEqual([
      "CT-0002",
      "CT-0001",
    ]);
  });

  it("keeps the count blind: no expected figure is sent to anybody while it is under way", async () => {
    await count(office, storeCount, valveId, "6");
    const detail = await send<StocktakeResponse>(office, "GET", `/stocktakes/${storeCount}`);

    for (const line of detail.body.stocktake.lines) {
      expect(line.expected).toBeNull();
      expect(line.difference).toBeNull();
      expect(line.value).toBeNull();
    }
    expect(detail.body.stocktake.lines.find((line) => line.itemId === valveId)?.counted).toBe("6");
  });

  it("refuses a second open count of the same place", async () => {
    const again = await post<{ detail?: string }>(secondOffice, "/stocktakes", {
      locationId: storeId,
    });

    expect(again.status).toBe(422);
    expect(JSON.stringify(again.body)).toContain("ST-0001");
  });

  it("will not count a negative or non-numeric quantity", async () => {
    expect((await count(office, storeCount, pipeId, "-1")).status).toBe(422);
    expect((await count(office, storeCount, pipeId, "lots")).status).toBe(422);
  });

  it("adds a part found on the shelf that the ledger did not expect", async () => {
    const found = await count(office, storeCount, tapeId, "3");

    expect(found.status).toBe(200);
    expect(found.body).toMatchObject({ countedLines: 2, totalLines: 3 });
  });

  it("does not move any balance while counting", async () => {
    expect(await balance(valveId, storeId)).toBe("7.000");
    expect(await balance(tapeId, storeId)).toBe("0");
  });

  it("will not finish a count with nothing counted", async () => {
    const empty = await post<StocktakeResponse>(office, "/stocktakes", { locationId: vanId });
    expect((await post(office, `/stocktakes/${empty.body.stocktake.id}/finish`)).status).toBe(422);
    await post(office, `/stocktakes/${empty.body.stocktake.id}/cancel`);
  });

  it("shows the office the ledger's figures once counting is finished, and tells the office", async () => {
    await count(office, storeCount, pipeId, "24");
    const finished = await post<StocktakeResponse>(office, `/stocktakes/${storeCount}/finish`);

    expect(finished.status).toBe(201);
    expect(finished.body.stocktake.status).toBe("InReview");
    const byName = Object.fromEntries(
      finished.body.stocktake.lines.map((line) => [line.itemReference, line]),
    );
    expect(byName["CT-0001"]).toMatchObject({
      counted: "6",
      expected: "7",
      difference: "-1",
      value: "-29.0000",
    });
    expect(byName["CT-0002"]).toMatchObject({
      counted: "24",
      expected: "20",
      difference: "4",
      value: "19.6000",
    });
    /* No cost is known for tape, so the difference is reported but not valued. */
    expect(byName["CT-0003"]).toMatchObject({
      counted: "3",
      expected: "0",
      difference: "3",
      value: null,
    });
    expect(finished.body.stocktake).toMatchObject({ netValue: "-9.4000", unpricedCount: 1 });

    const alerts = await send<AlertListResponse>(secondOffice, "GET", "/alerts");
    expect(alerts.body.alerts.some((alert) => alert.kind === "StocktakeReady")).toBe(true);
    const own = await send<AlertListResponse>(office, "GET", "/alerts");
    expect(own.body.alerts.some((alert) => alert.kind === "StocktakeReady")).toBe(false);
  });

  it("stops the person who counted from posting their own count, but not an Admin", async () => {
    const refused = await post(office, `/stocktakes/${storeCount}/post`, { itemIds: [valveId] });
    expect(refused.status).toBe(403);

    const detail = await send<StocktakeResponse>(office, "GET", `/stocktakes/${storeCount}`);
    expect(detail.body.stocktake.canPost).toBe(false);
    const adminView = await send<StocktakeResponse>(admin, "GET", `/stocktakes/${storeCount}`);
    expect(adminView.body.stocktake.canPost).toBe(true);
  });

  it("flags a line whose stock moved after it was counted and refuses to post it", async () => {
    await send(secondOffice, "POST", "/stock/issue", {
      itemId: valveId,
      locationId: storeId,
      quantity: "1",
    });

    const detail = await send<StocktakeResponse>(secondOffice, "GET", `/stocktakes/${storeCount}`);
    const valve = detail.body.stocktake.lines.find((line) => line.itemId === valveId);
    expect(valve?.movedSinceCounted).toBe(true);

    const refused = await post<{ detail?: string }>(
      secondOffice,
      `/stocktakes/${storeCount}/post`,
      {
        itemIds: [valveId, pipeId],
      },
    );
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain("Count valve");
    /* The refusal rolled everything back, so the pipe was not adjusted either. */
    expect(await balance(pipeId, storeId)).toBe("20.000");
  });

  it("sends a line back for a recount and keeps the first figure", async () => {
    const sent = await post<StocktakeResponse>(secondOffice, `/stocktakes/${storeCount}/recount`, {
      itemIds: [valveId],
    });

    expect(sent.status).toBe(201);
    expect(sent.body.stocktake.status).toBe("Counting");
    expect(sent.body.stocktake.lines.find((line) => line.itemId === valveId)?.counted).toBeNull();

    await count(secondOffice, storeCount, valveId, "5");
    await post(secondOffice, `/stocktakes/${storeCount}/finish`);
    const after = await send<StocktakeResponse>(admin, "GET", `/stocktakes/${storeCount}`);
    expect(after.body.stocktake.lines.find((line) => line.itemId === valveId)).toMatchObject({
      counted: "5",
      expected: "6",
      difference: "-1",
      firstCounted: "6",
      movedSinceCounted: false,
    });
  });

  it("posts the ticked differences as Adjust lines and leaves the unticked ones alone", async () => {
    const posted = await post<StocktakeResponse>(admin, `/stocktakes/${storeCount}/post`, {
      itemIds: [valveId, pipeId],
      note: "Year end",
    });

    expect(posted.status).toBe(201);
    expect(posted.body.stocktake.status).toBe("Posted");
    expect(await balance(valveId, storeId)).toBe("5.000");
    expect(await balance(pipeId, storeId)).toBe("24.000");
    /* The tape was found but not ticked, so nothing was booked for it. */
    expect(await balance(tapeId, storeId)).toBe("0");

    const lines = Object.fromEntries(
      posted.body.stocktake.lines.map((line) => [line.itemReference, line.adjusted]),
    );
    expect(lines).toEqual({ "CT-0001": true, "CT-0002": true, "CT-0003": false });

    const adjustments = await schema()
      .selectFrom("transactions")
      .select(["kind", "reason", "actor_user_id"])
      .where("kind", "=", "Adjust")
      .execute();
    expect(adjustments).toHaveLength(2);
    expect(adjustments.every((row) => row.actor_user_id === admin.id)).toBe(true);
    expect(adjustments.map((row) => row.reason).join("|")).toContain(
      "Stocktake ST-0001: counted 5, ledger said 6. Year end",
    );
  });

  it("will not post, recount or count a count that has already been posted", async () => {
    expect((await post(admin, `/stocktakes/${storeCount}/post`, { itemIds: [] })).status).toBe(422);
    expect((await count(admin, storeCount, valveId, "9")).status).toBe(422);
    expect((await post(admin, `/stocktakes/${storeCount}/cancel`)).status).toBe(422);
  });

  it("lets an engineer count only their own van, blind, and never see the ledger or post", async () => {
    const started = await post<StocktakeResponse>(office, "/stocktakes", { locationId: vanId });
    const id = started.body.stocktake.id;

    const mine = await send<StocktakeListResponse>(engineer, "GET", "/stocktakes");
    expect(
      mine.body.stocktakes.filter((entry) => entry.status === "Counting").map((entry) => entry.id),
    ).toEqual([id]);
    const theirs = await send<StocktakeListResponse>(otherEngineer, "GET", "/stocktakes");
    expect(theirs.body.stocktakes).toEqual([]);
    expect((await send(otherEngineer, "GET", `/stocktakes/${id}`)).status).toBe(404);
    expect((await count(otherEngineer, id, pipeId, "6")).status).toBe(404);

    expect((await count(engineer, id, pipeId, "5")).status).toBe(200);
    expect((await post(engineer, `/stocktakes/${id}/finish`)).status).toBe(201);

    const after = await send<StocktakeResponse>(engineer, "GET", `/stocktakes/${id}`);
    expect(after.body.stocktake.canReview).toBe(false);
    expect(after.body.stocktake.netValue).toBeNull();
    for (const line of after.body.stocktake.lines) {
      expect(line.expected).toBeNull();
      expect(line.value).toBeNull();
    }
    expect((await post(engineer, `/stocktakes/${id}/post`, { itemIds: [pipeId] })).status).toBe(
      403,
    );
    expect((await post(engineer, `/stocktakes/${id}/cancel`)).status).toBe(403);

    const posted = await post<StocktakeResponse>(secondOffice, `/stocktakes/${id}/post`, {
      itemIds: [pipeId],
    });
    expect(posted.status).toBe(201);
    expect(await balance(pipeId, vanId)).toBe("5.000");
  });

  it("tells everybody which places are under count, and nothing more", async () => {
    const open = await post<StocktakeResponse>(office, "/stocktakes", { locationId: storeId });
    const seen = await send<StocktakeUnderCountResponse>(
      otherEngineer,
      "GET",
      "/stocktakes/under-count",
    );

    expect(seen.body.underCount).toEqual([
      {
        stocktakeId: open.body.stocktake.id,
        reference: "ST-0004",
        locationId: storeId,
        status: "Counting",
      },
    ]);

    const cancelled = await post<StocktakeResponse>(
      office,
      `/stocktakes/${open.body.stocktake.id}/cancel`,
    );
    expect(cancelled.body.stocktake.status).toBe("Cancelled");
    const none = await send<StocktakeUnderCountResponse>(
      otherEngineer,
      "GET",
      "/stocktakes/under-count",
    );
    expect(none.body.underCount).toEqual([]);
  });

  it("will not count a job site", async () => {
    const job = await post<JobResponse>(office, "/jobs", { name: "Oak Rd", customer: "Smith" });

    expect(
      (await post(office, "/stocktakes", { locationId: job.body.job.jobSiteLocationId })).status,
    ).toBe(422);
  });
});
