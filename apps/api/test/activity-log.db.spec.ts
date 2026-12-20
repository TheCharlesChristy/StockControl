import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type {
  AuditEventListResponse,
  OwnSignInsResponse,
  SecurityOverviewResponse,
  UsageResponse,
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
 * Against a real PostgreSQL because the claims are about rows: that a failed
 * sign-in for a name nobody has writes no name, that only an Admin can read the
 * record, and that a refused request is not recorded as a change.
 */

const PASSWORD = "integration-password";
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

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
const suffix = randomUUID().slice(0, 8);

const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
  migrator.withSchema(STOCKCONTROL_SCHEMA);

async function insertUser(
  username: string,
  role: "Engineer" | "Office" | "Admin",
): Promise<string> {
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
  return id;
}

async function signIn(
  username: string,
  options: { readonly agent?: string; readonly address?: string; readonly password?: string } = {},
): Promise<{ readonly status: number; readonly cookie: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/sign-in",
    remoteAddress: options.address ?? "192.0.2.10",
    headers: { "user-agent": options.agent ?? CHROME_ANDROID },
    payload: { username, password: options.password ?? PASSWORD },
  });
  const cookie = response.cookies.find((candidate) => candidate.name === "stockcontrol.session");
  return { status: response.statusCode, cookie: `stockcontrol.session=${cookie?.value ?? ""}` };
}

async function createActor(
  username: string,
  role: "Engineer" | "Office" | "Admin",
): Promise<Actor> {
  const id = await insertUser(username, role);
  const { status, cookie } = await signIn(username);
  expect(status).toBe(201);
  return { id, username, cookie };
}

async function get<Body>(
  actor: Actor,
  url: string,
  agent = CHROME_ANDROID,
): Promise<{ readonly status: number; readonly body: Body }> {
  const response = await app.inject({
    method: "GET",
    url: `/api/v1${url}`,
    headers: { cookie: actor.cookie, "user-agent": agent },
  });
  return { status: response.statusCode, body: response.json<Body>() };
}

/* The record is written after the response, so give it a moment to land. */
async function settled<Value>(
  read: () => Promise<Value>,
  ready: (value: Value) => boolean,
): Promise<Value> {
  let value = await read();
  for (let attempt = 0; attempt < 20 && !ready(value); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    value = await read();
  }
  return value;
}

