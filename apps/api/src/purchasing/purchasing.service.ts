import { randomUUID } from "node:crypto";

import type {
  CreatePurchaseOrderRequest,
  CreateSupplierRequest,
  OrderLineInput,
  OrderOptionView,
  OrderSuggestionGroupView,
  OrderSuggestionLineView,
  OrderSuggestionsResponse,
  PackChoiceView,
  PurchaseOrderDetailView,
  PurchaseOrderLineView,
  PurchaseOrderStatus,
  PurchaseOrderSummaryView,
  ReceiveAgainstOrderRequest,
  SupplierDetailView,
  SupplierItemView,
  SupplierPackRequest,
  SupplierPackView,
  SupplierView,
  UpdatePurchaseOrderRequest,
  UpdateSupplierRequest,
} from "@stockcontrol/contracts";
import { MAX_ORDER_LINES, packLabel, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely, type Transaction } from "kysely";

import { duplicateOrRethrow } from "../inventory/catalogue-writer";
import { notFound, receiveInTransaction } from "../inventory/stock-writer";
import { listItems } from "../persistence/read-models";
import { formatMoney, parseMoney } from "../stock/money";
import {
  ZERO,
  formatQuantity,
  isPositive,
  parseQuantity,
  quantityFromDatabase,
  subtract,
  type Quantity,
} from "../stock/quantity";
import { buyOptions, type BuyOption, type PackOffer } from "./pack-recommendation";
import { eachPrice, packsIn } from "./pack-pricing";

type Database = Kysely<StockControlDatabase> | Transaction<StockControlDatabase>;

const SCHEMA = "stockcontrol";

const SAME_SIZE = {
  supplier_item_packs_size_key: {
    packSize: [
      "This supplier already has a pack of that size for this part. Edit that one instead.",
    ],
  },
};

/**
 * What an order line costs, from whole packs on a pack line so a pack of three
 * at 10.00 is 10.00 and not three lots of 3.3333, and from the unit price on an
 * older line. Null when the line has no price.
 */
const LINE_COST_SQL = `case
  when l.pack_size is not null and l.pack_price is not null
    then round(l.quantity_ordered / l.pack_size * l.pack_price, 4)
  when l.pack_size is null and l.unit_price is not null
    then round(l.quantity_ordered * l.unit_price, 4)
end`;

/**
 * Held while the next order reference is worked out, so two people raising an
 * order at the same moment cannot both be given PO-0024. Same technique as item
 * references: picked once, used for nothing else.
 */
const ORDER_REFERENCE_LOCK_KEY = 1_847_206_392;

/** An order that is still expected to bring stock in. */
const OPEN_STATUSES: readonly PurchaseOrderStatus[] = ["Draft", "Sent", "PartReceived"];

export const refuse = (field: string, message: string): ApplicationFailureException =>
  new ApplicationFailureException(validationFailed({ [field]: [message] }));

export function requireMoney(value: string | null | undefined, field: string): string | null {
  if (value === undefined || value === null || value.trim().length === 0) return null;

  if (parseMoney(value) === null) {
    throw refuse(field, "Enter a price in pounds, for example 4.50, or leave it blank.");
  }

  return value.trim();
}

function requirePositiveQuantity(value: string, field: string): Quantity {
  const quantity = parseQuantity(value);

  if (quantity === null || !isPositive(quantity)) {
    throw refuse(field, "Enter a quantity greater than zero.");
  }

  return quantity;
}

export function clean(
  value: string | null | undefined,
  field: string,
  maximum: number,
): string | null {
  const text = value?.trim() ?? "";

  if (text.length > maximum) {
    throw refuse(field, `Keep this to ${String(maximum)} characters or fewer.`);
  }

  return text.length === 0 ? null : text;
}

function requireDate(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value.trim().length === 0) return null;

  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw refuse("expectedOn", "Choose a date.");
  }

  return value;
}

interface OrderRow {
  readonly id: string;
  readonly reference: string;
  readonly supplier_id: string;
  readonly supplier_name: string;
  readonly supplier_email: string | null;
  readonly supplier_phone: string | null;
  readonly status: PurchaseOrderStatus;
  readonly expected_on: Date | string | null;
  readonly note: string | null;
  readonly created_at: Date;
  readonly sent_at: Date | null;
  readonly created_by_name: string;
  readonly line_count: string;
  readonly total_cost: string | null;
  readonly unpriced_lines: string;
}

