import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * Two records the app did not keep before: who tried to sign in and from what,
 * and every change somebody made. Both are insert-only to the API's role, so a
 * person who gains access cannot tidy up behind themselves, and both are
 * cleared by the retention job rather than by the application.
 *
 * `security_events.user_id` is null when the name typed matched no account. The
 * name itself is deliberately not stored: people mistype passwords into the
 * username box, so recording what was typed would write a credential into a
 * log. A failed sign-in for a real account carries that account's id.
 *
 * There is no GPS and no stored user-agent string. `device_label` is a short
 * "Chrome on Android" worked out from the header and then discarded, which is
 * enough to notice a new browser and not enough to fingerprint anyone.
 * `audit_events` keeps the label but not the address: the address earns its
 * place on a sign-in, where it answers "was that somebody else", and nowhere
 * else.
 *
 * The audit summary is written from the route that ran, never from the request
 * body, so a customer's name or a typed note cannot end up in it.
 */
export const activityLogMigrationDefinition = Object.freeze({
  name: "0028_activity_log",
  version: 28,
  upStatements: Object.freeze([
    `
      create table stockcontrol.security_events (
        id uuid primary key,
        occurred_at timestamptz not null default now(),
        kind varchar(20) not null check (
          kind in ('SignInSucceeded', 'SignInFailed', 'SignInLocked', 'PasswordChanged')
        ),
        user_id uuid references stockcontrol.users (id) on delete restrict,
        ip_address varchar(45) not null,
        device_label varchar(80) not null,
        new_browser boolean not null default false,
        new_network boolean not null default false,
        unusual_hour boolean not null default false
      )
    `,
    "create index security_events_occurred_at_idx on stockcontrol.security_events (occurred_at desc)",
    "create index security_events_user_idx on stockcontrol.security_events (user_id, occurred_at desc) where user_id is not null",
    `
      create table stockcontrol.audit_events (
        id uuid primary key,
        occurred_at timestamptz not null default now(),
        actor_user_id uuid not null references stockcontrol.users (id) on delete restrict,
        area varchar(30) not null,
        action varchar(20) not null check (
          action in ('Created', 'Changed', 'Removed', 'Exported', 'RoleChanged', 'AccountChanged')
        ),
        summary varchar(200) not null,
        record_id varchar(64),
        device_label varchar(80) not null
      )
    `,
    "create index audit_events_occurred_at_idx on stockcontrol.audit_events (occurred_at desc)",
    "create index audit_events_actor_idx on stockcontrol.audit_events (actor_user_id, occurred_at desc)",
  ]),
  /* Rolling back past real use loses the record, which is why nothing else points at it. */
  downStatements: Object.freeze([
    "drop table stockcontrol.audit_events",
    "drop table stockcontrol.security_events",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const { migration: activityLogMigration, descriptor: activityLogMigrationIntegrity } =
  createChecksummedMigration(activityLogMigrationDefinition);
