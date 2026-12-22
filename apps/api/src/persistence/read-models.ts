import type {
  DashboardReservationView,
  ItemCostView,
  ItemDetailView,
  ItemPhotoView,
  ItemSummaryView,
  JobAssigneeView,
  LocationBalanceView,
  LocationView,
  ReservationView,
  StockRequestStatus,
  StockRequestView,
  StoreHoldingView,
  TransactionView,
} from "@stockcontrol/contracts";
import type { STOCKCONTROL_SCHEMA, StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely, type Transaction } from "kysely";

import { locationPaths, type PathRow } from "../locations/location-paths";
import { calculateAvailability, type LocationBalance } from "../stock/availability";
import { costOf, formatMoney } from "../stock/money";
import {
  formatQuantity,
  quantityFromDatabase,
  subtract,
  ZERO,
  type Quantity,
} from "../stock/quantity";

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Database = Kysely<StockControlDatabase> | Transaction<StockControlDatabase>;

export interface ItemQuery {
  readonly search?: string | undefined;
  readonly limit: number;
  readonly offset: number;
  readonly belowThresholdOnly?: boolean | undefined;
  readonly activeOnly?: boolean | undefined;
  /** Whose commitments `reservedForYou` reports. */
  readonly viewerUserId: string;
}

export interface TransactionQuery {
  readonly itemId?: string | undefined;
  readonly jobId?: string | undefined;
  readonly actorUserId?: string | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly limit: number;
  readonly offset: number;
}

interface ItemRow {
  readonly id: string;
  readonly reference: string;
  readonly name: string;
  readonly unit: string;
  readonly barcode: string | null;
  readonly part_number: string | null;
  readonly low_stock_threshold: string | null;
  readonly is_active: boolean;
}

interface ItemCostRow {
  readonly unit_cost: string | null;
  readonly last_paid_cost: string | null;
  readonly last_paid_reference: string | null;
  readonly last_paid_at: Date | null;
}

/** Only for those who may see what parts cost: Office and Admin, not an engineer. */
function costOfItem(row: ItemCostRow, onHand: string): ItemCostView {
  const effective = row.unit_cost ?? row.last_paid_cost;

  return {
    unitCost: row.unit_cost,
    lastPaidCost: row.last_paid_cost,
    lastPaidReference: row.last_paid_reference,
    lastPaidAt: row.last_paid_at?.toISOString() ?? null,
    effectiveCost: effective,
    stockWorth:
      effective === null ? null : formatMoney(costOf(quantityFromDatabase(onHand), effective)),
  };
}

interface BalanceRow {
  readonly item_id: string;
  readonly location_id: string;
  readonly code: string;
  readonly name: string;
  readonly kind: "Store" | "JobSite" | "Van";
  readonly quantity: string;
  readonly is_active: boolean;
}

interface ItemPhotoRow {
  readonly item_id: string;
  readonly id: string;
  readonly original_file_name: string;
  readonly display_order: number;
}

function primaryPhotoUrl(itemId: string, photoId: string | null): string | null {
  return photoId === null ? null : `/api/v1/items/${itemId}/photos/${photoId}`;
}

async function balancesFor(
  database: Database,
  itemIds: readonly string[],
): Promise<Map<string, BalanceRow[]>> {
  const grouped = new Map<string, BalanceRow[]>();

  if (itemIds.length === 0) {
    return grouped;
  }

  const rows = await database
    .withSchema(SCHEMA)
    .selectFrom("stock_levels")
    .innerJoin("locations", "locations.id", "stock_levels.location_id")
    .select([
      "stock_levels.item_id as item_id",
      "stock_levels.location_id as location_id",
      "stock_levels.quantity as quantity",
      "locations.code as code",
      "locations.name as name",
      "locations.kind as kind",
      "locations.is_active as is_active",
    ])
    .where("stock_levels.item_id", "in", itemIds)
    .orderBy("locations.code")
    .execute();

  for (const row of rows) {
    grouped.set(row.item_id, [...(grouped.get(row.item_id) ?? []), row]);
  }

  return grouped;
}

