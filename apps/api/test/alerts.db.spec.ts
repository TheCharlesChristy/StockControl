import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type {
  AlertListResponse,
  AlertPreferencesResponse,
  JobResponse,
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
 * These run against a real PostgreSQL because the claims that matter are about
 * who is told, and that is a question of rows: the office hears about a request
 * and an engineer does not, a part that stays low is announced once rather than
 * on every movement, and a switch somebody turned off stays off.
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
let vanId: string;

const alertsFor = async (actor: Actor): Promise<AlertListResponse> =>
  (await send<AlertListResponse>(actor, "GET", "/alerts")).body;

const titlesFor = async (actor: Actor): Promise<string[]> =>
  (await alertsFor(actor)).alerts.map((alert) => alert.title);

describe("in-app alerts", () => {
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
      "alerts",
      "alert_preferences",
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
      "security_events",
      "audit_events",
      "sessions",
      "users",
    ] as const) {
      await schema().deleteFrom(table).execute();
    }

    app = await createApiApplication();
    office = await createUser("alert.office", "Office");
    engineer = await createUser("alert.engineer", "Engineer");
    otherEngineer = await createUser("alert.other", "Engineer");

    storeId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeId,
        code: "AL-STORE",
        name: "Alert test store",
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
        reference: "AL-0001",
        name: "Alert valve",
        unit: "ea",
        barcode: null,
        part_number: null,
        low_stock_threshold: "5",
        is_active: true,
      })
      .execute();
    await post(office, "/stock/receive", { itemId, locationId: storeId, quantity: "20" });
  });

  afterAll(async () => {
    await schema().deleteFrom("alert_preferences").execute();
    await schema().deleteFrom("alerts").execute();
    await schema().deleteFrom("job_events").execute();
    await schema().deleteFrom("job_finish_lines").execute();
    await schema().deleteFrom("job_finishes").execute();
    await schema().deleteFrom("van_levels").execute();
    await schema().deleteFrom("van_assignments").execute();
    /* Left behind, it stops a later spec clearing the users it created. */
    await schema().deleteFrom("job_assignments").execute();
    await app.close();
    await migrator.destroy();
  });

  it("tells the office about a new request, and nobody else", async () => {
    const asked = await post(engineer, "/stock-requests", {
      itemId,
      quantity: "3",
      jobId: null,
      note: "Running short",
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);

    const mine = await alertsFor(office);
    expect(mine.alerts[0]).toMatchObject({
      kind: "NewRequest",
      title: expect.stringContaining("alert.engineer"),
      link: "/requests",
      readAt: null,
    });
    expect(mine.unreadCount).toBe(1);
    expect(await titlesFor(engineer)).toEqual([]);
    expect(await titlesFor(otherEngineer)).toEqual([]);
  });

  it("tells the engineer when their request is approved or turned down", async () => {
    const list = await send<{ rows: { id: string }[] }>(office, "GET", "/stock-requests");
    const requestId = list.body.rows[0]?.id ?? "";
    const approved = await post(office, `/stock-requests/${requestId}/approve`, {});
    expect(approved.status, JSON.stringify(approved.body)).toBe(201);
    expect(await titlesFor(engineer)).toEqual(["Your request was approved"]);

    const second = await post<{ request: { id: string } }>(engineer, "/stock-requests", {
      itemId,
      quantity: "1",
      jobId: null,
      note: null,
    });
    await post(office, `/stock-requests/${second.body.request.id}/reject`, {
      decisionNote: "Not this month",
    });
    const titles = await titlesFor(engineer);
    expect(titles).toContain("Your request was turned down");
    expect((await alertsFor(engineer)).alerts[0]?.body).toContain("Not this month");
  });

  it("warns once when a part drops below its level, not on every movement after", async () => {
    await post(office, "/stock/issue", { itemId, locationId: storeId, quantity: "17" });
    const low = (await alertsFor(office)).alerts.filter((alert) => alert.kind === "LowStock");
    expect(low).toHaveLength(1);
    expect(low[0]).toMatchObject({ title: "Low stock: Alert valve", link: `/inventory/${itemId}` });

    await post(office, "/stock/issue", { itemId, locationId: storeId, quantity: "1" });
    expect(
      (await alertsFor(office)).alerts.filter((alert) => alert.kind === "LowStock"),
    ).toHaveLength(1);
    expect(await titlesFor(engineer)).not.toContain("Low stock: Alert valve");
  });

  it("warns when a van falls below its usual level", async () => {
    const created = await post<{ van: { id: string } }>(office, "/vans", { name: "Alert van" });
    vanId = created.body.van.id;
    await send(office, "PUT", `/vans/${vanId}/drivers`, { userIds: [engineer.id] });
    await send(office, "PUT", `/vans/${vanId}/levels`, { levels: [{ itemId, level: "3" }] });
    await post(office, "/stock/receive", { itemId, locationId: storeId, quantity: "10" });
    await post(office, "/stock/transfer", {
      itemId,
      fromLocationId: storeId,
      toLocationId: vanId,
      quantity: "3",
    });
    expect(await titlesFor(office)).not.toContain("Alert van is low on Alert valve");

    await post(engineer, "/stock/issue", { itemId, locationId: vanId, quantity: "1" });
    expect(await titlesFor(office)).toContain("Alert van is low on Alert valve");
  });

  it("tells the office when an engineer finishes a job", async () => {
    const job = await post<JobResponse>(office, "/jobs", { name: "Cedar Rd", customer: "Park" });
    await post(office, `/jobs/${job.body.job.id}/assignments`, { userId: engineer.id });
    await post(engineer, `/jobs/${job.body.job.id}/finish`, { lines: [] });

    const alert = (await alertsFor(office)).alerts.find((entry) => entry.kind === "JobFinished");
    expect(alert).toMatchObject({ link: `/jobs/${job.body.job.id}` });
    expect(alert?.title).toContain("ready to sign off");
  });

  it("lets a person mark their own alerts read and nobody else's", async () => {
    const before = await alertsFor(office);
    const target = before.alerts[0]?.id ?? "";

    const stranger = await post<AlertListResponse>(otherEngineer, "/alerts/read", {
      ids: [target],
    });
    expect(stranger.body.unreadCount).toBe(0);
    expect((await alertsFor(office)).unreadCount).toBe(before.unreadCount);

    const marked = await post<AlertListResponse>(office, "/alerts/read", { ids: [target] });
    expect(marked.body.unreadCount).toBe(before.unreadCount - 1);

    const all = await post<AlertListResponse>(office, "/alerts/read", {});
    expect(all.body.unreadCount).toBe(0);
  });

  it("keeps a switch that has been turned off off", async () => {
    const mine = await send<AlertPreferencesResponse>(office, "GET", "/alerts/preferences");
    expect(mine.body.preferences.map((entry) => entry.kind)).toEqual([
      "NewRequest",
      "LowStock",
      "VanBelowLevel",
      "JobFinished",
      "RequestDecided",
      "JobSentBack",
      "JobReopened",
      "StocktakeReady",
    ]);
    expect(mine.body.preferences.every((entry) => entry.enabled)).toBe(true);

    const changed = await send<AlertPreferencesResponse>(office, "PUT", "/alerts/preferences", {
      preferences: [{ kind: "NewRequest", enabled: false }],
    });
    expect(changed.body.preferences.find((entry) => entry.kind === "NewRequest")?.enabled).toBe(
      false,
    );

    const before = (await alertsFor(office)).alerts.length;
    await post(engineer, "/stock-requests", { itemId, quantity: "1", jobId: null, note: null });
    expect((await alertsFor(office)).alerts.length).toBe(before);
  });

  it("only offers an engineer the alert about their own requests", async () => {
    const mine = await send<AlertPreferencesResponse>(engineer, "GET", "/alerts/preferences");
    expect(mine.body.preferences.map((entry) => entry.kind)).toEqual([
      "RequestDecided",
      "JobSentBack",
      "JobReopened",
    ]);

    const refused = await send(engineer, "PUT", "/alerts/preferences", {
      preferences: [{ kind: "NewRequest", enabled: false }],
    });
    expect(refused.status).toBe(422);
  });
});
