import fs from "node:fs";
import path from "node:path";

import { test } from "@playwright/test";

import { adminTour, engineerTour, officeTour } from "./flows.js";
import { settings, skipped, Tour, type StepResult } from "./tour.js";

/*
 * The whole app, once per role, recorded on video. Run it with
 * `pnpm walkthrough`; see walkthrough/README.md. The three roles run in order
 * because Office signs off the job that Admin created and finished.
 */

test.describe.configure({ mode: "default" });

let invoiceFile = "";
const all: StepResult[] = [];

test.beforeAll(async ({ browser }, testInfo) => {
  /*
   * A made-up supplier invoice, drawn in the browser, so the invoice steps have
   * a real image to upload and "Read this invoice" has something to read.
   */
  const folder = path.join(settings.outputDir, testInfo.project.name);
  fs.mkdirSync(folder, { recursive: true });
  invoiceFile = path.join(folder, "sample-invoice.jpg");

  const context = await browser.newContext({ viewport: { width: 800, height: 1000 } });
  const page = await context.newPage();
  await page.setContent(`
    <body style="font:16px Arial;margin:40px;color:#111">
      <h1 style="margin:0">INVOICE</h1>
      <p>Walkthrough Supplies Ltd<br>1 Test Street, Testville</p>
      <p><b>Invoice number:</b> WT-INV-${String(Date.now() % 100000)}<br>
         <b>Invoice date:</b> ${new Date().toISOString().slice(0, 10)}<br>
         <b>Payment terms:</b> 30 days</p>
      <table style="width:100%;border-collapse:collapse;margin-top:24px" border="1" cellpadding="8">
        <tr><th align="left">Description</th><th>Qty</th><th>Price each</th><th>Total</th></tr>
        <tr><td>Walkthrough fitting</td><td align="center">20</td><td align="right">2.50</td><td align="right">50.00</td></tr>
      </table>
      <p style="text-align:right;margin-top:24px">Net: 50.00<br>VAT 20%: 10.00<br><b>Total: 60.00</b></p>
    </body>`);
  await page.screenshot({ path: invoiceFile, type: "jpeg", quality: 90 });
  await context.close();
});

for (const [role, run] of [
  ["admin", (tour: Tour) => adminTour(tour, invoiceFile)],
  ["office", officeTour],
  ["engineer", engineerTour],
] as const) {
  test(`${role} walks through the app`, async ({ browser }, testInfo) => {
    test.skip(skipped(role), `${role} is set to "skip"`);
    test.setTimeout(20 * 60_000);
    const tour = await Tour.open(browser, testInfo, role);
    try {
      await run(tour);
    } finally {
      all.push(...(await tour.finish()));
    }
    const failed = tour.results.filter((result) => !result.ok);
    if (failed.length > 0) {
      throw new Error(
        `${String(failed.length)} step(s) failed for ${role}:\n${failed
          .map((result) => `  ${result.title}: ${result.error ?? ""}`)
          .join("\n")}`,
      );
    }
  });
}
