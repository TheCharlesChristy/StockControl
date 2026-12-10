import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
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
import { createApiApplication } from "../src/bootstrap";

/*
 * No AI_* variable is set for this file, which is the state of every existing
 * installation when it deploys this change: the routes exist, they are
 * guarded, and nothing can reach a provider because there is none.
 */
describe("AI routes with no provider configured", () => {
  let app: NestFastifyApplication;
  let migrator: Kysely<StockControlDatabase>;
  const cookies: Record<"Office" | "Engineer", string> = { Office: "", Engineer: "" };

  const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
    migrator.withSchema(STOCKCONTROL_SCHEMA);

  const createUser = async (role: "Office" | "Engineer"): Promise<void> => {
    const username = `ai-routes.${role.toLowerCase()}.${randomUUID().slice(0, 8)}`;
    await schema()
      .insertInto("users")
      .values({
        id: randomUUID(),
        username,
        email: `${username}@example.invalid`,
        display_name: `AI routes ${role}`,
        role,
        password_hash: await hashPassword("integration-password"),
        is_active: true,
      })
      .execute();
    const signIn = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: { username, password: "integration-password" },
    });
    const sessionCookie = signIn.cookies.find(
      (candidate) => candidate.name === "stockcontrol.session",
    );
    cookies[role] = `stockcontrol.session=${sessionCookie?.value ?? ""}`;
  };

  beforeAll(async () => {
    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });
    app = await createApiApplication();
    await createUser("Office");
    await createUser("Engineer");
  });

  afterAll(async () => {
    await app.close();
    await schema().deleteFrom("security_events").execute();
    await schema().deleteFrom("audit_events").execute();
    await schema().deleteFrom("sessions").execute();
    await schema().deleteFrom("alert_preferences").execute();
    await schema().deleteFrom("alerts").execute();
    await schema().deleteFrom("users").where("username", "like", "ai-routes.%").execute();
    await migrator.destroy();
  });

  const assistant = (
    role: "Office" | "Engineer",
    method: "GET" | "POST",
    url: string,
    payload?: object,
  ): ReturnType<NestFastifyApplication["inject"]> =>
    app.inject({
      method,
      url: `/api/v1/assistant/${url}`,
      headers: { cookie: cookies[role] },
      ...(payload === undefined ? {} : { payload }),
    });

  it("says AI is off, without calling anybody", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/ai/status",
      headers: { cookie: cookies.Office },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ enabled: false, model: null, monthlyLimitUsd: null });
  });

  it("answers a message with a plain failure that names the missing setup", async () => {
    const response = await assistant("Office", "POST", "messages", {
      text: "What is in the inventory?",
    });

    // The stream is already open by the time the gateway refuses, so the
    // refusal arrives as its terminal event rather than as a status code.
    expect(response.body).toContain('"type":"error"');
    expect(response.body).toContain("ai.not_configured");
    expect(response.body).not.toContain('"type":"done"');
  });

  it("still lets a person read their saved chats when AI is off", async () => {
    const response = await assistant("Office", "GET", "conversations");

    expect(response.statusCode).toBe(200);
  });

  // Every message costs the business money, and an Engineer cannot see what.
  it("refuses an Engineer the status, the chats and sending", async () => {
    const status = await app.inject({
      method: "GET",
      url: "/api/v1/ai/status",
      headers: { cookie: cookies.Engineer },
    });
    expect(status.statusCode).toBe(403);
    expect((await assistant("Engineer", "GET", "conversations")).statusCode).toBe(403);
    expect((await assistant("Engineer", "POST", "messages", { text: "hello" })).statusCode).toBe(
      403,
    );
  });

  // The buttons the chat replaced were POST-only routes; their paths must not
  // linger as something a link preview or a prefetching browser could hit.
  it.each(["reorder", "ask", "duplicates", "job-parts", "delivery-note"])(
    "no longer has the old %s route",
    async (url) => {
      const response = await app.inject({
        method: "POST",
        url: `/api/v1/ai/${url}`,
        headers: { cookie: cookies.Office },
        payload: {},
      });
      expect(response.statusCode).toBe(404);
    },
  );
});
