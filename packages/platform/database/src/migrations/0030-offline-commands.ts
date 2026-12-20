import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * An engineer with no signal queues a booking on the phone and the phone
 * sends it when signal returns, possibly more than once if the reply is lost.
 * `command_receipts` is what makes the second send harmless: it is written in
 * the same transaction as the stock movement, so a retry finds it and returns
 * the first answer instead of moving the stock twice.
 *
 * `performed_offline_at` is when the person actually did it, as their phone
 * saw it. It sits beside `occurred_at` rather than replacing it, because the
 * ledger is ordered and replayed by `occurred_at` and a phone's clock is not
 * something to trust with that. A line with this set is shown as "done offline
 * at 14:32", which is the truth the office needs, while its place in the ledger
 * stays the moment the server accepted it.
 */
export const offlineCommandsMigrationDefinition = Object.freeze({
  name: "0030_offline_commands",
  version: 30,
  upStatements: Object.freeze([
    `
      create table stockcontrol.command_receipts (
        id uuid primary key,
        actor_user_id uuid not null references stockcontrol.users (id) on delete restrict,
        kind varchar(40) not null,
        client_command_id uuid not null,
        request_fingerprint char(64) not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
        performed_at timestamptz,
        result jsonb not null default '{}'::jsonb,
        received_at timestamptz not null default now(),
        constraint command_receipts_result_object check (jsonb_typeof(result) = 'object'),
        constraint command_receipts_key_scope unique (actor_user_id, client_command_id)
      )
    `,
    "create index command_receipts_received_idx on stockcontrol.command_receipts (received_at desc)",
    "alter table stockcontrol.transactions add column performed_offline_at timestamptz",
  ]),
  downStatements: Object.freeze([
    "alter table stockcontrol.transactions drop column performed_offline_at",
    "drop table stockcontrol.command_receipts",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: offlineCommandsMigration,
  descriptor: offlineCommandsMigrationIntegrity,
} = createChecksummedMigration(offlineCommandsMigrationDefinition);
