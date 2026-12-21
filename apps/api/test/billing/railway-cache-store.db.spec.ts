import {
  createMigratorDatabase,
  createRuntimeDatabase,
  loadMigrationDatabaseRoles,
  loadMigratorDatabaseConfiguration,
  loadRuntimeDatabaseConfiguration,
  runMigrations,
  STOCKCONTROL_SCHEMA,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RailwayDayStore, RailwayViewCache } from "../../src/billing/railway-cache-store";

/*
 * Through the runtime role on purpose: the grants for this table are part of
 * what is being tested, and a table the API cannot write would only show up
 * as a Costs page that quietly stays slow.
 */
describe.sequential("the saved Railway figures in PostgreSQL", () => {
  let migrator: Kysely<StockControlDatabase>;
  let runtime: Kysely<StockControlDatabase>;

  const day = (date: string, value = 1): { date: string; rows: never[] | object[] } => ({
    date,
    rows: [{ measurement: "CPU_USAGE", serviceId: null, value }],
  });

  beforeAll(async () => {
    const migratorConfiguration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(
      process.env,
      migratorConfiguration.connectionString,
    );
    migrator = createMigratorDatabase(migratorConfiguration);
    await runMigrations(migrator, { runtimeRole });
    runtime = createRuntimeDatabase(loadRuntimeDatabaseConfiguration());
  });

  beforeEach(async () => {
    await migrator.withSchema(STOCKCONTROL_SCHEMA).deleteFrom("railway_usage_cache").execute();
  });

  afterAll(async () => {
    await migrator.withSchema(STOCKCONTROL_SCHEMA).deleteFrom("railway_usage_cache").execute();
    await runtime.destroy();
    await migrator.destroy();
  });

  it("keeps a day, replaces it when saved again, and returns only days from the first asked for", async () => {
    const days = new RailwayDayStore(runtime);
    await days.save({ date: "2026-12-01", rows: [] });
    await days.save({
      date: "2026-12-02",
      rows: [{ measurement: "CPU_USAGE", serviceId: "s", value: 1 }],
    });
    await days.save({
      date: "2026-12-02",
      rows: [{ measurement: "CPU_USAGE", serviceId: "s", value: 7 }],
    });

    const kept = await days.load("2026-12-02");

    expect(kept).toEqual([
      { date: "2026-12-02", rows: [{ measurement: "CPU_USAGE", serviceId: "s", value: 7 }] },
    ]);
  });

  it("deletes days that have left the window, and never the saved page", async () => {
    const days = new RailwayDayStore(runtime);
    const view = new RailwayViewCache(runtime);
    await days.save(day("2026-11-01") as never);
    await days.save(day("2026-12-01") as never);
    await runtime
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("railway_usage_cache")
      .values({ key: "view", payload: { at: 1, view: { state: "ready" } } })
      .execute();

    await days.pruneBefore("2026-12-01");

    expect((await days.load("2026-01-01")).map((kept) => kept.date)).toEqual(["2026-12-01"]);
    expect(await view.load()).not.toBeNull();
  });

  // A damaged row must read as a gap to be re-fetched, never as a figure.
  it("reads a row that has lost its shape as a missing day", async () => {
    await runtime
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("railway_usage_cache")
      .values([
        { key: "day:2026-12-03", payload: { date: "2026-12-03", rows: [{ measurement: 5 }] } },
        { key: "day:2026-12-04", payload: { nonsense: true } },
      ])
      .execute();

    expect(await new RailwayDayStore(runtime).load("2026-12-01")).toEqual([]);
  });

  it("round-trips the saved page, and says nothing is saved when it is not a ready page", async () => {
    const view = new RailwayViewCache(runtime);
    expect(await view.load()).toBeNull();

    const ready = { state: "ready", projectName: "Plumbing", daily: [] } as never;
    await view.save({ view: ready, at: 1_766_000_000_000 });
    expect(await view.load()).toEqual({ view: ready, at: 1_766_000_000_000 });

    await runtime
      .withSchema(STOCKCONTROL_SCHEMA)
      .updateTable("railway_usage_cache")
      .set({ payload: { at: 1, view: { state: "unavailable" } } })
      .where("key", "=", "view")
      .execute();
    expect(await view.load()).toBeNull();
  });
});
