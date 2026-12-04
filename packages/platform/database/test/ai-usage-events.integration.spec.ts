import { randomUUID } from "node:crypto";

import type { Insertable, Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  databaseRoleFromConnectionString,
  loadMigratorDatabaseConfiguration,
  loadRuntimeDatabaseConfiguration,
} from "../src/configuration";
import { createMigratorDatabase, createRuntimeDatabase } from "../src/connection";
import { runMigrations } from "../src/migrations/runner";
import {
  STOCKCONTROL_SCHEMA,
  type AiUsageEventsTable,
  type StockControlDatabase,
} from "../src/schema";

type UsageRow = Insertable<AiUsageEventsTable>;

/*
 * The usage ledger against a real server. What matters is what PostgreSQL
 * refuses, because the billing page and the monthly spend cap both trust these
 * numbers: a negative cost or more cached tokens than input tokens would
 * quietly distort a month's total.
 */
describe.sequential("AI usage ledger schema", () => {
  let migrator: Kysely<StockControlDatabase>;
  let runtime: Kysely<StockControlDatabase>;

  const userId = randomUUID();

  const row = (overrides: Partial<UsageRow> = {}): UsageRow => ({
    id: randomUUID(),
    feature: "ask_stock",
    model: "test-model",
    provider_host: "api.example.invalid",
    input_tokens: 1_000,
    cached_input_tokens: 200,
    output_tokens: 300,
    estimated_cost_micro_usd: 4_200,
    pricing_basis: "test-card",
    outcome: "succeeded",
    latency_ms: 850,
    request_id: "req_1",
    actor_user_id: userId,
    ...overrides,
  });

  const insert = (overrides?: Partial<UsageRow>): Promise<unknown> =>
    runtime
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("ai_usage_events")
      .values(row(overrides))
      .execute();

  beforeAll(async () => {
    const migratorConfiguration = loadMigratorDatabaseConfiguration();
    const runtimeConfiguration = loadRuntimeDatabaseConfiguration();
    const runtimeRole = databaseRoleFromConnectionString(runtimeConfiguration.connectionString);
    migrator = createMigratorDatabase(migratorConfiguration);
    await runMigrations(migrator, { runtimeRole });
    runtime = createRuntimeDatabase(runtimeConfiguration);

    await runtime
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("users")
      .values({
        id: userId,
        username: `ai-usage.${userId.slice(0, 23)}`,
        email: `ai-usage.${userId}@example.invalid`,
        display_name: "AI usage fixture",
        role: "Office",
        password_hash: "not-a-real-hash",
      })
      .execute();
  });

  afterAll(async () => {
    // The runtime role cannot delete usage rows; the migrator tidies the fixture.
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .deleteFrom("ai_usage_events")
      .where("actor_user_id", "=", userId)
      .execute();
    await migrator
      .withSchema(STOCKCONTROL_SCHEMA)
      .deleteFrom("users")
      .where("id", "=", userId)
      .execute();
    await runtime.destroy();
    await migrator.destroy();
  });

  // bigint comes back from the driver as a string, and a cost above the 32-bit
  // range (about $2,147 in millionths) must survive the round trip exactly.
  it("round-trips a cost beyond 32 bits as a string without losing digits", async () => {
    const id = randomUUID();
    await insert({ id, estimated_cost_micro_usd: "9007199254740993" });

    const stored = await runtime
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("ai_usage_events")
      .select(["estimated_cost_micro_usd", "input_tokens"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

    expect(stored.estimated_cost_micro_usd).toBe("9007199254740993");
    expect(typeof stored.estimated_cost_micro_usd).toBe("string");
    expect(stored.input_tokens).toBe(1_000);
  });

  it("stores an unpriced call as a zero cost with no pricing basis", async () => {
    const id = randomUUID();
    await insert({ id, estimated_cost_micro_usd: 0, pricing_basis: null });

    const stored = await runtime
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("ai_usage_events")
      .select(["estimated_cost_micro_usd", "pricing_basis"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

    expect(stored.estimated_cost_micro_usd).toBe("0");
    expect(stored.pricing_basis).toBeNull();
  });

  it.each<[string, Partial<UsageRow>]>([
    ["negative input tokens", { input_tokens: -1 }],
    ["negative output tokens", { output_tokens: -1 }],
    ["negative cached tokens", { cached_input_tokens: -1 }],
    ["a negative cost", { estimated_cost_micro_usd: -1 }],
    ["a negative latency", { latency_ms: -1 }],
    ["more cached tokens than input tokens", { input_tokens: 10, cached_input_tokens: 11 }],
    [
      "an outcome that is neither succeeded nor failed",
      { outcome: "maybe" as unknown as UsageRow["outcome"] },
    ],
    ["a feature that is not a snake_case slug", { feature: "Ask Stock" }],
  ])("refuses %s", async (_label, overrides) => {
    await expect(insert(overrides)).rejects.toThrow(/violates check constraint/u);
  });

  it("refuses an event that names no existing person", async () => {
    await expect(insert({ actor_user_id: randomUUID() })).rejects.toThrow(
      /violates foreign key constraint/u,
    );
  });
});
