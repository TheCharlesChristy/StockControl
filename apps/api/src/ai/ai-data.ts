import { sql, type Kysely } from "kysely";

import type { StockControlDatabase } from "@stockcontrol/platform-database";

const SCHEMA = "stockcontrol" as const;

export interface CatalogueEntry {
  readonly id: string;
  readonly reference: string;
  readonly name: string;
  readonly unit: string;
  readonly partNumber: string | null;
  readonly barcode: string | null;
  readonly lowStockThreshold: number | null;
  /** Everything held, in every location. */
  readonly onHand: number;
  /** Store stock not already promised to a job. Can be negative. */
  readonly available: number;
}

export interface CatalogueSnapshot {
  readonly entries: readonly CatalogueEntry[];
  /** How many active items exist, which can exceed `entries` when the list was capped. */
  readonly total: number;
}

const toNumber = (value: string | null | undefined): number =>
  value === null || value === undefined ? 0 : Number(value);

/**
 * Active items with their stock, most recently moved first. The cap exists
 * because the list is sent to the provider and billed by the token: a few
 * hundred items is a fraction of a cent, tens of thousands is not, and the
 * items nobody has touched lately are the ones least likely to be wanted.
 */
export const loadCatalogue = async (
  database: Kysely<StockControlDatabase>,
  limit: number,
): Promise<CatalogueSnapshot> => {
  const db = database.withSchema(SCHEMA);

  const items = await db
    .selectFrom("items")
    .select(["id", "reference", "name", "unit", "part_number", "barcode", "low_stock_threshold"])
    .where("is_active", "=", true)
    .execute();

  const onHand = await db
    .selectFrom("stock_levels")
    .select((eb) => ["item_id", eb.fn.sum<string>("quantity").as("total")])
    .groupBy("item_id")
    .execute();

  const inStores = await db
    .selectFrom("stock_levels")
    .innerJoin("locations", "locations.id", "stock_levels.location_id")
    .select((eb) => [
      "stock_levels.item_id as item_id",
      eb.fn.sum<string>("stock_levels.quantity").as("total"),
    ])
    .where("locations.kind", "=", "Store")
    .where("locations.is_active", "=", true)
    .groupBy("stock_levels.item_id")
    .execute();

  const reserved = await db
    .selectFrom("reservations")
    .select((eb) => [
      "item_id",
      sql<string>`sum(${eb.ref("quantity_reserved")} - ${eb.ref("quantity_collected")})`.as(
        "total",
      ),
    ])
    .where("status", "=", "Open")
    .groupBy("item_id")
    .execute();

  const lastMoved = await db
    .selectFrom("transactions")
    .select((eb) => ["item_id", eb.fn.max("occurred_at").as("moved")])
    .groupBy("item_id")
    .execute();

  const byItem = <T extends { readonly item_id: string }>(rows: readonly T[]): Map<string, T> =>
    new Map(rows.map((row) => [row.item_id, row]));
  const onHandBy = byItem(onHand);
  const storesBy = byItem(inStores);
  const reservedBy = byItem(reserved);
  const movedBy = byItem(lastMoved);

  const entries = items
    .map((item) => ({
      id: item.id,
      reference: item.reference,
      name: item.name,
      unit: item.unit,
      partNumber: item.part_number,
      barcode: item.barcode,
      lowStockThreshold:
        item.low_stock_threshold === null ? null : Number(item.low_stock_threshold),
      onHand: toNumber(onHandBy.get(item.id)?.total),
      available: toNumber(storesBy.get(item.id)?.total) - toNumber(reservedBy.get(item.id)?.total),
      moved: movedBy.get(item.id)?.moved.getTime() ?? 0,
    }))
    .sort((a, b) => b.moved - a.moved || a.name.localeCompare(b.name))
    .map((row): CatalogueEntry => ({
      id: row.id,
      reference: row.reference,
      name: row.name,
      unit: row.unit,
      partNumber: row.partNumber,
      barcode: row.barcode,
      lowStockThreshold: row.lowStockThreshold,
      onHand: row.onHand,
      available: row.available,
    }));

  return { entries: entries.slice(0, limit), total: entries.length };
};

/** How much of each item left the stores in the last `days` days, by issue or collection. */
export const loadUsage = async (
  database: Kysely<StockControlDatabase>,
  days: number,
  now: Date,
): Promise<ReadonlyMap<string, number>> => {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1_000);
  const rows = await database
    .withSchema(SCHEMA)
    .selectFrom("transactions")
    .select((eb) => ["item_id", eb.fn.sum<string>("quantity").as("total")])
    .where("kind", "in", ["Issue", "Collect"])
    .where("occurred_at", ">=", since)
    .groupBy("item_id")
    .execute();
  return new Map(rows.map((row) => [row.item_id, Number(row.total)]));
};