describe("the sign-in and change record", () => {
  beforeAll(async () => {
    const { createApiApplication } = await import("../src/bootstrap");

    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });

    app = await createApiApplication();
    admin = await createActor(`log.admin.${suffix}`, "Admin");
    office = await createActor(`log.office.${suffix}`, "Office");
    engineer = await createActor(`log.engineer.${suffix}`, "Engineer");
  });

  afterAll(async () => {
    await app.close();
    const ids = [admin.id, office.id, engineer.id];
    await schema().deleteFrom("security_events").where("user_id", "in", ids).execute();
    await schema().deleteFrom("audit_events").where("actor_user_id", "in", ids).execute();
    await schema().deleteFrom("alerts").execute();
    await schema().deleteFrom("sessions").where("user_id", "in", ids).execute();
    await schema().deleteFrom("users").where("id", "in", ids).execute();
    await migrator.destroy();
  });

  it("records a sign-in with a device label and no raw browser string", async () => {
    const rows = await schema()
      .selectFrom("security_events")
      .selectAll()
      .where("user_id", "=", engineer.id)
      .execute();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "SignInSucceeded",
      device_label: "Chrome on Android",
      ip_address: "192.0.2.10",
      new_browser: false,
    });
    expect(JSON.stringify(rows)).not.toContain("Mozilla");
  });

  /*
   * People mistype a password into the username box. Keeping what was typed for
   * a name that matches nobody would write a credential into a log that is read
   * on a screen, so the row says only that the name was unknown.
   */
  it("never stores the name typed for an account that does not exist", async () => {
    const typed = "hunter2-not-a-user";
    expect((await signIn(typed, { address: "198.51.100.7" })).status).toBe(401);

    const rows = await settled(
      () =>
        schema()
          .selectFrom("security_events")
          .selectAll()
          .where("ip_address", "=", "198.51.100.7")
          .execute(),
      (found) => found.length > 0,
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "SignInFailed", user_id: null });
    expect(JSON.stringify(rows)).not.toContain(typed);
  });

  it("flags a first sign-in from a browser the person has not used before", async () => {
    await signIn(engineer.username, { agent: SAFARI_IPHONE, address: "203.0.113.50" });

    const overview = await settled(
      async () => (await get<SecurityOverviewResponse>(admin, "/activity-log/security")).body,
      (value) => value.needsLook.some((item) => item.kind === "NewBrowser"),
    );

    const item = overview.needsLook.find((candidate) => candidate.kind === "NewBrowser");
    expect(item?.headline).toContain(`log.engineer.${suffix}`);
    expect(item?.detail).toContain("Safari on iPhone");
    expect(overview.newBrowserOrNetwork).toBeGreaterThanOrEqual(1);
  });

  it("raises a failed-streak prompt when one address keeps getting it wrong", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await signIn(office.username, { password: "wrong-password-here", address: "203.0.113.99" });
    }

    const overview = await settled(
      async () => (await get<SecurityOverviewResponse>(admin, "/activity-log/security")).body,
      (value) => value.needsLook.some((item) => item.kind === "FailedStreak"),
    );

    expect(overview.needsLook.find((item) => item.kind === "FailedStreak")?.detail).toContain(
      "203.0.113.99",
    );
    expect(overview.failedSignIns).toBeGreaterThanOrEqual(5);
  });

  it.each([
    ["security", "/activity-log/security"],
    ["audit", "/activity-log/audit"],
    ["usage", "/activity-log/usage"],
  ])("keeps the %s record from everybody but an Admin", async (_name, url) => {
    expect((await get(engineer, url)).status).toBe(403);
    expect((await get(office, url)).status).toBe(403);
    expect((await get(admin, url)).status).toBe(200);
  });

  it("records a role change as one, without copying what was typed", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/users/${engineer.id}`,
      headers: { cookie: admin.cookie, "user-agent": CHROME_ANDROID },
      payload: { role: "Office" },
    });
    expect(response.statusCode, response.body).toBe(200);

    const audit = await settled(
      async () => (await get<AuditEventListResponse>(admin, "/activity-log/audit")).body,
      (value) => value.rows.some((row) => row.action === "RoleChanged"),
    );
    const row = audit.rows.find((candidate) => candidate.action === "RoleChanged");

    expect(row).toMatchObject({ area: "users", deviceLabel: "Chrome on Android" });
    expect(row?.actorName).toBe(`log.admin.${suffix} (Admin)`);
    expect(row?.summary).toBe(`Changed a role (log.engineer.${suffix} (Engineer))`);
    expect(audit.areas).toContain("users");

    const overview = (await get<SecurityOverviewResponse>(admin, "/activity-log/security")).body;
    expect(overview.accountChanges).toBeGreaterThanOrEqual(1);
    expect(overview.needsLook.some((item) => item.kind === "AccountChange")).toBe(true);
  });

  it("does not record a request that was refused as something that happened", async () => {
    const before = await schema()
      .selectFrom("audit_events")
      .select((expression) => expression.fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow();

    /* The engineer is now an Office user, so use the Office account to try an Admin-only change. */
    const refused = await app.inject({
      method: "PATCH",
      url: `/api/v1/users/${admin.id}`,
      headers: { cookie: office.cookie },
      payload: { role: "Engineer" },
    });
    expect(refused.statusCode).toBe(403);
    await new Promise((resolve) => setTimeout(resolve, 150));

    const after = await schema()
      .selectFrom("audit_events")
      .select((expression) => expression.fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow();
    expect(after.count).toBe(before.count);
  });

  it("totals use for the whole team without naming anybody", async () => {
    const usage = (await get<UsageResponse>(admin, "/activity-log/usage")).body;

    expect(usage.features.some((feature) => feature.label === "users")).toBe(true);
    expect(usage.phonePercent).toBeGreaterThan(0);
    expect(usage.failedSignInPercent).toBeGreaterThan(0);
    expect(JSON.stringify(usage)).not.toContain(suffix);
  });

  it("shows each person only their own sign-ins, and which one is this device", async () => {
    const mine = (await get<OwnSignInsResponse>(office, "/activity-log/mine")).body;

    expect(mine.rows.length).toBeGreaterThan(0);
    expect(mine.rows[0]?.thisDevice).toBe(true);
    const others = await get<OwnSignInsResponse>(office, "/activity-log/mine", SAFARI_IPHONE);
    expect(others.body.rows.every((row) => !row.thisDevice)).toBe(true);
  });
});
