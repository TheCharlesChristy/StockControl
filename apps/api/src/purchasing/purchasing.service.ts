import { randomUUID } from "node:crypto";

import type {
  CreatePurchaseOrderRequest,
  CreateSupplierRequest,
  OrderLineInput,
  OrderSuggestionGroupView,
  OrderSuggestionLineView,
  OrderSuggestionsResponse,
  PurchaseOrderDetailView,
  PurchaseOrderLineView,
  PurchaseOrderStatus,
  PurchaseOrderSummaryView,
  ReceiveAgainstOrderRequest,
  SetSupplierItemRequest,
  SupplierDetailView,
  SupplierItemView,
  SupplierView,
  UpdatePurchaseOrderRequest,
  UpdateSupplierRequest,
} from "@stockcontrol/contracts";
import { MAX_ORDER_LINES, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely, type Transaction } from "kysely";

import { duplicateOrRethrow } from "../inventory/catalogue-writer";
import { notFound, receiveInTransaction } from "../inventory/stock-writer";
import { listItems } from "../persistence/read-models";
import { parseMoney } from "../stock/money";
import {
  ZERO,
  formatQuantity,
  isPositive,
  parseQuantity,
  quantityFromDatabase,
  subtract,
  type Quantity,
} from "../stock/quantity";

type Database = Kysely<StockControlDatabase> | Transaction<StockControlDatabase>;

const SCHEMA = "stockcontrol";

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

