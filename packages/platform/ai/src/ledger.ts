import type { Kysely } from "kysely";
import { randomUUID } from "node:crypto";

import type { AiUsageOutcome, StockControlDatabase } from "@stockcontrol/platform-database";

export interface AiUsageRecord {
  readonly feature: string;
  readonly model: string;
  readonly providerHost: string;
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly outputTokens: number;
  readonly estimatedCostMicroUsd: number;
  readonly pricingBasis: string | null;
  readonly outcome: AiUsageOutcome;
  readonly latencyMs: number;
  readonly requestId: string | null;
  readonly actorUserId: string;
}

/** Where spend is written and counted. A seam so the client's rules can be tested without a database. */
export interface AiUsageLedger {
  record(entry: AiUsageRecord): Promise<void>;
  /** Estimated spend since the start of the current UTC month, in millionths of a dollar. */
  monthToDateMicroUsd(now: Date): Promise<number>;
}

export const startOfUtcMonth = (moment: Date): Date =>
  new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), 1));

export const createKyselyAiUsageLedger = (
  database: Kysely<StockControlDatabase>,
): AiUsageLedger => ({
  async record(entry) {
    await database
      .withSchema("stockcontrol")
      .insertInto("ai_usage_events")
      .values({
        id: randomUUID(),
        feature: entry.feature,
        model: entry.model,
        provider_host: entry.providerHost,
        input_tokens: entry.inputTokens,
        cached_input_tokens: entry.cachedInputTokens,
        output_tokens: entry.outputTokens,
        estimated_cost_micro_usd: entry.estimatedCostMicroUsd,
        pricing_basis: entry.pricingBasis,
        outcome: entry.outcome,
        latency_ms: entry.latencyMs,
        request_id: entry.requestId,
        actor_user_id: entry.actorUserId,
      })
      .execute();
  },

  async monthToDateMicroUsd(now) {
    const row = await database
      .withSchema("stockcontrol")
      .selectFrom("ai_usage_events")
      .select((builder) => builder.fn.sum<string | null>("estimated_cost_micro_usd").as("total"))
      .where("occurred_at", ">=", startOfUtcMonth(now))
      .executeTakeFirstOrThrow();
    return row.total === null ? 0 : Number(row.total);
  },
});
