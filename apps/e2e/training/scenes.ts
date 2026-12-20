import fs from "node:fs";
import path from "node:path";

import { settings } from "./config.js";
import type { Prep } from "./prep.js";

/*
 * The small pieces of set-up that several videos share. All of them go through
 * the API the app itself uses, so a video starts from a state a real person
 * could have reached.
 */

export interface StockedItem {
  readonly id: string;
  readonly reference: string;
  readonly name: string;
  readonly unit: string;
  readonly barcode: string | null;
  readonly locationId: string;
  readonly locationName: string;
  readonly quantity: number;
}

interface ItemRow {
  readonly reference: string;
  readonly barcode: string | null;
  readonly available: string;
}

interface Lookup {
  readonly item: {
    readonly id: string;
    readonly reference: string;
    readonly name: string;
    readonly unit: string;
    readonly barcode: string | null;
    readonly balances: readonly {
      readonly locationId: string;
      readonly locationName: string;
      readonly kind: string;
      readonly quantity: string;
    }[];
  };
}

/** A valid EAN-13, so a part can be given a scannable barcode that the app really reads. */
function freshBarcode(): string {
  const body = `5099${String(Date.now()).slice(-8)}`;
  let total = 0;
  for (let position = 0; position < body.length; position += 1) {
    total += Number(body[position]) * (position % 2 === 0 ? 1 : 3);
  }
  return `${body}${String((10 - (total % 10)) % 10)}`;
}

/**
 * A part with a barcode and plenty in a store, so scanning it finds it and taking some leaves
 * plenty. The demo data creates parts without barcodes, so when none has one a part is given
 * one, which is what an office would do when labelling a shelf.
 */
export async function stockedItem(prep: Prep, options: { barcode: boolean }): Promise<StockedItem> {
  const { rows } = await prep.api<{ rows: readonly ItemRow[] }>("GET", "/items?limit=100");
  const plenty = rows.filter((row) => Number(row.available) >= 100);
  /* A part that already has a barcode is only read. Giving one to a shared part would let two videos
   * recorded together overwrite each other's barcode, so a part without one is made fresh instead. */
  const wanted = options.barcode
    ? plenty.find((row) => /^\d{13}$/u.test(row.barcode ?? ""))
    : plenty[0];
  if (wanted === undefined) {
    const store = await findStore(prep, undefined);
    return createStockedItem(prep, store, 1);
  }
  const { item } = await prep.api<Lookup>(
    "GET",
    `/items/lookup?code=${encodeURIComponent(wanted.reference)}`,
  );
  const store = item.balances.find(
    (balance) => balance.kind === "Store" && Number(balance.quantity) >= 50,
  );
  if (store === undefined) {
    throw new Error(`${item.reference} has no store with enough stock to demonstrate with.`);
  }
  return {
    id: item.id,
    reference: item.reference,
    name: item.name,
    unit: item.unit,
    barcode: item.barcode,
    locationId: store.locationId,
    locationName: store.locationName,
    quantity: Number(store.quantity),
  };
}

export interface TrainingJob {
  readonly id: string;
  readonly number: string;
  readonly name: string;
}

export function trainingName(what: string): string {
  return `Training ${settings.stamp} ${what}`;
}

/*
 * What a video made and should take away again when it ends. An engineer's own jobs are shown in
 * number order and only the first few fit on the scan sheet, so jobs and vans left by one video
 * would push the next video's out of sight. Each video clears only its own, which is what lets
 * several be recorded at once; `tidyTrainingJobs` and `tidyTrainingVans` sweep up a crashed run's.
 */
const cleanups: ((office: Prep) => Promise<void>)[] = [];

export function pendingCleanups(): number {
  return cleanups.length;
}

export async function runCleanups(office: Prep): Promise<void> {
  const todo = cleanups.splice(0);
  for (const cleanup of todo.reverse()) {
    await cleanup(office).catch(() => undefined);
  }
}

/**
 * Closes the open jobs earlier recordings left behind, once, before any video starts.
 */
export async function tidyTrainingJobs(prep: Prep): Promise<void> {
  const { jobs } = await prep.api<{ jobs: readonly { id: string; name: string }[] }>(
    "GET",
    "/jobs?status=Open&limit=50",
  );
  for (const job of jobs.filter((candidate) => candidate.name.startsWith("Training "))) {
    await prep.api("POST", `/jobs/${job.id}/close`).catch(() => undefined);
  }
}

export async function createJob(prep: Prep, name: string, customer: string): Promise<TrainingJob> {
  const { job } = await prep.api<{ job: { id: string; number: string; name: string } }>(
    "POST",
    "/jobs",
    {
      name,
      customer,
    },
  );
  cleanups.push((office) => office.api("POST", `/jobs/${job.id}/close`));
  return { id: job.id, number: job.number, name: job.name };
}

export async function assignJob(prep: Prep, jobId: string, userId: string): Promise<void> {
  await prep.api("POST", `/jobs/${jobId}/assignments`, { userId });
}

