import { randomUUID } from "node:crypto";

import type {
  CreateItemRequest,
  CreatePurchaseOrderRequest,
  LocationView,
  PurchaseOrderDetailView,
  PurchaseOrderResponse,
  ReceiveAgainstOrderRequest,
  StockOperationResponse,
  SupplierResponse,
  UserRole,
} from "@stockcontrol/contracts";
import {
  createRuntimeDatabase,
  loadRuntimeDatabaseConfiguration,
  STOCKCONTROL_SCHEMA,
} from "@stockcontrol/platform-database";

import { hashPassword } from "../auth/password";
import { buildSeedItems } from "./catalogue";
import { DemoApiError, DemoClient } from "./demo-client";
import { assertDemoDataAllowed } from "./demo-guard";
import { demoInvoicePng } from "./demo-invoice-image";

/**
 * Adds a lived-in set of demo records to a running installation, for recordings
 * and training videos. It only ever adds: nothing is deleted or changed, so a
 * copy with real accounts and real stock keeps them. Everything is created
 * through the API's own routes, signed in as four demo users, so the figures
 * obey the same rules as real use. Run it where the API runs (see
 * docs/operations/demo-data.md).
 */

const PASSWORD = "demo-password";
const DEMO_USERS: ReadonlyArray<{
  readonly username: string;
  readonly displayName: string;
  readonly role: UserRole;
}> = [
  { username: "demo.admin", displayName: "Dana Admin", role: "Admin" },
  { username: "demo.office", displayName: "Olly Office", role: "Office" },
  { username: "demo.engineer1", displayName: "Sam Fitter", role: "Engineer" },
  { username: "demo.engineer2", displayName: "Priya Pipes", role: "Engineer" },
];

interface Id {
  readonly id: string;
}

const log = (event: string, fields: Record<string, unknown> = {}): void => {
  process.stdout.write(`${JSON.stringify({ event: `demo.${event}`, ...fields })}\n`);
};

const quantity = (value: number): string => String(value);

async function addUsers(): Promise<boolean> {
  const database = createRuntimeDatabase(loadRuntimeDatabaseConfiguration());
  const schema = database.withSchema(STOCKCONTROL_SCHEMA);

  try {
    const existing = await schema
      .selectFrom("users")
      .select("username")
      .where(
        "username",
        "in",
        DEMO_USERS.map((user) => user.username),
      )
      .execute();

    if (existing.length > 0 && !process.argv.includes("--again")) {
      return false;
    }

    const passwordHash = await hashPassword(PASSWORD);
    const have = new Set(existing.map((row) => row.username));

    for (const user of DEMO_USERS.filter((candidate) => !have.has(candidate.username))) {
      await schema
        .insertInto("users")
        .values({
          id: randomUUID(),
          username: user.username,
          email: `${user.username}@example.com`,
          display_name: user.displayName,
          role: user.role,
          password_hash: passwordHash,
          is_active: true,
        })
        .execute();
    }

    return true;
  } finally {
    await database.destroy();
  }
}

