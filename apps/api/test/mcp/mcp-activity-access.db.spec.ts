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
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { hashPassword } from "../../src/auth/password";
import { createApiApplication } from "../../src/bootstrap";

// The module decides whether to mount these routes when it is first imported,
// so the switch has to be on before the application code is loaded.
vi.hoisted(() => {
  process.env["MCP_ENABLED"] = "true";
  process.env["MCP_REDIRECT_URI"] = "https://chatgpt.example.invalid/callback";
  process.env["MCP_TOKEN_HASH_KEY"] = "test-key-".padEnd(48, "k");
});

type Role = "Engineer" | "Office" | "Admin";

/*
 * ChatGPT activity is an Office and Admin screen. Hiding the menu entry is
 * presentation; this is the part that makes it true. An Engineer used to be
 * served their own activity and connections here.
 */
describe.sequential("who may read ChatGPT activity", () => {
  let app: NestFastifyApplication;
  let migrator: Kysely<StockControlDatabase>;
  const suffix = randomUUID().slice(0, 8);
  const cookies: Record<Role, string> = { Engineer: "", Office: "", Admin: "" };

  const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
    migrator.withSchema(STOCKCONTROL_SCHEMA);

  const createUser = async (role: Role): Promise<void> => {
    const username = `mcp-access.${role.toLowerCase()}.${suffix}`;
    await schema()
      .insertInto("users")
      .values({
        id: randomUUID(),
        username,
        email: `${username}@example.invalid`,
        display_name: `MCP access ${role}`,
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
    await Promise.all([createUser("Engineer"), createUser("Office"), createUser("Admin")]);
  });

  afterAll(async () => {
    delete process.env["MCP_ENABLED"];
    delete process.env["MCP_REDIRECT_URI"];
    delete process.env["MCP_TOKEN_HASH_KEY"];
    await app.close();
    await schema().deleteFrom("security_events").execute();
    await schema().deleteFrom("audit_events").execute();
    await schema().deleteFrom("sessions").execute();
    await schema()
      .deleteFrom("users")
      .where("username", "like", `mcp-access.%.${suffix}`)
      .execute();
    await migrator.destroy();
  });

  const get = (role: Role, url: string): ReturnType<NestFastifyApplication["inject"]> =>
    app.inject({ method: "GET", url: `/api/v1${url}`, headers: { cookie: cookies[role] } });

  it.each(["/mcp-activity", "/mcp-activity/connections"])("refuses an Engineer %s", async (url) => {
    expect((await get("Engineer", url)).statusCode).toBe(403);
  });

  it.each(["Office", "Admin"] as const)(
    "still serves %s the activity and connections",
    async (role) => {
      expect((await get(role, "/mcp-activity")).statusCode).toBe(200);
      expect((await get(role, "/mcp-activity/connections")).statusCode).toBe(200);
    },
  );

  it("does not tell an Engineer's browser the screen exists", async () => {
    const session = await get("Engineer", "/auth/session");

    expect(session.json<{ features: Record<string, boolean> }>().features["mcpActivity"]).not.toBe(
      true,
    );
  });
});
