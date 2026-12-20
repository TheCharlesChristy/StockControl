import { randomUUID } from "node:crypto";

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
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { analyseAiUsage } from "../../src/billing/ai-analysis";
import { AiUsageReader } from "../../src/billing/ai-usage-reader";

/*
 * The reader's SQL is where "unpriced is not free" and "failed calls still
 * cost" are decided, so it is checked against a real PostgreSQL rather than a
 * stub that would only repeat what the code already assumes.
 */
describe.sequential("reading the AI usage ledger from PostgreSQL", () => {
  let migrator: Kysely<StockControlDatabase>;
  let runtime: Kysely<StockControlDatabase>;
  const userId = randomUUID();
  const feature = `billing_test_${String(process.pid)}`;
  const eventIds: string[] = [];

  const schema = (): Kysely<StockControlDatabase> => migrator.withSchema(STOCKCONTROL_SCHEMA);

  const record = async (
    occurredAt: string,
    values: {
      readonly outcome: "succeeded" | "failed";
      readonly cost: number;
      readonly priced: boolean;
      readonly input?: number;
      readonly cached?: number;
      readonly output?: number;
      readonly model?: string;
    },
  ): Promise<void> => {
    const id = randomUUID();
    eventIds.push(id);
    // Through the runtime role, so the test also proves it may insert here.
    await runtime
      .withSchema(STOCKCONTROL_SCHEMA)
      .insertInto("ai_usage_events")
      .values({
        id,
        occurred_at: new Date(occurredAt),
        feature,
        model: values.model ?? "gpt-test",
        provider_host: "api.example.test",
        input_tokens: values.input ?? 1000,
        cached_input_tokens: values.cached ?? 0,
        output_tokens: values.output ?? 100,
        estimated_cost_micro_usd: values.cost,
        pricing_basis: values.priced ? "test-card" : null,
        outcome: values.outcome,
        latency_ms: 120,
        request_id: null,
        actor_user_id: userId,
      })
      .execute();
  };

  beforeAll(async () => {
    const migratorConfiguration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(
      process.env,
      migratorConfiguration.connectionString,
    );
    migrator = createMigratorDatabase(migratorConfiguration);
    await runMigrations(migrator, { runtimeRole });
    runtime = createRuntimeDatabase(loadRuntimeDatabaseConfiguration());

    await schema()
      .insertInto("users")
      .values({
        id: userId,
        username: `bill.${String(process.pid)}.${String(Date.now())}`,
        email: null,
        display_name: "Billing reader fixture",
        role: "Admin",
        password_hash: "unused",
        is_active: true,
      })
      .execute();

    await record("2026-12-02T23:59:00Z", { outcome: "succeeded", cost: 4000, priced: true });
    await record("2026-12-03T00:01:00Z", {
      outcome: "succeeded",
      cost: 6000,
      priced: true,
      cached: 400,
    });
    await record("2026-12-03T10:00:00Z", { outcome: "failed", cost: 2500, priced: true });
    await record("2026-12-03T11:00:00Z", {
      outcome: "succeeded",
      cost: 0,
      priced: false,
      model: "gpt-unknown",
    });
    await record("2026-11-01T11:00:00Z", { outcome: "succeeded", cost: 999_000, priced: true });
  });

  afterAll(async () => {
    await schema().deleteFrom("ai_usage_events").where("actor_user_id", "=", userId).execute();
    await schema().deleteFrom("alert_preferences").execute();
    await schema().deleteFrom("alerts").execute();
    await schema().deleteFrom("users").where("id", "=", userId).execute();
    await runtime.destroy();
    await migrator.destroy();
  });

  it("groups by UTC day, so a call a minute either side of midnight lands on its own day", async () => {
    const rows = (await new AiUsageReader(runtime).rows("2026-12-01")).filter(
      (row) => row.feature === feature,
    );

    expect(
      rows
        .filter((row) => row.model === "gpt-test")
        .map((row) => row.date)
        .sort(),
    ).toEqual(["2026-12-02", "2026-12-03"]);
  });

  it("leaves out anything before the first day asked for", async () => {
    const rows = (await new AiUsageReader(runtime).rows("2026-12-01")).filter(
      (row) => row.feature === feature,
    );

    expect(rows.reduce((sum, row) => sum + row.costMicroUsd, 0)).toBe(12_500);
  });

  it("counts failed calls and what they cost, and calls with no known price", async () => {
    const rows = (await new AiUsageReader(runtime).rows("2026-12-03")).filter(
      (row) => row.feature === feature,
    );
    const result = analyseAiUsage({
      rows,
      days: ["2026-12-03", "2026-12-04"],
      now: new Date("2026-12-04T09:00:00Z"),
      monthlyBudgetUsd: null,
    });

    expect(result?.calls).toBe(3);
    expect(result?.failedCalls).toBe(1);
    expect(result?.failedCostUsd).toBeCloseTo(0.0025, 4);
    // Unpriced is reported as missing, never folded into the total as free.
    expect(result?.unpricedCalls).toBe(1);
    expect(result?.totalUsd).toBeCloseTo(0.0085, 4);
    expect(result?.cachedInputTokens).toBe(400);
  });

  it("cannot be used to change the ledger", async () => {
    // The runtime role may insert, never update: the audit trail stays insert-only.
    await expect(
      runtime
        .withSchema(STOCKCONTROL_SCHEMA)
        .updateTable("ai_usage_events")
        .set({ model: "tampered" } as never)
        .where("actor_user_id", "=", userId)
        .execute(),
    ).rejects.toThrow();
  });
});
