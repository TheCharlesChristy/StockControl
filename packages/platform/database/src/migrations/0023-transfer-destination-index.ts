import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * "When was this van last topped up" asks the ledger for the newest transfer
 * into each van, and the scan sheet asks it every time an item is found. The
 * ledger only ever grows and had no index on where a movement went, so that
 * question read the whole table. Only transfers are indexed because that is the
 * only kind the question asks about, which keeps the index a fraction of the
 * table's size.
 */
export const transferDestinationIndexMigrationDefinition = Object.freeze({
  name: "0023_transfer_destination_index",
  version: 23,
  upStatements: Object.freeze([
    "create index transactions_transfer_destination_idx on stockcontrol.transactions (to_location_id, occurred_at desc) where kind = 'Transfer'",
  ]),
  downStatements: Object.freeze(["drop index stockcontrol.transactions_transfer_destination_idx"]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: transferDestinationIndexMigration,
  descriptor: transferDestinationIndexMigrationIntegrity,
} = createChecksummedMigration(transferDestinationIndexMigrationDefinition);
