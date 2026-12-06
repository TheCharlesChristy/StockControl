import { sql, type Kysely } from "kysely";

import type { StockControlDatabase } from "@stockcontrol/platform-database";

import { sanitise } from "../ai/ai-support";
import { loadCatalogue, loadUsage, type CatalogueEntry } from "./stock-queries";

/*
 * Read tools that exist for the assistant rather than for an API client: a
 * person asking "what is in the inventory?" is not asking for page 1 of a
 * paginated list, and answering from a search that matched the word
 * "inventory" literally is exactly how the first version failed. These return
 * a summary a model can reason about, each bounded so a large catalogue costs
 * a few hundred tokens, not thousands.
 */

const SCHEMA = "stockcontrol" as const;
const OVERVIEW_ITEMS = 15;
const OVERVIEW_LOCATIONS = 30;
const MAX_CATALOGUE = 5_000;
const MAX_ROWS = 25;

const toNumber = (value: string | number | null | undefined): number =>
  value === null || value === undefined ? 0 : Number(value);

const describeItem = (entry: CatalogueEntry): Record<string, unknown> => ({
  itemId: entry.id,
  reference: entry.reference,
  name: sanitise(entry.name, 120),
  unit: sanitise(entry.unit, 20),
  onHand: entry.onHand,
  availableInStores: entry.available,
  lowStockThreshold: entry.lowStockThreshold,
});

export const stockOverview = async (
  database: Kysely<StockControlDatabase>,
): Promise<Record<string, unknown>> => {
  const db = database.withSchema(SCHEMA);
  const catalogue = await loadCatalogue(database, MAX_CATALOGUE);

  const inStock = catalogue.entries.filter((entry) => entry.onHand > 0);
  const low = catalogue.entries.filter(
    (entry) => entry.lowStockThreshold !== null && entry.available <= entry.lowStockThreshold,
  );

  const locations = await db
    .selectFrom("locations")
    .leftJoin("stock_levels", "stock_levels.location_id", "locations.id")
    .select((eb) => [
      "locations.name as name",
      "locations.kind as kind",
      eb.fn
        .count<string>("stock_levels.item_id")
        .filterWhere("stock_levels.quantity", ">", "0")
        .as("items"),
      eb.fn.coalesce(eb.fn.sum<string>("stock_levels.quantity"), sql<string>`0`).as("units"),
    ])
    .where("locations.is_active", "=", true)
    .groupBy(["locations.id", "locations.name", "locations.kind"])
    .orderBy("items", "desc")
    .limit(OVERVIEW_LOCATIONS + 1)
    .execute();

  const [reservations, requests] = await Promise.all([
    db
      .selectFrom("reservations")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .where("status", "=", "Open")
      .executeTakeFirst(),
    db
      .selectFrom("stock_requests")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .where("status", "=", "Pending")
      .executeTakeFirst(),
  ]);

  const biggest = [...inStock].sort((a, b) => b.onHand - a.onHand).slice(0, OVERVIEW_ITEMS);

  return {
    activeItems: catalogue.total,
    itemsWithStock: inStock.length,
    itemsAtOrBelowLowStockThreshold: low.length,
    openReservations: toNumber(reservations?.total),
    pendingStockRequests: toNumber(requests?.total),
    locations: locations.slice(0, OVERVIEW_LOCATIONS).map((row) => ({
      name: sanitise(row.name, 80),
      kind: row.kind,
      distinctItemsHeld: toNumber(row.items),
      totalUnitsHeld: toNumber(row.units),
    })),
    locationsListTruncated: locations.length > OVERVIEW_LOCATIONS,
    largestStockHoldings: biggest.map(describeItem),
    note: `Showing the ${String(biggest.length)} items with the most stock out of ${String(inStock.length)} in stock. Use search_items to find specific items.`,
  };
};

const clampDays = (value: unknown, fallback: number, max: number): number =>
  typeof value === "number" && Number.isInteger(value)
    ? Math.min(max, Math.max(1, value))
    : fallback;

