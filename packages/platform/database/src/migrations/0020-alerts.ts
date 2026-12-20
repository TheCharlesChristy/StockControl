import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * Alerts are messages to one person inside the app: a request is waiting, a
 * part is running low, a job is ready to close. There is no email or push here
 * on purpose, because either would send staff names and stock details to a
 * processor the privacy notice does not list.
 *
 * `dedupe_key` is what stops a part that stays low from raising a new alert on
 * every movement: the writer skips a person who already has one with the same
 * key from the last day. It is not unique in the database, because the same
 * condition can legitimately come round again tomorrow.
 *
 * A preference row only exists once somebody has changed a switch; no row means
 * the alert is on, so a new kind of alert reaches everybody until they say no.
 */
export const alertsMigrationDefinition = Object.freeze({
  name: "0020_alerts",
  version: 20,
  upStatements: Object.freeze([
    `
      create table stockcontrol.alerts (
        id uuid primary key,
        user_id uuid not null references stockcontrol.users (id) on delete restrict,
        kind varchar(20) not null check (
          kind in ('NewRequest', 'LowStock', 'VanBelowLevel', 'JobFinished', 'RequestDecided')
        ),
        title text not null,
        body text not null,
        link text not null,
        dedupe_key text,
        created_at timestamptz not null default now(),
        read_at timestamptz
      )
    `,
    "create index alerts_user_created_idx on stockcontrol.alerts (user_id, created_at desc)",
    "create index alerts_user_unread_idx on stockcontrol.alerts (user_id) where read_at is null",
    "create index alerts_dedupe_idx on stockcontrol.alerts (user_id, dedupe_key, created_at desc) where dedupe_key is not null",
    `
      create table stockcontrol.alert_preferences (
        user_id uuid not null references stockcontrol.users (id) on delete restrict,
        kind varchar(20) not null check (
          kind in ('NewRequest', 'LowStock', 'VanBelowLevel', 'JobFinished', 'RequestDecided')
        ),
        enabled boolean not null,
        updated_at timestamptz not null default now(),
        primary key (user_id, kind)
      )
    `,
  ]),
  downStatements: Object.freeze([
    "drop table stockcontrol.alert_preferences",
    "drop table stockcontrol.alerts",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const { migration: alertsMigration, descriptor: alertsMigrationIntegrity } =
  createChecksummedMigration(alertsMigrationDefinition);
