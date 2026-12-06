import { STOCKCONTROL_SCHEMA, type StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely } from "kysely";

import { startOfDay } from "./dates";
import type { AiUsageRow } from "./ai-analysis";

type Database = Kysely<StockControlDatabase>;

/**
 * Reads the AI usage ledger, one group per day, feature and model. It only
 * ever selects: the ledger is written by the process that makes each AI call,
 * and nothing on the billing page may cause one.
 */
export class AiUsageReader {
  public constructor(private readonly database: Database) {}

  public async rows(firstDay: string): Promise<readonly AiUsageRow[]> {
    const day = sql<string>`to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD')`;

    const grouped = await this.database
      .withSchema(STOCKCONTROL_SCHEMA)
      .selectFrom("ai_usage_events")
      .select([
        day.as("day"),
        "feature",
        "model",
        sql<string>`count(*)`.as("calls"),
        sql<string>`count(*) filter (where outcome = 'failed')`.as("failed_calls"),
        sql<string>`coalesce(sum(input_tokens), 0)`.as("input_tokens"),
        sql<string>`coalesce(sum(cached_input_tokens), 0)`.as("cached_input_tokens"),
        sql<string>`coalesce(sum(output_tokens), 0)`.as("output_tokens"),
        sql<string>`coalesce(sum(estimated_cost_micro_usd), 0)`.as("cost_micro_usd"),
        sql<string>`coalesce(sum(estimated_cost_micro_usd) filter (where outcome = 'failed'), 0)`.as(
          "failed_cost_micro_usd",
        ),
        // A null pricing basis means no rate was known, so the cost of those
        // calls is missing rather than zero.
        sql<string>`count(*) filter (where pricing_basis is null)`.as("unpriced_calls"),
      ])
      .where("occurred_at", ">=", startOfDay(firstDay))
      .groupBy([day, "feature", "model"])
      .execute();

    return grouped.map((row) => ({
      date: row.day,
      feature: row.feature,
      model: row.model,
      calls: Number(row.calls),
      failedCalls: Number(row.failed_calls),
      inputTokens: Number(row.input_tokens),
      cachedInputTokens: Number(row.cached_input_tokens),
      outputTokens: Number(row.output_tokens),
      costMicroUsd: Number(row.cost_micro_usd),
      failedCostMicroUsd: Number(row.failed_cost_micro_usd),
      unpricedCalls: Number(row.unpriced_calls),
    }));
  }
}