/** Whole packs: 18 needed from a pack of 12 is 24. */
export function roundUpToPacks(needed: Quantity, pack: Quantity): Quantity {
  if (!isPositive(pack)) return needed;

  return (Math.ceil(needed / pack) * pack) as Quantity;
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

  public async setSupplierItem(
    supplierId: string,
    itemId: string,
    input: SetSupplierItemRequest,
  ): Promise<SupplierDetailView> {
    await this.requireSupplier(this.database, supplierId);
    const item = await this.database
      .withSchema(SCHEMA)
      .selectFrom("items")
      .select("id")
      .where("id", "=", itemId)
      .executeTakeFirst();

    if (item === undefined) throw notFound("That item");

    const pack =
      input.packSize === undefined ? null : requirePositiveQuantity(input.packSize, "packSize");
    const price = requireMoney(input.unitPrice, "unitPrice");
    const reference =
      input.supplierReference === undefined
        ? undefined
        : clean(input.supplierReference, "supplierReference", 80);

    await this.database
      .withSchema(SCHEMA)
      .insertInto("supplier_items")
      .values({
        supplier_id: supplierId,
        item_id: itemId,
        pack_size: pack === null ? "1" : formatQuantity(pack),
        unit_price: price,
        supplier_reference: reference ?? null,
      })
      .onConflict((conflict) =>
        conflict.columns(["supplier_id", "item_id"]).doUpdateSet({
          ...(pack === null ? {} : { pack_size: formatQuantity(pack) }),
          ...(input.unitPrice === undefined ? {} : { unit_price: price }),
          ...(reference === undefined ? {} : { supplier_reference: reference }),
        }),
      )
      .execute();

    return this.supplierDetailOf(this.database, supplierId);
  }

  public async removeSupplierItem(supplierId: string, itemId: string): Promise<SupplierDetailView> {
    await this.requireSupplier(this.database, supplierId);
    await this.database
      .withSchema(SCHEMA)
      .deleteFrom("supplier_items")
      .where("supplier_id", "=", supplierId)
      .where("item_id", "=", itemId)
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
        sql<string>`(select count(*) from stockcontrol.supplier_items si where si.supplier_id = suppliers.id)`.as(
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

    const items = await database
      .withSchema(SCHEMA)
      .selectFrom("supplier_items")
      .innerJoin("items", "items.id", "supplier_items.item_id")
      .select([
        "items.id as item_id",
        "items.reference as reference",
        "items.name as name",
        "items.unit as unit",
        "supplier_items.pack_size as pack_size",
        "supplier_items.unit_price as unit_price",
        "supplier_items.supplier_reference as supplier_reference",
      ])
      .where("supplier_items.supplier_id", "=", id)
      .orderBy("items.reference")
      .execute();

    return {
      ...supplier,
      items: items.map((row): SupplierItemView => ({
        itemId: row.item_id,
        itemReference: row.reference,
        itemName: row.name,
        unit: row.unit,
        packSize: row.pack_size,
        unitPrice: row.unit_price,
        supplierReference: row.supplier_reference,
      })),
    };
  }

  // -------------------------------------------------------------- suggestions

  /**
   * What is low, grouped by who to buy it from. The quantity is the gap to the
   * low-stock level, less anything already on an open order (a draft counts, so
   * raising drafts twice cannot double-order), rounded up to whole packs. An
   * item no active supplier sells goes in a group of its own so it is not lost.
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
   * Every active part below its low-stock level and who sells it cheapest. A
   * part whose gap is already covered by an open order is still returned, marked
   * covered with a quantity of nothing, so the low-stock report can list it while
   * the suggestions leave it out.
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
    const [onOrder, offers] = await Promise.all([
      this.onOrderFor(this.database, ids),
      this.cheapestSuppliers(ids),
    ]);

    return rows.map((row) => {
      const level = quantityFromDatabase(row.lowStockThreshold ?? "0");
      const available = quantityFromDatabase(row.available);
      const ordered = onOrder.get(row.id) ?? ZERO;
      const gap = subtract(subtract(level, available), ordered);
      const offer = offers.get(row.id);
      const pack = offer === undefined ? (1_000 as Quantity) : quantityFromDatabase(offer.packSize);

      return {
        supplierId: offer?.supplierId ?? null,
        supplierName: offer?.supplierName ?? null,
        covered: !isPositive(gap),
        line: {
          itemId: row.id,
          itemReference: row.reference,
          itemName: row.name,
          unit: row.unit,
          available: row.available,
          level: row.lowStockThreshold ?? "0",
          onOrder: formatQuantity(ordered),
          packSize: formatQuantity(pack),
          quantity: isPositive(gap) ? formatQuantity(roundUpToPacks(gap, pack)) : "0",
          unitPrice: offer?.unitPrice ?? null,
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

  /** Of the active suppliers that sell an item, the cheapest; a priced offer beats an unpriced one. */
  private async cheapestSuppliers(itemIds: readonly string[]): Promise<
    ReadonlyMap<
      string,
      {
        readonly supplierId: string;
        readonly supplierName: string;
        readonly packSize: string;
        readonly unitPrice: string | null;
      }
    >
  > {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("supplier_items")
      .innerJoin("suppliers", "suppliers.id", "supplier_items.supplier_id")
      .select([
        "supplier_items.item_id as item_id",
        "suppliers.id as supplier_id",
        "suppliers.name as supplier_name",
        "supplier_items.pack_size as pack_size",
        "supplier_items.unit_price as unit_price",
      ])
      .where("supplier_items.item_id", "in", [...itemIds])
      .where("suppliers.is_active", "=", true)
      .orderBy(sql`supplier_items.unit_price asc nulls last`)
      .orderBy(sql`lower(suppliers.name)`)
      .execute();

    const best = new Map<
      string,
      {
        readonly supplierId: string;
        readonly supplierName: string;
        readonly packSize: string;
        readonly unitPrice: string | null;
      }
    >();

    for (const row of rows) {
      if (!best.has(row.item_id)) {
        best.set(row.item_id, {
          supplierId: row.supplier_id,
          supplierName: row.supplier_name,
          packSize: row.pack_size,
          unitPrice: row.unit_price,
        });
      }
    }

    return best;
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
      throw refuse("lines", "Enter how many of at least one part arrived.");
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
        .select(["id", "item_id", "quantity_ordered", "quantity_received", "unit_price"])
        .where("order_id", "=", id)
        .execute();
      const now = new Date();
      const seen = new Set<string>();

      for (const entry of input.lines) {
        const line = lines.find((candidate) => candidate.item_id === entry.itemId);

        if (line === undefined) {
          throw refuse("lines", "One of those parts is not on this order.");
        }

        if (seen.has(entry.itemId)) {
          throw refuse("lines", "Each part can only appear once.");
        }

        seen.add(entry.itemId);
        const quantity = requirePositiveQuantity(entry.quantity, "quantity");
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

        const paid =
          entry.unitPrice === undefined
            ? line.unit_price
            : requireMoney(entry.unitPrice, "unitPrice");

        await receiveInTransaction(
          tx,
          {
            actorUserId: actor.userId,
            scopeActivityToActor: false,
            itemId: entry.itemId,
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
            .where("id", "=", entry.itemId)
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
    if (lines.length === 0) throw refuse("lines", "Add at least one part to the order.");

    if (lines.length > MAX_ORDER_LINES) {
      throw refuse("lines", `An order can hold at most ${String(MAX_ORDER_LINES)} parts.`);
    }

    const itemIds = lines.map((line) => line.itemId);

    if (new Set(itemIds).size !== itemIds.length) {
      throw refuse("lines", "Each part can only appear once on an order.");
    }

    const known = await tx
      .withSchema(SCHEMA)
      .selectFrom("items")
      .select("id")
      .where("id", "in", itemIds)
      .execute();

    if (known.length !== itemIds.length) throw notFound("One of those parts");

    const usual = await tx
      .withSchema(SCHEMA)
      .selectFrom("supplier_items")
      .select(["item_id", "unit_price"])
      .where("supplier_id", "=", supplierId)
      .where("item_id", "in", itemIds)
      .execute();
    const usualPrice = new Map(usual.map((row) => [row.item_id, row.unit_price]));

    /* Copied now, so a later change to the supplier's typical price cannot rewrite an order. */
    const rows = lines.map((line) => ({
      id: randomUUID(),
      order_id: orderId,
      item_id: line.itemId,
      quantity_ordered: formatQuantity(requirePositiveQuantity(line.quantity, "quantity")),
      unit_price:
        line.unitPrice === undefined
          ? (usualPrice.get(line.itemId) ?? null)
          : requireMoney(line.unitPrice, "unitPrice"),
    }));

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
        >`(select round(sum(l.quantity_ordered * l.unit_price), 4)::text from stockcontrol.purchase_order_lines l where l.order_id = purchase_orders.id and l.unit_price is not null)`.as(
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
      .selectFrom("purchase_order_lines")
      .innerJoin("items", "items.id", "purchase_order_lines.item_id")
      .select([
        "purchase_order_lines.id as id",
        "items.id as item_id",
        "items.reference as reference",
        "items.name as name",
        "items.unit as unit",
        "purchase_order_lines.quantity_ordered as ordered",
        "purchase_order_lines.quantity_received as received",
        "purchase_order_lines.unit_price as unit_price",
        sql<
          string | null
        >`round(purchase_order_lines.quantity_ordered * purchase_order_lines.unit_price, 4)::text`.as(
          "line_cost",
        ),
      ])
      .where("purchase_order_lines.order_id", "=", id)
      .orderBy("items.reference")
      .execute();

    return {
      ...this.summaryOf(row),
      note: row.note,
      supplierEmail: row.supplier_email,
      supplierPhone: row.supplier_phone,
      lines: lines.map((line): PurchaseOrderLineView => ({
        id: line.id,
        itemId: line.item_id,
        itemReference: line.reference,
        itemName: line.name,
        unit: line.unit,
        quantityOrdered: line.ordered,
        quantityReceived: line.received,
        quantityOutstanding: formatQuantity(
          subtract(quantityFromDatabase(line.ordered), quantityFromDatabase(line.received)),
        ),
        unitPrice: line.unit_price,
        lineCost: line.line_cost,
      })),
    };
  }
}