/** Where a part can be fetched from: stores in use with some left, fullest first. */
function storesHolding(rows: readonly BalanceRow[]): readonly StoreHoldingView[] {
  return rows
    .filter((row) => row.kind === "Store" && row.is_active)
    .map((row) => ({ row, quantity: quantityFromDatabase(row.quantity) }))
    .filter(({ quantity }) => quantity > ZERO)
    .sort((a, b) => (a.quantity === b.quantity ? 0 : a.quantity > b.quantity ? -1 : 1))
    .map(({ row }) => ({
      locationId: row.location_id,
      code: row.code,
      name: row.name,
      quantity: row.quantity,
    }));
}

async function photosFor(
  database: Database,
  itemIds: readonly string[],
): Promise<Map<string, ItemPhotoView[]>> {
  const grouped = new Map<string, ItemPhotoView[]>();
  if (itemIds.length === 0) return grouped;
  const rows = await database
    .withSchema(SCHEMA)
    .selectFrom("item_photos")
    .select(["item_id", "id", "original_file_name", "display_order"])
    .where("item_id", "in", itemIds)
    .orderBy("display_order")
    .orderBy("created_at")
    .execute();
  for (const row of rows as readonly ItemPhotoRow[]) {
    grouped.set(row.item_id, [
      ...(grouped.get(row.item_id) ?? []),
      {
        id: row.id,
        url: `/api/v1/items/${row.item_id}/photos/${row.id}`,
        originalFileName: row.original_file_name,
        isCover: row.display_order === 0,
      },
    ]);
  }
  return grouped;
}

async function openReservedFor(
  database: Database,
  itemIds: readonly string[],
  createdByUserId?: string,
): Promise<Map<string, Quantity>> {
  const reserved = new Map<string, Quantity>();

  if (itemIds.length === 0) {
    return reserved;
  }

  let selection = database
    .withSchema(SCHEMA)
    .selectFrom("reservations")
    .select((builder) => [
      "item_id",
      builder.fn.sum<string>(sql<string>`quantity_reserved - quantity_collected`).as("outstanding"),
    ])
    .where("item_id", "in", itemIds)
    .where("status", "=", "Open");

  if (createdByUserId !== undefined) {
    selection = selection.where("created_by_user_id", "=", createdByUserId);
  }

  const rows = await selection.groupBy("item_id").execute();

  for (const row of rows) {
    reserved.set(row.item_id, quantityFromDatabase(row.outstanding));
  }

  return reserved;
}

async function withoutOthersVans(
  database: Database,
  rows: readonly BalanceRow[],
  userId: string,
): Promise<readonly BalanceRow[]> {
  const vans = rows.filter((row) => row.kind === "Van");

  if (vans.length === 0) return rows;

  const driven = await database
    .withSchema(SCHEMA)
    .selectFrom("van_assignments")
    .select("van_location_id")
    .where("user_id", "=", userId)
    .where(
      "van_location_id",
      "in",
      vans.map((row) => row.location_id),
    )
    .execute();
  const mine = new Set(driven.map((row) => row.van_location_id));

  return rows.filter((row) => row.kind !== "Van" || mine.has(row.location_id));
}

function toBalanceView(row: BalanceRow): LocationBalanceView {
  return {
    locationId: row.location_id,
    locationCode: row.code,
    locationName: row.name,
    kind: row.kind,
    quantity: row.quantity,
  };
}

function summarise(
  item: ItemRow,
  balanceRows: readonly BalanceRow[],
  openReserved: Quantity,
  reservedForViewer: Quantity,
  photos: readonly ItemPhotoView[],
): ItemSummaryView {
  const balances: LocationBalance[] = balanceRows.map((row) => ({
    locationId: row.location_id,
    locationCode: row.code,
    kind: row.kind,
    quantity: quantityFromDatabase(row.quantity),
    isActive: row.is_active,
  }));
  const availability = calculateAvailability({
    itemId: item.id,
    balances,
    openReservedQuantity: openReserved,
  });
  const threshold =
    item.low_stock_threshold === null ? null : quantityFromDatabase(item.low_stock_threshold);

  return {
    id: item.id,
    reference: item.reference,
    name: item.name,
    unit: item.unit,
    barcode: item.barcode,
    partNumber: item.part_number,
    lowStockThreshold: item.low_stock_threshold,
    isActive: item.is_active,
    onHand: formatQuantity(availability.onHand),
    inStores: formatQuantity(availability.inStores),
    atJobSites: formatQuantity(availability.atJobSites),
    inVans: formatQuantity(availability.inVans),
    reserved: formatQuantity(availability.reserved),
    reservedForYou: formatQuantity(reservedForViewer),
    available: formatQuantity(availability.available),
    belowThreshold: threshold !== null && availability.available < threshold,
    coverPhotoUrl: photos.find((photo) => photo.isCover)?.url ?? null,
    stores: storesHolding(balanceRows),
  };
}