/** The signed-in person's own id, read from their session. */
export async function ownId(prep: Prep): Promise<string> {
  const { session } = await prep.api<{ session: { user: { id: string } } }>("GET", "/auth/session");
  return session.user.id;
}

/** The signed-in person's name as the app shows it. */
export async function displayNameOf(prep: Prep): Promise<string> {
  const { session } = await prep.api<{ session: { user: { displayName: string } } }>(
    "GET",
    "/auth/session",
  );
  return session.user.displayName;
}

export async function bookOut(
  prep: Prep,
  job: TrainingJob,
  item: StockedItem,
  quantity: number,
): Promise<void> {
  await prep.api("POST", `/jobs/${job.id}/book-out`, {
    itemId: item.id,
    sourceLocationId: item.locationId,
    quantity: String(quantity),
  });
}

export interface TrainingVan {
  readonly id: string;
  readonly name: string;
}

/** Cancels a van's open counts and retires it, so an engineer's page shows only today's. */
async function retireVan(prep: Prep, vanId: string): Promise<void> {
  const { stocktakes } = await prep.api<{
    stocktakes: readonly { id: string; locationId: string; status: string }[];
  }>("GET", "/stocktakes");
  for (const count of stocktakes.filter(
    (candidate) => candidate.locationId === vanId && candidate.status === "Counting",
  )) {
    await prep.api("POST", `/stocktakes/${count.id}/cancel`).catch(() => undefined);
  }
  await prep.api("PATCH", `/vans/${vanId}`, { isActive: false });
}

/** Retires every "Training" van, once, before any video starts. */
export async function tidyTrainingVans(prep: Prep): Promise<void> {
  const { vans } = await prep.api<{
    vans: readonly { id: string; name: string; isActive: boolean }[];
  }>("GET", "/vans");
  for (const van of vans.filter(
    (candidate) => candidate.name.startsWith("Training ") && candidate.isActive,
  )) {
    await retireVan(prep, van.id).catch(() => undefined);
  }
}

/** A van driven by the engineer, holding a little of each of several parts. */
export async function createVan(
  office: Prep,
  engineerId: string,
  name: string,
  parts: readonly StockedItem[],
): Promise<TrainingVan> {
  const { van } = await office.api<{ van: { id: string } }>("POST", "/vans", { name });
  await office.api("PUT", `/vans/${van.id}/drivers`, { userIds: [engineerId] });
  await office.api("PUT", `/vans/${van.id}/levels`, {
    levels: parts.map((part, index) => ({ itemId: part.id, level: String(20 + index * 10) })),
  });
  /* A van's own id is also the id of its place in the stock records. */
  for (const [index, part] of parts.entries()) {
    await office.api("POST", "/stock/transfer", {
      itemId: part.id,
      fromLocationId: part.locationId,
      toLocationId: van.id,
      quantity: String(16 + index * 8),
    });
  }
  cleanups.push((prep) => retireVan(prep, van.id));
  return { id: van.id, name };
}

/** Several different parts that each have plenty in a store. */
export async function stockedItems(prep: Prep, count: number): Promise<readonly StockedItem[]> {
  const { rows } = await prep.api<{ rows: readonly ItemRow[] }>("GET", "/items?limit=100");
  const found: StockedItem[] = [];
  for (const row of rows) {
    if (found.length === count) {
      break;
    }
    if (Number(row.available) < 100) {
      continue;
    }
    const { item } = await prep.api<Lookup>(
      "GET",
      `/items/lookup?code=${encodeURIComponent(row.reference)}`,
    );
    const store = item.balances.find(
      (balance) => balance.kind === "Store" && Number(balance.quantity) >= 50,
    );
    if (store !== undefined) {
      found.push({
        id: item.id,
        reference: item.reference,
        name: item.name,
        unit: item.unit,
        barcode: item.barcode,
        locationId: store.locationId,
        locationName: store.locationName,
        quantity: Number(store.quantity),
      });
    }
  }
  /* Staging holds only what its demo data made, which can be fewer parts than a scene needs. */
  const spare = await findStore(prep, found[0]?.locationId);
  while (found.length < count) {
    found.push(await createStockedItem(prep, spare, found.length + 1));
  }
  return found;
}

async function findStore(
  prep: Prep,
  preferredId: string | undefined,
): Promise<{ readonly id: string; readonly name: string }> {
  const { locations } = await prep.api<{
    locations: readonly { id: string; name: string; kind: string; isActive: boolean }[];
  }>("GET", "/locations");
  const stores = locations.filter((location) => location.kind === "Store" && location.isActive);
  const store = stores.find((location) => location.id === preferredId) ?? stores[0];
  if (store === undefined) {
    throw new Error("No store was found to put a training part into.");
  }
  return store;
}