const main = async (): Promise<void> => {
  assertDemoDataAllowed(process.env);

  const port = process.env["PORT"] ?? "3000";
  const origin = process.env["PUBLIC_APP_ORIGIN"] ?? "http://localhost:5173";
  const base = `http://127.0.0.1:${port}`;

  if (!(await addUsers())) {
    log("skipped", {
      reason:
        "The demo users already exist, so demo data was loaded before. Add --again to load another set.",
    });
    return;
  }

  const admin = new DemoClient(base, origin);
  const office = new DemoClient(base, origin);
  const sam = new DemoClient(base, origin);
  const priya = new DemoClient(base, origin);
  await Promise.all([
    admin.signIn("demo.admin", PASSWORD),
    office.signIn("demo.office", PASSWORD),
    sam.signIn("demo.engineer1", PASSWORD),
    priya.signIn("demo.engineer2", PASSWORD),
  ]);

  const users = await admin.call<{ users: ReadonlyArray<Id & { username: string }> }>(
    "GET",
    "/users",
  );
  const userId = (username: string): string => {
    const found = users.users.find((user) => user.username === username);
    if (found === undefined) {
      throw new Error(`Demo user ${username} was not found after sign-in.`);
    }
    return found.id;
  };

  /* ---- Places: only the stores that already exist are used. */
  const { locations } = await office.call<{ locations: readonly LocationView[] }>(
    "GET",
    "/locations",
  );
  const stores = locations.filter((place) => place.kind === "Store" && place.isActive);
  if (stores.length === 0) {
    throw new Error("There is no store to put stock in. Add a store on the Locations page first.");
  }
  const store = (n: number): LocationView => stores[n % stores.length]!;

  /* ---- Parts and stock. */
  const catalogue = buildSeedItems()
    .filter((_, index) => index % 5 === 0)
    .slice(0, 44);
  const parts: Array<Id & { name: string; unit: string; low: number | null }> = [];
  for (const [index, seedItem] of catalogue.entries()) {
    const low = index % 4 === 0 ? 10 + (index % 3) * 10 : null;
    const body: CreateItemRequest = {
      name: seedItem.name,
      unit: seedItem.unit,
      ...(low === null ? {} : { lowStockThreshold: quantity(low) }),
      unitCost: (1.2 + ((index * 37) % 90) / 10).toFixed(2),
    };
    const { item } = await office.call<{ item: Id }>("POST", "/items", body);
    parts.push({ id: item.id, name: seedItem.name, unit: seedItem.unit, low });
  }
  log("parts", { count: parts.length });

  for (const [index, part] of parts.entries()) {
    /* Every fifth low-stock part is left under its minimum, so Low stock and Reorder have content. */
    const received =
      part.low !== null && index % 8 === 0 ? Math.max(1, part.low - 4) : 40 + ((index * 13) % 160);
    await office.call<StockOperationResponse>("POST", "/stock/receive", {
      itemId: part.id,
      locationId: store(index).id,
      quantity: quantity(received),
    });
  }
  if (stores.length > 1) {
    for (const part of parts.slice(0, 8)) {
      await office.call("POST", "/stock/transfer", {
        itemId: part.id,
        fromLocationId: store(parts.indexOf(part)).id,
        toLocationId: store(parts.indexOf(part) + 1).id,
        quantity: "5",
      });
    }
  }
  log("stock", {});

  /* ---- Jobs, reservations, book-outs, finishing and sign-off. */
  const sam1 = userId("demo.engineer1");
  const priya1 = userId("demo.engineer2");
  const jobDefs: ReadonlyArray<{ name: string; customer: string; engineer: string }> = [
    { name: "Boiler replacement", customer: "Mrs Hargreaves, 14 Elm Road", engineer: sam1 },
    { name: "Bathroom refit", customer: "Patel household, 3 Mill Lane", engineer: priya1 },
    { name: "Radiator swap, first floor", customer: "Dunmore Dental Practice", engineer: sam1 },
    { name: "Leak repair, kitchen", customer: "Mr Okafor, 27 High Street", engineer: priya1 },
    { name: "New shower install", customer: "Brookside Care Home", engineer: sam1 },
  ];
  const jobs: Id[] = [];
  for (const def of jobDefs) {
    const { job } = await admin.call<{ job: Id }>("POST", "/jobs", {
      name: def.name,
      customer: def.customer,
    });
    await admin.call("POST", `/jobs/${job.id}/assignments`, { userId: def.engineer });
    jobs.push(job);
  }
  for (const [jobIndex, job] of jobs.entries()) {
    for (const part of parts.slice(10 + jobIndex * 4, 13 + jobIndex * 4)) {
      await office.call("POST", `/jobs/${job.id}/reservations`, {
        itemId: part.id,
        quantity: quantity(3 + jobIndex),
      });
    }
  }
  /* Jobs 0 to 2 have stock collected to site; job 0 is finished, job 1 signed off, job 2 still open. */
  for (const [jobIndex, job] of jobs.slice(0, 3).entries()) {
    const engineer = jobIndex === 1 ? priya : sam;
    for (const part of parts.slice(10 + jobIndex * 4, 12 + jobIndex * 4)) {
      await engineer.call("POST", `/jobs/${job.id}/book-out`, {
        itemId: part.id,
        sourceLocationId: store(parts.indexOf(part)).id,
        quantity: "2",
      });
    }
  }
  for (const [jobIndex, job] of jobs.slice(0, 2).entries()) {
    const engineer = jobIndex === 1 ? priya : sam;
    const detail = await engineer.call<{
      job: { jobSiteStock: ReadonlyArray<{ itemId?: string; quantity: string }> };
    }>("GET", `/jobs/${job.id}`);
    await engineer.call("POST", `/jobs/${job.id}/finish`, {
      lines: detail.job.jobSiteStock.flatMap((line) =>
        line.itemId === undefined
          ? []
          : [{ itemId: line.itemId, used: line.quantity, putBack: "0" }],
      ),
    });
  }
  await office.call("POST", `/jobs/${jobs[1]!.id}/close`);
  log("jobs", { count: jobs.length });

  /* ---- Stock requests. */
  const asks = [
    { who: sam, part: parts[3]!, qty: 12, note: "Running low on the van" },
    { who: priya, part: parts[7]!, qty: 20, note: "Need these for tomorrow's bathroom job" },
    { who: sam, part: parts[15]!, qty: 6, note: "" },
  ];
  const requests: Id[] = [];
  for (const ask of asks) {
    const { request } = await ask.who.call<{ request: Id }>("POST", "/stock-requests", {
      itemId: ask.part.id,
      quantity: quantity(ask.qty),
      ...(ask.note === "" ? {} : { note: ask.note }),
    });
    requests.push(request);
  }
  await office.call("POST", `/stock-requests/${requests[0]!.id}/approve`, {
    sourceLocationId: store(parts.indexOf(asks[0]!.part)).id,
  });
  log("requests", { count: requests.length });

  /* ---- Vans. */
  for (const [index, def] of [
    { name: "Van 1 (Sam)", driver: sam1 },
    { name: "Van 2 (Priya)", driver: priya1 },
  ].entries()) {
    const { van } = await admin.call<{ van: Id & { code: string } }>("POST", "/vans", {
      name: def.name,
    });
    await admin.call("PUT", `/vans/${van.id}/drivers`, { userIds: [def.driver] });
    await admin.call("PUT", `/vans/${van.id}/levels`, {
      levels: parts.slice(20 + index * 6, 26 + index * 6).map((part) => ({
        itemId: part.id,
        level: "10",
      })),
    });
    const place = (
      await office.call<{ locations: readonly LocationView[] }>("GET", "/locations")
    ).locations.find((candidate) => candidate.kind === "Van" && candidate.code === van.code);
    if (place !== undefined) {
      for (const part of parts.slice(20 + index * 6, 24 + index * 6)) {
        await office.call("POST", "/stock/transfer", {
          itemId: part.id,
          fromLocationId: store(parts.indexOf(part)).id,
          toLocationId: place.id,
          quantity: "6",
        });
      }
    }
  }
  log("vans", {});

  /* ---- Suppliers, orders and invoices. */
  const supplierDefs = [
    { name: "Wolseley Plumb & Parts", contact: "Trade counter", email: "orders@wolseley.example" },
    { name: "Screwfix Trade", contact: "Account team", email: "trade@screwfix.example" },
    { name: "Local Pipe & Fittings Ltd", contact: "Rob", email: "rob@localpipe.example" },
  ];
  const suppliers: { id: string; packIds: string[] }[] = [];
  for (const [index, def] of supplierDefs.entries()) {
    const { supplier } = await office.call<{ supplier: Id }>("POST", "/suppliers", {
      name: def.name,
      contactName: def.contact,
      email: def.email,
    });
    const packIds: string[] = [];
    for (const part of parts.slice(index * 8, index * 8 + 8)) {
      const { supplier: updated } = await office.call<SupplierResponse>(
        "POST",
        `/suppliers/${supplier.id}/items/${part.id}/packs`,
        {
          packSize: "1",
          packPrice: (1.5 + ((parts.indexOf(part) * 29) % 80) / 10).toFixed(2),
          supplierReference: `SUP-${String(parts.indexOf(part) + 1000)}`,
        },
      );
      const pack = updated.items.find((item) => item.itemId === part.id)?.packs[0];
      if (pack === undefined) throw new Error(`No supplier pack returned for ${part.name}`);
      packIds.push(pack.id);
    }
    suppliers.push({ id: supplier.id, packIds });
  }
  const orderFor = async (supplierIndex: number): Promise<PurchaseOrderDetailView> => {
    const supplier = suppliers[supplierIndex]!;
    const { order } = await office.call<PurchaseOrderResponse>("POST", "/purchase-orders", {
      supplierId: supplier.id,
      lines: supplier.packIds.slice(0, 3).map((packId) => ({
        packId,
        packs: "30",
        packPrice: "3.20",
      })),
    } satisfies CreatePurchaseOrderRequest);
    return order;
  };
  await orderFor(0);
  const sent = await orderFor(1);
  await office.call("POST", `/purchase-orders/${sent.id}/send`);
  const partial = await orderFor(2);
  await office.call("POST", `/purchase-orders/${partial.id}/send`);
  await office.call("POST", `/purchase-orders/${partial.id}/receive`, {
    locationId: store(0).id,
    lines: [{ lineId: partial.lines[0]!.id, quantity: "30" }],
  } satisfies ReceiveAgainstOrderRequest);
  for (const [invoiceIndex, paid] of [false, true].entries()) {
    const order = await orderFor(invoiceIndex);
    await office.call("POST", `/purchase-orders/${order.id}/send`);
    await office.call("POST", `/purchase-orders/${order.id}/receive`, {
      locationId: store(0).id,
      lines: order.lines.map((line) => ({ lineId: line.id, quantity: line.pack!.packsOrdered })),
    } satisfies ReceiveAgainstOrderRequest);
    const { invoice } = await office.call<{ invoice: Id }>(
      "POST",
      `/purchase-orders/${order.id}/invoices`,
      {
        originalFileName: `invoice-${String(invoiceIndex + 1)}.png`,
        mediaType: "image/png",
        contentBase64: demoInvoicePng().toString("base64"),
      },
    );
    const today = new Date();
    const day = (offset: number): string =>
      new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
    await office.call("PUT", `/invoices/${invoice.id}`, {
      invoiceNumber: `INV-${String(40_210 + invoiceIndex)}`,
      invoiceDate: day(-40),
      dueOn: day(paid ? -10 : -5),
      netTotal: "288.00",
      vatTotal: "57.60",
      grossTotal: "345.60",
      lines: order.lines.map((line) => ({
        description: parts.find((part) => part.id === line.itemId)?.name ?? "Part",
        quantity: "30",
        unitPrice: "3.20",
        lineTotal: "96.00",
        orderLineId: null,
      })),
      checked: true,
    });
    if (paid) {
      await office.call("PUT", `/invoices/${invoice.id}/payment`, {
        paymentStatus: "Paid",
        paidAmount: "345.60",
        paidOn: day(-12),
      });
    }
  }
  log("purchasing", {});

  /* ---- Stock counts: one posted, one left in progress. */
  for (const [countIndex, post] of [true, false].entries()) {
    const target = store(countIndex);
    const { stocktake } = await office.call<{
      stocktake: Id & { lines: ReadonlyArray<{ itemId: string; expected: string | null }> };
    }>("POST", "/stocktakes", { locationId: target.id });
    for (const [lineIndex, line] of stocktake.lines.slice(0, 8).entries()) {
      const expected = Number(line.expected ?? "0");
      const counted = lineIndex % 3 === 0 ? Math.max(0, expected - 2) : expected;
      await office.call("PUT", `/stocktakes/${stocktake.id}/lines/${line.itemId}`, {
        quantity: quantity(counted),
      });
    }
    if (post) {
      await office.call("POST", `/stocktakes/${stocktake.id}/finish`, {});
      const reviewed = await office.call<{
        stocktake: {
          lines: ReadonlyArray<{ itemId: string; counted: string | null; expected: string | null }>;
        };
      }>("GET", `/stocktakes/${stocktake.id}`);
      /* Whoever counted cannot post their own count, so the Admin does. */
      await admin.call("POST", `/stocktakes/${stocktake.id}/post`, {
        itemIds: reviewed.stocktake.lines
          .filter((line) => line.counted !== null && line.counted !== line.expected)
          .map((line) => line.itemId),
        note: "Quarterly count",
      });
    }
  }
  log("stock_counts", {});

  log("complete", {
    signIn: DEMO_USERS.map((user) => `${user.username} (${user.role})`),
    password: PASSWORD,
  });
};

void main().catch((error: unknown) => {
  /* The name and the route, never the message of an unexpected failure. */
  process.stderr.write(
    `${JSON.stringify({
      level: "error",
      event: "demo.failed",
      error: error instanceof Error ? error.name : "UnknownError",
      ...(error instanceof DemoApiError
        ? { status: error.status, detail: error.message }
        : error instanceof Error && error.name === "DemoDataDisabledError"
          ? { detail: error.message }
          : {}),
    })}\n`,
  );
  process.exitCode = 1;
});