export async function listItems(
  database: Database,
  query: ItemQuery,
): Promise<{ readonly rows: readonly ItemSummaryView[]; readonly total: number }> {
  let selection = database.withSchema(SCHEMA).selectFrom("items");

  const search = query.search?.trim();

  if (query.activeOnly === true) {
    selection = selection.where("is_active", "=", true);
  }

  /*
   * Paging happens in SQL but "below its minimum" is worked out afterwards, from
   * balances. Without this, a caller asking for as many rows as there are parts
   * with a minimum got the first that many parts by reference, which could be
   * parts with no minimum at all, and the low ones were never looked at.
   */
  if (query.belowThresholdOnly === true) {
    selection = selection.where("low_stock_threshold", "is not", null);
  }

  /*
   * Every word must match somewhere, not the whole phrase in one field. "22mm
   * elbow" has to find an item called "Elbow 22mm", and a stockroom types
   * words in whatever order they come to mind. `%` and `_` are escaped so a
   * typed underscore in a part number is a character, not a wildcard.
   */
  const words = (search ?? "")
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => word.length > 0)
    .slice(0, 8);
  for (const word of words) {
    const pattern = `%${word.replace(/[\\%_]/gu, (character) => `\\${character}`)}%`;
    selection = selection.where((builder) =>
      builder.or([
        builder(sql<string>`lower(reference)`, "like", pattern),
        builder(sql<string>`lower(name)`, "like", pattern),
        builder(sql<string>`lower(coalesce(barcode, ''))`, "like", pattern),
        builder(sql<string>`lower(coalesce(part_number, ''))`, "like", pattern),
      ]),
    );
  }

  /*
   * Whether an item is below its threshold depends on stock, reservations and
   * which stores are in use, none of which the items query can see. Paging in
   * SQL and filtering afterwards (as this once did) returned short or empty
   * pages while `hasMore` was still true, and never reached low-stock items on
   * later pages. So for that filter the candidates are the items that have a
   * threshold at all, they are all summarised, and the page is cut from the
   * ones that are really below it.
   */
  const lowStockOnly = query.belowThresholdOnly === true;
  if (lowStockOnly) {
    selection = selection.where("low_stock_threshold", "is not", null);
  }

  const totalRow = lowStockOnly
    ? undefined
    : await selection
        .select((builder) => builder.fn.countAll<string>().as("total"))
        .executeTakeFirst();

  const pagedSelection = selection
    .select([
      "id",
      "reference",
      "name",
      "unit",
      "barcode",
      "part_number",
      "low_stock_threshold",
      "is_active",
    ])
    .orderBy("reference");

  const rows = (await (
    lowStockOnly ? pagedSelection : pagedSelection.limit(query.limit).offset(query.offset)
  ).execute()) as readonly ItemRow[];

  const itemIds = rows.map((row) => row.id);
  const [balances, reserved, reservedForViewer, photos] = await Promise.all([
    balancesFor(database, itemIds),
    openReservedFor(database, itemIds),
    openReservedFor(database, itemIds, query.viewerUserId),
    photosFor(database, itemIds),
  ]);

  const summaries = rows.map((row) =>
    summarise(
      row,
      balances.get(row.id) ?? [],
      reserved.get(row.id) ?? ZERO,
      reservedForViewer.get(row.id) ?? ZERO,
      photos.get(row.id) ?? [],
    ),
  );

  if (lowStockOnly) {
    const below = summaries.filter((row) => row.belowThreshold);
    return { rows: below.slice(query.offset, query.offset + query.limit), total: below.length };
  }

  return { rows: summaries, total: Number(totalRow?.total ?? 0) };
}

