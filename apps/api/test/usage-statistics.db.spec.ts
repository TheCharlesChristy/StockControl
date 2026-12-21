import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { UsageStatisticsResponse } from "@stockcontrol/contracts";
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
 * Against a real PostgreSQL because the claims are about rows: that a counted
 * event names nobody, that a person who objected leaves nothing behind, and
 * that only a Maintainer can read the figures or hand the role on.
 */

const PASSWORD = "integration-password";
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const CHROME_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

type Role = "Engineer" | "Office" | "Admin" | "Maintainer";

interface Actor {
  readonly id: string;
  readonly username: string;
  readonly cookie: string;
}

let app: NestFastifyApplication;
let migrator: Kysely<StockControlDatabase>;
let maintainer: Actor;
let admin: Actor;
let otherAdmin: Actor;
let engineer: Actor;
const suffix = randomUUID().slice(0, 8);
const createdIds: string[] = [];

const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
  migrator.withSchema(STOCKCONTROL_SCHEMA);

async function createActor(username: string, role: Role): Promise<Actor> {
  const id = randomUUID();
  createdIds.push(id);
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
    remoteAddress: "192.0.2.10",
    headers: { "user-agent": CHROME_ANDROID },
    payload: { username, password: PASSWORD },
  });
  expect(response.statusCode).toBe(201);
  const cookie = response.cookies.find((candidate) => candidate.name === "stockcontrol.session");
  return { id, username, cookie: `stockcontrol.session=${cookie?.value ?? ""}` };
}

async function call<Body>(
  actor: Actor,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  payload?: unknown,
  agent = CHROME_ANDROID,
): Promise<{ readonly status: number; readonly body: Body }> {
  const response = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { cookie: actor.cookie, "user-agent": agent },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
  return { status: response.statusCode, body: response.json<Body>() };
}

const batch = (events: readonly Record<string, unknown>[]): Record<string, unknown> => ({
  visit: "abcdefgh12345678",
  events,
});

