import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * Materials cost, in pounds, to four decimal places (a washer can cost 0.0312).
 *
 * `items.unit_cost` is what the office says a part usually costs; `last_paid_*`
 * is what the last order actually cost, written when an order is received. The
 * cost used for anything is the usual cost, else the last paid.
 *
 * `transactions.unit_cost` is the cost at the moment of the movement, so a job
 * costed last month does not change when a price does. It is null for lines
 * written before this migration and for parts that had no cost at the time, and
 * a null is shown as "no cost yet", never as free. Costs are business data, not
 * personal data, so nothing here touches the subject access export.
 */
export const costsMigrationDefinition = Object.freeze({
  name: "0021_costs",
  version: 21,
  upStatements: Object.freeze([
    "alter table stockcontrol.items add column unit_cost numeric(12, 4) check (unit_cost is null or unit_cost >= 0)",
    "alter table stockcontrol.items add column last_paid_cost numeric(12, 4) check (last_paid_cost is null or last_paid_cost >= 0)",
    "alter table stockcontrol.items add column last_paid_reference text",
    "alter table stockcontrol.items add column last_paid_at timestamptz",
    "alter table stockcontrol.transactions add column unit_cost numeric(12, 4)",
  ]),
  downStatements: Object.freeze([
    "alter table stockcontrol.transactions drop column unit_cost",
    "alter table stockcontrol.items drop column last_paid_at",
    "alter table stockcontrol.items drop column last_paid_reference",
    "alter table stockcontrol.items drop column last_paid_cost",
    "alter table stockcontrol.items drop column unit_cost",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const { migration: costsMigration, descriptor: costsMigrationIntegrity } =
  createChecksummedMigration(costsMigrationDefinition);