export interface ItemDetailOptions {
  readonly viewerUserId: string;
  /**
   * When the viewer may not see other people's activity, the item's history is
   * narrowed to their own. Requirements section 9.2 gives an Engineer their own
   * activity and nobody else's.
   */
  readonly scopeActivityToViewer: boolean;
}

export async function findItemDetail(
  database: Database,
  itemId: string,
  options: ItemDetailOptions,
): Promise<ItemDetailView | undefined> {
  const item = (await database
    .withSchema(SCHEMA)
    .selectFrom("items")
    .select([
      "id",
      "reference",
      "name",
      "unit",
      "barcode",
      "part_number",
      "low_stock_threshold",
      "is_active",
      "unit_cost",
      "last_paid_cost",
      "last_paid_reference",
      "last_paid_at",
    ])
    .where("id", "=", itemId)
    .executeTakeFirst()) as (ItemRow & ItemCostRow) | undefined;

  if (item === undefined) {
    return undefined;
  }

  const [balances, reserved, reservedForViewer, transactions, photos] = await Promise.all([
    balancesFor(database, [itemId]),
    openReservedFor(database, [itemId]),
    openReservedFor(database, [itemId], options.viewerUserId),
    listTransactions(database, {
      itemId,
      limit: 20,
      offset: 0,
      ...(options.scopeActivityToViewer ? { actorUserId: options.viewerUserId } : {}),
    }),
    photosFor(database, [itemId]),
  ]);
  const balanceRows = balances.get(itemId) ?? [];
  /*
   * An engineer is told how many are in vans but not which van holds them: what
   * is in a colleague's van is theirs to see only if they drive it, as on the
   * van pages. The totals above are still worked out from every balance.
   */
  const visibleBalances = options.scopeActivityToViewer
    ? await withoutOthersVans(database, balanceRows, options.viewerUserId)
    : balanceRows;
  const summary = summarise(
    item,
    balanceRows,
    reserved.get(itemId) ?? ZERO,
    reservedForViewer.get(itemId) ?? ZERO,
    photos.get(itemId) ?? [],
  );

  return {
    ...summary,
    cost: options.scopeActivityToViewer ? null : costOfItem(item, summary.onHand),
    balances: visibleBalances.map(toBalanceView),
    recentTransactions: transactions.rows,
    photos: photos.get(itemId) ?? [],
  };
}

/**
 * Resolves whatever is printed on a label or read by a scanner: the internal
 * reference, a supplier barcode, or a manufacturer part number.
 */
export async function findItemByCode(
  database: Database,
  code: string,
): Promise<{ readonly id: string } | undefined> {
  const trimmed = code.trim();

  if (trimmed.length === 0) {
    return undefined;
  }

  const upper = trimmed.toUpperCase();
  /*
   * A scanner reads an EAN-13 that starts with 0 as the 12-digit UPC-A it also
   * is, and a label can be stored either way. GS1 defines the two as the same
   * product, so digit-only codes are compared padded to 14 digits. Without it,
   * a barcode that is on the box and in the catalogue is "not recognised".
   */
  const gtin = /^\d{8,14}$/u.test(trimmed) ? trimmed.padStart(14, "0") : null;

  return database
    .withSchema(SCHEMA)
    .selectFrom("items")
    .select("id")
    .where((builder) =>
      builder.or([
        builder(sql<string>`upper(reference)`, "=", upper),
        builder(sql<string>`upper(coalesce(barcode, ''))`, "=", upper),
        builder(sql<string>`upper(coalesce(part_number, ''))`, "=", upper),
        ...(gtin === null
          ? []
          : [
              builder(
                sql<string>`case when barcode ~ '^[0-9]{8,14}$' then lpad(barcode, 14, '0') end`,
                "=",
                gtin,
              ),
            ]),
      ]),
    )
    .orderBy(sql`case when upper(reference) = ${upper} then 0 else 1 end`)
    .executeTakeFirst();
}

