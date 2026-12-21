import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * Two things arrive together because one is no use without the other: a
 * Maintainer role, which is the only role that may read the figures, and the
 * figures themselves.
 *
 * `usage_events` is deliberately not about a person. It has no user id, no
 * address and no free text, and `role` collapses Admin and Maintainer into
 * Office, because "Admin" is one or two people and a row naming one of them
 * would be a record of a colleague. The time is rounded to the hour for the
 * same reason, and `visit_id` is a random code the browser made up and keeps
 * only in memory, so it joins one visit's events together and nothing else.
 *
 * Every text column is a fixed list in `@stockcontrol/contracts`, checked on
 * the way in, so what the column holds cannot be something somebody typed.
 * That is the line between an anonymous count, which needs no consent in the
 * UK, and a log of individuals, which does.
 *
 * The opt-out, and whether the person has seen the one-line notice, are
 * columns on the person rather than rows about them, so switching counting off
 * leaves nothing behind that says who did. Remembering "seen" on the account
 * rather than in the browser keeps the web client storing nothing on a device,
 * which is what the cookie policy promises.
 */
export const usageStatisticsMigrationDefinition = Object.freeze({
  name: "0032_usage_statistics",
  version: 32,
  upStatements: Object.freeze([
    "alter table stockcontrol.users drop constraint users_role_check",
    `
      alter table stockcontrol.users add constraint users_role_check check (
        role in ('Engineer', 'Office', 'Admin', 'Maintainer')
      )
    `,
    "alter table stockcontrol.users add column usage_statistics_enabled boolean not null default true",
    "alter table stockcontrol.users add column usage_notice_seen boolean not null default false",
    `
      create table stockcontrol.usage_events (
        id bigint generated always as identity primary key,
        occurred_hour timestamptz not null,
        visit_id varchar(24) not null,
        role varchar(10) not null check (role in ('Engineer', 'Office')),
        device varchar(8) not null check (device in ('phone', 'desktop')),
        kind varchar(16) not null check (
          kind in (
            'view', 'tap', 'repeat_tap', 'task_start', 'task_done', 'task_abandon',
            'error', 'search_found', 'search_empty'
          )
        ),
        screen varchar(40) not null,
        control varchar(40),
        task varchar(30),
        duration_ms integer check (duration_ms is null or (duration_ms >= 0 and duration_ms <= 86400000)),
        error_kind varchar(12)
      )
    `,
    "create index usage_events_hour_idx on stockcontrol.usage_events (occurred_hour desc)",
  ]),
  /* Rolling back past real use loses the figures, and a Maintainer cannot be kept without the role. */
  downStatements: Object.freeze([
    "drop table stockcontrol.usage_events",
    "alter table stockcontrol.users drop column usage_notice_seen",
    "alter table stockcontrol.users drop column usage_statistics_enabled",
    "update stockcontrol.users set role = 'Admin' where role = 'Maintainer'",
    "alter table stockcontrol.users drop constraint users_role_check",
    `
      alter table stockcontrol.users add constraint users_role_check check (
        role in ('Engineer', 'Office', 'Admin')
      )
    `,
  ]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: usageStatisticsMigration,
  descriptor: usageStatisticsMigrationIntegrity,
} = createChecksummedMigration(usageStatisticsMigrationDefinition);
