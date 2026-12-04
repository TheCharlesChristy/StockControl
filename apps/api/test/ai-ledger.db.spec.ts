import { randomUUID } from "node:crypto";

import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createKyselyAiUsageLedger, type AiUsageRecord } from "@stockcontrol/platform-ai";
import {
  createMigratorDatabase,
  createRuntimeDatabase,
  databaseRoleFromConnectionString,
  loadMigratorDatabaseConfiguration,
  loadRuntimeDatabaseConfiguration,
  runMigrations,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";

const SCHEMA = "stockcontrol" as const;

describe.sequential("the AI usage ledger", () => {
  let migrator: Kysely<StockControlDatabase>;
  let database: Kysely<StockControlDatabase>;
  const userId = randomUUID();

  const entry = (overrides: Partial<AiUsageRecord> = {}): AiUsageRecord => ({
    feature: "item_suggest",
    model: "gpt-6.1-terra",
    providerHost: "api.openai.com",
    inputTokens: 1_000,
    cachedInputTokens: 0,
    outputTokens: 100,
    estimatedCostMicroUsd: 750,
    pricingBasis: "openai-2026-12-04",
    outcome: "succeeded",
    latencyMs: 420,
    requestId: "req_test",
    actorUserId: userId,
    ...overrides,
  });

  beforeAll(async () => {
    const runtimeConfiguration = loadRuntimeDatabaseConfiguration();
    migrator = createMigratorDatabase(loadMigratorDatabaseConfiguration());
    await runMigrations(migrator, {
      runtimeRole: databaseRoleFromConnectionString(runtimeConfiguration.connectionString),
    });
    database = createRuntimeDatabase(runtimeConfiguration);
    await database
      .withSchema(SCHEMA)
      .insertInto("users")
      .values({
        id: userId,
        username: `ledger.${userId.slice(0, 22)}`,
        email: "ledger.fixture@example.invalid",
        display_name: "Ledger fixture",
        role: "Admin",
        password_hash: "scrypt$not-a-real-hash",
      })
      .execute();
  });

  afterAll(async () => {
    // The runtime role cannot delete usage rows, which is the point; the
    // migrator tidies up the fixture.
    await migrator
      .withSchema(SCHEMA)
      .deleteFrom("ai_usage_events")
      .where("actor_user_id", "=", userId)
      .execute();
    await database.withSchema(SCHEMA).deleteFrom("users").where("id", "=", userId).execute();
    await database.destroy();
    await migrator.destroy();
  });

  it("writes a row and counts it towards this month", async () => {
    const ledger = createKyselyAiUsageLedger(database);
    const before = await ledger.monthToDateMicroUsd(new Date());

    await ledger.record(entry());
    await ledger.record(
      entry({ outcome: "failed", inputTokens: 0, outputTokens: 0, estimatedCostMicroUsd: 0 }),
    );

    expect((await ledger.monthToDateMicroUsd(new Date())) - before).toBe(750);
  });

  it("counts nothing from a month that has not started yet", async () => {
    const ledger = createKyselyAiUsageLedger(database);
    const farPast = new Date(Date.UTC(2000, 5, 15));
    // Everything recorded is after June 2000, so a "this month" ending the
    // month before would still include it: the window is a lower bound only.
    expect(await ledger.monthToDateMicroUsd(farPast)).toBeGreaterThan(0);
    expect(await ledger.monthToDateMicroUsd(new Date(Date.UTC(2999, 0, 1)))).toBe(0);
  });

  // The ledger is a record of spend. A runtime role that could edit or erase it
  // could hide what the AI cost.
  it("cannot be edited or erased by the runtime role", async () => {
    const ledger = createKyselyAiUsageLedger(database);
    await ledger.record(entry());

    await expect(
      database.withSchema(SCHEMA).updateTable("ai_usage_events").set({}).execute(),
    ).rejects.toBeDefined();
    await expect(
      database.withSchema(SCHEMA).deleteFrom("ai_usage_events").execute(),
    ).rejects.toThrow(/permission denied/u);
  });

  it("refuses an event without a person behind it", async () => {
    const ledger = createKyselyAiUsageLedger(database);
    await expect(ledger.record(entry({ actorUserId: randomUUID() }))).rejects.toBeDefined();
  });
});
