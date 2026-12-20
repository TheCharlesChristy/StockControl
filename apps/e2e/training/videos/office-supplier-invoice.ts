import { expect } from "@playwright/test";

import { settings } from "../config.js";
import { defineVideo, type Scene } from "../runner.js";
import {
  createSupplier,
  deliveredOrder,
  sampleInvoice,
  stockedItem,
  trainingName,
} from "../scenes.js";

interface InvoiceScene extends Scene {
  readonly orderId: string;
  readonly invoiceFile: string;
}

export const officeSupplierInvoice = defineVideo<InvoiceScene>({
  id: "office-supplier-invoice",
  title: "Add a supplier's invoice and let StockControl read it",
  role: "Office",
  roleKey: "office",
  viewport: "desktop",
  summary:
    "Attach the invoice to the order, have the figures read from it, check them, and confirm.",
  startPath: "/purchasing",
  setup: async (as) => {
    const office = await as("office");
    const part = await stockedItem(office, { barcode: false });
    const supplier = await createSupplier(office, trainingName("Invoice Supplies"), [part]);
    const order = await deliveredOrder(office, supplier, part, 20);
    return { orderId: order.id, invoiceFile: await sampleInvoice(office, part.name) };
  },
  run: async (rec, { orderId, invoiceFile }) => {
    const { page } = rec;

    await rec.say(
      "When the supplier's invoice arrives, attach it to the order, so you can compare what you were charged with what you expected to pay.",
    );
    await rec.say("Open the order the invoice is for.", async () => {
      await rec.go(`/purchasing/orders/${orderId}`);
    });
    await rec.say(
      "Press Add an invoice, then Photo or file, and choose the photo or the PDF. A photo taken on your phone is fine. If it will not upload, press Type it in instead.",
      async () => {
        await page.locator('input[type="file"]').first().setInputFiles(invoiceFile);
        await page.waitForURL(/\/purchasing\/invoices\//, { timeout: 30_000 });
      },
    );
    await rec.say(
      "The invoice is stored, and shown on the left. Nothing has been read from it yet, and nothing has been spent.",
      async () => {
        await rec.spotlight(page.getByLabel("Invoice number"), 2400);
      },
    );
    if (settings.ai) {
      await rec.say(
        "You can type the figures in yourself. Or, press Read this invoice, and StockControl will read them for you. StockControl uses the paid AI service when you press that button.",
        async () => {
          await rec.tap(page.getByRole("button", { name: "Read this invoice" }));
        },
      );
      await rec.say("It takes a few seconds.", async () => {
        await expect(page.getByLabel("Invoice number")).not.toHaveValue("", { timeout: 120_000 });
      });
      await rec.say(
        "The figures have been filled in. It can make mistakes, so check them against the invoice.",
        async () => {
          await rec.scroll(350);
        },
      );
    } else {
      await rec.say(
        "Type in the invoice number, the date, and the totals, from the invoice.",
        async () => {
          await rec.type(page.getByLabel("Invoice number"), "TS-4821");
          await rec.type(page.getByLabel("Invoice date"), new Date().toISOString().slice(0, 10));
          await rec.type(page.getByLabel("Before VAT (£)"), "50.00");
          await rec.type(page.getByLabel("VAT (£)", { exact: true }), "10.00");
          await rec.type(page.getByLabel("Total (£)"), "60.00");
        },
      );
    }
    await rec.say(
      "Below are the lines of the invoice, with their quantities and prices. Check them against the picture of the invoice on the left, and add or remove a line if it is wrong.",
      async () => {
        await rec.scroll(400);
      },
    );
    await rec.say("When the figures are right, press Save and mark as checked.", async () => {
      await rec.tap(page.getByRole("button", { name: "Save and mark as checked" }));
    });
    await rec.say(
      "The invoice is confirmed. You can find all your invoices, and which ones are paid, on the Invoices tab of the Buying page.",
      async () => {
        await rec.go("/purchasing?tab=invoices");
      },
    );
  },
});
