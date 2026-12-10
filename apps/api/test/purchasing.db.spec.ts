import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { InjectOptions } from "fastify";
import type {
  ItemDetailView,
  OrderSuggestionsResponse,
  PurchaseOrderListResponse,
  PurchaseOrderResponse,
  SupplierResponse,
} from "@stockcontrol/contracts";
import {
  createMigratorDatabase,
  loadMigrationDatabaseRoles,
  loadMigratorDatabaseConfiguration,
  runMigrations,
  STOCKCONTROL_SCHEMA,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hashPassword } from "../src/auth/password";

/*
 * Run against a real PostgreSQL because the claims that matter are about
 * the ledger and about races: receiving against an order books real stock at the
 * price paid, can only be done up to what is outstanding, and never twice at once.
 */

const PASSWORD = "integration-password";

interface Actor {
  readonly id: string;
  readonly cookie: string;
}

let app: NestFastifyApplication;
let migrator: Kysely<StockControlDatabase>;
let office: Actor;
let engineer: Actor;
let valveId: string;
let filterId: string;
let fluxId: string;
let storeId: string;

const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
  migrator.withSchema(STOCKCONTROL_SCHEMA);

async function createUser(username: string, role: "Engineer" | "Office"): Promise<Actor> {
  const id = randomUUID();
  await schema()
    .insertInto("users")
    .values({
      id,
      username,
      email: `${username}@example.invalid`,
      display_name: `${username} (${role})`,
      role,
      password_hash: await hashPassword(PASSWORD),
      is_active: true,
    })
    .execute();

  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/sign-in",
    payload: { username, password: PASSWORD },
  });
  const cookie = response.cookies.find((candidate) => candidate.name === "stockcontrol.session");
  expect(cookie, response.body).toBeDefined();

  return { id, cookie: `stockcontrol.session=${cookie?.value ?? ""}` };
}

async function call<Body>(
  actor: Actor,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  url: string,
  payload?: unknown,
): Promise<{ readonly status: number; readonly body: Body }> {
  const options: InjectOptions = {
    method,
    url: `/api/v1${url}`,
    headers: { cookie: actor.cookie },
    ...(payload === undefined ? {} : { payload: payload as NonNullable<InjectOptions["payload"]> }),
  };
  const response = await app.inject(options);

  return { status: response.statusCode, body: JSON.parse(response.body) as Body };
}

const makeSupplier = async (name: string): Promise<string> => {
  const response = await call<SupplierResponse>(office, "POST", "/suppliers", { name });
  expect(response.status, JSON.stringify(response.body)).toBe(201);

  return response.body.supplier.id;
};

const addPack = async (
  supplierId: string,
  itemId: string,
  body: { readonly name?: string; readonly packSize: string; readonly packPrice?: string },
): Promise<string> => {
  const before = (
    await call<SupplierResponse>(office, "GET", `/suppliers/${supplierId}`)
  ).body.supplier.items
    .flatMap((item) => item.packs)
    .map((pack) => pack.id);
  const response = await call<SupplierResponse>(
    office,
    "POST",
    `/suppliers/${supplierId}/items/${itemId}/packs`,
    body,
  );
  expect(response.status, JSON.stringify(response.body)).toBe(201);

  return (
    response.body.supplier.items
      .flatMap((item) => item.packs)
      .find((pack) => !before.includes(pack.id))?.id ?? ""
  );
};

const suggestions = async (): Promise<OrderSuggestionsResponse> =>
  (await call<OrderSuggestionsResponse>(office, "GET", "/purchasing/suggestions")).body;

const levelAt = async (itemId: string): Promise<string> =>
  (
    await schema()
      .selectFrom("stock_levels")
      .select("quantity")
      .where("item_id", "=", itemId)
      .where("location_id", "=", storeId)
      .executeTakeFirst()
  )?.quantity ?? "0";

