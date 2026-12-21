import { randomUUID } from "node:crypto";

import type { AlertKind } from "@stockcontrol/contracts";
import type { STOCKCONTROL_SCHEMA, StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely, type Transaction } from "kysely";

import { calculateAvailability } from "../stock/availability";
import type { StockEffect } from "../stock/operations";
import { formatQuantityCompact, quantityFromDatabase } from "../stock/quantity";

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";
const ONE_DAY_MS = 24 * 60 * 60 * 1_000;

type Executor = Kysely<StockControlDatabase> | Transaction<StockControlDatabase>;

export interface NewAlert {
  readonly kind: AlertKind;
  readonly title: string;
  readonly body: string;
  /** An in-app path. */
  readonly link: string;
  /**
   * Alerts about a condition that can persist (a part that stays low) carry a
   * key, and a person who already has one with that key from the last day is
   * not told again. The same condition tomorrow is a fresh alert.
   */
  readonly dedupeKey?: string;
}

/**
 * Writes one alert for each of these people who has not switched that kind off
 * and has not just been told the same thing. It runs in the caller's
 * transaction, so an alert exists exactly when the change it describes does.
 */
export async function raiseAlert(
  database: Executor,
  userIds: readonly string[],
  alert: NewAlert,
  now: Date,
): Promise<void> {
  if (userIds.length === 0) return;

  const switchedOff = await database
    .withSchema(SCHEMA)
    .selectFrom("alert_preferences")
    .select("user_id")
    .where("user_id", "in", userIds)
    .where("kind", "=", alert.kind)
    .where("enabled", "=", false)
    .execute();
  const off = new Set(switchedOff.map((row) => row.user_id));
  let recipients = userIds.filter((id) => !off.has(id));

  if (alert.dedupeKey !== undefined && recipients.length > 0) {
    const told = await database
      .withSchema(SCHEMA)
      .selectFrom("alerts")
      .select("user_id")
      .where("user_id", "in", recipients)
      .where("dedupe_key", "=", alert.dedupeKey)
      .where("created_at", ">", new Date(now.getTime() - ONE_DAY_MS))
      .execute();
    const alreadyTold = new Set(told.map((row) => row.user_id));
    recipients = recipients.filter((id) => !alreadyTold.has(id));
  }

  if (recipients.length === 0) return;

  await database
    .withSchema(SCHEMA)
    .insertInto("alerts")
    .values(
      recipients.map((userId) => ({
        id: randomUUID(),
        user_id: userId,
        kind: alert.kind,
        title: alert.title,
        body: alert.body,
        link: alert.link,
        dedupe_key: alert.dedupeKey ?? null,
        created_at: now,
      })),
    )
    .execute();
}

/** The people who run the stockroom: Office and Admin accounts that can still sign in. */
export async function officeUserIds(database: Executor): Promise<readonly string[]> {
  const rows = await database
    .withSchema(SCHEMA)
    .selectFrom("users")
    .select("id")
    .where("role", "in", ["Office", "Admin", "Maintainer"])
    .where("is_active", "=", true)
    .execute();

  return rows.map((row) => row.id);
}

/**
 * After a stock effect: has a part dropped below the level somebody asked to be
 * told about, in the stores or in a van? Checked here, once, rather than in
 * every operation, because every operation ends in `applyEffect`.
 */
export async function raiseStockAlerts(
  tx: Transaction<StockControlDatabase>,
  effect: StockEffect,
  now: Date,
): Promise<void> {
  const itemId = effect.transaction.itemId;
  const lowersStores =
    effect.transaction.kind === "Reserve" || effect.levelChanges.some((change) => change.delta < 0);

  if (!lowersStores) return;

  const item = await tx
    .withSchema(SCHEMA)
    .selectFrom("items")
    .select(["id", "name", "reference", "unit", "low_stock_threshold"])
    .where("id", "=", itemId)
    .executeTakeFirst();

  if (item === undefined) return;

  const office = await officeUserIds(tx);

  if (item.low_stock_threshold !== null) {
    const levels = await tx
      .withSchema(SCHEMA)
      .selectFrom("stock_levels")
      .innerJoin("locations", "locations.id", "stock_levels.location_id")
      .select([
        "stock_levels.location_id as location_id",
        "locations.code as code",
        "locations.kind as kind",
        "stock_levels.quantity as quantity",
      ])
      .where("stock_levels.item_id", "=", itemId)
      .execute();
    const reserved = await tx
      .withSchema(SCHEMA)
      .selectFrom("reservations")
      .select(sql<string | null>`sum(quantity_reserved - quantity_collected)`.as("outstanding"))
      .where("item_id", "=", itemId)
      .where("status", "=", "Open")
      .executeTakeFirst();
    const { available } = calculateAvailability({
      itemId,
      balances: levels.map((row) => ({
        locationId: row.location_id,
        locationCode: row.code,
        kind: row.kind,
        quantity: quantityFromDatabase(row.quantity),
      })),
      openReservedQuantity: quantityFromDatabase(reserved?.outstanding ?? "0"),
    });

    if (available < quantityFromDatabase(item.low_stock_threshold)) {
      await raiseAlert(
        tx,
        office,
        {
          kind: "LowStock",
          title: `Low stock: ${item.name}`,
          body: `${formatQuantityCompact(available)} ${item.unit} available, below the ${formatQuantityCompact(quantityFromDatabase(item.low_stock_threshold))} you want to keep.`,
          link: `/inventory/${itemId}`,
          dedupeKey: `low:${itemId}`,
        },
        now,
      );
    }
  }

  for (const change of effect.levelChanges) {
    if (change.delta >= 0) continue;

    const van = await tx
      .withSchema(SCHEMA)
      .selectFrom("locations")
      .innerJoin("van_levels", (join) =>
        join
          .onRef("van_levels.van_location_id", "=", "locations.id")
          .on("van_levels.item_id", "=", itemId),
      )
      .leftJoin("stock_levels", (join) =>
        join
          .onRef("stock_levels.location_id", "=", "locations.id")
          .on("stock_levels.item_id", "=", itemId),
      )
      .select([
        "locations.id as id",
        "locations.name as name",
        "van_levels.level as level",
        sql<string>`coalesce(stock_levels.quantity, 0)`.as("quantity"),
      ])
      .where("locations.id", "=", change.locationId)
      .where("locations.kind", "=", "Van")
      .executeTakeFirst();

    if (
      van === undefined ||
      quantityFromDatabase(van.quantity) >= quantityFromDatabase(van.level)
    ) {
      continue;
    }

    await raiseAlert(
      tx,
      office,
      {
        kind: "VanBelowLevel",
        title: `${van.name} is low on ${item.name}`,
        body: `${formatQuantityCompact(quantityFromDatabase(van.quantity))} on the van, and it should usually hold ${formatQuantityCompact(quantityFromDatabase(van.level))}.`,
        link: `/vans/${van.id}`,
        dedupeKey: `van:${van.id}:${itemId}`,
      },
      now,
    );
  }
}
