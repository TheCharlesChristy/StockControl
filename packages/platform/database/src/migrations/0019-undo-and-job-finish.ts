import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * Two things that both need the ledger to say "this undid that".
 *
 * An undo is a new ledger line, never an edit: the runtime role can only insert
 * into `transactions`, and a record of who did what that can be rewritten is
 * not one. `reverses_transaction_id` names the line being undone, and its
 * unique index is what stops the same line being undone twice by two people
 * pressing the button at once.
 *
 * A finished job is a request to the office to close it. What was used, what
 * went back to a store or van and what was left on site is stored per part so
 * the office can see the engineer's account of the job without reading the
 * ledger. The stock movements themselves are ordinary Issue and Transfer lines;
 * these tables only record that the engineer said "done" and what was left.
 */
export const undoAndJobFinishMigrationDefinition = Object.freeze({
  name: "0019_undo_and_job_finish",
  version: 19,
  upStatements: Object.freeze([
    "alter table stockcontrol.transactions drop constraint transactions_kind_check",
    `alter table stockcontrol.transactions add constraint transactions_kind_check check (
      kind in ('Receive', 'Issue', 'Transfer', 'Adjust', 'Reserve', 'Collect', 'Release', 'Reversal')
    )`,
    "alter table stockcontrol.transactions add column reverses_transaction_id uuid references stockcontrol.transactions (id) on delete restrict",
    "create unique index transactions_reverses_transaction_id_key on stockcontrol.transactions (reverses_transaction_id) where reverses_transaction_id is not null",
    `
      create table stockcontrol.job_finishes (
        id uuid primary key,
        job_id uuid not null unique references stockcontrol.jobs (id) on delete restrict,
        finished_by_user_id uuid not null references stockcontrol.users (id) on delete restrict,
        finished_at timestamptz not null default now()
      )
    `,
    "create index job_finishes_finished_by_user_id_idx on stockcontrol.job_finishes (finished_by_user_id)",
    `
      create table stockcontrol.job_finish_lines (
        finish_id uuid not null references stockcontrol.job_finishes (id) on delete restrict,
        item_id uuid not null references stockcontrol.items (id) on delete restrict,
        quantity_used numeric(18, 3) not null check (quantity_used >= 0),
        quantity_put_back numeric(18, 3) not null check (quantity_put_back >= 0),
        quantity_left numeric(18, 3) not null check (quantity_left >= 0),
        primary key (finish_id, item_id)
      )
    `,
  ]),
  /*
   * The kind check is only narrowed again when nothing has been undone. A
   * Reversal line cannot be deleted (every reference is on delete restrict and
   * the ledger is append-only), so rolling back past real use is by hand.
   */
  downStatements: Object.freeze([
    "drop table stockcontrol.job_finish_lines",
    "drop table stockcontrol.job_finishes",
    "drop index stockcontrol.transactions_reverses_transaction_id_key",
    "alter table stockcontrol.transactions drop column reverses_transaction_id",
    "alter table stockcontrol.transactions drop constraint transactions_kind_check",
    `alter table stockcontrol.transactions add constraint transactions_kind_check check (
      kind in ('Receive', 'Issue', 'Transfer', 'Adjust', 'Reserve', 'Collect', 'Release')
    )`,
  ]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: undoAndJobFinishMigration,
  descriptor: undoAndJobFinishMigrationIntegrity,
} = createChecksummedMigration(undoAndJobFinishMigrationDefinition);
