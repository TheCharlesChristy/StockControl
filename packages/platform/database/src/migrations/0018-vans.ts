import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * A van is a place stock sits that belongs to a person rather than a shelf, so
 * it is a third kind of location with no map shape. Which engineers drive it,
 * and how much of each part it should usually hold, are their own tables
 * rather than columns on the location: a van can have two drivers, and the
 * usual levels are many rows per van.
 *
 * `van_levels` is configuration, not a record of anything anyone did, so it has
 * no actor column and no retention rule. `van_assignments` names people, which
 * is why it is in the subject access export.
 *
 * A restock request names the van it is for. It stays a normal stock request
 * (demand, never stock) so the office decides it in the same queue; approving
 * one moves the stock with an ordinary transfer rather than a reservation.
 */
export const vansMigrationDefinition = Object.freeze({
  name: "0018_vans",
  version: 18,
  upStatements: Object.freeze([
    "alter table stockcontrol.locations drop constraint locations_kind_check",
    "alter table stockcontrol.locations add constraint locations_kind_check check (kind in ('Store', 'JobSite', 'Van'))",
    `
      create table stockcontrol.van_assignments (
        van_location_id uuid not null references stockcontrol.locations (id) on delete restrict,
        user_id uuid not null references stockcontrol.users (id) on delete restrict,
        assigned_by_user_id uuid not null references stockcontrol.users (id) on delete restrict,
        assigned_at timestamptz not null default now(),
        primary key (van_location_id, user_id)
      )
    `,
    "create index van_assignments_user_id_idx on stockcontrol.van_assignments (user_id)",
    `
      create table stockcontrol.van_levels (
        van_location_id uuid not null references stockcontrol.locations (id) on delete restrict,
        item_id uuid not null references stockcontrol.items (id) on delete restrict,
        level numeric(18, 3) not null check (level > 0),
        updated_at timestamptz not null default now(),
        primary key (van_location_id, item_id)
      )
    `,
    "alter table stockcontrol.stock_requests add column van_id uuid references stockcontrol.locations (id) on delete restrict",
    "alter table stockcontrol.stock_requests add constraint stock_requests_van_or_job check (van_id is null or job_id is null)",
  ]),
  /*
   * The kind check is only restored when no van exists. Once a van holds stock
   * or history the rows cannot be deleted (every reference to them is on
   * delete restrict), so a rollback past this point has to be done by hand.
   */
  downStatements: Object.freeze([
    "alter table stockcontrol.stock_requests drop constraint stock_requests_van_or_job",
    "alter table stockcontrol.stock_requests drop column van_id",
    "drop table stockcontrol.van_levels",
    "drop table stockcontrol.van_assignments",
    "alter table stockcontrol.locations drop constraint locations_kind_check",
    "alter table stockcontrol.locations add constraint locations_kind_check check (kind in ('Store', 'JobSite'))",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const { migration: vansMigration, descriptor: vansMigrationIntegrity } =
  createChecksummedMigration(vansMigrationDefinition);
