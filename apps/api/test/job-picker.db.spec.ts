import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type { JobListResponse, JobResponse } from "@stockcontrol/contracts";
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
 * Against a real PostgreSQL because the claims are about the query: that a
 * result cap cuts the list after the person's own jobs have been put first,
 * and that a typed % or _ is searched for rather than treated as a wildcard.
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

async function get<Body>(
  actor: Actor,
  query: string,
): Promise<{ readonly status: number; readonly body: Body }> {
  const response = await app.inject({
    method: "GET",
    url: `/api/v1/jobs${query}`,
    headers: { cookie: actor.cookie },
  });

  return { status: response.statusCode, body: JSON.parse(response.body) as Body };
}

let mine: string;

describe("finding a job when there are many open", () => {
  beforeAll(async () => {
    const { createApiApplication } = await import("../src/bootstrap");

    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });

    for (const table of [
      "transactions",
      "stock_requests",
      "reservations",
      "stock_levels",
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
    office = await createUser("pick.office", "Office");
    engineer = await createUser("pick.engineer", "Engineer");

    for (let index = 1; index <= 30; index += 1) {
      const created = await post<JobResponse>(office, "/jobs", {
        name: index === 12 ? "12 Oak Lane bathroom" : `${index} Mill Road`,
        customer: index === 20 ? "100% Heating_Co" : `Customer ${index}`,
      });
      /* Late in the number order, so only a mine-first sort can bring it to the top of a short list. */
      if (index === 28) mine = created.body.job.id;
    }
    expect((await post(office, `/jobs/${mine}/assignments`, { userId: engineer.id })).status).toBe(
      201,
    );
  });

  afterAll(async () => {
    /*
     * Left behind, these stop whichever spec runs next from clearing the users
     * it finds, and the order specs run in is not fixed, so the failure came and
     * went from one run to the next.
     */
    await schema().deleteFrom("job_assignments").execute();
    await app.close();
    await migrator.destroy();
  });

  it("returns only as many as asked for", async () => {
    const response = await get<JobListResponse>(engineer, "?status=Open&limit=8");

    expect(response.status).toBe(200);
    expect(response.body.jobs).toHaveLength(8);
  });

  it("puts the person's own jobs first, before the cut", async () => {
    const response = await get<JobListResponse>(engineer, "?status=Open&limit=5&mineFirst=true");

    expect(response.body.jobs[0]?.id).toBe(mine);
    expect(response.body.jobs).toHaveLength(5);
  });

  it("finds a job by its address or its customer", async () => {
    const byAddress = await get<JobListResponse>(engineer, "?status=Open&search=oak%20lane");
    const byCustomer = await get<JobListResponse>(engineer, "?status=Open&search=customer%205");

    expect(byAddress.body.jobs.map((job) => job.name)).toEqual(["12 Oak Lane bathroom"]);
    expect(byCustomer.body.jobs.map((job) => job.customer)).toEqual(["Customer 5"]);
  });

  it("treats a typed % or _ as the character, not a wildcard", async () => {
    const percent = await get<JobListResponse>(engineer, "?status=Open&search=100%25");
    const underscore = await get<JobListResponse>(engineer, "?status=Open&search=heating_co");
    const wildcardOnly = await get<JobListResponse>(engineer, "?status=Open&search=%25");

    expect(percent.body.jobs.map((job) => job.customer)).toEqual(["100% Heating_Co"]);
    expect(underscore.body.jobs).toHaveLength(1);
    expect(wildcardOnly.body.jobs).toHaveLength(1);
  });

  it("refuses an unreasonable page size, and a limit sent twice", async () => {
    expect((await get(engineer, "?limit=0")).status).toBe(422);
    expect((await get(engineer, "?limit=500")).status).toBe(422);
    expect((await get(engineer, "?limit=3&limit=4")).status).toBe(422);
  });
});