export async function listLocations(
  database: Database,
  query?: {
    readonly limit?: number;
    readonly offset?: number;
    readonly activeOnly?: boolean;
  },
): Promise<readonly LocationView[]> {
  let selection = database
    .withSchema(SCHEMA)
    .selectFrom("locations")
    .select(["id", "code", "name", "kind", "job_id", "is_active", "derived_parent_id"])
    .orderBy("kind")
    .orderBy("code");
  if (query?.activeOnly === true) selection = selection.where("is_active", "=", true);
  if (query?.limit !== undefined) selection = selection.limit(query.limit);
  if (query?.offset !== undefined) selection = selection.offset(query.offset);
  const rows = await selection.execute();

  /*
   * A paged child may have its parent on a different page. Load only the
   * ancestors needed for this page so the breadcrumb remains correct without
   * turning the location endpoint back into an unbounded read.
   */
  const pathRows: PathRow[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    derived_parent_id: row.derived_parent_id,
  }));
  const knownIds = new Set(pathRows.map((row) => row.id));
  let pendingIds = [
    ...new Set(
      pathRows
        .map((row) => row.derived_parent_id)
        .filter((parentId): parentId is string => parentId !== null),
    ),
  ];
  let depth = 0;
  while (pendingIds.length > 0 && depth < 100) {
    const parents = await database
      .withSchema(SCHEMA)
      .selectFrom("locations")
      .select(["id", "name", "derived_parent_id"])
      .where("id", "in", pendingIds)
      .execute();
    const nextPending: string[] = [];
    for (const parent of parents) {
      if (knownIds.has(parent.id)) continue;
      knownIds.add(parent.id);
      pathRows.push(parent);
      if (parent.derived_parent_id !== null && !knownIds.has(parent.derived_parent_id)) {
        nextPending.push(parent.derived_parent_id);
      }
    }
    pendingIds = [...new Set(nextPending)];
    depth += 1;
  }

  /*
   * The breadcrumb comes off the stored derived parent, so a picker reads as a
   * hierarchy — "Main Store › Aisle 3 › Shelf B" — without one being kept.
   */
  const paths = locationPaths(pathRows);

  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    kind: row.kind,
    jobId: row.job_id,
    isActive: row.is_active,
    path: paths.get(row.id)?.path ?? row.name,
  }));
}

export async function listTransactions(
  database: Database,
  query: TransactionQuery,
): Promise<{ readonly rows: readonly TransactionView[]; readonly total: number }> {
  let selection = database
    .withSchema(SCHEMA)
    .selectFrom("transactions")
    .innerJoin("items", "items.id", "transactions.item_id")
    .innerJoin("users", "users.id", "transactions.actor_user_id")
    .leftJoin("locations as from_location", "from_location.id", "transactions.from_location_id")
    .leftJoin("locations as to_location", "to_location.id", "transactions.to_location_id")
    .leftJoin("jobs", "jobs.id", "transactions.job_id")
    .leftJoin("item_photos", (join) =>
      join.onRef("item_photos.item_id", "=", "items.id").on("item_photos.display_order", "=", 0),
    );

  /*
   * The log is filtered by whichever identifier or search phrase the caller
   * has to hand. Screens link through with the reference people read off a
   * label, while staff can also search by part of a name, barcode, or part
   * number. UUIDs remain exact matches for internal links.
   */
  if (query.itemId !== undefined) {
    const filter = query.itemId.trim();

    selection = UUID_PATTERN.test(filter)
      ? selection.where("transactions.item_id", "=", filter)
      : selection.where((builder) => {
          const pattern = `%${filter.trim().toLowerCase()}%`;
          return builder.or([
            builder(sql<string>`lower(items.reference)`, "like", pattern),
            builder(sql<string>`lower(items.name)`, "like", pattern),
            builder(sql<string>`lower(coalesce(items.barcode, ''))`, "like", pattern),
            builder(sql<string>`lower(coalesce(items.part_number, ''))`, "like", pattern),
          ]);
        });
  }
  if (query.jobId !== undefined) {
    selection = selection.where("transactions.job_id", "=", query.jobId);
  }
  if (query.actorUserId !== undefined) {
    selection = selection.where("transactions.actor_user_id", "=", query.actorUserId);
  }
  if (query.from !== undefined) {
    selection = selection.where("transactions.occurred_at", ">=", query.from);
  }
  if (query.to !== undefined) {
    selection = selection.where("transactions.occurred_at", "<=", query.to);
  }

  const totalRow = await selection
    .select((builder) => builder.fn.countAll<string>().as("total"))
    .executeTakeFirst();

  const rows = await selection
    .select([
      "transactions.id as id",
      "transactions.kind as kind",
      "transactions.item_id as item_id",
      "transactions.quantity as quantity",
      "transactions.reason as reason",
      "transactions.occurred_at as occurred_at",
      "transactions.performed_offline_at as performed_offline_at",
      "items.reference as item_reference",
      "items.name as item_name",
      "item_photos.id as item_photo_id",
      "items.unit as unit",
      "from_location.code as from_code",
      "to_location.code as to_code",
      "jobs.number as job_number",
      "transactions.actor_user_id as actor_user_id",
      "users.display_name as actor_name",
    ])
    .orderBy("transactions.occurred_at", "desc")
    .orderBy("transactions.id", "desc")
    .limit(query.limit)
    .offset(query.offset)
    .execute();

  return {
    total: Number(totalRow?.total ?? 0),
    rows: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      itemId: row.item_id,
      itemReference: row.item_reference,
      itemName: row.item_name,
      itemPhotoUrl: primaryPhotoUrl(row.item_id, row.item_photo_id),
      unit: row.unit,
      quantity: row.quantity,
      fromLocationCode: row.from_code,
      toLocationCode: row.to_code,
      jobNumber: row.job_number,
      reason: row.reason,
      actorUserId: row.actor_user_id,
      actorName: row.actor_name,
      occurredAt: row.occurred_at.toISOString(),
      performedOfflineAt: row.performed_offline_at?.toISOString() ?? null,
    })),
  };
}

