import fs from "node:fs";
import path from "node:path";

import { expect, type Locator, type Page } from "@playwright/test";

import { settings, withLock, type Tour } from "./tour.js";

/*
 * What each role does. Every record the walkthrough creates carries the run's
 * stamp ("Walkthrough 12-09 20:31 ..."), so a staging database can be tidied by
 * searching for the word Walkthrough.
 */

/** Names that one role creates and a later role looks for. */
export const shared: { jobName?: string; itemName?: string; supplierName?: string } = {};

/*
 * Playwright starts a fresh worker after a test fails, which would forget what
 * Admin created, so the names are kept in a file for Office to read.
 */
const sharedFile = (size: string): string => path.join(settings.outputDir, size, "shared.json");

function saveShared(size: string): void {
  fs.mkdirSync(path.dirname(sharedFile(size)), { recursive: true });
  fs.writeFileSync(sharedFile(size), JSON.stringify(shared));
}

function loadShared(size: string): void {
  if (fs.existsSync(sharedFile(size))) {
    Object.assign(shared, JSON.parse(fs.readFileSync(sharedFile(size), "utf8")) as typeof shared);
  }
}

async function chooseFirstOption(page: Page, scope: Locator, label: string): Promise<void> {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option").first().click();
}

/** Visits a page, lets the viewer see it, and scrolls through it. */
async function visit(tour: Tour, target: string, heading?: string | RegExp): Promise<void> {
  await tour.go(target);
  if (heading !== undefined) {
    await expect(tour.page.getByRole("heading", { name: heading }).first()).toBeVisible();
  }
  await tour.pause(900);
  await tour.scrollThrough();
}

/*
 * The map needs a list of maps and then the map itself, so on a remote server it
 * is still a spinner when a fixed pause ends, and the recording shows an empty
 * page. Wait for whichever of the map or its "no map yet" message arrives.
 */
async function waitForLocations(tour: Tour): Promise<void> {
  const { page } = tour;
  await expect(
    page.getByRole("region", { name: "Location map" }).or(page.getByText("No map yet")),
  ).toBeVisible({ timeout: 30_000 });
}

async function visitLocations(tour: Tour): Promise<void> {
  await tour.go("/locations");
  await waitForLocations(tour);
  await tour.pause(1500);
}

/** On a phone, the bottom bar (and More, for Office and Admin); on a desktop, the sidebar is always there. */
async function showMenu(tour: Tour): Promise<void> {
  if (tour.phone) {
    await tour.pause(1200);
    const more = tour.page.getByRole("button", { name: "More" });
    if (await more.isVisible().catch(() => false)) {
      await more.click();
      await tour.pause(1500);
      await tour.page.keyboard.press("Escape");
      await tour.pause(500);
    }
  }
}

/** On a wide screen a part opens from the panel beside the list; on a phone, from its name. */
async function openFirstPart(tour: Tour): Promise<void> {
  if (tour.phone) {
    await tour.page.locator('main a[href^="/inventory/"]').first().click();
    return;
  }
  await tour.page
    .getByRole("table", { name: "Inventory" })
    .locator("tbody tr")
    .first()
    .getByRole("button")
    .click();
  await tour.pause(800);
  await tour.page.getByRole("link", { name: /^Open / }).click();
}

async function signOut(tour: Tour): Promise<void> {
  await tour.page.getByRole("button", { name: /^Your account/ }).click();
  await tour.pause(600);
  await tour.page.getByRole("menuitem", { name: "Sign out" }).click();
  await tour.page.waitForURL(/sign-in/);
}

/** Pages every signed-in person can read, including the legal ones. */
async function legalPages(tour: Tour): Promise<void> {
  const pages: ReadonlyArray<readonly [string, string, RegExp]> = [
    ["Legal hub", "/legal", /./],
    ["Privacy notice", "/privacy", /./],
    ["Cookie policy", "/cookies", /cookies/i],
    ["Terms of use", "/terms", /terms/i],
    ["Sub-processors", "/subprocessors", /./],
    ["Accessibility statement", "/accessibility", /accessibility/i],
  ];
  for (const [title, target, heading] of pages) {
    await tour.step(title, () => visit(tour, target, heading));
  }
}

async function profilePages(tour: Tour): Promise<void> {
  await tour.step("Your profile, alerts and rights", () => visit(tour, "/profile", "Profile"));
  await tour.step("Change password page (not submitted)", () => visit(tour, "/change-password"));
}

