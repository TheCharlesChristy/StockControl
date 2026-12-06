import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/**
 * One row per call to the configured AI provider, written by the process that
 * made the call. It exists so the cost of AI is visible to the person paying
 * for it: the admin billing screen reads it, and the optional monthly spend cap
 * counts it.
 *
 * Money is held as whole millionths of a US dollar, estimated at call time from
 * the rate card in force then, so a later price change never rewrites what an
 * earlier month appeared to cost. `estimated_cost_micro_usd` is 0 and
 * `pricing_basis` is null when no rate was known for the model: that is "not
 * priced", which a reader must not mistake for "free".
 *
 * The prompt and the answer are deliberately not stored. This is a ledger of
 * spend, and keeping the text would turn it into a copy of stockroom
 * photographs and part descriptions with a different retention story.
 */
export const aiUsageEventsMigrationDefinition = Object.freeze({
  name: "0013_ai_usage_events",
  version: 13,
  upStatements: Object.freeze([
    `
      create table stockcontrol.ai_usage_events (
        id uuid primary key,
        occurred_at timestamptz not null default now(),
        feature varchar(40) not null check (feature ~ '^[a-z][a-z0-9_]*$'),
        model varchar(120) not null,
        provider_host varchar(255) not null,
        input_tokens integer not null check (input_tokens >= 0),
        cached_input_tokens integer not null default 0 check (cached_input_tokens >= 0),
        output_tokens integer not null check (output_tokens >= 0),
        estimated_cost_micro_usd bigint not null default 0 check (estimated_cost_micro_usd >= 0),
        pricing_basis varchar(60),
        outcome varchar(12) not null check (outcome in ('succeeded', 'failed')),
        latency_ms integer not null check (latency_ms >= 0),
        request_id varchar(120),
        actor_user_id uuid not null references stockcontrol.users (id) on delete restrict,
        constraint ai_usage_events_cached_within_input check (cached_input_tokens <= input_tokens)
      )
    `,
    "create index ai_usage_events_occurred_idx on stockcontrol.ai_usage_events (occurred_at)",
    "create index ai_usage_events_feature_idx on stockcontrol.ai_usage_events (feature, occurred_at)",
    "create index ai_usage_events_actor_idx on stockcontrol.ai_usage_events (actor_user_id, occurred_at desc)",
  ]),
  downStatements: Object.freeze(["drop table if exists stockcontrol.ai_usage_events"]),
} satisfies CanonicalMigrationDefinition);

const checkedMigration = createChecksummedMigration(aiUsageEventsMigrationDefinition);

export const aiUsageEventsMigration = checkedMigration.migration;
export const aiUsageEventsMigrationIntegrity = checkedMigration.descriptor;
