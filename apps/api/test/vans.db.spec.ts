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
 * the database: that van stock is on hand but never available to reserve, that
 * an engineer cannot draw from a van that is not theirs, and that approving a
 * restock is a real transfer in the ledger.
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
let storeId: string;
let jobId: string;
let jobSiteId: string;
let vanId: string;

const levelAt = async (locationId: string): Promise<string> =>
  (
    await schema()
      .selectFrom("stock_levels")
      .select("quantity")
      .where("item_id", "=", itemId)
      .where("location_id", "=", locationId)
      .executeTakeFirst()
  )?.quantity ?? "0";

describe("vans", () => {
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
    office = await createUser("van.office", "Office");
    engineer = await createUser("van.engineer", "Engineer");
    otherEngineer = await createUser("van.other", "Engineer");

    storeId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeId,
        code: "VN-STORE",
        name: "Van test store",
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
        reference: "VN-0001",
        name: "Van isolating valve",
        unit: "ea",
        barcode: null,
        part_number: null,
        low_stock_threshold: null,
        is_active: true,
      })
      .execute();
    await post(office, "/stock/receive", { itemId, locationId: storeId, quantity: "10" });
    const created = await post<JobResponse>(office, "/jobs", { name: "Oak Rd", customer: "Smith" });
    jobId = created.body.job.id;
    jobSiteId = created.body.job.jobSiteLocationId;
  });

  afterAll(async () => {
    /* Other specs delete locations, which these tables would otherwise block. */
    await schema().deleteFrom("van_levels").execute();
    await schema().deleteFrom("van_assignments").execute();
    await app.close();
    await migrator.destroy();
  });

  it("lets the office create a van, choose its drivers and set its usual levels", async () => {
    const created = await post<{ van: { id: string; code: string } }>(office, "/vans", {
      name: "Van 1",
    });
    expect(created.status).toBe(201);
    expect(created.body.van.code).toBe("VAN-1");
    vanId = created.body.van.id;

    const drivers = await send<{ van: { drivers: { userId: string }[] } }>(
      office,
      "PUT",
      `/vans/${vanId}/drivers`,
      { userIds: [engineer.id] },
    );
    expect(drivers.body.van.drivers.map((driver) => driver.userId)).toEqual([engineer.id]);

    const levels = await send<{ van: { lines: { shortfall: string; belowLevel: boolean }[] } }>(
      office,
      "PUT",
      `/vans/${vanId}/levels`,
      { levels: [{ itemId, level: "8" }] },
    );
    expect(levels.body.van.lines).toMatchObject([{ shortfall: "8.000", belowLevel: true }]);
  });

  it("shows an engineer only the vans they drive, and refuses the others", async () => {
    const mine = await send<{ vans: { id: string }[] }>(engineer, "GET", "/vans");
    expect(mine.body.vans.map((van) => van.id)).toEqual([vanId]);

    const theirs = await send<{ vans: unknown[] }>(otherEngineer, "GET", "/vans");
    expect(theirs.body.vans).toEqual([]);
    expect((await send(otherEngineer, "GET", `/vans/${vanId}`)).status).toBe(403);
  });

  it("does not let an engineer create a van or change its levels", async () => {
    expect((await post(engineer, "/vans", { name: "Sneaky" })).status).toBe(403);
    expect((await send(engineer, "PUT", `/vans/${vanId}/levels`, { levels: [] })).status).toBe(403);
  });

  it("counts van stock as on hand but not as available to reserve", async () => {
    const moved = await post<StockOperationResponse>(office, "/stock/transfer", {
      itemId,
      fromLocationId: storeId,
      toLocationId: vanId,
      quantity: "6",
    });
    expect(moved.status).toBe(201);
    expect(moved.body.item).toMatchObject({
      onHand: "10.000",
      inStores: "4.000",
      inVans: "6.000",
      available: "4.000",
    });
  });

  it("lets a driver book stock to a job straight from their van, even with none in the stores", async () => {
    /* Empty the stores so only the van can supply it. */
    await post(office, "/stock/issue", { itemId, locationId: storeId, quantity: "4" });

    const response = await post<StockOperationResponse>(engineer, `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: vanId,
      quantity: "2",
    });

    expect(response.status).toBe(201);
    expect(await levelAt(vanId)).toBe("4.000");
    expect(await levelAt(jobSiteId)).toBe("2.000");
  });

  /*
   * Found in the 8 Dec review: the van pages refused a colleague's van, but the
   * item page listed what every van held, so the rule could be walked around.
   */
  it("tells an engineer how many are in vans but only which van if they drive it", async () => {
    const seen = async (actor: Actor): Promise<{ inVans: string; vans: string[] }> => {
      const response = await send<{
        item: { inVans: string; balances: { kind: string; locationId: string }[] };
      }>(actor, "GET", `/items/${itemId}`);
      return {
        inVans: response.body.item.inVans,
        vans: response.body.item.balances
          .filter((balance) => balance.kind === "Van")
          .map((balance) => balance.locationId),
      };
    };

    expect(await seen(engineer)).toMatchObject({ vans: [vanId] });
    expect(await seen(otherEngineer)).toEqual({ inVans: "4.000", vans: [] });
    expect((await seen(office)).vans).toEqual([vanId]);
  });

  it("refuses an engineer who does not drive the van", async () => {
    const response = await post(otherEngineer, `/jobs/${jobId}/book-out`, {
      itemId,
      sourceLocationId: vanId,
      quantity: "1",
    });

    expect(response.status).toBe(403);
    expect(await levelAt(vanId)).toBe("4.000");
  });

  it("turns a restock request into a transfer only when the office approves it", async () => {
    await post(office, "/stock/receive", { itemId, locationId: storeId, quantity: "20" });

    const asked = await post<{ requests: { id: string; vanId: string | null }[] }>(
      engineer,
      "/stock-requests/basket",
      { vanId, lines: [{ itemId, quantity: "4" }] },
    );
    expect(asked.status).toBe(201);
    expect(asked.body.requests[0]?.vanId).toBe(vanId);
    expect(await levelAt(vanId)).toBe("4.000");

    const requestId = asked.body.requests[0]?.id ?? "";
    const noStore = await post(office, `/stock-requests/${requestId}/approve`, {});
    expect(noStore.status).toBe(422);
    expect(await levelAt(vanId)).toBe("4.000");

    const approved = await post(office, `/stock-requests/${requestId}/approve`, {
      sourceLocationId: storeId,
    });
    expect(approved.status).toBe(201);
    expect(await levelAt(vanId)).toBe("8.000");
    expect(await levelAt(storeId)).toBe("16.000");

    const ledger = await schema()
      .selectFrom("transactions")
      .select(["kind", "to_location_id"])
      .where("to_location_id", "=", vanId)
      .where("kind", "=", "Transfer")
      .execute();
    expect(ledger.length).toBe(2);
  });

  it("will not take a restock request for a van the engineer does not drive", async () => {
    const response = await post(otherEngineer, "/stock-requests/basket", {
      vanId,
      lines: [{ itemId, quantity: "1" }],
    });

    expect(response.status).toBe(422);
  });

  it("will not retire a van that still holds stock", async () => {
    const response = await send(office, "PATCH", `/vans/${vanId}`, { isActive: false });

    expect(response.status).toBe(422);
  });

  it("keeps vans out of the map editor's list of places to draw", async () => {
    const maps = await send<unknown>(office, "GET", "/maps");
    expect(JSON.stringify(maps.body)).not.toContain("VAN-1");
  });
});