/* ------------------------------------------------------------------ Admin */

export async function adminTour(tour: Tour, invoiceFile: string): Promise<void> {
  const { page } = tour;
  const itemName = `Walkthrough ${settings.stamp} ${tour.size} fitting`;
  const jobName = `Walkthrough ${settings.stamp} ${tour.size} job`;
  const supplierName = `Walkthrough ${settings.stamp} ${tour.size} Supplies`;
  shared.itemName = itemName;
  shared.jobName = jobName;
  shared.supplierName = supplierName;
  saveShared(tour.size);

  await tour.step("Sign in as Admin", () =>
    tour.signIn({
      username: settings.admin,
      password: settings.password,
    }),
  );
  await tour.step("Overview", () => visit(tour, "/dashboard"));
  await tour.step("Navigation menu", () => showMenu(tour));

  /* ---- Inventory */
  await tour.step("Inventory list and search", async () => {
    await tour.go("/inventory");
    await expect(page.getByRole("heading", { name: "Stock" })).toBeVisible();
    await tour.pause(800);
    await page.getByLabel("Search inventory").pressSequentially("cable", { delay: 120 });
    await tour.pause(1500);
    await page.getByLabel("Search inventory").fill("");
    await tour.pause(800);
  });
  await tour.step("Open an item's page", async () => {
    await openFirstPart(tour);
    await page.waitForURL(/\/inventory\/[0-9a-f-]+$/);
    await tour.pause(1000);
    await tour.scrollThrough();
  });
  await tour.step("Create a new item", async () => {
    await tour.go("/inventory");
    await page.getByRole("button", { name: "New part" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(itemName);
    await dialog.getByRole("textbox", { name: "Unit", exact: true }).fill("each");
    await tour.pause(800);
    await dialog.getByRole("button", { name: "Create part" }).click();
    await expect(dialog).toBeHidden();
  });
  await tour.step("Find and open the new item", async () => {
    await page.getByLabel("Search inventory").fill(itemName);
    await tour.pause(1200);
    await openFirstPart(tour);
    await page.waitForURL(/\/inventory\/[0-9a-f-]+$/);
  });
  await tour.step("Add 40 to a store", async () => {
    await page.getByRole("button", { name: "Add stock", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await chooseFirstOption(page, dialog, "Location");
    await dialog.getByLabel("Quantity").fill("40");
    await tour.pause(700);
    await dialog.getByRole("button", { name: "Add stock", exact: true }).click();
    await expect(dialog).toBeHidden();
  });
  await tour.step("Move 10 to another store", async () => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to another store", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await chooseFirstOption(page, dialog, "From location");
    await dialog.getByRole("combobox", { name: "To location" }).click();
    const destination = page.getByRole("option").first();
    if (!(await destination.isVisible({ timeout: 3000 }).catch(() => false))) {
      /* A transfer needs a second place to move stock to. */
      await tour.caption("Only one store here, so the transfer is skipped");
      await tour.pause(2500);
      await page.keyboard.press("Escape");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      return;
    }
    await destination.click();
    await dialog.getByLabel("Quantity").fill("10");
    await tour.pause(700);
    await dialog.getByRole("button", { name: "Move stock", exact: true }).click();
    await expect(dialog).toBeHidden();
  });
  await tour.step("Fix the count", async () => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Fix the count", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await chooseFirstOption(page, dialog, "Location");
    await dialog.getByLabel("Total counted").fill("25");
    await dialog.getByLabel("Reason").fill("Walkthrough recount");
    await tour.pause(700);
    await dialog.getByRole("button", { name: "Save new count", exact: true }).click();
    await expect(dialog).toBeHidden();
    await tour.scrollThrough();
  });
  await tour.step("Import items from a spreadsheet (page only)", () =>
    visit(tour, "/inventory/import"),
  );
  await tour.step("Goods in (page only, no camera)", () =>
    visit(tour, "/stock-capture", "Goods in"),
  );

  /* ---- Assistant (paid) */
  if (settings.ai) {
    await tour.step("Assistant: ask what is low on stock (paid AI call)", async () => {
      await tour.go("/assistant");
      const box = page.getByRole("textbox", { name: "Message to the assistant" });
      if (!(await box.isVisible({ timeout: 4000 }).catch(() => false))) {
        await tour.caption("AI is not set up on this copy, so the question is skipped");
        await tour.pause(2500);
        return;
      }
      await box.click();
      await box.pressSequentially("What is running low on stock?", { delay: 60 });
      await tour.pause(700);
      const send = page.getByRole("button", { name: "Send", exact: true });
      if (!(await send.isEnabled())) {
        await tour.caption("AI is not set up on this copy, so the question is skipped");
        await tour.pause(2500);
        return;
      }
      await send.click();
      await expect(page.getByRole("log").or(page.getByLabel("Conversation"))).toContainText(
        /low|stock|nothing|sorry|not set up/i,
        { timeout: 90_000 },
      );
      await tour.pause(2500);
      await tour.scrollThrough();
    });
  } else {
    await tour.step("Assistant (page only, AI skipped)", () =>
      visit(tour, "/assistant", "Assistant"),
    );
  }

  /* ---- Jobs */
  await tour.step("Jobs list", () => visit(tour, "/jobs", "Jobs and their stock"));
  await tour.step("Create a job", async () => {
    await page.getByRole("button", { name: "New job" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Job name").fill(jobName);
    await dialog.getByLabel("Customer").fill("Walkthrough Customer");
    await tour.pause(700);
    await dialog
      .getByRole("button", { name: /Create|Save/ })
      .last()
      .click();
    await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);
  });
  await tour.step("Set stock aside for the job", async () => {
    await page.getByRole("button", { name: "Set aside stock" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Item").fill(itemName);
    await page.getByRole("option").first().click();
    await dialog.getByLabel("Quantity").fill("8");
    await tour.pause(700);
    await dialog.getByRole("button", { name: "Set aside for job", exact: true }).click();
    await expect(dialog).toBeHidden();
  });
  await tour.step("Take 3 to site", async () => {
    const main = page.getByRole("main");
    await main.getByRole("checkbox", { name: itemName }).check();
    await main.getByRole("textbox", { name: `How many ${itemName}` }).fill("3");
    await tour.pause(700);
    await page.getByRole("button", { name: "Take 1 part to site" }).click();
    await expect(page.getByText("1 part taken to site.")).toBeVisible();
    await tour.scrollThrough();
  });
  await tour.step("Finish the job (Office signs it off later)", async () => {
    /* On a phone, finishing is beside what is on site rather than at the top. */
    const onSite = page.getByRole("tab", { name: /^On site/ });
    if (await onSite.isVisible()) await onSite.click();
    await page.getByRole("button", { name: /I've finished this job|Count what was used/ }).click();
    const dialog = page.getByRole("dialog");
    /* What was collected to site was used, so nothing needs putting back. */
    for (const field of await dialog.getByLabel(/^Used of/).all()) {
      await field.fill("3");
    }
    await tour.pause(900);
    await dialog.getByRole("button", { name: "Next" }).click();
    await tour.pause(1200);
    await dialog.getByRole("button", { name: "Finish job" }).click();
    await expect(dialog).toBeHidden();
    await tour.pause(800);
    await tour.scrollThrough();
  });

  /* ---- Requests, activity, locations, vans */
  await tour.step("Stock requests", () => visit(tour, "/requests", "Stock requests from the team"));
  await tour.step("Activity log", async () => {
    await visit(tour, "/activity", "Every change, and who made it");
    await page.getByRole("button", { name: "Filters" }).click();
    const week = page.getByRole("button", { name: "Last 7 days" });
    if (await week.isVisible().catch(() => false)) {
      await week.click();
      await tour.pause(1200);
    }
  });
  await tour.step("Activity: ChatGPT tab", () => visit(tour, "/activity/chatgpt"));
  await tour.step("Locations map and search", async () => {
    await visitLocations(tour);
    const search = page.getByLabel("Search locations and items");
    await search.click();
    await search.pressSequentially("store", { delay: 120 });
    await tour.pause(1500);
    await search.fill("");
    await tour.scrollThrough();
  });
  await tour.step("Vans", () => visit(tour, "/vans", /Vans/));
  await tour.step("Open a van (creating one if there is none)", async () => {
    const van = page.locator('main a[href^="/vans/"]').first();
    if ((await van.count()) > 0) {
      await van.click();
    } else {
      await page.getByRole("button", { name: "New van" }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Van name").fill(`Walkthrough ${settings.stamp} ${tour.size} van`);
      await tour.pause(700);
      await dialog.getByRole("button", { name: "Create van" }).click();
    }
    await page.waitForURL(/\/vans\/[0-9a-f-]+$/);
    await tour.pause(1000);
    await tour.scrollThrough();
  });

  /* ---- Stock counts */
  await withLock("stocktake", async () => {
    await tour.step("Stock counts list", () =>
      visit(tour, "/stocktakes", "Count a store or a van"),
    );
    await tour.step("Start a stock count", async () => {
      await page.getByRole("button", { name: "Start a count" }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("combobox", { name: "Store or van" }).click();
      await page.getByRole("option").first().click();
      await tour.pause(800);
      await dialog.getByRole("button", { name: "Start counting" }).click();
      const started = await page
        .waitForURL(/\/stocktakes\/[0-9a-f-]+$/, { timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      if (!started) {
        /* That store already has a count open, so carry on with it. */
        await tour.caption("That store is already being counted, so open that count");
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await page.locator('main a[href^="/stocktakes/"]').first().click();
        await page.waitForURL(/\/stocktakes\/[0-9a-f-]+$/);
      }
      await tour.pause(1200);
    });
    await tour.step("Count up to two parts", async () => {
      const parts = page.getByRole("list", { name: "Parts to count" }).getByRole("button");
      const wanted = Math.min(2, await parts.count());
      for (let index = 0; index < wanted; index += 1) {
        await parts.nth(index).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Quantity").fill(String(index + 1));
        await tour.pause(700);
        await dialog.getByRole("button", { name: "Save count" }).click();
        await expect(dialog).toBeHidden();
        await tour.pause(500);
      }
    });
    await tour.step("Finish counting and review the differences", async () => {
      const finish = page.getByRole("button", { name: "Finish counting" }).first();
      /* A count carried on from an earlier run may already be at review. */
      if (await finish.isVisible().catch(() => false)) {
        await finish.click();
        const dialog = page.getByRole("dialog");
        if (await dialog.isVisible().catch(() => false)) {
          await tour.pause(1000);
          await dialog.getByRole("button", { name: "Finish counting" }).click();
          await expect(dialog).toBeHidden();
        }
      }
      await expect(page.getByRole("button", { name: /^Post / })).toBeVisible();
      await tour.scrollThrough();
    });
    await tour.step("Post the count as adjustments", async () => {
      await page.getByRole("button", { name: /^Post / }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Note (optional)").fill("Walkthrough count");
      await tour.pause(900);
      await dialog
        .getByRole("button", { name: /^(Post|Close the count)$/ })
        .last()
        .click();
      await expect(dialog).toBeHidden();
      await tour.pause(1000);
    });
  });

  /* ---- Purchasing and supplier invoices */
  await tour.step("Purchasing: orders", () => visit(tour, "/purchasing?tab=orders", "Buying"));
  await tour.step("Create a supplier", async () => {
    await tour.go("/purchasing?tab=suppliers");
    await page.getByRole("button", { name: "New supplier" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Supplier name").fill(supplierName);
    await dialog.getByLabel("Contact").fill("Walkthrough Contact");
    await dialog.getByLabel("Email").fill("walkthrough@example.com");
    await tour.pause(700);
    await dialog
      .getByRole("button", { name: /Save|Create|Add/ })
      .last()
      .click();
    await page.waitForURL(/\/purchasing\/suppliers\//);
  });
  await tour.step("Add the new item to the supplier's parts", async () => {
    await page.getByRole("button", { name: "Add a part" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: /Part/ }).fill(itemName);
    await page.getByRole("option").first().click();
    await dialog.getByLabel("How many in it").fill("1");
    await dialog.getByLabel(/^Price for the whole pack/).fill("2.50");
    await tour.pause(700);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
  });
  await tour.step("Reorder: what is running low", () => visit(tour, "/purchasing?tab=reorder"));
  await tour.step("Create a draft order and mark it sent", async () => {
    await page.goBack();
    await page.goBack();
    await tour.go("/purchasing?tab=suppliers");
    await page.getByRole("link", { name: supplierName }).first().click();
    await page.waitForURL(/\/purchasing\/suppliers\//);
    await page.getByRole("button", { name: "New order" }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel(/^Packs of/)
      .first()
      .fill("20");
    await tour.pause(900);
    await dialog.getByRole("button", { name: "Create draft order" }).click();
    await page.waitForURL(/\/purchasing\/orders\//);
    await tour.pause(1000);
    await page.getByRole("button", { name: "I have sent this order" }).click();
    await tour.pause(1000);
  });
  await tour.step("Book in the delivery", async () => {
    await page.getByRole("button", { name: "Confirm delivery" }).click();
    const dialog = page.getByRole("dialog");
    await tour.pause(1000);
    await dialog.getByRole("button", { name: "Add to stock" }).last().click();
    await expect(dialog).toBeHidden();
  });
  await tour.step("Add the supplier's invoice (file only, nothing sent yet)", async () => {
    await page.locator('input[type="file"]').first().setInputFiles(invoiceFile);
    await page.waitForURL(/\/purchasing\/invoices\//, { timeout: 30_000 });
    await tour.pause(1500);
  });
  if (settings.ai) {
    await tour.step("Read this invoice (paid AI call)", async () => {
      const read = page.getByRole("button", { name: "Read this invoice" });
      if (!(await read.isEnabled())) {
        await tour.caption("AI is not set up on this copy, so reading is skipped");
        await tour.pause(2500);
        return;
      }
      await read.click();
      await expect(page.getByLabel("Invoice number")).not.toHaveValue("", { timeout: 120_000 });
      await tour.pause(2500);
      await tour.scrollThrough();
    });
  }
  await tour.step("Type in or check the invoice figures and confirm them", async () => {
    const number = page.getByLabel("Invoice number");
    if ((await number.inputValue()) === "") {
      await number.fill(`WT-${Date.now() % 100000}`);
      await page.getByLabel("Invoice date").fill(new Date().toISOString().slice(0, 10));
      await page.getByLabel("Before VAT (£)").fill("50.00");
      await page.getByLabel("VAT (£)", { exact: true }).fill("10.00");
      await page.getByLabel("Total (£)").fill("60.00");
    }
    await tour.pause(1200);
    await page.getByRole("button", { name: "Save and mark as checked" }).click();
    await tour.pause(1200);
    await tour.scrollThrough();
  });
  await tour.step("Invoices list", () => visit(tour, "/purchasing?tab=invoices"));

  /* ---- Reports */
  await tour.step("Reports", () => visit(tour, "/reports", "Reports"));
  for (const report of [
    "What the stock is worth",
    "Materials used on each job",
    "What gets used",
    "Running low",
    "Every stock change",
  ]) {
    await tour.step(`Report: ${report}`, async () => {
      await tour.go("/reports");
      await page
        .getByRole("link", { name: new RegExp(report) })
        .first()
        .click();
      await tour.pause(1800);
      await tour.scrollThrough();
    });
  }

  /* ---- Team and costs (Admin only) */
  await tour.step("Team and access", () => visit(tour, "/team", "Who can do what"));
  await tour.step("Add person form (cancelled, nobody is created)", async () => {
    await page.getByRole("button", { name: "Add person" }).click();
    await tour.pause(1800);
    await page.getByRole("button", { name: "Cancel" }).click();
  });
  await tour.step("Open a person's page", async () => {
    await page.locator('main a[href^="/team/"]').first().click();
    await page.waitForURL(/\/team\/[0-9a-f-]+$/);
    await tour.pause(1000);
    await tour.scrollThrough();
  });
  await tour.step("Costs", async () => {
    await tour.go("/billing");
    await expect(page.getByRole("heading", { name: "Costs" }).first()).toBeVisible();
    await tour.pause(5000);
    await tour.scrollThrough();
  });

  await profilePages(tour);
  await legalPages(tour);
  await tour.step("Page that does not exist", () => visit(tour, "/not-a-real-page"));
  await tour.step("Sign out", () => signOut(tour));
}

/* ----------------------------------------------------------------- Office */

export async function officeTour(tour: Tour): Promise<void> {
  const { page } = tour;
  loadShared(tour.size);

  await tour.step("Sign in as Office", () =>
    tour.signIn({
      username: settings.office,
      password: settings.password,
    }),
  );
  await tour.step("Overview", () => visit(tour, "/dashboard"));
  await tour.step("Navigation menu (no Team or Costs)", async () => {
    await showMenu(tour);
    if (!tour.phone) {
      await expect(page.getByRole("link", { name: "Admin", exact: true })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Costs" })).toHaveCount(0);
    }
  });
  await tour.step("Inventory", () => visit(tour, "/inventory", "What you have, and where"));
  await tour.step("Sign off the job the Admin finished", async () => {
    await tour.go("/jobs");
    await page
      .getByRole("button", { name: "All" })
      .click()
      .catch(() => undefined);
    await page.getByLabel("Search jobs").fill(shared.jobName ?? "Walkthrough");
    await tour.pause(1200);
    const wanted = shared.jobName ?? "Walkthrough";
    await page
      .getByRole("row")
      .filter({ hasText: wanted })
      .getByRole("link")
      .or(page.getByRole("link").filter({ hasText: wanted }))
      .first()
      .click();
    await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);
    await tour.pause(1000);
    await page.getByRole("button", { name: "Check and close" }).first().click();
    const dialog = page.getByRole("dialog");
    if (await dialog.isVisible().catch(() => false)) {
      await tour.pause(900);
      await dialog
        .getByRole("button", { name: /Sign off|Close|Confirm/ })
        .last()
        .click();
      await expect(dialog).toBeHidden();
    }
    await tour.pause(1000);
    await tour.scrollThrough();
  });
  await tour.step("Stock requests", () => visit(tour, "/requests", "Stock requests from the team"));
  await tour.step("Activity", () => visit(tour, "/activity"));
  await tour.step("Locations", () => visitLocations(tour));
  await tour.step("Vans", () => visit(tour, "/vans"));
  await tour.step("Stock counts", () => visit(tour, "/stocktakes"));
  await tour.step("Purchasing: orders", () => visit(tour, "/purchasing"));
  await tour.step("Purchasing: invoices", () => visit(tour, "/purchasing?tab=invoices"));
  await tour.step("Purchasing: suppliers", () => visit(tour, "/purchasing?tab=suppliers"));
  await tour.step("Reports", () => visit(tour, "/reports", "Reports"));
  await tour.step("Team page is refused to Office", async () => {
    await tour.go("/team");
    await expect(page.getByRole("heading", { name: "Access restricted" })).toBeVisible();
    await tour.pause(1500);
  });
  await tour.step("Costs page is refused to Office", async () => {
    await tour.go("/billing");
    await expect(page.getByRole("heading", { name: "Access restricted" })).toBeVisible();
    await tour.pause(1500);
  });
  await profilePages(tour);
  await tour.step("Sign out", () => signOut(tour));
}

/* --------------------------------------------------------------- Engineer */

export async function engineerTour(tour: Tour): Promise<void> {
  const { page } = tour;

  await tour.step("Sign in as Engineer", () =>
    tour.signIn({
      username: settings.engineer,
      password: settings.password,
    }),
  );
  await tour.step("Home: my jobs and what is committed", () => visit(tour, "/dashboard"));
  await tour.step("Stock: search the stock list", async () => {
    await tour.go("/stock");
    const search = page.getByLabel("Search inventory");
    await search.click();
    await search.pressSequentially("cable", { delay: 120 });
    await tour.pause(1500);
    await search.fill("");
  });
  await tour.step("Navigation menu (engineer sections only)", () => showMenu(tour));
  await tour.step("Jobs", () => visit(tour, "/jobs", "Jobs and their stock"));
  await tour.step("Open a job and see its stock", async () => {
    const job = page.locator('main a[href^="/jobs/"]').first();
    if (!(await job.isVisible({ timeout: 5000 }).catch(() => false))) {
      await tour.caption("This engineer can see no jobs here, so this step is skipped");
      await tour.pause(2500);
      return;
    }
    await job.click();
    await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);
    await tour.pause(1000);
    await tour.scrollThrough();
  });
  await tour.step("Open a part and look at asking for stock", async () => {
    await tour.go("/stock");
    await openFirstPart(tour);
    await page.waitForURL(/\/inventory\/[0-9a-f-]+$/);
    await tour.pause(1000);
    await page.getByRole("button", { name: "Request stock" }).click();
    await tour.pause(2200);
    await page.keyboard.press("Escape");
  });
  await tour.step("My van", () => visit(tour, "/vans"));
  await tour.step("Stock counts of my van", () => visit(tour, "/stocktakes"));
  await tour.step("Locations", () => visitLocations(tour));
  await tour.step("My activity", () => visit(tour, "/activity", "Your activity"));
  await tour.step("Office pages are refused to an Engineer", async () => {
    for (const target of [
      "/inventory",
      "/requests",
      "/purchasing",
      "/reports",
      "/team",
      "/billing",
    ]) {
      await tour.go(target);
      await expect(page.getByRole("heading", { name: "Access restricted" })).toBeVisible();
      await tour.pause(900);
    }
  });
  await profilePages(tour);
  await tour.step("Privacy notice", () => visit(tour, "/privacy"));
  await tour.step("Sign out", () => signOut(tour));
}
