import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * A basket of parts asked for together is several requests that share a batch
 * id, rather than a new header table. Every request still has its own status,
 * quantity and decision, so approving, amending and rejecting work exactly as
 * they did for a single part; the id only lets the review queue show the lines
 * as one ask. Nullable because every request that exists today stands alone.
 */
export const stockRequestBatchesMigrationDefinition = Object.freeze({
  name: "0017_stock_request_batches",
  version: 17,
  upStatements: Object.freeze([
    "alter table stockcontrol.stock_requests add column batch_id uuid",
    "create index stock_requests_batch_id_idx on stockcontrol.stock_requests (batch_id) where batch_id is not null",
  ]),
  downStatements: Object.freeze([
    "drop index stockcontrol.stock_requests_batch_id_idx",
    "alter table stockcontrol.stock_requests drop column batch_id",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: stockRequestBatchesMigration,
  descriptor: stockRequestBatchesMigrationIntegrity,
} = createChecksummedMigration(stockRequestBatchesMigrationDefinition);