describe("suppliers and purchase orders", () => {
  let screwfix: string;
  let draftId: string;

  beforeAll(async () => {
    const { createApiApplication } = await import("../src/bootstrap");

    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });

    for (const table of [
      "recognition_feedback",
      "stock_capture_entries",
      "item_visual_examples",
      "stock_recognition_jobs",
      "stock_recognition_candidates",
      "stock_recognition_images",
      "stock_recognition_sessions",
      "stock_capture_batches",
      "purchase_order_lines",
      "purchase_orders",
      "supplier_item_packs",
      "suppliers",
      "job_finish_lines",
      "job_finishes",
      "transactions",
      "stock_requests",
      "reservations",
      "stock_levels",
      "item_photos",
      "van_levels",
      "van_assignments",
      "items",
      "job_assignments",
      "locations",
      "jobs",
      "alerts",
      "alert_preferences",
      "security_events",
      "audit_events",
      "sessions",
      "users",
    ] as const) {
      await schema().deleteFrom(table).execute();
    }

    app = await createApiApplication();
    office = await createUser("buy.office", "Office");
    engineer = await createUser("buy.engineer", "Engineer");

    storeId = randomUUID();
    await schema()
      .insertInto("locations")
      .values({
        id: storeId,
        code: "PU-STORE",
        name: "Purchasing test store",
        kind: "Store",
        job_id: null,
        is_active: true,
        map_id: null,
        geometry: null,
        derived_parent_id: null,
      })
      .execute();

    const makeItem = async (
      reference: string,
      name: string,
      level: string | null,
      onHand: string,
    ): Promise<string> => {
      const id = randomUUID();
      await schema()
        .insertInto("items")
        .values({
          id,
          reference,
          name,
          unit: "ea",
          barcode: null,
          part_number: null,
          low_stock_threshold: level,
          is_active: true,
        })
        .execute();
      await call(office, "POST", "/stock/receive", {
        itemId: id,
        locationId: storeId,
        quantity: onHand,
      });

      return id;
    };

    valveId = await makeItem("PU-0001", "Isolating valve", "20", "2");
    filterId = await makeItem("PU-0002", "Boiler filter", "6", "0.001");
    fluxId = await makeItem("PU-0003", "Flux 100g", "12", "3");
    screwfix = await makeSupplier("Screwfix Trade");
  });

  afterAll(async () => {
    /* Other specs delete users and items, which these tables would otherwise block. */
    for (const table of [
      "purchase_order_lines",
      "purchase_orders",
      "supplier_item_packs",
      "suppliers",
    ] as const) {
      await schema().deleteFrom(table).execute();
    }
    await app.close();
    await migrator.destroy();
  });

  it("keeps supplier names unique whatever the capitals, and keeps engineers out", async () => {
    const again = await call(office, "POST", "/suppliers", { name: "SCREWFIX trade" });
    expect(again.status).toBe(422);

    for (const [method, url] of [
      ["GET", "/suppliers"],
      ["GET", "/purchase-orders"],
      ["GET", "/purchasing/suggestions"],
    ] as const) {
      expect((await call(engineer, method, url)).status, url).toBe(403);
    }

    expect((await call(engineer, "POST", "/suppliers", { name: "Nope" })).status).toBe(403);
  });

  it("recommends the cheapest way to cover the gap, and lists parts nobody sells", async () => {
    const twelve = await addPack(screwfix, valveId, {
      name: "Box",
      packSize: "12",
      packPrice: "37.20",
    });
    const single = await addPack(screwfix, valveId, { packSize: "1", packPrice: "3.50" });
    await addPack(screwfix, filterId, { packSize: "1", packPrice: "11.90" });

    const { groups } = await suggestions();
    const named = groups.find((group) => group.supplierId === screwfix);
    const unsold = groups.find((group) => group.supplierId === null);
    const valve = named?.lines.find((line) => line.itemId === valveId);

    /*
     * Level 20, have 2: 18 short. Two boxes (24 for 74.40) and eighteen singles
     * (63.00) both cover it, but one box and six singles is cheaper than either:
     * 58.20. The box is the better price each, which is not what decides it.
     */
    expect(valve).toMatchObject({ available: "2.000", level: "20.000", short: "18.000" });
    expect(valve?.options[0]).toMatchObject({
      kind: "cheapest",
      supplierId: screwfix,
      units: "18.000",
      cost: "58.2000",
      lines: [
        { packId: single, packs: "6" },
        { packId: twelve, packs: "1" },
      ],
    });
    expect(valve?.options.map((option) => [option.kind, option.cost])).toEqual([
      ["cheapest", "58.2000"],
      ["onePackType", "63.0000"],
      ["bestEach", "74.4000"],
    ]);
    expect(valve?.packs.map((pack) => pack.label)).toEqual(["Single", "Box of 12"]);
    expect(valve?.packs.map((pack) => pack.eachPrice)).toEqual(["3.5000", "3.1000"]);

    const filter = named?.lines.find((line) => line.itemId === filterId);
    expect(filter?.options[0]).toMatchObject({ units: "6.000", cost: "71.4000" });
    expect(unsold?.lines.map((line) => line.itemId)).toEqual([fluxId]);
    expect(unsold?.lines[0]?.options).toEqual([]);
  });

  it("puts the recommendation in the low-stock report in words", async () => {
    const response = await call<{
      report: {
        columns: readonly { key: string }[];
        rows: readonly (readonly string[])[];
      };
    }>(office, "GET", "/reports/low-stock");
    const column = (key: string): number =>
      response.body.report.columns.findIndex((candidate) => candidate.key === key);
    const row = response.body.report.rows.find(
      (candidate) => candidate[column("item")] === "PU-0001",
    );

    expect(row?.[column("supplier")]).toBe("Screwfix Trade");
    expect(row?.[column("order")]).toBe("6 × Single + 1 × Box of 12");
    expect(row?.[column("cost")]).toBe("58.2000");
  });

  it("leaves it to the person: nothing is ordered until it is asked for", async () => {
    expect(
      (await call<PurchaseOrderListResponse>(office, "GET", "/purchase-orders")).body.orders,
    ).toEqual([]);
  });

  it("will not let a price be rounded silently, or a pack size repeat", async () => {
    const bad = await call(office, "POST", `/suppliers/${screwfix}/items/${valveId}/packs`, {
      packSize: "5",
      packPrice: "3.123456",
    });
    expect(bad.status).toBe(422);

    const again = await call<{ errors?: unknown }>(
      office,
      "POST",
      `/suppliers/${screwfix}/items/${valveId}/packs`,
      { packSize: "12", packPrice: "30" },
    );
    expect(again.status).toBe(422);
    expect(JSON.stringify(again.body)).toContain("already has a pack of that size");

    expect(
      (
        await call(office, "POST", `/suppliers/${screwfix}/items/${valveId}/packs`, {
          packSize: "0",
        })
      ).status,
    ).toBe(422);
  });

  it("raises drafts from chosen packs, and then stops suggesting what is on order", async () => {
    const { groups } = await suggestions();
    const group = groups.find((candidate) => candidate.supplierId === screwfix);
    const lines = (group?.lines ?? []).flatMap((line) => line.options[0]?.lines ?? []);
    const created = await call<PurchaseOrderListResponse>(
      office,
      "POST",
      "/purchase-orders/batch",
      { orders: [{ supplierId: screwfix, lines }] },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const [order] = created.body.orders;
    expect(order).toMatchObject({ status: "Draft", lineCount: 3, supplierName: "Screwfix Trade" });
    expect(order?.reference).toMatch(/^PO-\d{4}$/u);
    /* 37.20 + 6 x 3.50 + 6 x 11.90 */
    expect(order?.totalCost).toBe("129.6000");
    draftId = order?.id ?? "";

    const after = await suggestions();
    expect(after.groups.find((candidate) => candidate.supplierId === screwfix)).toBeUndefined();

    const detail = (await call<PurchaseOrderResponse>(office, "GET", `/purchase-orders/${draftId}`))
      .body.order;
    const box = detail.lines.find((line) => line.pack?.label === "Box of 12");
    expect(box).toMatchObject({
      itemId: valveId,
      quantityOrdered: "12.000",
      unitPrice: "3.1000",
      lineCost: "37.2000",
      pack: { packsOrdered: "1.000", packPrice: "37.2000", packSize: "12.000" },
    });
    /* The same part twice, once for each size, in the order's lines. */
    expect(detail.lines.filter((line) => line.itemId === valveId)).toHaveLength(2);
  });

  it("keeps an order's own copy of the price when the supplier's list changes", async () => {
    const supplier = (await call<SupplierResponse>(office, "GET", `/suppliers/${screwfix}`)).body
      .supplier;
    const pack = supplier.items
      .find((item) => item.itemId === valveId)
      ?.packs.find((candidate) => candidate.label === "Box of 12");
    const changed = await call(office, "PATCH", `/suppliers/${screwfix}/packs/${pack?.id ?? ""}`, {
      packPrice: "40",
    });
    expect(changed.status).toBe(200);

    const detail = (await call<PurchaseOrderResponse>(office, "GET", `/purchase-orders/${draftId}`))
      .body.order;
    expect(detail.lines.find((line) => line.pack?.label === "Box of 12")?.pack?.packPrice).toBe(
      "37.2000",
    );

    await call(office, "PATCH", `/suppliers/${screwfix}/packs/${pack?.id ?? ""}`, {
      packPrice: "37.20",
    });
  });

  it("lets a draft be changed but not one that has been sent", async () => {
    const supplier = (await call<SupplierResponse>(office, "GET", `/suppliers/${screwfix}`)).body
      .supplier;
    const packOf = (itemId: string, label: string): string =>
      supplier.items
        .find((item) => item.itemId === itemId)
        ?.packs.find((pack) => pack.label === label)?.id ?? "";

    const edited = await call<PurchaseOrderResponse>(
      office,
      "PATCH",
      `/purchase-orders/${draftId}`,
      {
        note: "Deliver to the yard",
        lines: [
          { packId: packOf(valveId, "Box of 12"), packs: "2" },
          { packId: packOf(filterId, "Single"), packs: "6", packPrice: "12" },
        ],
      },
    );
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.order.note).toBe("Deliver to the yard");
    /* 2 boxes of 12 at 37.20 + 6 filters at 12.00 */
    expect(edited.body.order.totalCost).toBe("146.4000");

    const sent = await call<PurchaseOrderResponse>(
      office,
      "POST",
      `/purchase-orders/${draftId}/send`,
    );
    expect(sent.body.order.status).toBe("Sent");
    expect(sent.body.order.sentAt).not.toBeNull();

    const late = await call(office, "PATCH", `/purchase-orders/${draftId}`, { note: "Too late" });
    expect(late.status).toBe(422);
    expect((await call(office, "POST", `/purchase-orders/${draftId}/send`)).status).toBe(422);
  });

  it("books a delivery in per line, in packs, at the price paid, until the order is complete", async () => {
    const order = (await call<PurchaseOrderResponse>(office, "GET", `/purchase-orders/${draftId}`))
      .body.order;
    const valveLine = order.lines.find((line) => line.itemId === valveId)?.id ?? "";
    const filterLine = order.lines.find((line) => line.itemId === filterId)?.id ?? "";

    const tooMany = await call(office, "POST", `/purchase-orders/${draftId}/receive`, {
      locationId: storeId,
      lines: [{ lineId: valveLine, quantity: "3" }],
    });
    expect(tooMany.status).toBe(422);
    const half = await call(office, "POST", `/purchase-orders/${draftId}/receive`, {
      locationId: storeId,
      lines: [{ lineId: valveLine, quantity: "1.5" }],
    });
    expect(half.status).toBe(422);
    expect(await levelAt(valveId)).toBe("2.000");

    const first = await call<PurchaseOrderResponse>(
      office,
      "POST",
      `/purchase-orders/${draftId}/receive`,
      {
        locationId: storeId,
        /* 2 boxes of 12 at 38.40 a box: 24 units at 3.20 each. */
        lines: [
          { lineId: valveLine, quantity: "2", price: "38.40" },
          { lineId: filterLine, quantity: "4" },
        ],
      },
    );
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.order.status).toBe("PartReceived");
    expect(await levelAt(valveId)).toBe("26.000");
    expect(first.body.order.lines.find((line) => line.itemId === valveId)?.pack).toMatchObject({
      packsReceived: "2.000",
      packsOutstanding: "0.000",
    });

    const valve = (await call<{ item: ItemDetailView }>(office, "GET", `/items/${valveId}`)).body
      .item;
    /* What was paid, per unit, not what the order said, becomes the last-paid cost. */
    expect(valve.cost).toMatchObject({
      lastPaidCost: "3.2000",
      lastPaidReference: first.body.order.reference,
    });

    const ledger = await schema()
      .selectFrom("transactions")
      .select(["unit_cost", "reason", "quantity"])
      .where("item_id", "=", valveId)
      .where("kind", "=", "Receive")
      .where("reason", "is not", null)
      .execute();
    expect(ledger).toEqual([
      {
        unit_cost: "3.2000",
        quantity: "24.000",
        reason: `Received against ${first.body.order.reference}`,
      },
    ]);

    const second = await call<PurchaseOrderResponse>(
      office,
      "POST",
      `/purchase-orders/${draftId}/receive`,
      {
        locationId: storeId,
        lines: [{ lineId: filterLine, quantity: "2" }],
      },
    );
    expect(second.body.order.status).toBe("Received");

    const again = await call(office, "POST", `/purchase-orders/${draftId}/receive`, {
      locationId: storeId,
      lines: [{ lineId: filterLine, quantity: "1" }],
    });
    expect(again.status).toBe(422);
    expect((await call(office, "POST", `/purchase-orders/${draftId}/cancel`)).status).toBe(422);
  });

  /*
   * Two people pressing Receive on the same delivery must not both succeed. The
   * order row is locked, so the second sees the first's receipt and is refused.
   */
  it("lets only one of two simultaneous receipts through", async () => {
    const flux = await addPack(screwfix, fluxId, { packSize: "10", packPrice: "22" });
    const created = await call<PurchaseOrderResponse>(office, "POST", "/purchase-orders", {
      supplierId: screwfix,
      lines: [{ packId: flux, packs: "1" }],
    });
    const id = created.body.order.id;
    const lineId = created.body.order.lines[0]?.id ?? "";
    await call(office, "POST", `/purchase-orders/${id}/send`);
    const before = await levelAt(fluxId);

    const results = await Promise.all(
      [0, 1].map(() =>
        call(office, "POST", `/purchase-orders/${id}/receive`, {
          locationId: storeId,
          lines: [{ lineId, quantity: "1" }],
        }),
      ),
    );

    expect(results.map((result) => result.status).sort()).toEqual([201, 422]);
    expect(Number(await levelAt(fluxId)) - Number(before)).toBe(10);
  });

  it("stops waiting on a cancelled order and no longer counts it as on its way", async () => {
    const supplier = (await call<SupplierResponse>(office, "GET", `/suppliers/${screwfix}`)).body
      .supplier;
    const single = supplier.items.find((item) => item.itemId === filterId)?.packs[0]?.id ?? "";
    const created = await call<PurchaseOrderResponse>(office, "POST", "/purchase-orders", {
      supplierId: screwfix,
      lines: [{ packId: single, packs: "30" }],
    });
    const id = created.body.order.id;
    const lineId = created.body.order.lines[0]?.id ?? "";
    const groupWithOrder = (await suggestions()).groups.flatMap((group) => group.lines);
    expect(groupWithOrder.find((line) => line.itemId === filterId)).toBeUndefined();

    const cancelled = await call<PurchaseOrderResponse>(
      office,
      "POST",
      `/purchase-orders/${id}/cancel`,
    );
    expect(cancelled.body.order.status).toBe("Cancelled");
    expect(
      (
        await call(office, "POST", `/purchase-orders/${id}/receive`, {
          locationId: storeId,
          lines: [{ lineId, quantity: "1" }],
        })
      ).status,
    ).toBe(422);
  });

  it("refuses an order with nothing on it, a pack twice, another supplier's pack or part packs", async () => {
    const supplier = (await call<SupplierResponse>(office, "GET", `/suppliers/${screwfix}`)).body
      .supplier;
    const flux = supplier.items.find((item) => item.itemId === fluxId)?.packs[0]?.id ?? "";

    expect(
      (await call(office, "POST", "/purchase-orders", { supplierId: screwfix, lines: [] })).status,
    ).toBe(422);
    expect(
      (
        await call(office, "POST", "/purchase-orders", {
          supplierId: screwfix,
          lines: [
            { packId: flux, packs: "1" },
            { packId: flux, packs: "2" },
          ],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call(office, "POST", "/purchase-orders", {
          supplierId: screwfix,
          lines: [{ packId: flux, packs: "1.5" }],
        })
      ).status,
    ).toBe(422);

    const archived = await makeSupplier("Archived Ltd");
    const other = await addPack(archived, fluxId, { packSize: "1", packPrice: "2" });
    await call(office, "PATCH", `/suppliers/${archived}`, { isActive: false });
    expect(
      (
        await call(office, "POST", "/purchase-orders", {
          supplierId: archived,
          lines: [{ packId: other, packs: "1" }],
        })
      ).status,
    ).toBe(422);
    /* A pack belongs to one supplier. */
    expect(
      (
        await call(office, "POST", "/purchase-orders", {
          supplierId: screwfix,
          lines: [{ packId: other, packs: "1" }],
        })
      ).status,
    ).toBe(422);
  });

  it("forgets a part when its last pack is removed", async () => {
    const supplier = await makeSupplier("Briefly Ltd");
    const first = await addPack(supplier, fluxId, { packSize: "1" });
    const second = await addPack(supplier, fluxId, {
      name: "Case",
      packSize: "24",
      packPrice: "30",
    });

    const before = (await call<SupplierResponse>(office, "GET", `/suppliers/${supplier}`)).body
      .supplier;
    expect(before).toMatchObject({ itemCount: 1 });
    expect(before.items[0]).toMatchObject({ bestEachPrice: "1.2500" });

    await call(office, "DELETE", `/suppliers/${supplier}/packs/${first}`);
    await call(office, "DELETE", `/suppliers/${supplier}/packs/${second}`);
    const after = (await call<SupplierResponse>(office, "GET", `/suppliers/${supplier}`)).body
      .supplier;
    expect(after).toMatchObject({ itemCount: 0, items: [] });
  });
});