export async function listReservationsForJob(
  database: Database,
  jobId: string,
): Promise<readonly ReservationView[]> {
  const rows = await database
    .withSchema(SCHEMA)
    .selectFrom("reservations")
    .innerJoin("items", "items.id", "reservations.item_id")
    .innerJoin("users", "users.id", "reservations.created_by_user_id")
    .leftJoin("item_photos", (join) =>
      join.onRef("item_photos.item_id", "=", "items.id").on("item_photos.display_order", "=", 0),
    )
    .select([
      "reservations.id as id",
      "reservations.item_id as item_id",
      "reservations.quantity_reserved as quantity_reserved",
      "reservations.quantity_collected as quantity_collected",
      "reservations.status as status",
      "reservations.created_at as created_at",
      "items.reference as item_reference",
      "items.name as item_name",
      "item_photos.id as item_photo_id",
      "items.unit as unit",
      "reservations.created_by_user_id as created_by_user_id",
      "users.display_name as created_by_name",
    ])
    .where("reservations.job_id", "=", jobId)
    .orderBy("reservations.created_at", "desc")
    .execute();

  const balances = await balancesFor(database, [...new Set(rows.map((row) => row.item_id))]);

  return rows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    itemReference: row.item_reference,
    itemName: row.item_name,
    itemPhotoUrl: primaryPhotoUrl(row.item_id, row.item_photo_id),
    unit: row.unit,
    quantityReserved: row.quantity_reserved,
    quantityCollected: row.quantity_collected,
    quantityOutstanding: formatQuantity(
      subtract(
        quantityFromDatabase(row.quantity_reserved),
        quantityFromDatabase(row.quantity_collected),
      ),
    ),
    status: row.status,
    createdById: row.created_by_user_id,
    createdByName: row.created_by_name,
    createdAt: row.created_at.toISOString(),
    stores: storesHolding(balances.get(row.item_id) ?? []),
  }));
}

/**
 * Open reservations across jobs, for the dashboards. `createdByUserId` narrows
 * it to one person's commitments; without it the caller sees the whole
 * outstanding book, which is what an Office user coordinates against.
 */
