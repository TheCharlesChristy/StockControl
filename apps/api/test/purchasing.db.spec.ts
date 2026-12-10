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
      "supplier_items",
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
      "supplier_items",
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

  it("suggests an order rounded up to whole packs, and lists parts nobody sells", async () => {
    await call(office, "PUT", `/suppliers/${screwfix}/items/${valveId}`, {
      packSize: "12",
      unitPrice: "3.10",
    });
    await call(office, "PUT", `/suppliers/${screwfix}/items/${filterId}`, {
      packSize: "1",
      unitPrice: "11.90",
    });

    const { groups } = await suggestions();
    const named = groups.find((group) => group.supplierId === screwfix);
    const unsold = groups.find((group) => group.supplierId === null);

    /* Level 20, have 2: a gap of 18 from packs of 12 is two packs, 24. */
    expect(named?.lines.find((line) => line.itemId === valveId)).toMatchObject({
      available: "2.000",
      level: "20.000",
      quantity: "24.000",
      packSize: "12.000",
      unitPrice: "3.1000",
    });
    expect(named?.lines.find((line) => line.itemId === filterId)?.quantity).toBe("6.000");
    expect(unsold?.lines.map((line) => line.itemId)).toEqual([fluxId]);
  });

  it("will not let a price be rounded silently", async () => {
    const bad = await call(office, "PUT", `/suppliers/${screwfix}/items/${valveId}`, {
      unitPrice: "3.123456",
    });
    expect(bad.status).toBe(422);
  });

  it("raises drafts, and then stops suggesting what is already on order", async () => {
    const { groups } = await suggestions();
    const group = groups.find((candidate) => candidate.supplierId === screwfix);
    const created = await call<PurchaseOrderListResponse>(
      office,
      "POST",
      "/purchase-orders/batch",
      {
        orders: [
          {
            supplierId: screwfix,
            lines: (group?.lines ?? []).map((line) => ({
              itemId: line.itemId,
              quantity: line.quantity,
            })),
          },
        ],
      },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const [order] = created.body.orders;
    expect(order).toMatchObject({ status: "Draft", lineCount: 2, supplierName: "Screwfix Trade" });
    expect(order?.reference).toMatch(/^PO-\d{4}$/u);
    /* 24 x 3.10 + 6 x 11.90 */
    expect(order?.totalCost).toBe("145.8000");
    draftId = order?.id ?? "";

    const after = await suggestions();
    expect(after.groups.find((candidate) => candidate.supplierId === screwfix)).toBeUndefined();
  });

  it("lets a draft be changed but not one that has been sent", async () => {
    const edited = await call<PurchaseOrderResponse>(
      office,
      "PATCH",
      `/purchase-orders/${draftId}`,
      {
        note: "Deliver to the yard",
        lines: [
          { itemId: valveId, quantity: "24" },
          { itemId: filterId, quantity: "6", unitPrice: "12" },
        ],
      },
    );
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.order.note).toBe("Deliver to the yard");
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

  it("books a delivery in at the price paid, in parts, until the order is complete", async () => {
    const tooMany = await call(office, "POST", `/purchase-orders/${draftId}/receive`, {
      locationId: storeId,
      lines: [{ itemId: valveId, quantity: "25" }],
    });
    expect(tooMany.status).toBe(422);
    expect(await levelAt(valveId)).toBe("2.000");

    const first = await call<PurchaseOrderResponse>(
      office,
      "POST",
      `/purchase-orders/${draftId}/receive`,
      {
        locationId: storeId,
        lines: [
          { itemId: valveId, quantity: "24", unitPrice: "3.20" },
          { itemId: filterId, quantity: "4" },
        ],
      },
    );
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.order.status).toBe("PartReceived");
    expect(await levelAt(valveId)).toBe("26.000");

    const valve = (await call<{ item: ItemDetailView }>(office, "GET", `/items/${valveId}`)).body
      .item;
    /* What was paid, not what the order said, becomes the last-paid cost. */
    expect(valve.cost).toMatchObject({
      lastPaidCost: "3.2000",
      lastPaidReference: first.body.order.reference,
    });

    const ledger = await schema()
      .selectFrom("transactions")
      .select(["unit_cost", "reason"])
      .where("item_id", "=", valveId)
      .where("kind", "=", "Receive")
      .where("reason", "is not", null)
      .execute();
    expect(ledger).toEqual([
      { unit_cost: "3.2000", reason: `Received against ${first.body.order.reference}` },
    ]);

    const second = await call<PurchaseOrderResponse>(
      office,
      "POST",
      `/purchase-orders/${draftId}/receive`,
      {
        locationId: storeId,
        lines: [{ itemId: filterId, quantity: "2" }],
      },
    );
    expect(second.body.order.status).toBe("Received");

    const again = await call(office, "POST", `/purchase-orders/${draftId}/receive`, {
      locationId: storeId,
      lines: [{ itemId: filterId, quantity: "1" }],
    });
    expect(again.status).toBe(422);
    expect((await call(office, "POST", `/purchase-orders/${draftId}/cancel`)).status).toBe(422);
  });

  /*
   * Two people pressing Receive on the same delivery must not both succeed. The
   * order row is locked, so the second sees the first's receipt and is refused.
   */
  it("lets only one of two simultaneous receipts through", async () => {
    const created = await call<PurchaseOrderResponse>(office, "POST", "/purchase-orders", {
      supplierId: screwfix,
      lines: [{ itemId: fluxId, quantity: "10", unitPrice: "2.2" }],
    });
    const id = created.body.order.id;
    await call(office, "POST", `/purchase-orders/${id}/send`);
    const before = await levelAt(fluxId);

    const results = await Promise.all(
      [0, 1].map(() =>
        call(office, "POST", `/purchase-orders/${id}/receive`, {
          locationId: storeId,
          lines: [{ itemId: fluxId, quantity: "10" }],
        }),
      ),
    );

    expect(results.map((result) => result.status).sort()).toEqual([201, 422]);
    expect(Number(await levelAt(fluxId)) - Number(before)).toBe(10);
  });

  it("stops waiting on a cancelled order and no longer counts it as on its way", async () => {
    const created = await call<PurchaseOrderResponse>(office, "POST", "/purchase-orders", {
      supplierId: screwfix,
      lines: [{ itemId: filterId, quantity: "30" }],
    });
    const id = created.body.order.id;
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
          lines: [{ itemId: filterId, quantity: "1" }],
        })
      ).status,
    ).toBe(422);
  });

  it("refuses an order with no parts, a repeated part, or an archived supplier", async () => {
    expect(
      (await call(office, "POST", "/purchase-orders", { supplierId: screwfix, lines: [] })).status,
    ).toBe(422);
    expect(
      (
        await call(office, "POST", "/purchase-orders", {
          supplierId: screwfix,
          lines: [
            { itemId: fluxId, quantity: "1" },
            { itemId: fluxId, quantity: "2" },
          ],
        })
      ).status,
    ).toBe(422);

    const archived = await makeSupplier("Archived Ltd");
    await call(office, "PATCH", `/suppliers/${archived}`, { isActive: false });
    expect(
      (
        await call(office, "POST", "/purchase-orders", {
          supplierId: archived,
          lines: [{ itemId: fluxId, quantity: "1" }],
        })
      ).status,
    ).toBe(422);
  });
});