export const recentUsage = async (
  database: Kysely<StockControlDatabase>,
  input: Readonly<Record<string, unknown>>,
  now: Date,
): Promise<Record<string, unknown>> => {
  const days = clampDays(input["days"], 30, 365);
  const itemId = input["itemId"] as string;
  const db = database.withSchema(SCHEMA);
  const item = await db
    .selectFrom("items")
    .select(["reference", "name", "unit"])
    .where("id", "=", itemId)
    .executeTakeFirst();
  if (item === undefined) return { error: "No item has that id." };
  const usage = await loadUsage(database, days, now);
  const used = usage.get(itemId) ?? 0;
  return {
    reference: item.reference,
    name: sanitise(item.name, 120),
    unit: item.unit,
    days,
    usedByIssueOrCollection: used,
    averagePerDay: Math.round((used / days) * 100) / 100,
  };
};

export const recentDeliveries = async (
  database: Kysely<StockControlDatabase>,
  input: Readonly<Record<string, unknown>>,
  now: Date,
): Promise<Record<string, unknown>> => {
  const days = clampDays(input["days"], 30, 90);
  const since = new Date(now.getTime() - days * 86_400_000);
  const rows = await database
    .withSchema(SCHEMA)
    .selectFrom("transactions")
    .innerJoin("items", "items.id", "transactions.item_id")
    .leftJoin("locations", "locations.id", "transactions.to_location_id")
    .select([
      "transactions.occurred_at as at",
      "transactions.quantity as quantity",
      "items.id as itemId",
      "items.reference as reference",
      "items.name as name",
      "items.unit as unit",
      "locations.name as location",
    ])
    .where("transactions.kind", "=", "Receive")
    .where("transactions.occurred_at", ">=", since)
    .orderBy("transactions.occurred_at", "desc")
    .limit(MAX_ROWS + 1)
    .execute();
  return {
    days,
    deliveries: rows.slice(0, MAX_ROWS).map((row) => ({
      receivedAt: row.at.toISOString(),
      itemId: row.itemId,
      reference: row.reference,
      name: sanitise(row.name, 120),
      quantity: Number(row.quantity),
      unit: row.unit,
      into: row.location === null ? null : sanitise(row.location, 80),
    })),
    moreNotShown: rows.length > MAX_ROWS,
  };
};

/**
 * A rule of thumb, stated as one so the answer can say what it rests on:
 * enough for thirty days at the recent rate, or twice the low-stock level,
 * whichever is more. It is a prompt to look, not a purchasing decision.
 */
export const reorderSuggestions = async (
  database: Kysely<StockControlDatabase>,
  input: Readonly<Record<string, unknown>>,
  now: Date,
): Promise<Record<string, unknown>> => {
  const days = clampDays(input["days"], 30, 365);
  const catalogue = await loadCatalogue(database, MAX_CATALOGUE);
  const usage = await loadUsage(database, days, now);

  const candidates = catalogue.entries
    .map((entry) => {
      const used = usage.get(entry.id) ?? 0;
      const perDay = used / days;
      const threshold = entry.lowStockThreshold ?? 0;
      const target = Math.max(perDay * 30, threshold * 2);
      return {
        entry,
        used,
        perDay,
        cover: perDay > 0 ? entry.available / perDay : null,
        shortfall: Math.max(0, Math.ceil(target - entry.available)),
        belowThreshold:
          entry.lowStockThreshold !== null && entry.available <= entry.lowStockThreshold,
      };
    })
    .filter(
      (row) => row.shortfall > 0 && (row.belowThreshold || (row.cover !== null && row.cover < 14)),
    )
    .sort((a, b) => (a.cover ?? Infinity) - (b.cover ?? Infinity) || b.shortfall - a.shortfall);

  return {
    basedOnDays: days,
    rule: "Order enough to reach thirty days of recent use, or twice the low-stock level if that is more. Listed when stock is at or below the low-stock level, or would last under 14 days at the recent rate.",
    suggestions: candidates.slice(0, MAX_ROWS).map((row) => ({
      ...describeItem(row.entry),
      usedInPeriod: row.used,
      daysOfCoverAtRecentRate: row.cover === null ? null : Math.round(row.cover * 10) / 10,
      suggestedOrderQuantity: row.shortfall,
    })),
    totalNeedingAttention: candidates.length,
  };
};