export async function listOpenReservations(
  database: Database,
  options: {
    readonly createdByUserId?: string | undefined;
    readonly limit: number;
  },
): Promise<readonly DashboardReservationView[]> {
  let selection = database
    .withSchema(SCHEMA)
    .selectFrom("reservations")
    .innerJoin("items", "items.id", "reservations.item_id")
    .innerJoin("jobs", "jobs.id", "reservations.job_id")
    .innerJoin("users", "users.id", "reservations.created_by_user_id")
    .leftJoin("item_photos", (join) =>
      join.onRef("item_photos.item_id", "=", "items.id").on("item_photos.display_order", "=", 0),
    )
    .where("reservations.status", "=", "Open");

  if (options.createdByUserId !== undefined) {
    selection = selection.where("reservations.created_by_user_id", "=", options.createdByUserId);
  }

  const rows = await selection
    .select([
      "reservations.id as id",
      "reservations.item_id as item_id",
      "reservations.quantity_reserved as quantity_reserved",
      "reservations.quantity_collected as quantity_collected",
      "reservations.status as status",
      "reservations.created_at as created_at",
      "reservations.created_by_user_id as created_by_user_id",
      "items.reference as item_reference",
      "items.name as item_name",
      "item_photos.id as item_photo_id",
      "items.unit as unit",
      "jobs.id as job_id",
      "jobs.number as job_number",
      "jobs.name as job_name",
      "users.display_name as created_by_name",
    ])
    .orderBy("reservations.created_at", "desc")
    .limit(options.limit)
    .execute();

  const balances = await balancesFor(database, [...new Set(rows.map((row) => row.item_id))]);

  return rows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    itemReference: row.item_reference,
    itemName: row.item_name,
    itemPhotoUrl: primaryPhotoUrl(row.item_id, row.item_photo_id),
    unit: row.unit,
    quantityReserved: row.quantity_reserved,
    quantityCollected: row.quantity_collected,
    quantityOutstanding: formatQuantity(
      subtract(
        quantityFromDatabase(row.quantity_reserved),
        quantityFromDatabase(row.quantity_collected),
      ),
    ),
    status: row.status,
    createdById: row.created_by_user_id,
    createdByName: row.created_by_name,
    createdAt: row.created_at.toISOString(),
    jobId: row.job_id,
    jobNumber: row.job_number,
    jobName: row.job_name,
    stores: storesHolding(balances.get(row.item_id) ?? []),
  }));
}

/** Who is assigned to each of the given jobs, keyed by job id. */
export async function assigneesForJobs(
  database: Database,
  jobIds: readonly string[],
): Promise<Map<string, JobAssigneeView[]>> {
  const grouped = new Map<string, JobAssigneeView[]>();

  if (jobIds.length === 0) {
    return grouped;
  }

  const rows = await database
    .withSchema(SCHEMA)
    .selectFrom("job_assignments")
    .innerJoin("users", "users.id", "job_assignments.user_id")
    .select([
      "job_assignments.job_id as job_id",
      "job_assignments.user_id as user_id",
      "users.display_name as display_name",
      "users.role as role",
    ])
    .where("job_assignments.job_id", "in", jobIds)
    .orderBy("users.display_name")
    .execute();

  for (const row of rows) {
    grouped.set(row.job_id, [
      ...(grouped.get(row.job_id) ?? []),
      { userId: row.user_id, displayName: row.display_name, role: row.role },
    ]);
  }

  return grouped;
}

export interface StockRequestQuery {
  readonly id?: string | undefined;
  readonly status?: StockRequestStatus | undefined;
  readonly requestedByUserId?: string | undefined;
  readonly itemId?: string | undefined;
  readonly jobId?: string | undefined;
  readonly limit: number;
  readonly offset: number;
}

