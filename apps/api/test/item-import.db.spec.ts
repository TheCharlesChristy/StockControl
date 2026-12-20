import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type { ItemImportPreview, ItemImportResult } from "@stockcontrol/contracts";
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
import { ItemImportService } from "../src/inventory/item-import.service";
import type { StockService } from "../src/inventory/stock.service";

/*
 * These run against a real PostgreSQL because the claims that matter are about
 * the database: that a file imports in one transaction or not at all, that an
 * opening quantity becomes a real ledger line, and that a second import of the
 * same file adds nothing. A mocked query builder would prove none of that.
 */

const PASSWORD = "integration-password";
const HEADER = "Name,Unit,Part number,Barcode,Low stock level,Location,Opening quantity\n";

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
  csv: string,
): Promise<{ readonly status: number; readonly body: Body }> {
  const options: InjectOptions = {
    method: "POST",
    url: `/api/v1${url}`,
    headers: { cookie: actor.cookie },
    payload: { csv },
  };
  const response = await app.inject(options);

  return { status: response.statusCode, body: JSON.parse(response.body) as Body };
}

describe("importing a parts list", () => {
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
      "items",
      "van_assignments",
      "van_levels",
      "locations",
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
    office = await createUser("import.office", "Office");
    engineer = await createUser("import.engineer", "Engineer");

    await schema()
      .insertInto("locations")
      .values({
        id: randomUUID(),
        code: "IMP-STORE",
        name: "Import store",
        kind: "Store",
        job_id: null,
        is_active: true,
        map_id: null,
        geometry: null,
        derived_parent_id: null,
      })
      .execute();
  });

  afterAll(async () => {
    await app.close();
    await migrator.destroy();
  });

  it("previews without saving anything", async () => {
    const csv = `${HEADER}Preview only,ea,PV-1,,,Import store,5\n`;

    const { status, body } = await post<ItemImportPreview>(office, "/items/import/preview", csv);

    expect(status).toBe(201);
    expect(body.ready).toBe(1);
    expect(
      await schema().selectFrom("items").select("id").where("name", "=", "Preview only").execute(),
    ).toEqual([]);
  });

  it("creates items with an opening quantity recorded as received stock", async () => {
    const csv = `${HEADER}Imported elbow,ea,IM-1,,10,Import store,120\nImported tape,m,IM-2,,,,\n`;

    const { status, body } = await post<ItemImportResult>(office, "/items/import", csv);

    expect(status).toBe(201);
    expect(body).toEqual({ created: 2, openingQuantities: 1, skipped: 0, problems: 0 });

    const level = await schema()
      .selectFrom("stock_levels")
      .innerJoin("items", "items.id", "stock_levels.item_id")
      .select(["items.reference", "stock_levels.quantity"])
      .where("items.name", "=", "Imported elbow")
      .executeTakeFirstOrThrow();
    expect(level.quantity).toBe("120.000");

    const ledger = await schema()
      .selectFrom("transactions")
      .select(["kind", "quantity", "actor_user_id"])
      .where("actor_user_id", "=", office.id)
      .execute();
    expect(ledger).toEqual([{ kind: "Receive", quantity: "120.000", actor_user_id: office.id }]);
  });

  it("adds nothing the second time the same file is imported", async () => {
    const csv = `${HEADER}Imported elbow,ea,IM-1,,10,Import store,120\n`;

    const { body } = await post<ItemImportResult>(office, "/items/import", csv);

    expect(body.created).toBe(0);
    expect(body.skipped).toBe(1);
    expect(
      await schema()
        .selectFrom("items")
        .select("id")
        .where("name", "=", "Imported elbow")
        .execute(),
    ).toHaveLength(1);
  });

  it("saves none of a file when a later row fails part-way through", async () => {
    /*
     * The preview cannot see a failure that happens at write time, such as the
     * connection dropping or another person's insert winning a race. The
     * stock service is replaced so the second opening quantity fails, which is
     * after the first item and its stock have already been written.
     */
    let calls = 0;
    const failingStock = {
      receiveInTransaction: (): Promise<never> => {
        calls += 1;
        return calls === 1
          ? Promise.resolve(undefined as never)
          : Promise.reject(new Error("boom"));
      },
    } as unknown as StockService;
    const service = new ItemImportService(migrator, failingStock);
    const csv = `${HEADER}Atomic one,ea,AT-1,,,Import store,1\nAtomic two,ea,AT-2,,,Import store,2\n`;

    await expect(
      service.importItems(csv, { actorUserId: office.id, scopeActivityToActor: false }),
    ).rejects.toThrow("boom");

    expect(
      await schema().selectFrom("items").select("id").where("name", "like", "Atomic%").execute(),
    ).toEqual([]);
  });

  it("keeps an engineer out", async () => {
    const { status } = await post<unknown>(engineer, "/items/import", `${HEADER}Sneaky,ea,,,,,\n`);

    expect(status).toBe(403);
  });
});