describe("anonymous usage counting and the Maintainer role", () => {
  beforeAll(async () => {
    const { createApiApplication } = await import("../src/bootstrap");

    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });
    /* The bootstrap rule is about nobody holding the role, so start from there. */
    await schema()
      .updateTable("users")
      .set({ is_active: false })
      .where("role", "=", "Maintainer")
      .execute();

    app = await createApiApplication();
    maintainer = await createActor(`usage.maintainer.${suffix}`, "Maintainer");
    admin = await createActor(`usage.admin.${suffix}`, "Admin");
    otherAdmin = await createActor(`usage.admin2.${suffix}`, "Admin");
    engineer = await createActor(`usage.engineer.${suffix}`, "Engineer");
  });

  afterAll(async () => {
    await app.close();
    await sql`delete from stockcontrol.usage_events where visit_id like 't%'`.execute(migrator);
    await schema().deleteFrom("security_events").where("user_id", "in", createdIds).execute();
    await schema().deleteFrom("audit_events").where("actor_user_id", "in", createdIds).execute();
    await schema().deleteFrom("alerts").execute();
    await schema().deleteFrom("sessions").where("user_id", "in", createdIds).execute();
    await schema().deleteFrom("users").where("id", "in", createdIds).execute();
    await migrator.destroy();
  });

  /*
   * The whole legal footing is that a row is not about a person. If a column
   * that could name one is ever added, this fails before the change ships.
   */
  it("has no column or key that could point at a person", async () => {
    const columns = await sql<{ column_name: string }>`
      select column_name from information_schema.columns
      where table_schema = 'stockcontrol' and table_name = 'usage_events'
    `.execute(migrator);
    const keys = await sql<{ conname: string }>`
      select conname from pg_constraint
      where conrelid = 'stockcontrol.usage_events'::regclass and contype = 'f'
    `.execute(migrator);

    expect(columns.rows.map((row) => row.column_name).sort()).toEqual(
      [
        "control",
        "device",
        "duration_ms",
        "error_kind",
        "id",
        "kind",
        "occurred_hour",
        "role",
        "screen",
        "task",
        "visit_id",
      ].sort(),
    );
    expect(keys.rows).toEqual([]);
  });

  it("stores a batch with the role collapsed, the time to the hour and the device from the browser", async () => {
    const sent = await call<{ recorded: number }>(
      admin,
      "POST",
      "/usage-statistics/events",
      batch([
        { kind: "view", screen: "/jobs/:jobId" },
        { kind: "tap", screen: "/jobs/:jobId", control: "job.take-to-site" },
        { kind: "task_done", screen: "/jobs/:jobId", task: "take-to-site", durationMs: 41_200 },
      ]),
      CHROME_WINDOWS,
    );
    expect(sent).toMatchObject({ status: 201, body: { recorded: 3 } });

    const rows = (await schema()
      .selectFrom("usage_events")
      .selectAll()
      .where("visit_id", "=", "abcdefgh12345678")
      .execute()) as readonly {
      role: string;
      device: string;
      occurred_hour: Date;
      duration_ms: number | null;
    }[];

    expect(rows).toHaveLength(3);
    /* An Admin is one person, so the row says Office, which could be anybody. */
    expect(new Set(rows.map((row) => row.role))).toEqual(new Set(["Office"]));
    expect(new Set(rows.map((row) => row.device))).toEqual(new Set(["desktop"]));
    expect(rows[0]?.occurred_hour.getUTCMinutes()).toBe(0);
    expect(rows.find((row) => row.duration_ms !== null)?.duration_ms).toBe(41_200);

    await schema().deleteFrom("usage_events").where("visit_id", "=", "abcdefgh12345678").execute();
  });

  /*
   * An older tab and a newer server will disagree about a control now and then,
   * and a client could send anything. Only names from the lists are kept, and a
   * field an event has no use for is left behind.
   */
  it("drops anything not on the lists and never keeps a field it did not ask for", async () => {
    const sent = await call<{ recorded: number }>(
      engineer,
      "POST",
      "/usage-statistics/events",
      batch([
        { kind: "tap", screen: "/jobs/:jobId", control: "job.not-a-real-button" },
        { kind: "view", screen: "/inventory/9b2c6f0e-1111-2222-3333-444455556666" },
        { kind: "tap", screen: "/jobs/:jobId", control: "job.finish", note: "Dana was here" },
        { kind: "search_empty", screen: "/stock", search: "find.search", typed: "copper elbow" },
      ]),
    );
    expect(sent.body.recorded).toBe(2);

    const rows = await schema()
      .selectFrom("usage_events")
      .selectAll()
      .where("visit_id", "=", "abcdefgh12345678")
      .execute();
    expect(JSON.stringify(rows)).not.toMatch(/Dana|copper|9b2c6f0e/u);
    expect(rows.map((row) => row.control).sort()).toEqual(["find.search", "job.finish"]);
    expect(new Set(rows.map((row) => row.role))).toEqual(new Set(["Engineer"]));
    expect(new Set(rows.map((row) => row.device))).toEqual(new Set(["phone"]));

    await schema().deleteFrom("usage_events").where("visit_id", "=", "abcdefgh12345678").execute();
  });

  it("refuses a body that is not a batch", async () => {
    const sent = await call(engineer, "POST", "/usage-statistics/events", { events: "no" });
    expect(sent.status).toBe(422);
  });

  /*
   * The objection the law asks for. A person who has switched counting off must
   * leave nothing behind, not a row with the details removed.
   */
  it("stores nothing for somebody who has switched counting off, and remembers the choice", async () => {
    const off = await call<{ enabled: boolean; available: boolean }>(
      otherAdmin,
      "PUT",
      "/usage-statistics/preference",
      { enabled: false },
    );
    expect(off.body).toEqual({ enabled: false, available: true, noticeSeen: true });

    const sent = await call<{ recorded: number }>(
      otherAdmin,
      "POST",
      "/usage-statistics/events",
      batch([{ kind: "view", screen: "/jobs" }]),
    );
    expect(sent.body.recorded).toBe(0);
    expect(
      await schema()
        .selectFrom("usage_events")
        .select("id")
        .where("visit_id", "=", "abcdefgh12345678")
        .execute(),
    ).toEqual([]);
    expect((await call(otherAdmin, "GET", "/usage-statistics/preference")).body).toEqual({
      enabled: false,
      available: true,
      noticeSeen: true,
    });
  });

  it("remembers on the account that somebody has seen the notice, and only accepts that", async () => {
    const before = await call<{ noticeSeen: boolean }>(
      engineer,
      "GET",
      "/usage-statistics/preference",
    );
    expect(before.body.noticeSeen).toBe(false);

    const seen = await call<{ enabled: boolean; noticeSeen: boolean }>(
      engineer,
      "PUT",
      "/usage-statistics/preference",
      { noticeSeen: true },
    );
    expect(seen.body).toMatchObject({ enabled: true, noticeSeen: true });

    for (const bad of [{}, { noticeSeen: false }, { enabled: "yes" }]) {
      expect((await call(engineer, "PUT", "/usage-statistics/preference", bad)).status).toBe(422);
    }
  });

  it("does not list counting requests in the record of changes", async () => {
    await call(
      engineer,
      "POST",
      "/usage-statistics/events",
      batch([{ kind: "view", screen: "/jobs" }]),
    );
    await call(engineer, "PUT", "/usage-statistics/preference", { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 150));

    const rows = await schema()
      .selectFrom("audit_events")
      .select("area")
      .where("actor_user_id", "=", engineer.id)
      .execute();
    expect(rows.map((row) => row.area)).not.toContain("usage-statistics");

    await schema().deleteFrom("usage_events").where("visit_id", "=", "abcdefgh12345678").execute();
  });

  describe("reading the figures", () => {
    const insert = async (
      count: number,
      row: Record<string, string | number | null>,
      device: "phone" | "desktop" = "phone",
    ): Promise<void> => {
      for (let index = 0; index < count; index += 1) {
        await sql`
          insert into stockcontrol.usage_events
            (occurred_hour, visit_id, role, device, kind, screen, control, task, duration_ms, error_kind)
          values (date_trunc('hour', now()), ${`tvisit${String(index % 15).padStart(2, "0")}`},
            ${String(row["role"] ?? "Engineer")}, ${device}, ${String(row["kind"])},
            ${String(row["screen"] ?? "/jobs/:jobId")}, ${row["control"] ?? null},
            ${row["task"] ?? null}, ${row["duration_ms"] ?? null},
            ${row["error_kind"] ?? null})
        `.execute(migrator);
      }
    };

    beforeAll(async () => {
      await insert(40, { kind: "view" });
      await insert(20, { kind: "task_start", task: "take-to-site" });
      await insert(14, { kind: "task_done", task: "take-to-site", duration_ms: 50_000 });
      await insert(6, { kind: "task_abandon", task: "take-to-site" });
      await insert(12, {
        kind: "repeat_tap",
        control: "items.add-stock",
        screen: "/inventory/:itemId",
      });
      /* Three of a kind: below the minimum group, so no rule may speak. */
      await insert(3, { kind: "repeat_tap", control: "item.move", screen: "/inventory/:itemId" });
    });

    afterAll(async () => {
      await sql`delete from stockcontrol.usage_events where visit_id like 'tvisit%'`.execute(
        migrator,
      );
    });

    it("is for a Maintainer alone, not even an Admin", async () => {
      expect((await call(admin, "GET", "/usage-statistics/report")).status).toBe(403);
      expect((await call(engineer, "GET", "/usage-statistics/report")).status).toBe(403);
      expect((await call(maintainer, "GET", "/usage-statistics/report")).status).toBe(200);
    });

    it("turns counts into suggestions, and says nothing about a group of fewer than ten", async () => {
      const report = (
        await call<UsageStatisticsResponse>(maintainer, "GET", "/usage-statistics/report")
      ).body;

      expect(report).toMatchObject({
        days: 30,
        audience: "all",
        available: true,
        tasksStarted: 20,
        tasksFinished: 14,
        gaveUpPercent: 30,
      });
      expect(report.tasks[0]).toMatchObject({
        task: "take-to-site",
        started: 20,
        medianSeconds: 50,
      });

      const ids = report.suggestions.map((suggestion) => suggestion.id);
      expect(ids).toContain("leave-take-to-site");
      expect(ids).toContain("repeat-items.add-stock");
      expect(ids).not.toContain("repeat-item.move");
      expect(JSON.stringify(report)).not.toMatch(/user|username|@example/iu);
    });

    it("can be narrowed to engineers or office, and refuses anything else", async () => {
      const office = (
        await call<UsageStatisticsResponse>(
          maintainer,
          "GET",
          "/usage-statistics/report?audience=Office",
        )
      ).body;
      expect(office.tasksStarted).toBe(0);
      expect(
        (await call(maintainer, "GET", "/usage-statistics/report?audience=everybody")).status,
      ).toBe(422);
      expect((await call(maintainer, "GET", "/usage-statistics/report?days=5")).status).toBe(422);
    });
  });

  describe("who may hold and hand out the Maintainer role", () => {
    it("lets a Maintainer sign in and use every Admin power", async () => {
      expect((await call(maintainer, "GET", "/users")).status).toBe(200);
      expect((await call(maintainer, "GET", "/activity-log/security")).status).toBe(200);
    });

    it("stops an Admin giving it away, now that somebody holds it", async () => {
      const made = await call<{ errors?: Record<string, string[]> }>(admin, "POST", "/users", {
        username: `usage.new.${suffix}`,
        displayName: "New person",
        role: "Maintainer",
        password: "a-long-enough-password-1",
      });
      expect(made.status).toBe(422);

      const promoted = await call(admin, "PATCH", `/users/${engineer.id}`, { role: "Maintainer" });
      expect(promoted.status).toBe(422);
    });

    it("stops an Admin changing, resetting or removing a Maintainer", async () => {
      expect(
        (await call(admin, "PATCH", `/users/${maintainer.id}`, { role: "Admin" })).status,
      ).toBe(422);
      expect(
        (await call(admin, "PATCH", `/users/${maintainer.id}`, { isActive: false })).status,
      ).toBe(422);
      expect(
        (
          await call(admin, "POST", `/users/${maintainer.id}/password`, {
            newPassword: "another-long-password-1",
          })
        ).status,
      ).toBe(422);
      expect((await call(admin, "DELETE", `/users/${maintainer.id}`)).status).toBe(422);
    });

    it("lets a Maintainer hand the role on and take it back", async () => {
      const given = await call<{ user: { role: string } }>(
        maintainer,
        "PATCH",
        `/users/${otherAdmin.id}`,
        { role: "Maintainer" },
      );
      expect(given.body.user.role).toBe("Maintainer");

      const taken = await call<{ user: { role: string } }>(
        maintainer,
        "PATCH",
        `/users/${otherAdmin.id}`,
        { role: "Admin" },
      );
      expect(taken.body.user.role).toBe("Admin");
    });

    it("lets an Admin grant it only while nobody holds it", async () => {
      await schema()
        .updateTable("users")
        .set({ is_active: false })
        .where("id", "=", maintainer.id)
        .execute();

      const first = await call<{ user: { role: string } }>(
        admin,
        "PATCH",
        `/users/${otherAdmin.id}`,
        { role: "Maintainer" },
      );
      expect(first.body.user.role).toBe("Maintainer");

      /* Once it is held again the door is shut for an Admin. */
      expect(
        (await call(admin, "PATCH", `/users/${engineer.id}`, { role: "Maintainer" })).status,
      ).toBe(422);
    });

    it("counts a Maintainer when deciding whether the last Admin is being removed", async () => {
      /* otherAdmin is now the only Maintainer and admin is an Admin, so this is not the last of either. */
      const demoted = await call(otherAdmin, "PATCH", `/users/${admin.id}`, { role: "Office" });
      expect(demoted.status).toBe(200);
      const last = await call(otherAdmin, "PATCH", `/users/${admin.id}`, { role: "Admin" });
      expect(last.status).toBe(200);
    });
  });
});
