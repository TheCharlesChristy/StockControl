import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type { JobResponse, ReportView } from "@stockcontrol/contracts";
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
 * Run against a real PostgreSQL because every report is a query over the
 * ledger, and the claims that matter are in the sums: a total adds up exactly,
 * a part with no cost is flagged rather than counted as free, and an engineer
 * is refused every report.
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
let pricedId: string;
let unpricedId: string;
let storeId: string;
let jobId: string;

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

async function call<Body>(
  actor: Actor,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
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

const run = async (
  actor: Actor,
  id: string,
  query = "",
): Promise<{ readonly status: number; readonly report: ReportView }> => {
  const response = await call<{ report: ReportView }>(actor, "GET", `/reports/${id}${query}`);

  return { status: response.status, report: response.body.report };
};

const cell = (view: ReportView, row: readonly string[], key: string): string =>
  row[view.columns.findIndex((column) => column.key === key)] ?? "";

describe("reports", () => {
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
      "purchase_order_lines",
      "purchase_orders",
      "supplier_item_packs",
      "suppliers",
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
    office = await createUser("rep.office", "Office");
    engineer = await createUser("rep.engineer", "Engineer");

    storeId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeId,
        code: "RE-STORE",
        name: "Report test store",
        kind: "Store",
        job_id: null,
        is_active: true,
        map_id: null,
        geometry: null,
        derived_parent_id: null,
      })
      .execute();

    const makeItem = async (
      reference: string,
      name: string,
      unitCost: string | null,
      level: string | null,
    ): Promise<string> => {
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
          low_stock_threshold: level,
          unit_cost: unitCost,
          is_active: true,
        })
        .execute();
      await call(office, "POST", "/stock/receive", {
        itemId: id,
        locationId: storeId,
        quantity: "10",
      });

      return id;
    };

    pricedId = await makeItem("RE-0001", "Report valve", "2.5", null);
    unpricedId = await makeItem("RE-0002", "Report kit", null, "50");
    const created = await call<JobResponse>(office, "POST", "/jobs", {
      name: "Elm Rd",
      customer: "Jones",
    });
    jobId = created.body.job.id;

    for (const [itemId, quantity] of [
      [pricedId, "6"],
      [unpricedId, "2"],
    ] as const) {
      await call(office, "POST", `/jobs/${jobId}/book-out`, {
        itemId,
        sourceLocationId: storeId,
        quantity,
      });
    }
    const finished = await call(office, "POST", `/jobs/${jobId}/finish`, {
      lines: [
        { itemId: pricedId, used: "4", putBack: "0" },
        { itemId: unpricedId, used: "2", putBack: "0" },
      ],
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(201);
  });

  afterAll(async () => {
    await schema().deleteFrom("job_events").execute();
    await schema().deleteFrom("job_finish_lines").execute();
    await schema().deleteFrom("job_finishes").execute();
    await app.close();
    await migrator.destroy();
  });

  it("refuses every report to an engineer", async () => {
    expect((await call(engineer, "GET", "/reports")).status).toBe(403);

    for (const id of [
      "stock-value",
      "job-materials",
      "usage",
      "low-stock",
      "movements",
      "closed-job-stock",
    ]) {
      expect((await call(engineer, "GET", `/reports/${id}`)).status, id).toBe(403);
    }
  });

  it("knows which reports exist", async () => {
    expect((await call(office, "GET", "/reports/nonsense")).status).toBe(404);
    const list = await call<{ reports: readonly { id: string }[] }>(office, "GET", "/reports");
    expect(list.body.reports.map((entry) => entry.id)).toHaveLength(6);
  });

  /*
   * What is on the shelves is 6 valves at 2.50 (4 were used) and 8 kits with no
   * cost. The kits must be flagged and left out, not valued at nothing.
   */
  it("values stock exactly and leaves a part with no cost out of the total", async () => {
    const { report } = await run(office, "stock-value");
    const valve = report.rows.find((row) => cell(report, row, "item") === "RE-0001");

    expect(valve && cell(report, valve, "quantity")).toBe("4");
    expect(valve && cell(report, valve, "worth")).toBe("10.0000");
    const kit = report.rows.find((row) => cell(report, row, "item") === "RE-0002");
    expect(kit && cell(report, kit, "worth")).toBe("");
    expect(report.totals?.at(-1)).toBe("10.0000");
    expect(report.notes.join(" ")).toMatch(/no cost yet/u);
  });

  it("totals what each job used this month, flagging parts with no cost", async () => {
    const { report } = await run(office, "job-materials");

    expect(report.rows).toHaveLength(1);
    expect(report.rows[0] && cell(report, report.rows[0], "cost")).toBe("10.0000");
    expect(report.rows[0] && cell(report, report.rows[0], "unpriced")).toBe("1");
    expect(report.totals?.[4]).toBe("10.0000");
  });

  it("works out use per week and a suggested level that is only a suggestion", async () => {
    const { report } = await run(office, "usage");
    const valve = report.rows.find((row) => cell(report, row, "item") === "RE-0001");

    expect(valve && cell(report, valve, "used")).toBe("4");
    /* 4 used over 90 days is 0.31 a week; two weeks plus a fifth rounds up to 1. */
    expect(valve && cell(report, valve, "perWeek")).toBe("0.3");
    expect(valve && cell(report, valve, "suggested")).toBe("1");
    expect(report.rows[0] && cell(report, report.rows[0], "item")).toBe("RE-0001");

    const narrow = await run(office, "usage", "?from=2020-01-01&to=2020-01-31");
    expect(narrow.report.rows).toEqual([]);
  });

  /*
   * RE-0001 has no minimum and sorts before RE-0002 which has one. A low-stock
   * list that paged before filtering returned the first part and missed the low one.
   */
  it("lists everything low, including a part with no supplier", async () => {
    const { report } = await run(office, "low-stock");
    const kit = report.rows.find((row) => cell(report, row, "item") === "RE-0002");

    expect(kit && cell(report, kit, "supplier")).toBe("No supplier set");
    expect(kit && cell(report, kit, "short")).toBe("42");
    expect(kit && cell(report, kit, "order")).toBe("");
  });

  it("gives every ledger line in the dates, and refuses impossible dates", async () => {
    const { report } = await run(office, "movements");
    const kinds = new Set(report.rows.map((row) => cell(report, row, "kind")));

    expect(kinds).toEqual(new Set(["Receive", "Reserve", "Collect", "Issue"]));
    expect(report.truncated).toBe(false);

    for (const query of [
      "?from=2026-12-10&to=2026-12-01",
      "?from=not-a-date",
      "?from=1990-01-01",
    ]) {
      expect((await call(office, "GET", `/reports/movements${query}`)).status, query).toBe(422);
    }
  });

  it("finds stock left at the site of a closed job", async () => {
    expect((await run(office, "closed-job-stock")).report.rows).toEqual([]);

    /* Something is left on site, then the job is closed with it still there. */
    await call(office, "POST", `/jobs/${jobId}/book-out`, {
      itemId: pricedId,
      sourceLocationId: storeId,
      quantity: "1",
    });
    expect((await call(office, "POST", `/jobs/${jobId}/close`)).status).toBeLessThan(300);

    const { report } = await run(office, "closed-job-stock");
    expect(report.rows).toHaveLength(1);
    /* Two left over from the finished job, and the one just booked out. */
    expect(report.rows[0] && cell(report, report.rows[0], "quantity")).toBe("3");
    expect(report.totals?.at(-1)).toBe("7.5000");
  });
});
