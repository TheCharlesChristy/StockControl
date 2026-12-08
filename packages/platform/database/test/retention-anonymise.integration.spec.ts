import { randomUUID } from "node:crypto";

import type { Kysely, Selectable } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  databaseRoleFromConnectionString,
  loadMigratorDatabaseConfiguration,
  loadRuntimeDatabaseConfiguration,
} from "../src/configuration";
import { createMigratorDatabase } from "../src/connection";
import { runMigrations } from "../src/migrations/runner";
import { runRetention } from "../src/retention/purge";
import {
  FORMER_EMPLOYEE_NAME,
  FORMER_USERNAME_PREFIX,
  REMOVED_CUSTOMER_NAME,
} from "../src/retention/schedule";
import { STOCKCONTROL_SCHEMA, type StockControlDatabase } from "../src/schema";

/*
 * The six-year end of the ledger, against a real server. It exists because the
 * dangerous failure here is silent in both directions: a rule that is too
 * eager erases who moved stock that the company is still obliged to be able to
 * account for, and one that never fires keeps names for ever and makes the
 * privacy notice untrue.
 */
describe.sequential("making old records anonymous", () => {
  let migrator: Kysely<StockControlDatabase>;

  const tag = randomUUID().slice(0, 8);
  const daysAgo = (days: number): Date => new Date(Date.now() - days * 24 * 60 * 60 * 1_000);
  const sevenYears = 7 * 366;

  const ids = {
    longGone: randomUUID(),
    recentLeaver: randomUUID(),
    stillOnLedger: randomUUID(),
    stillOnJobHistory: randomUUID(),
    stillHasPhoto: randomUUID(),
    working: randomUUID(),
    oldClosedJob: randomUUID(),
    recentClosedJob: randomUUID(),
    openJob: randomUUID(),
    item: randomUUID(),
    location: randomUUID(),
  };

  const insertUser = async (
    id: string,
    name: string,
    options: { readonly isActive: boolean; readonly deactivatedAt: Date | null },
  ): Promise<void> => {
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("users")
      .values({
        id,
        username: `anon.${tag}.${id.slice(0, 8)}`,
        display_name: name,
        email: options.isActive ? `${id.slice(0, 8)}@example.test` : null,
        role: "Engineer",
        password_hash: "not-a-real-hash",
        is_active: options.isActive,
        deactivated_at: options.deactivatedAt,
        updated_at: options.deactivatedAt ?? new Date(),
      })
      .execute();
  };

  const insertJob = async (id: string, closedAt: Date | null, customer: string): Promise<void> => {
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("jobs")
      .values({
        id,
        number: `AN${tag}${id.slice(0, 6)}`,
        name: "Boiler swap",
        customer,
        status: closedAt === null ? "Open" : "Closed",
        closed_at: closedAt,
      })
      .execute();
  };

  const user = async (id: string): Promise<Selectable<StockControlDatabase["users"]>> =>
    migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("users")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  const customerOf = async (id: string): Promise<string> =>
    (
      await migrator
        .withSchema(STOCKCONTROL_SCHEMA)
        .selectFrom("jobs")
        .select("customer")
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).customer;

  beforeAll(async () => {
    const runtimeConfiguration = loadRuntimeDatabaseConfiguration();
    migrator = createMigratorDatabase(loadMigratorDatabaseConfiguration());
    await runMigrations(migrator, {
      runtimeRole: databaseRoleFromConnectionString(runtimeConfiguration.connectionString),
    });

    const gone = { isActive: false, deactivatedAt: daysAgo(sevenYears) } as const;
    await insertUser(ids.longGone, "Long Gone", gone);
    await insertUser(ids.recentLeaver, "Recent Leaver", {
      isActive: false,
      deactivatedAt: daysAgo(3 * 365),
    });
    await insertUser(ids.stillOnLedger, "Still On Ledger", gone);
    await insertUser(ids.stillOnJobHistory, "Still On Job History", gone);
    await insertUser(ids.stillHasPhoto, "Still Has Photo", gone);
    await insertUser(ids.working, "Working Person", { isActive: true, deactivatedAt: null });

    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("alert_preferences")
      .values({ user_id: ids.longGone, kind: "NewRequest", enabled: false })
      .execute();

    /*
     * A leaver from long ago who still appears on a movement from last year is
     * not anonymous yet: the line is inside the six years and has to say who.
     */
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("items")
      .values({
        id: ids.item,
        reference: `AN-${tag}`,
        name: "Anonymise fixture",
        unit: "each",
        barcode: null,
        part_number: null,
        low_stock_threshold: null,
        unit_cost: null,
        last_paid_cost: null,
        last_paid_reference: null,
        last_paid_at: null,
      })
      .execute();
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("locations")
      .values({
        id: ids.location,
        code: `AN${tag}`,
        name: "Anonymise fixture store",
        kind: "Store",
        job_id: null,
        is_active: true,
        map_id: null,
        geometry: null,
        z_order: 0,
        search_aliases: JSON.stringify([]),
        derived_parent_id: null,
        archived_at: null,
      })
      .execute();
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("transactions")
      .values({
        id: randomUUID(),
        kind: "Receive",
        item_id: ids.item,
        quantity: "1",
        from_location_id: null,
        to_location_id: ids.location,
        job_id: null,
        reservation_id: null,
        reason: null,
        reverses_transaction_id: null,
        unit_cost: null,
        actor_user_id: ids.stillOnLedger,
        occurred_at: daysAgo(365),
      })
      .execute();

    await insertJob(ids.oldClosedJob, daysAgo(sevenYears), "Mrs Example, 1 Test Road");
    await insertJob(ids.recentClosedJob, daysAgo(365), "Mr Example, 2 Test Road");
    await insertJob(ids.openJob, null, "Ms Example, 3 Test Road");

    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("job_events")
      .values({
        id: randomUUID(),
        job_id: ids.recentClosedJob,
        finish_id: null,
        kind: "Reopened",
        by_user_id: ids.stillOnJobHistory,
        note: "Customer called back",
        created_at: daysAgo(365),
      })
      .execute();

    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("user_profile_photos")
      .values({
        id: randomUUID(),
        user_id: ids.stillHasPhoto,
        object_key: `anon/${tag}`,
        original_file_name: "photo.jpg",
        media_type: "image/jpeg",
        byte_length: 1,
        sha256: "a".repeat(64),
      })
      .execute();
  });

  afterAll(async () => {
    const db = migrator.withSchema(STOCKCONTROL_SCHEMA);
    const userIds = [
      ids.longGone,
      ids.recentLeaver,
      ids.stillOnLedger,
      ids.stillOnJobHistory,
      ids.stillHasPhoto,
      ids.working,
    ];
    const jobIds = [ids.oldClosedJob, ids.recentClosedJob, ids.openJob];

    await db.deleteFrom("user_profile_photos").where("user_id", "in", userIds).execute();
    await db.deleteFrom("job_events").where("job_id", "in", jobIds).execute();
    await db.deleteFrom("transactions").where("item_id", "=", ids.item).execute();
    await db.deleteFrom("alert_preferences").where("user_id", "in", userIds).execute();
    await db.deleteFrom("jobs").where("id", "in", jobIds).execute();
    await db.deleteFrom("locations").where("id", "=", ids.location).execute();
    await db.deleteFrom("items").where("id", "=", ids.item).execute();
    await db.deleteFrom("users").where("id", "in", userIds).execute();
    await migrator.destroy();
  });

  it("counts what it would change without changing it", async () => {
    const preview = await runRetention(migrator, { dryRun: true });

    expect(preview.anonymised.users).toBeGreaterThanOrEqual(1);
    expect(preview.anonymised.jobCustomers).toBeGreaterThanOrEqual(1);
    expect((await user(ids.longGone)).display_name).toBe("Long Gone");
    expect(await customerOf(ids.oldClosedJob)).toBe("Mrs Example, 1 Test Road");
  });

  it("replaces a long-gone leaver's details and keeps their row for the ledger to point at", async () => {
    await runRetention(migrator);

    const row = await user(ids.longGone);

    expect(row.display_name).toBe(FORMER_EMPLOYEE_NAME);
    expect(row.username.startsWith(FORMER_USERNAME_PREFIX)).toBe(true);
    expect(row.username.length).toBeLessThanOrEqual(32);
    expect(row.email).toBeNull();
    expect(row.anonymised_at).not.toBeNull();
    expect(row.is_active).toBe(false);

    const preferences = await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("alert_preferences")
      .select("kind")
      .where("user_id", "=", ids.longGone)
      .execute();
    expect(preferences).toEqual([]);
  });

  /*
   * Each of these keeps somebody named because a record inside the six years
   * still points at them (or, for the photograph, because an object in storage
   * does and this job cannot delete it).
   */
  it.each([
    ["left too recently", "recentLeaver", "Recent Leaver"],
    ["is on a stock movement from last year", "stillOnLedger", "Still On Ledger"],
    ["is on a job's history from last year", "stillOnJobHistory", "Still On Job History"],
    ["still has a profile photograph in storage", "stillHasPhoto", "Still Has Photo"],
    ["is still working here", "working", "Working Person"],
  ] as const)("leaves somebody named who %s", async (_why, key, name) => {
    const row = await user(ids[key]);

    expect(row.display_name).toBe(name);
    expect(row.anonymised_at).toBeNull();
  });

  it("removes the customer's name from a job closed more than six years ago, and only that", async () => {
    expect(await customerOf(ids.oldClosedJob)).toBe(REMOVED_CUSTOMER_NAME);
    expect(await customerOf(ids.recentClosedJob)).toBe("Mr Example, 2 Test Road");
    expect(await customerOf(ids.openJob)).toBe("Ms Example, 3 Test Road");

    const job = await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("jobs")
      .select(["number", "status"])
      .where("id", "=", ids.oldClosedJob)
      .executeTakeFirstOrThrow();
    expect(job.status).toBe("Closed");
  });

  it("does nothing the second time", async () => {
    const again = await runRetention(migrator);

    expect(again.anonymised.users).toBe(0);
    expect(again.anonymised.jobCustomers).toBe(0);
  });
});