/** A new part with plenty in a store, made the way an office would: add it, then receive stock. */
async function createStockedItem(
  prep: Prep,
  store: { readonly id: string; readonly name: string },
  number: number,
): Promise<StockedItem> {
  const { item } = await prep.api<Lookup>("POST", "/items", {
    name: trainingName(`copper fitting ${number}`),
    unit: "ea",
    barcode: freshBarcode(),
  });
  await prep.api("POST", "/stock/receive", {
    itemId: item.id,
    locationId: store.id,
    quantity: "300",
  });
  return {
    id: item.id,
    reference: item.reference,
    name: item.name,
    unit: item.unit,
    barcode: item.barcode,
    locationId: store.id,
    locationName: store.name,
    quantity: 300,
  };
}

export interface TrainingSupplier {
  readonly id: string;
  readonly packIds: ReadonlyMap<string, string>;
}

export async function createSupplier(
  prep: Prep,
  name: string,
  parts: readonly StockedItem[],
): Promise<TrainingSupplier> {
  const { supplier } = await prep.api<{ supplier: { id: string } }>("POST", "/suppliers", {
    name,
    contactName: "Training Contact",
    email: "training@example.com",
  });
  const packIds = new Map<string, string>();
  for (const part of parts) {
    const { supplier: updated } = await prep.api<{
      supplier: { items: readonly { itemId: string; packs: readonly { id: string }[] }[] };
    }>("POST", `/suppliers/${supplier.id}/items/${part.id}/packs`, {
      packSize: "1",
      packPrice: "2.50",
    });
    const pack = updated.items.find((item) => item.itemId === part.id)?.packs[0];
    if (pack === undefined) throw new Error(`No supplier pack returned for ${part.reference}.`);
    packIds.set(part.id, pack.id);
  }
  return { id: supplier.id, packIds };
}

/** An order for one part, already sent to the supplier and delivered into the part's store. */
export async function deliveredOrder(
  prep: Prep,
  supplier: TrainingSupplier,
  part: StockedItem,
  quantity: number,
): Promise<{ readonly id: string; readonly reference: string }> {
  const packId = supplier.packIds.get(part.id);
  if (packId === undefined)
    throw new Error(`The training supplier has no pack for ${part.reference}.`);

  const { order } = await prep.api<{
    order: { id: string; reference: string; lines: readonly { id: string; packId: string }[] };
  }>("POST", "/purchase-orders", {
    supplierId: supplier.id,
    lines: [{ packId, packs: String(quantity) }],
  });
  const line = order.lines.find((candidate) => candidate.packId === packId);
  if (line === undefined) throw new Error(`Order ${order.reference} is missing its pack line.`);
  await prep.api("POST", `/purchase-orders/${order.id}/send`);
  await prep.api("POST", `/purchase-orders/${order.id}/receive`, {
    locationId: part.locationId,
    lines: [{ lineId: line.id, quantity: String(quantity) }],
  });
  return { id: order.id, reference: order.reference };
}

export async function askForStock(
  prep: Prep,
  job: TrainingJob,
  part: StockedItem,
  quantity: number,
  note: string,
): Promise<void> {
  await prep.api("POST", "/stock-requests", {
    itemId: part.id,
    quantity: String(quantity),
    jobId: job.id,
    note,
  });
}

/** The engineer finishing a job: so many used, so many going back, per part. */
export async function finishJob(
  prep: Prep,
  job: TrainingJob,
  lines: readonly { readonly item: StockedItem; readonly used: number; readonly putBack: number }[],
): Promise<void> {
  await prep.api("POST", `/jobs/${job.id}/finish`, {
    destinationLocationId: lines[0]?.item.locationId,
    lines: lines.map((line) => ({
      itemId: line.item.id,
      used: String(line.used),
      putBack: String(line.putBack),
    })),
  });
}

/**
 * A made-up supplier invoice, drawn in the browser, for the invoice video to
 * add. It matches an order of twenty parts at 2.50, so what the AI reads is
 * what the order says.
 */
export async function sampleInvoice(prep: Prep, partName: string): Promise<string> {
  const folder = path.join(settings.outputDir, ".scene");
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "training-invoice.jpg");
  const page = await prep.page.context().newPage();
  try {
    await page.setViewportSize({ width: 800, height: 1000 });
    await page.setContent(`
      <body style="font:16px Arial;margin:40px;color:#111">
        <h1 style="margin:0">INVOICE</h1>
        <p>Training Supplies Ltd<br>1 Example Street, Exampleton</p>
        <p><b>Invoice number:</b> TS-${String(Date.now() % 100000)}<br>
           <b>Invoice date:</b> ${new Date().toISOString().slice(0, 10)}<br>
           <b>Payment terms:</b> 30 days</p>
        <table style="width:100%;border-collapse:collapse;margin-top:24px" border="1" cellpadding="8">
          <tr><th align="left">Description</th><th>Qty</th><th>Price each</th><th>Total</th></tr>
          <tr><td>${partName}</td><td align="center">20</td><td align="right">2.50</td><td align="right">50.00</td></tr>
        </table>
        <p style="text-align:right;margin-top:24px">Net: 50.00<br>VAT 20%: 10.00<br><b>Total: 60.00</b></p>
      </body>`);
    await page.screenshot({ path: file, type: "jpeg", quality: 90 });
  } finally {
    await page.close();
  }
  return file;
}
