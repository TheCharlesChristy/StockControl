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
 * installation when it deploys this change: the routes exist, the buttons are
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
    await schema().deleteFrom("sessions").execute();
    await schema().deleteFrom("users").where("username", "like", "ai-routes.%").execute();
    await migrator.destroy();
  });

  const post = (
    role: "Office" | "Engineer",
    url: string,
    payload: unknown = {},
  ): ReturnType<NestFastifyApplication["inject"]> =>
    app.inject({
      method: "POST",
      url: `/api/v1/ai/${url}`,
      headers: { cookie: cookies[role] },
      payload: payload as object,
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

  it.each([
    ["reorder", {}],
    ["duplicates", {}],
    ["ask", { question: "How many 15mm elbows do we have?" }],
    ["job-parts", { description: "Replace a combi boiler" }],
    ["delivery-note", { images: [] }],
    [`items/${randomUUID()}/suggestion`, {}],
  ])("answers %s with a plain failure that names the missing setup", async (url, payload) => {
    const response = await post("Office", url, payload);

    expect(response.statusCode).toBe(
      url === "delivery-note" ? 422 : url.startsWith("items/") ? 404 : 503,
    );
    if (response.statusCode === 503) {
      expect(response.json()).toMatchObject({ code: "ai.not_configured" });
    }
  });

  // Every press costs the business money, and an Engineer cannot see what.
  it.each(["reorder", "duplicates", "ask", "job-parts", "delivery-note", "items/x/suggestion"])(
    "refuses an Engineer on %s",
    async (url) => {
      expect((await post("Engineer", url, { question: "q", description: "d" })).statusCode).toBe(
        403,
      );
    },
  );

  it("refuses an Engineer the status too", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/ai/status",
      headers: { cookie: cookies.Engineer },
    });
    expect(response.statusCode).toBe(403);
  });

  // A GET that could start a paid call would be reachable by a link preview or
  // a prefetching browser.
  it.each(["reorder", "ask", "duplicates", "job-parts", "delivery-note"])(
    "has no GET for %s, so loading a page cannot start one",
    async (url) => {
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/ai/${url}`,
        headers: { cookie: cookies.Office },
      });
      expect(response.statusCode).toBe(404);
    },
  );
});
