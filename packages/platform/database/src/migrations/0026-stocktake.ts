import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * A stocktake is a count of one store or van that ends, if anybody approves it,
 * in ordinary Adjust ledger lines. Nothing here ever changes a balance: the
 * count is a worksheet, and `adjustment_transaction_id` is the only way a line
 * points at what posting it did.
 *
 * `expected_quantity` is the ledger's balance at the moment a line was counted,
 * not at the moment the count began. That is what makes "somebody booked stock
 * after it was counted" detectable without comparing clocks: if the live
 * balance still equals it, nothing has moved since, and if not the line has to
 * be counted again. A recount keeps the first figure in
 * `first_counted_quantity` so the correction cannot quietly erase a bad count.
 *
 * Only one count per location may be open, so two people cannot be
 * counting the same shelf against each other. The partial unique index
 * enforces that; the service only words the refusal.
 *
 * The office is told when a count has been finished and is waiting, which is
 * an alert kind of its own, so the two kind checks are widened here.
 *
 * Both tables name people, so both are in the subject access export. Neither
 * is aged out: they are the evidence behind an Adjust line, and those are kept
 * as long as the ledger is.
 */
const KINDS_BEFORE =
  "'NewRequest', 'LowStock', 'VanBelowLevel', 'JobFinished', 'RequestDecided', 'JobSentBack', 'JobReopened'";
const KINDS_AFTER = `${KINDS_BEFORE}, 'StocktakeReady'`;

export const stocktakeMigrationDefinition = Object.freeze({
  name: "0026_stocktake",
  version: 26,
  upStatements: Object.freeze([
    `
      create table stockcontrol.stocktakes (
        id uuid primary key,
        reference varchar(20) not null unique,
        location_id uuid not null references stockcontrol.locations (id) on delete restrict,
        status varchar(12) not null check (status in ('Counting', 'InReview', 'Posted', 'Cancelled')),
        started_by_user_id uuid not null references stockcontrol.users (id) on delete restrict,
        started_at timestamptz not null default now(),
        finished_by_user_id uuid references stockcontrol.users (id) on delete restrict,
        finished_at timestamptz,
        posted_by_user_id uuid references stockcontrol.users (id) on delete restrict,
        posted_at timestamptz,
        cancelled_by_user_id uuid references stockcontrol.users (id) on delete restrict,
        cancelled_at timestamptz,
        note text,
        updated_at timestamptz not null default now(),
        constraint stocktakes_note_length check (note is null or char_length(note) <= 500)
      )
    `,
    "create unique index stocktakes_one_open_per_location on stockcontrol.stocktakes (location_id) where status in ('Counting', 'InReview')",
    "create index stocktakes_location_id_idx on stockcontrol.stocktakes (location_id, started_at desc)",
    "create index stocktakes_started_by_idx on stockcontrol.stocktakes (started_by_user_id)",
    "create index stocktakes_finished_by_idx on stockcontrol.stocktakes (finished_by_user_id) where finished_by_user_id is not null",
    "create index stocktakes_posted_by_idx on stockcontrol.stocktakes (posted_by_user_id) where posted_by_user_id is not null",
    "create index stocktakes_cancelled_by_idx on stockcontrol.stocktakes (cancelled_by_user_id) where cancelled_by_user_id is not null",
    `
      create table stockcontrol.stocktake_lines (
        stocktake_id uuid not null references stockcontrol.stocktakes (id) on delete restrict,
        item_id uuid not null references stockcontrol.items (id) on delete restrict,
        counted_quantity numeric(18, 3) check (counted_quantity is null or counted_quantity >= 0),
        expected_quantity numeric(18, 3) check (expected_quantity is null or expected_quantity >= 0),
        counted_by_user_id uuid references stockcontrol.users (id) on delete restrict,
        counted_at timestamptz,
        first_counted_quantity numeric(18, 3) check (first_counted_quantity is null or first_counted_quantity >= 0),
        adjustment_transaction_id uuid references stockcontrol.transactions (id) on delete restrict,
        primary key (stocktake_id, item_id),
        constraint stocktake_lines_counted_together check (
          (counted_quantity is null) = (expected_quantity is null)
          and (counted_quantity is null) = (counted_by_user_id is null)
          and (counted_quantity is null) = (counted_at is null)
        )
      )
    `,
    "create index stocktake_lines_item_id_idx on stockcontrol.stocktake_lines (item_id)",
    "create index stocktake_lines_counted_by_idx on stockcontrol.stocktake_lines (counted_by_user_id) where counted_by_user_id is not null",
    "create index stocktake_lines_adjustment_idx on stockcontrol.stocktake_lines (adjustment_transaction_id) where adjustment_transaction_id is not null",
    "alter table stockcontrol.alerts drop constraint alerts_kind_check",
    `alter table stockcontrol.alerts add constraint alerts_kind_check check (kind in (${KINDS_AFTER}))`,
    "alter table stockcontrol.alert_preferences drop constraint alert_preferences_kind_check",
    `alter table stockcontrol.alert_preferences add constraint alert_preferences_kind_check check (kind in (${KINDS_AFTER}))`,
  ]),
  /*
   * Rolling back past real use is by hand: the narrower kind checks cannot hold
   * an alert of the new kind, and a count that has produced Adjust lines is
   * evidence that should not be dropped. Both fail loudly inside the
   * migration's transaction rather than lose a row.
   */
  downStatements: Object.freeze([
    "alter table stockcontrol.alert_preferences drop constraint alert_preferences_kind_check",
    `alter table stockcontrol.alert_preferences add constraint alert_preferences_kind_check check (kind in (${KINDS_BEFORE}))`,
    "alter table stockcontrol.alerts drop constraint alerts_kind_check",
    `alter table stockcontrol.alerts add constraint alerts_kind_check check (kind in (${KINDS_BEFORE}))`,
    "drop table stockcontrol.stocktake_lines",
    "drop table stockcontrol.stocktakes",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const { migration: stocktakeMigration, descriptor: stocktakeMigrationIntegrity } =
  createChecksummedMigration(stocktakeMigrationDefinition);