export function dateOnly(value: Date | string | null): string | null {
  if (value === null) return null;

  return typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

function optionView(option: BuyOption): OrderOptionView {
  return {
    kind: option.kind,
    supplierId: option.supplierId,
    supplierName: option.supplierName,
    lines: option.lines.map((line) => ({ packId: line.packId, packs: String(line.packs) })),
    units: formatQuantity(option.units as Quantity),
    cost: option.cost === null ? null : formatMoney(option.cost),
  };
}

interface PackRow {
  readonly pack_id: string;
  readonly pack_name: string | null;
  readonly pack_size: string;
  readonly pack_price: string | null;
  readonly supplier_reference: string | null;
}

export function packViewOf(row: PackRow, unit: string): SupplierPackView {
  return {
    id: row.pack_id,
    name: row.pack_name,
    label: packLabel({ name: row.pack_name, packSize: row.pack_size }, unit),
    packSize: row.pack_size,
    packPrice: row.pack_price,
    eachPrice: eachPrice(row.pack_price, row.pack_size),
    supplierReference: row.supplier_reference,
  };
}

/** The lowest price each of any priced pack, compared as exact money. */
function lowestEach(packs: readonly SupplierPackView[]): string | null {
  let best: bigint | null = null;

  for (const pack of packs) {
    const each = pack.eachPrice === null ? null : parseMoney(pack.eachPrice);

    if (each !== null && (best === null || each < best)) best = each;
  }

  return best === null ? null : formatMoney(best);
}

/**
 * Suppliers, what they sell, and the orders raised against them. The app never
 * emails a supplier: an order is a record the office sends from its own mail,
 * and "sent" only records that somebody said they did.
 */
export class PurchasingService {
  public constructor(private readonly database: Kysely<StockControlDatabase>) {}

  // ---------------------------------------------------------------- suppliers

  public async listSuppliers(): Promise<readonly SupplierView[]> {
    return this.supplierViews(this.database);
  }

  public async supplierDetail(id: string): Promise<SupplierDetailView> {
    return this.supplierDetailOf(this.database, id);
  }

  public async createSupplier(input: CreateSupplierRequest): Promise<SupplierDetailView> {
    const fields = this.supplierFields(input);
    const name = fields.name;

    if (name === undefined) throw refuse("name", "Enter the supplier's name.");

    const id = randomUUID();

    try {
      await this.database
        .withSchema(SCHEMA)
        .insertInto("suppliers")
        .values({
          id,
          name,
          contact_name: fields.contact_name ?? null,
          email: fields.email ?? null,
          phone: fields.phone ?? null,
          notes: fields.notes ?? null,
        })
        .execute();
    } catch (error: unknown) {
      throw duplicateOrRethrow(error, {
        suppliers_name_key: { name: ["You already have a supplier with that name."] },
      });
    }

    return this.supplierDetailOf(this.database, id);
  }

  public async updateSupplier(
    id: string,
    input: UpdateSupplierRequest,
  ): Promise<SupplierDetailView> {
    await this.requireSupplier(this.database, id);
    const fields = this.supplierFields(input);

    const changes = {
      ...fields,
      ...(input.isActive === undefined ? {} : { is_active: input.isActive }),
    };

    if (Object.keys(changes).length > 0) {
      try {
        await this.database
          .withSchema(SCHEMA)
          .updateTable("suppliers")
          .set({ ...changes, updated_at: new Date() })
          .where("id", "=", id)
          .execute();
      } catch (error: unknown) {
        throw duplicateOrRethrow(error, {
          suppliers_name_key: { name: ["You already have a supplier with that name."] },
        });
      }
    }

    return this.supplierDetailOf(this.database, id);
  }

  /** Only the fields that were sent are returned, so a PATCH leaves the rest alone. */
  private supplierFields(input: UpdateSupplierRequest): {
    name?: string;
    contact_name?: string | null;
    email?: string | null;
    phone?: string | null;
    notes?: string | null;
  } {
    const email = input.email === undefined ? undefined : clean(input.email, "email", 200);

    if (email !== undefined && email !== null && !/^[^\s@]+@[^\s@]+$/u.test(email)) {
      throw refuse("email", "Enter an email address, or leave it blank.");
    }

    return {
      ...(input.name === undefined ? {} : { name: this.requireName(input.name) }),
      ...(input.contactName === undefined
        ? {}
        : { contact_name: clean(input.contactName, "contactName", 120) }),
      ...(email === undefined ? {} : { email }),
      ...(input.phone === undefined ? {} : { phone: clean(input.phone, "phone", 40) }),
      ...(input.notes === undefined ? {} : { notes: clean(input.notes, "notes", 2000) }),
    };
  }

  private requireName(value: string): string {
    const name = clean(value, "name", 120);

    if (name === null) throw refuse("name", "Enter the supplier's name.");

    return name;
  }

  /**
   * Adds a pack to what a supplier sells. The first pack of a part is how the
   * supplier comes to sell it; a part has one pack per size.
   */
  public async addPack(
    supplierId: string,
    itemId: string,
    input: SupplierPackRequest,
  ): Promise<SupplierDetailView> {
    await this.requireSupplier(this.database, supplierId);
    const item = await this.database
      .withSchema(SCHEMA)
      .selectFrom("items")
      .select("id")
      .where("id", "=", itemId)
      .executeTakeFirst();

    if (item === undefined) throw notFound("That item");

    const size = requirePositiveQuantity(input.packSize ?? "", "packSize");

    try {
      await this.database
        .withSchema(SCHEMA)
        .insertInto("supplier_item_packs")
        .values({
          id: randomUUID(),
          supplier_id: supplierId,
          item_id: itemId,
          name: clean(input.name, "name", 40),
          pack_size: formatQuantity(size),
          pack_price: requireMoney(input.packPrice, "packPrice"),
          supplier_reference: clean(input.supplierReference, "supplierReference", 80),
        })
        .execute();
    } catch (error: unknown) {
      throw duplicateOrRethrow(error, SAME_SIZE);
    }

    return this.supplierDetailOf(this.database, supplierId);
  }

  /** Only what was sent changes. A change never reaches an order already made, which kept its own copy. */
  public async updatePack(
    supplierId: string,
    packId: string,
    input: SupplierPackRequest,
  ): Promise<SupplierDetailView> {
    await this.requireSupplier(this.database, supplierId);

    const changes = {
      ...(input.name === undefined ? {} : { name: clean(input.name, "name", 40) }),
      ...(input.packSize === undefined
        ? {}
        : { pack_size: formatQuantity(requirePositiveQuantity(input.packSize, "packSize")) }),
      ...(input.packPrice === undefined
        ? {}
        : { pack_price: requireMoney(input.packPrice, "packPrice") }),
      ...(input.supplierReference === undefined
        ? {}
        : { supplier_reference: clean(input.supplierReference, "supplierReference", 80) }),
    };

    try {
      const updated = await this.database
        .withSchema(SCHEMA)
        .updateTable("supplier_item_packs")
        .set({ ...changes, updated_at: new Date() })
        .where("id", "=", packId)
        .where("supplier_id", "=", supplierId)
        .returning("id")
        .executeTakeFirst();

      if (updated === undefined) throw notFound("That pack");
    } catch (error: unknown) {
      throw duplicateOrRethrow(error, SAME_SIZE);
    }

    return this.supplierDetailOf(this.database, supplierId);
  }

  /** Removing a part's last pack is how a supplier stops selling it. */
  public async removePack(supplierId: string, packId: string): Promise<SupplierDetailView> {
    await this.requireSupplier(this.database, supplierId);
    await this.database
      .withSchema(SCHEMA)
      .deleteFrom("supplier_item_packs")
      .where("id", "=", packId)
      .where("supplier_id", "=", supplierId)
      .execute();

    return this.supplierDetailOf(this.database, supplierId);
  }

  private async requireSupplier(database: Database, id: string): Promise<void> {
    const row = await database
      .withSchema(SCHEMA)
      .selectFrom("suppliers")
      .select("id")
      .where("id", "=", id)
      .executeTakeFirst();

    if (row === undefined) throw notFound("That supplier");
  }

  private async supplierViews(database: Database, id?: string): Promise<readonly SupplierView[]> {
    let query = database
      .withSchema(SCHEMA)
      .selectFrom("suppliers")
      .select([
        "id",
        "name",
        "contact_name",
        "email",
        "phone",
        "notes",
        "is_active",
        sql<string>`(select count(distinct si.item_id) from stockcontrol.supplier_item_packs si where si.supplier_id = suppliers.id)`.as(
          "item_count",
        ),
        sql<string>`(select count(*) from stockcontrol.purchase_orders po where po.supplier_id = suppliers.id and po.status in ('Draft', 'Sent', 'PartReceived'))`.as(
          "open_orders",
        ),
      ])
      .orderBy("is_active", "desc")
      .orderBy(sql`lower(name)`);

    if (id !== undefined) query = query.where("id", "=", id);

    return (await query.execute()).map((row) => ({
      id: row.id,
      name: row.name,
      contactName: row.contact_name,
      email: row.email,
      phone: row.phone,
      notes: row.notes,
      isActive: row.is_active,
      itemCount: Number(row.item_count),
      openOrderCount: Number(row.open_orders),
    }));
  }

  private async supplierDetailOf(database: Database, id: string): Promise<SupplierDetailView> {
    const [supplier] = await this.supplierViews(database, id);

    if (supplier === undefined) throw notFound("That supplier");

    const rows = await database
      .withSchema(SCHEMA)
      .selectFrom("supplier_item_packs")
      .innerJoin("items", "items.id", "supplier_item_packs.item_id")
      .select([
        "items.id as item_id",
        "items.reference as reference",
        "items.name as name",
        "items.unit as unit",
        "supplier_item_packs.id as pack_id",
        "supplier_item_packs.name as pack_name",
        "supplier_item_packs.pack_size as pack_size",
        "supplier_item_packs.pack_price as pack_price",
        "supplier_item_packs.supplier_reference as supplier_reference",
      ])
      .where("supplier_item_packs.supplier_id", "=", id)
      .orderBy("items.reference")
      .orderBy("supplier_item_packs.pack_size")
      .execute();

    const items = new Map<string, SupplierItemView & { packs: SupplierPackView[] }>();

    for (const row of rows) {
      const item = items.get(row.item_id) ?? {
        itemId: row.item_id,
        itemReference: row.reference,
        itemName: row.name,
        unit: row.unit,
        packs: [],
        bestEachPrice: null,
      };

      item.packs.push(packViewOf(row, row.unit));
      items.set(row.item_id, item);
    }

    return {
      ...supplier,
      items: [...items.values()].map((item) => ({
        ...item,
        bestEachPrice: lowestEach(item.packs),
      })),
    };
  }

  // -------------------------------------------------------------- suggestions

  /**
   * What is low, grouped by the supplier whose recommended way of buying it is
   * cheapest. The gap is the shortfall to the low-stock level, less anything
   * already on an open order (a draft counts, so raising drafts twice cannot
   * double-order). Nothing is applied: each line carries the recommendation and
   * the other ways, and the person chooses. An item no active supplier sells
   * goes in a group of its own so it is not lost.
   */
  public async suggestions(viewerUserId: string): Promise<OrderSuggestionsResponse> {
    const groups = new Map<
      string | null,
      OrderSuggestionGroupView & { lines: OrderSuggestionLineView[] }
    >();

    for (const entry of await this.lowStock(viewerUserId)) {
      if (entry.covered) continue;

      const group = groups.get(entry.supplierId) ?? {
        supplierId: entry.supplierId,
        supplierName: entry.supplierName,
        lines: [],
      };

      group.lines.push(entry.line);
      groups.set(entry.supplierId, group);
    }

    /* Named suppliers alphabetically, the "nobody sells these" group last. */
    return {
      groups: [...groups.values()].sort((left, right) =>
        left.supplierName === null
          ? 1
          : right.supplierName === null
            ? -1
            : left.supplierName.localeCompare(right.supplierName),
      ),
    };
  }

  /**
   * Every active part below its low-stock level and the ways to buy it. A part
   * whose gap is already covered by an open order is still returned, marked
   * covered with nothing short, so the low-stock report can list it while the
   * suggestions leave it out.
   */
  public async lowStock(viewerUserId: string): Promise<
    readonly {
      readonly supplierId: string | null;
      readonly supplierName: string | null;
      readonly covered: boolean;
      readonly line: OrderSuggestionLineView;
    }[]
  > {
    const candidates = await this.database
      .withSchema(SCHEMA)
      .selectFrom("items")
      .select("id")
      .where("low_stock_threshold", "is not", null)
      .where("is_active", "=", true)
      .execute();

    if (candidates.length === 0) return [];

    const { rows } = await listItems(this.database, {
      limit: candidates.length,
      offset: 0,
      belowThresholdOnly: true,
      viewerUserId,
    });

    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);
    const [onOrder, packs] = await Promise.all([
      this.onOrderFor(this.database, ids),
      this.activePacks(ids),
    ]);

    return rows.map((row) => {
      const level = quantityFromDatabase(row.lowStockThreshold ?? "0");
      const available = quantityFromDatabase(row.available);
      const ordered = onOrder.get(row.id) ?? ZERO;
      const gap = subtract(subtract(level, available), ordered);
      const choices = packs.get(row.id) ?? [];
      const options = buyOptions(
        gap,
        choices.map((choice): PackOffer => ({
          packId: choice.id,
          supplierId: choice.supplierId,
          supplierName: choice.supplierName,
          size: quantityFromDatabase(choice.packSize),
          price: choice.packPrice === null ? null : parseMoney(choice.packPrice),
        })),
      ).map(optionView);
      const recommended = options[0];

      return {
        supplierId: recommended?.supplierId ?? null,
        supplierName: recommended?.supplierName ?? null,
        covered: !isPositive(gap),
        line: {
          itemId: row.id,
          itemReference: row.reference,
          itemName: row.name,
          unit: row.unit,
          available: row.available,
          level: row.lowStockThreshold ?? "0",
          onOrder: formatQuantity(ordered),
          short: isPositive(gap) ? formatQuantity(gap) : "0",
          options,
          packs: choices,
        },
      };
    });
  }

  private async onOrderFor(
    database: Database,
    itemIds: readonly string[],
  ): Promise<ReadonlyMap<string, Quantity>> {
    if (itemIds.length === 0) return new Map();

    const rows = await database
      .withSchema(SCHEMA)
      .selectFrom("purchase_order_lines")
      .innerJoin("purchase_orders", "purchase_orders.id", "purchase_order_lines.order_id")
      .select([
        "purchase_order_lines.item_id as item_id",
        sql<string>`sum(purchase_order_lines.quantity_ordered - purchase_order_lines.quantity_received)`.as(
          "outstanding",
        ),
      ])
      .where("purchase_order_lines.item_id", "in", [...itemIds])
      .where("purchase_orders.status", "in", [...OPEN_STATUSES])
      .groupBy("purchase_order_lines.item_id")
      .execute();

    return new Map(rows.map((row) => [row.item_id, quantityFromDatabase(row.outstanding)]));
  }

  /** Every pack of these parts from suppliers that are not archived, smallest first within a supplier. */
  private async activePacks(
    itemIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly PackChoiceView[]>> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("supplier_item_packs")
      .innerJoin("suppliers", "suppliers.id", "supplier_item_packs.supplier_id")
      .innerJoin("items", "items.id", "supplier_item_packs.item_id")
      .select([
        "supplier_item_packs.item_id as item_id",
        "items.unit as unit",
        "suppliers.id as supplier_id",
        "suppliers.name as supplier_name",
        "supplier_item_packs.id as pack_id",
        "supplier_item_packs.name as pack_name",
        "supplier_item_packs.pack_size as pack_size",
        "supplier_item_packs.pack_price as pack_price",
        "supplier_item_packs.supplier_reference as supplier_reference",
      ])
      .where("supplier_item_packs.item_id", "in", [...itemIds])
      .where("suppliers.is_active", "=", true)
      .orderBy(sql`lower(suppliers.name)`)
      .orderBy("supplier_item_packs.pack_size")
      .execute();

    const byItem = new Map<string, PackChoiceView[]>();

    for (const row of rows) {
      byItem.set(row.item_id, [
        ...(byItem.get(row.item_id) ?? []),
        {
          ...packViewOf(row, row.unit),
          supplierId: row.supplier_id,
          supplierName: row.supplier_name,
        },
      ]);
    }

    return byItem;
  }

  // ------------------------------------------------------------------- orders

  public async listOrders(filter: {
    readonly status?: PurchaseOrderStatus | undefined;
    readonly supplierId?: string | undefined;
  }): Promise<readonly PurchaseOrderSummaryView[]> {
    return this.orderSummaries(this.database, filter);
  }

  public async orderDetail(id: string): Promise<PurchaseOrderDetailView> {
    return this.orderDetailOf(this.database, id);
  }

  /** One draft per supplier in a single step, so a half-made batch never exists. */
  public async createOrders(
    inputs: readonly CreatePurchaseOrderRequest[],
    actorUserId: string,
  ): Promise<readonly PurchaseOrderSummaryView[]> {
    if (inputs.length === 0) throw refuse("orders", "Choose at least one order to create.");

    return this.database.transaction().execute(async (tx) => {
      const ids: string[] = [];

      for (const input of inputs) {
        ids.push(await this.createOrderOn(tx, input, actorUserId));
      }

      return (await this.orderSummaries(tx, {})).filter((order) => ids.includes(order.id));
    });
  }

  public async createOrder(
    input: CreatePurchaseOrderRequest,
    actorUserId: string,
  ): Promise<PurchaseOrderDetailView> {
    return this.database.transaction().execute(async (tx) => {
      const id = await this.createOrderOn(tx, input, actorUserId);

      return this.orderDetailOf(tx, id);
    });
  }

  private async createOrderOn(
    tx: Transaction<StockControlDatabase>,
    input: CreatePurchaseOrderRequest,
    actorUserId: string,
  ): Promise<string> {
    const supplier = await tx
      .withSchema(SCHEMA)
      .selectFrom("suppliers")
      .select(["id", "is_active"])
      .where("id", "=", input.supplierId)
      .executeTakeFirst();

    if (supplier === undefined) throw notFound("That supplier");

    if (!supplier.is_active) {
      throw refuse("supplierId", "That supplier is archived. Restore it before ordering from it.");
    }

    const expectedOn = requireDate(input.expectedOn);
    const note = clean(input.note, "note", 2000);
    const id = randomUUID();

    await sql`select pg_advisory_xact_lock(1398034255, ${ORDER_REFERENCE_LOCK_KEY})`.execute(tx);
    const reference = await this.nextReference(tx);

    await tx
      .withSchema(SCHEMA)
      .insertInto("purchase_orders")
      .values({
        id,
        reference,
        supplier_id: supplier.id,
        status: "Draft",
        expected_on: expectedOn,
        note,
        created_by_user_id: actorUserId,
        sent_at: null,
      })
      .execute();

    await this.replaceLines(tx, id, supplier.id, input.lines);

    return id;
  }

  /** Draft orders only: once an order has gone to a supplier it is a record, not a worksheet. */
  public async updateOrder(
    id: string,
    input: UpdatePurchaseOrderRequest,
  ): Promise<PurchaseOrderDetailView> {
    return this.database.transaction().execute(async (tx) => {
      const order = await this.lockOrder(tx, id);

      if (order.status !== "Draft") {
        throw refuse("status", "Only a draft order can be changed.");
      }

      const changes = {
        ...(input.expectedOn === undefined ? {} : { expected_on: requireDate(input.expectedOn) }),
        ...(input.note === undefined ? {} : { note: clean(input.note, "note", 2000) }),
      };

      if (input.lines !== undefined) {
        await this.replaceLines(tx, id, order.supplier_id, input.lines);
      }

      await tx
        .withSchema(SCHEMA)
        .updateTable("purchase_orders")
        .set({ ...changes, updated_at: new Date() })
        .where("id", "=", id)
        .execute();

      return this.orderDetailOf(tx, id);
    });
  }

  public async markSent(id: string): Promise<PurchaseOrderDetailView> {
    return this.database.transaction().execute(async (tx) => {
      const order = await this.lockOrder(tx, id);

      if (order.status !== "Draft") {
        throw refuse("status", "Only a draft order can be marked as sent.");
      }

      const lines = await tx
        .withSchema(SCHEMA)
        .selectFrom("purchase_order_lines")
        .select("id")
        .where("order_id", "=", id)
        .limit(1)
        .execute();

      if (lines.length === 0) {
        throw refuse("lines", "Add at least one part before marking it as sent.");
      }

      await tx
        .withSchema(SCHEMA)
        .updateTable("purchase_orders")
        .set({ status: "Sent", sent_at: new Date(), updated_at: new Date() })
        .where("id", "=", id)
        .execute();

      return this.orderDetailOf(tx, id);
    });
  }

  /**
   * Stops waiting for what has not arrived. Whatever was already received stays
   * in stock; the ledger has it and an order cannot take it back.
   */
  public async cancel(id: string): Promise<PurchaseOrderDetailView> {
    return this.database.transaction().execute(async (tx) => {
      const order = await this.lockOrder(tx, id);

      if (!OPEN_STATUSES.includes(order.status)) {
        throw refuse("status", "That order is already finished.");
      }

      await tx
        .withSchema(SCHEMA)
        .updateTable("purchase_orders")
        .set({ status: "Cancelled", updated_at: new Date() })
        .where("id", "=", id)
        .execute();

      return this.orderDetailOf(tx, id);
    });
  }

  /**
   * Books a delivery in against the order: real stock movements, each at the
   * price paid, and the price becomes the item's last-paid cost. The order row
   * is locked first so two people receiving the same delivery cannot both
   * succeed. Nothing is received beyond what is outstanding; an extra case on
   * the lorry goes through Goods in.
   */
  public async receive(
    id: string,
    input: ReceiveAgainstOrderRequest,
    actor: { readonly userId: string },
  ): Promise<PurchaseOrderDetailView> {
    if (input.lines.length === 0) {
      throw refuse("lines", "Enter how many of at least one line arrived.");
    }

    if (input.lines.length > MAX_ORDER_LINES) {
      throw refuse("lines", "That is more lines than one order can hold.");
    }

    return this.database.transaction().execute(async (tx) => {
      const order = await this.lockOrder(tx, id);

      if (!OPEN_STATUSES.includes(order.status)) {
        throw refuse("status", "That order is finished, so nothing more can be received on it.");
      }

      const lines = await tx
        .withSchema(SCHEMA)
        .selectFrom("purchase_order_lines")
        .select([
          "id",
          "item_id",
          "quantity_ordered",
          "quantity_received",
          "unit_price",
          "pack_size",
          "pack_price",
        ])
        .where("order_id", "=", id)
        .execute();
      const now = new Date();
      const seen = new Set<string>();

      for (const entry of input.lines) {
        const line = lines.find((candidate) => candidate.id === entry.lineId);

        if (line === undefined) {
          throw refuse("lines", "One of those lines is not on this order.");
        }

        if (seen.has(entry.lineId)) {
          throw refuse("lines", "Each line can only appear once.");
        }

        seen.add(entry.lineId);
        const arrived = requirePositiveQuantity(entry.quantity, "quantity");

        /* A pack line is received in whole packs, and the stock goes in as units. */
        if (line.pack_size !== null && arrived % 1_000 !== 0) {
          throw refuse("quantity", "Enter a whole number of packs.");
        }

        const quantity =
          line.pack_size === null
            ? arrived
            : (((arrived / 1_000) * quantityFromDatabase(line.pack_size)) as Quantity);
        const outstanding = subtract(
          quantityFromDatabase(line.quantity_ordered),
          quantityFromDatabase(line.quantity_received),
        );

        if (quantity > outstanding) {
          throw refuse(
            "quantity",
            "That is more than is still to arrive on this order. Use Goods in for the extra.",
          );
        }

        const typed = entry.price === undefined ? undefined : requireMoney(entry.price, "price");
        const paid =
          typed === undefined
            ? line.unit_price
            : line.pack_size === null
              ? typed
              : eachPrice(typed, line.pack_size);

        await receiveInTransaction(
          tx,
          {
            actorUserId: actor.userId,
            scopeActivityToActor: false,
            itemId: line.item_id,
            locationId: input.locationId,
            quantity,
            reason: `Received against ${order.reference}`,
            ...(paid === null ? {} : { unitCost: paid }),
          },
          now,
        );

        await tx
          .withSchema(SCHEMA)
          .updateTable("purchase_order_lines")
          .set({
            quantity_received: formatQuantity(
              (quantityFromDatabase(line.quantity_received) + quantity) as Quantity,
            ),
          })
          .where("id", "=", line.id)
          .execute();

        if (paid !== null) {
          await tx
            .withSchema(SCHEMA)
            .updateTable("items")
            .set({
              last_paid_cost: paid,
              last_paid_reference: order.reference,
              last_paid_at: now,
              updated_at: now,
            })
            .where("id", "=", line.item_id)
            .execute();
        }
      }

      const after = await tx
        .withSchema(SCHEMA)
        .selectFrom("purchase_order_lines")
        .select(sql<boolean>`bool_and(quantity_received >= quantity_ordered)`.as("complete"))
        .where("order_id", "=", id)
        .executeTakeFirstOrThrow();

      await tx
        .withSchema(SCHEMA)
        .updateTable("purchase_orders")
        .set({ status: after.complete ? "Received" : "PartReceived", updated_at: now })
        .where("id", "=", id)
        .execute();

      return this.orderDetailOf(tx, id);
    });
  }

  private async lockOrder(
    tx: Transaction<StockControlDatabase>,
    id: string,
  ): Promise<{
    readonly status: PurchaseOrderStatus;
    readonly supplier_id: string;
    readonly reference: string;
  }> {
    const order = await tx
      .withSchema(SCHEMA)
      .selectFrom("purchase_orders")
      .select(["status", "supplier_id", "reference"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();

    if (order === undefined) throw notFound("That order");

    return order;
  }

  private async replaceLines(
    tx: Transaction<StockControlDatabase>,
    orderId: string,
    supplierId: string,
    lines: readonly OrderLineInput[],
  ): Promise<void> {
    if (lines.length === 0) throw refuse("lines", "Add at least one pack to the order.");

    if (lines.length > MAX_ORDER_LINES) {
      throw refuse("lines", `An order can hold at most ${String(MAX_ORDER_LINES)} lines.`);
    }

    const packIds = lines.map((line) => line.packId);

    if (new Set(packIds).size !== packIds.length) {
      throw refuse("lines", "Each pack can only appear once on an order. Add to its quantity.");
    }

    const known = await tx
      .withSchema(SCHEMA)
      .selectFrom("supplier_item_packs")
      .select(["id", "item_id", "name", "pack_size", "pack_price"])
      .where("id", "in", packIds)
      .where("supplier_id", "=", supplierId)
      .execute();

    if (known.length !== packIds.length) {
      throw refuse("lines", "Choose each pack from what this supplier sells.");
    }

    const byId = new Map(known.map((pack) => [pack.id, pack]));

    /* Copied now, so a later change to the supplier's list price cannot rewrite an order. */
    const rows = lines.map((line) => {
      const pack = byId.get(line.packId);

      if (pack === undefined) throw notFound("One of those packs");

      const packs = requirePositiveQuantity(line.packs, "packs");

      if (packs % 1_000 !== 0) throw refuse("packs", "Order a whole number of packs.");

      const size = quantityFromDatabase(pack.pack_size);
      const price =
        line.packPrice === undefined ? pack.pack_price : requireMoney(line.packPrice, "packPrice");

      return {
        id: randomUUID(),
        order_id: orderId,
        item_id: pack.item_id,
        quantity_ordered: formatQuantity(((packs / 1_000) * size) as Quantity),
        unit_price: eachPrice(price, pack.pack_size),
        pack_id: pack.id,
        pack_name: pack.name,
        pack_size: pack.pack_size,
        pack_price: price,
      };
    });

    await tx
      .withSchema(SCHEMA)
      .deleteFrom("purchase_order_lines")
      .where("order_id", "=", orderId)
      .execute();
    await tx.withSchema(SCHEMA).insertInto("purchase_order_lines").values(rows).execute();
  }

  /** PO-0001, PO-0002, … continuing from the highest existing reference. */
  private async nextReference(tx: Transaction<StockControlDatabase>): Promise<string> {
    const row = await tx
      .withSchema(SCHEMA)
      .selectFrom("purchase_orders")
      .select(
        sql<string | null>`max(nullif(regexp_replace(reference, '\\D', '', 'g'), '')::bigint)`.as(
          "highest",
        ),
      )
      .executeTakeFirst();

    return `PO-${String(Number(row?.highest ?? 0) + 1).padStart(4, "0")}`;
  }

  private async orderSummaries(
    database: Database,
    filter: {
      readonly status?: PurchaseOrderStatus | undefined;
      readonly supplierId?: string | undefined;
      readonly id?: string | undefined;
    },
  ): Promise<readonly PurchaseOrderSummaryView[]> {
    return (await this.orderRows(database, filter)).map((row) => this.summaryOf(row));
  }

  private async orderRows(
    database: Database,
    filter: {
      readonly status?: PurchaseOrderStatus | undefined;
      readonly supplierId?: string | undefined;
      readonly id?: string | undefined;
    },
  ): Promise<readonly OrderRow[]> {
    let query = database
      .withSchema(SCHEMA)
      .selectFrom("purchase_orders")
      .innerJoin("suppliers", "suppliers.id", "purchase_orders.supplier_id")
      .innerJoin("users", "users.id", "purchase_orders.created_by_user_id")
      .select([
        "purchase_orders.id as id",
        "purchase_orders.reference as reference",
        "purchase_orders.supplier_id as supplier_id",
        "suppliers.name as supplier_name",
        "suppliers.email as supplier_email",
        "suppliers.phone as supplier_phone",
        "purchase_orders.status as status",
        "purchase_orders.expected_on as expected_on",
        "purchase_orders.note as note",
        "purchase_orders.created_at as created_at",
        "purchase_orders.sent_at as sent_at",
        "users.display_name as created_by_name",
        sql<string>`(select count(*) from stockcontrol.purchase_order_lines l where l.order_id = purchase_orders.id)`.as(
          "line_count",
        ),
        /* Rounded by PostgreSQL's exact numeric arithmetic, never by a float here. */
        sql<
          string | null
        >`(select round(sum(${sql.raw(LINE_COST_SQL)}), 4)::text from stockcontrol.purchase_order_lines l where l.order_id = purchase_orders.id)`.as(
          "total_cost",
        ),
        sql<string>`(select count(*) from stockcontrol.purchase_order_lines l where l.order_id = purchase_orders.id and l.unit_price is null)`.as(
          "unpriced_lines",
        ),
      ])
      .orderBy("purchase_orders.created_at", "desc")
      .orderBy("purchase_orders.reference", "desc");

    if (filter.status !== undefined)
      query = query.where("purchase_orders.status", "=", filter.status);
    if (filter.supplierId !== undefined) {
      query = query.where("purchase_orders.supplier_id", "=", filter.supplierId);
    }
    if (filter.id !== undefined) query = query.where("purchase_orders.id", "=", filter.id);

    return query.execute();
  }

  private summaryOf(row: OrderRow): PurchaseOrderSummaryView {
    return {
      id: row.id,
      reference: row.reference,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      status: row.status,
      expectedOn: dateOnly(row.expected_on),
      createdAt: row.created_at.toISOString(),
      sentAt: row.sent_at === null ? null : row.sent_at.toISOString(),
      createdByName: row.created_by_name,
      lineCount: Number(row.line_count),
      totalCost: row.total_cost,
      unpricedLines: Number(row.unpriced_lines),
    };
  }

  private async orderDetailOf(database: Database, id: string): Promise<PurchaseOrderDetailView> {
    const [row] = await this.orderRows(database, { id });

    if (row === undefined) throw notFound("That order");

    const lines = await database
      .withSchema(SCHEMA)
      .selectFrom("purchase_order_lines as l")
      .innerJoin("items", "items.id", "l.item_id")
      .leftJoin("supplier_item_packs", "supplier_item_packs.id", "l.pack_id")
      .select([
        "l.id as id",
        "items.id as item_id",
        "items.reference as reference",
        "items.name as name",
        "items.unit as unit",
        "l.quantity_ordered as ordered",
        "l.quantity_received as received",
        "l.unit_price as unit_price",
        "l.pack_id as pack_id",
        "l.pack_name as pack_name",
        "l.pack_size as pack_size",
        "l.pack_price as pack_price",
        "supplier_item_packs.supplier_reference as supplier_reference",
        sql<string | null>`(${sql.raw(LINE_COST_SQL)})::text`.as("line_cost"),
      ])
      .where("l.order_id", "=", id)
      .orderBy("items.reference")
      .orderBy(sql`coalesce(l.pack_size, 0)`)
      .execute();

    return {
      ...this.summaryOf(row),
      note: row.note,
      supplierEmail: row.supplier_email,
      supplierPhone: row.supplier_phone,
      lines: lines.map((line): PurchaseOrderLineView => {
        const outstanding = subtract(
          quantityFromDatabase(line.ordered),
          quantityFromDatabase(line.received),
        );

        return {
          id: line.id,
          itemId: line.item_id,
          itemReference: line.reference,
          itemName: line.name,
          unit: line.unit,
          quantityOrdered: line.ordered,
          quantityReceived: line.received,
          quantityOutstanding: formatQuantity(outstanding),
          unitPrice: line.unit_price,
          lineCost: line.line_cost,
          packId: line.pack_id,
          pack:
            line.pack_size === null
              ? null
              : {
                  label: packLabel({ name: line.pack_name, packSize: line.pack_size }, line.unit),
                  packSize: line.pack_size,
                  packPrice: line.pack_price,
                  supplierReference: line.supplier_reference,
                  packsOrdered: packsIn(line.ordered, line.pack_size),
                  packsReceived: packsIn(line.received, line.pack_size),
                  packsOutstanding: packsIn(formatQuantity(outstanding), line.pack_size),
                },
        };
      }),
    };
  }
}