export async function listStockRequests(
  database: Database,
  query: StockRequestQuery,
): Promise<{ readonly rows: readonly StockRequestView[]; readonly total: number }> {
  let selection = database
    .withSchema(SCHEMA)
    .selectFrom("stock_requests")
    .innerJoin("items", "items.id", "stock_requests.item_id")
    .innerJoin("users as requester", "requester.id", "stock_requests.requested_by_user_id")
    .leftJoin("users as decider", "decider.id", "stock_requests.decided_by_user_id")
    .leftJoin("jobs", "jobs.id", "stock_requests.job_id")
    .leftJoin("locations as van", "van.id", "stock_requests.van_id")
    .leftJoin("item_photos", (join) =>
      join.onRef("item_photos.item_id", "=", "items.id").on("item_photos.display_order", "=", 0),
    );

  if (query.id !== undefined) {
    selection = selection.where("stock_requests.id", "=", query.id);
  }
  if (query.status !== undefined) {
    selection = selection.where("stock_requests.status", "=", query.status);
  }
  if (query.requestedByUserId !== undefined) {
    selection = selection.where(
      "stock_requests.requested_by_user_id",
      "=",
      query.requestedByUserId,
    );
  }
  if (query.itemId !== undefined) {
    selection = selection.where("stock_requests.item_id", "=", query.itemId);
  }
  if (query.jobId !== undefined) {
    selection = selection.where("stock_requests.job_id", "=", query.jobId);
  }

  const totalRow = await selection
    .select((builder) => builder.fn.countAll<string>().as("total"))
    .executeTakeFirst();

  const rows = await selection
    .select([
      "stock_requests.id as id",
      "stock_requests.reference as reference",
      "stock_requests.item_id as item_id",
      "stock_requests.job_id as job_id",
      "stock_requests.van_id as van_id",
      "van.name as van_name",
      "stock_requests.quantity as quantity",
      "stock_requests.note as note",
      "stock_requests.status as status",
      "stock_requests.requested_by_user_id as requested_by_user_id",
      "stock_requests.decision_note as decision_note",
      "stock_requests.reservation_id as reservation_id",
      "stock_requests.batch_id as batch_id",
      "stock_requests.created_at as created_at",
      "stock_requests.decided_at as decided_at",
      "items.reference as item_reference",
      "items.name as item_name",
      "item_photos.id as item_photo_id",
      "items.unit as unit",
      "jobs.number as job_number",
      "jobs.name as job_name",
      "requester.display_name as requested_by_name",
      "decider.display_name as decided_by_name",
    ])
    /* Pending first: the queue is the point of the screen. */
    .orderBy(sql`case when stock_requests.status = 'Pending' then 0 else 1 end`)
    .orderBy("stock_requests.created_at", "desc")
    /* Lines of one basket share a timestamp; keep them in the order they were typed. */
    .orderBy("stock_requests.reference")
    .limit(query.limit)
    .offset(query.offset)
    .execute();

  const balances = await balancesFor(database, [...new Set(rows.map((row) => row.item_id))]);

  return {
    total: Number(totalRow?.total ?? 0),
    rows: rows.map((row) => ({
      id: row.id,
      reference: row.reference,
      itemId: row.item_id,
      itemReference: row.item_reference,
      itemName: row.item_name,
      itemPhotoUrl: primaryPhotoUrl(row.item_id, row.item_photo_id),
      unit: row.unit,
      jobId: row.job_id,
      jobNumber: row.job_number,
      jobName: row.job_name,
      vanId: row.van_id,
      vanName: row.van_name,
      quantity: row.quantity,
      note: row.note,
      status: row.status,
      requestedById: row.requested_by_user_id,
      requestedByName: row.requested_by_name,
      decidedByName: row.decided_by_name,
      decisionNote: row.decision_note,
      reservationId: row.reservation_id,
      batchId: row.batch_id,
      createdAt: row.created_at.toISOString(),
      decidedAt: row.decided_at?.toISOString() ?? null,
      stores: storesHolding(balances.get(row.item_id) ?? []),
    })),
  };
}

export async function jobSiteStock(
  database: Database,
  locationId: string,
): Promise<readonly LocationBalanceView[]> {
  const rows = await database
    .withSchema(SCHEMA)
    .selectFrom("stock_levels")
    .innerJoin("locations", "locations.id", "stock_levels.location_id")
    .innerJoin("items", "items.id", "stock_levels.item_id")
    .select([
      "stock_levels.location_id as location_id",
      "stock_levels.item_id as item_id",
      "stock_levels.quantity as quantity",
      "locations.code as code",
      "locations.kind as kind",
      "items.reference as item_reference",
      "items.name as item_name",
      "items.unit as item_unit",
    ])
    .where("stock_levels.location_id", "=", locationId)
    .where("stock_levels.quantity", ">", "0")
    .orderBy("items.reference")
    .execute();

  return rows.map((row) => ({
    locationId: row.location_id,
    locationCode: row.code,
    locationName: `${row.item_reference} — ${row.item_name}`,
    kind: row.kind,
    quantity: row.quantity,
    unit: row.item_unit,
    itemId: row.item_id,
  }));
}
