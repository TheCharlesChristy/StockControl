import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * An intake is a capture batch with a name a person gave it ("Wolseley
 * delivery"). Nullable because every batch that exists today has none, and an
 * unnamed intake is shown by its store and time instead.
 */
export const captureBatchLabelsMigrationDefinition = Object.freeze({
  name: "0016_capture_batch_labels",
  version: 16,
  upStatements: Object.freeze([
    "alter table stockcontrol.stock_capture_batches add column label varchar(80)",
  ]),
  downStatements: Object.freeze([
    "alter table stockcontrol.stock_capture_batches drop column label",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: captureBatchLabelsMigration,
  descriptor: captureBatchLabelsMigrationIntegrity,
} = createChecksummedMigration(captureBatchLabelsMigrationDefinition);
