import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * Sending a finished job back and reopening a closed one are recorded as new
 * rows, never as edits to the finish they are about: `job_events` is insert-only
 * like the ledger beside it, and a finish is "waiting" or "signed off" only by
 * what its job and these rows say. A finish that has been sent back or reopened
 * is history, which is why `job_finishes.job_id` stops being unique: a job can
 * be finished again, and again after that, but never twice at once. The service
 * holds the job's row lock to keep that rule, because a unique index cannot see
 * another table.
 *
 * Nothing existing changes: every finish already on file is the job's only one,
 * so it is still its current one.
 */
const KINDS_BEFORE = "'NewRequest', 'LowStock', 'VanBelowLevel', 'JobFinished', 'RequestDecided'";
const KINDS_AFTER = `${KINDS_BEFORE}, 'JobSentBack', 'JobReopened'`;

export const jobSignoffAndReopenMigrationDefinition = Object.freeze({
  name: "0024_job_signoff_and_reopen",
  version: 24,
  upStatements: Object.freeze([
    "alter table stockcontrol.job_finishes drop constraint job_finishes_job_id_key",
    "create index job_finishes_job_id_idx on stockcontrol.job_finishes (job_id, finished_at desc)",
    `
      create table stockcontrol.job_events (
        id uuid primary key,
        job_id uuid not null references stockcontrol.jobs (id) on delete restrict,
        finish_id uuid references stockcontrol.job_finishes (id) on delete restrict,
        kind varchar(12) not null check (kind in ('SignedOff', 'SentBack', 'Reopened')),
        by_user_id uuid not null references stockcontrol.users (id) on delete restrict,
        note text,
        created_at timestamptz not null default now(),
        constraint job_events_note_length check (note is null or char_length(note) <= 500)
      )
    `,
    "create index job_events_job_id_idx on stockcontrol.job_events (job_id, created_at desc)",
    "create index job_events_finish_id_idx on stockcontrol.job_events (finish_id) where finish_id is not null",
    "create index job_events_by_user_id_idx on stockcontrol.job_events (by_user_id)",
    "alter table stockcontrol.alerts drop constraint alerts_kind_check",
    `alter table stockcontrol.alerts add constraint alerts_kind_check check (kind in (${KINDS_AFTER}))`,
    "alter table stockcontrol.alert_preferences drop constraint alert_preferences_kind_check",
    `alter table stockcontrol.alert_preferences add constraint alert_preferences_kind_check check (kind in (${KINDS_AFTER}))`,
  ]),
  /*
   * Rolling back past real use is by hand: the old unique index cannot be put
   * back over a job that has been finished twice, and the narrower kind checks
   * cannot hold alerts of the new kinds. Both fail loudly inside the
   * migration's transaction rather than lose a row.
   */
  downStatements: Object.freeze([
    "alter table stockcontrol.alert_preferences drop constraint alert_preferences_kind_check",
    `alter table stockcontrol.alert_preferences add constraint alert_preferences_kind_check check (kind in (${KINDS_BEFORE}))`,
    "alter table stockcontrol.alerts drop constraint alerts_kind_check",
    `alter table stockcontrol.alerts add constraint alerts_kind_check check (kind in (${KINDS_BEFORE}))`,
    "drop table stockcontrol.job_events",
    "drop index stockcontrol.job_finishes_job_id_idx",
    "alter table stockcontrol.job_finishes add constraint job_finishes_job_id_key unique (job_id)",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: jobSignoffAndReopenMigration,
  descriptor: jobSignoffAndReopenMigrationIntegrity,
} = createChecksummedMigration(jobSignoffAndReopenMigrationDefinition);
