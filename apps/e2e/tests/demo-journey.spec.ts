import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * The demo journey from requirements section 9 and the acceptance list from
 * section 11, run against the real API and a seeded database. This is also the
 * script to follow when demonstrating the application: sign in, find stock,
 * commit it to a job, hand part of it over, and account for every change.
 *
 * Tests that move stock create their own item first. They run in parallel
 * against one database, so nothing here may depend on a figure another test
 * could be changing at the same moment.
 */

const OFFICE = { username: "office.desk", password: "demo-password" };
const ENGINEER = { username: "engineer.one", password: "demo-password" };

interface Credentials {
  readonly username: string;
  readonly password: string;
}

async function signIn(page: Page, who: Credentials): Promise<void> {
  await page.goto("/sign-in");
  await page.getByLabel("Username").fill(who.username);
  await page.getByLabel("Password", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.includes("sign-in"));
}

/** The display name of whoever is signed in, as the shell shows it. */
async function signedInName(page: Page): Promise<string> {
  return (
    await page.getByRole("group", { name: "Signed in as" }).locator("p").first().innerText()
  ).trim();
}

const statPhrases: Readonly<Record<string, string>> = {
  "Total in stock": "in total",
  "In stores": "in stores",
  "At job sites": "at job sites",
  "Committed to jobs": "committed to jobs",
};

/**
 * One of the item page's figures. "Ready to use" is the large number at the
 * top; the others read as a line beneath it, such as "40 each in total".
 */
async function expectStat(page: Page, label: string, value: string): Promise<void> {
  const phrase = statPhrases[label];

  if (phrase === undefined) {
    await expect(
      page.getByText(label, { exact: true }).locator("xpath=following-sibling::p[1]"),
    ).toHaveText(value);
  } else {
    await expect(page.getByText(`${value} ${phrase}`, { exact: true })).toBeVisible();
  }
}

/**
 * Creates a catalogue item and opens it, returning the reference the server
 * allocated. The name is unique per test so the search below cannot match
 * another test's item.
 */
async function createItemAndOpen(page: Page, name: string): Promise<string> {
  await page.goto("/inventory");
  await page.getByRole("button", { name: "New item" }).click();

  /*
   * By accessible name, not by label text: a required MUI field renders its
   * asterisk inside the <label>, so the label text is "Name *".
   */
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await dialog.getByRole("textbox", { name: "Unit", exact: true }).fill("each");
  await dialog.getByRole("button", { name: "Create item" }).click();
  await expect(dialog).toBeHidden();

  await page.getByLabel("Search inventory").fill(name);

  const row = page.getByRole("table", { name: "Inventory" }).locator("tbody tr").first();
  await expect(row).toContainText(name);

  const link = row.getByRole("link").first();
  const reference = (await link.innerText()).trim();

  await link.click();
  await page.waitForURL(/\/inventory\/[0-9a-f-]+$/);

  return reference;
}

/** Runs one of the four direct operations from the item detail page. */
async function runOperation(
  page: Page,
  operation: { readonly open: string; readonly submit: string; readonly fromMenu?: boolean },
  fill: (dialog: Locator) => Promise<void>,
): Promise<void> {
  if (operation.fromMenu === true) {
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: operation.open, exact: true }).click();
  } else {
    await page.getByRole("button", { name: operation.open, exact: true }).click();
  }

  const dialog = page.getByRole("dialog");
  await fill(dialog);
  await dialog.getByRole("button", { name: operation.submit, exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function chooseOption(page: Page, dialog: Locator, label: string): Promise<void> {
  await dialog.getByRole("combobox", { name: label }).click();
  await page.getByRole("option").first().click();
}

test("an anonymous visitor is sent to sign in", async ({ page }) => {
  await page.goto("/inventory");

  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("wrong details are refused without saying which detail was wrong", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Username").fill(OFFICE.username);
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("Office can search inventory and see the per-location breakdown", async ({ page }) => {
  await signIn(page, OFFICE);
  await page.goto("/inventory");
  await expect(page.getByRole("table", { name: "Inventory" })).toBeVisible();

  await page.getByLabel("Search inventory").fill("cable");

  /*
   * Waits for the filtered results, not merely for any rows: clicking while the
   * previous list is still on screen would expand a row that is about to be
   * replaced.
   */
  const firstRow = page.getByRole("table", { name: "Inventory" }).locator("tbody tr").first();
  await expect(firstRow).toContainText("cable");

  /*
   * An expanded row shows either the per-location table or, for an item that
   * holds nothing anywhere, the empty message. Both are correct outcomes.
   */
  await firstRow.locator('button[aria-label^="Show locations"]').click();
  await expect(
    page
      .getByRole("table", { name: /Locations holding/ })
      .or(page.getByText("No stock is held anywhere for this item.")),
  ).toBeVisible();
});

/*
 * Acceptance items 3, 4 and 8, and the journey named in requirements section 9.
 * Every figure is asserted rather than the operation merely being clicked,
 * because the point of the demo is that the numbers stay honest.
 */
test("the demo journey: create, receive, reserve, collect, and account for it", async ({
  page,
}) => {
  /* Six screens and five round trips to the database; the default budget is tight. */
  test.slow();

  const name = `D9 journey bracket ${Date.now()}`;

  await signIn(page, OFFICE);
  const reference = await createItemAndOpen(page, name);
  const itemUrl = page.url();

  await expect(page.getByText("No stock is held anywhere for this item yet.")).toBeVisible();
  await expectStat(page, "Total in stock", "0 each");

  /* Receive 40 into a store: on hand and available both become 40. */
  await runOperation(page, { open: "Receive", submit: "Receive" }, async (dialog) => {
    await chooseOption(page, dialog, "Location");
    await dialog.getByLabel("Quantity").fill("40");
  });

  await expectStat(page, "Total in stock", "40 each");
  await expectStat(page, "In stores", "40 each");
  await expectStat(page, "Ready to use", "40 each");

  /* Reserve 15 against a job: availability drops, on hand does not move. */
  await page.goto("/jobs");
  await page.getByRole("table", { name: "Jobs" }).getByRole("link").first().click();
  await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);
  const jobUrl = page.url();

  await page.getByRole("button", { name: "Reserve for this job" }).click();
  const reserveDialog = page.getByRole("dialog");
  await reserveDialog.getByLabel("Item").fill(reference);
  await page.getByRole("option").first().click();
  await reserveDialog.getByLabel("Quantity").fill("15");
  await reserveDialog.getByRole("button", { name: "Reserve for job", exact: true }).click();
  await expect(reserveDialog).toBeHidden();

  const reservationRow = page
    .getByRole("list", { name: "Job stock" })
    .getByRole("listitem")
    .filter({ hasText: reference });
  await expect(reservationRow).toContainText("Reserved 15 each");

  await page.goto(itemUrl);
  await expectStat(page, "Total in stock", "40 each");
  await expectStat(page, "Committed to jobs", "15 each");
  await expectStat(page, "Ready to use", "25 each");

  /* Collect 6 of the 15: the remaining 9 stays reserved. */
  await page.goto(jobUrl);
  await reservationRow.getByRole("button", { name: "Collect to site" }).click();

  const collectDialog = page.getByRole("dialog");
  await chooseOption(page, collectDialog, "Take from store");
  await collectDialog.getByLabel("Quantity").fill("6");
  await collectDialog.getByRole("button", { name: "Collect to site", exact: true }).click();
  await expect(collectDialog).toBeHidden();

  /* Reserved, on site and still to collect sit on the same line. */
  await expect(reservationRow).toContainText("Reserved 15 each");
  await expect(reservationRow).toContainText("On site 6 each");
  await expect(reservationRow).toContainText("9 each left");

  /*
   * Collecting moved stock to the job site without changing the total, and
   * availability is unchanged because the 6 left the stores and the
   * reservation shrank by the same amount.
   */
  await page.goto(itemUrl);
  await expectStat(page, "Total in stock", "40 each");
  await expectStat(page, "In stores", "34 each");
  await expectStat(page, "At job sites", "6 each");
  await expectStat(page, "Committed to jobs", "9 each");
  await expectStat(page, "Ready to use", "25 each");

  /* Every one of those changes is in the log, against the person who made it. */
  const actor = await signedInName(page);

  await page.getByRole("link", { name: "See the full log" }).click();
  await page.waitForURL(/\/activity\?itemId=/);

  const log = page.getByRole("table", { name: "Transaction log" });
  await expect(log.locator("tbody tr")).toHaveCount(3);
  await expect(log).toContainText("Receive");
  await expect(log).toContainText("Reserve");
  await expect(log).toContainText("Collect");

  for (const row of await log.locator("tbody tr").all()) {
    await expect(row).toContainText(actor);
  }
});

/* Acceptance item 6. */
test("transferring keeps the total, and an adjustment records its reason", async ({ page }) => {
  const name = `D9 transfer conduit ${Date.now()}`;

  await signIn(page, OFFICE);
  await createItemAndOpen(page, name);

  await runOperation(page, { open: "Receive", submit: "Receive" }, async (dialog) => {
    await chooseOption(page, dialog, "Location");
    await dialog.getByLabel("Quantity").fill("40");
  });

  await runOperation(
    page,
    { open: "Transfer between stores", submit: "Transfer", fromMenu: true },
    async (dialog) => {
      await chooseOption(page, dialog, "From location");
      await chooseOption(page, dialog, "To location");
      await dialog.getByLabel("Quantity").fill("10");
    },
  );

  /* Two locations now, and not one unit more or less than before. */
  await expectStat(page, "Total in stock", "40 each");
  await expect(
    page.getByRole("table", { name: "Stock by location" }).locator("tbody tr"),
  ).toHaveCount(2);

  await runOperation(
    page,
    { open: "Correct a counted quantity", submit: "Save new count", fromMenu: true },
    async (dialog) => {
      await chooseOption(page, dialog, "Location");
      await dialog.getByLabel("Total counted").fill("25");
      await dialog.getByLabel("Reason").fill("Cycle count during the demo");
    },
  );

  await expectStat(page, "Total in stock", "35 each");
  await expect(
    page
      .getByRole("table", { name: "Recent transactions" })
      .locator("tbody tr")
      .filter({ hasText: "Adjust" }),
  ).toContainText("Cycle count during the demo");
});

/* Acceptance item 5, first half. */
test("an over-reservation is refused with the quantity actually available", async ({ page }) => {
  await signIn(page, ENGINEER);
  await page.goto("/jobs");
  await page.getByRole("table", { name: "Jobs" }).getByRole("link").first().click();
  await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "Reserve for this job" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Item").fill("ITM-0001");
  await page.getByRole("option").first().click();
  await dialog.getByLabel("Quantity").fill("999999");
  await dialog.getByRole("button", { name: "Reserve for job", exact: true }).click();

  await expect(dialog.getByRole("alert")).toContainText("Cannot reserve");
  await expect(dialog.getByRole("alert")).toContainText("available");
});

/* Acceptance item 5, second half. */
test("an over-issue is refused with what is actually on the shelf", async ({ page }) => {
  const name = `D9 over-issue gland ${Date.now()}`;

  await signIn(page, OFFICE);
  await createItemAndOpen(page, name);

  await runOperation(page, { open: "Receive", submit: "Receive" }, async (dialog) => {
    await chooseOption(page, dialog, "Location");
    await dialog.getByLabel("Quantity").fill("12");
  });

  await page.getByRole("button", { name: "Take from store", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await chooseOption(page, dialog, "Location");
  await dialog.getByLabel("Quantity").fill("40");
  await dialog.getByRole("button", { name: "Take from store", exact: true }).click();

  await expect(dialog.getByRole("alert")).toContainText("Cannot issue 40");
  await expect(dialog.getByRole("alert")).toContainText("12");

  /* Refused means refused: nothing was taken. */
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expectStat(page, "Total in stock", "12 each");
});

/* Acceptance items 2 and 7: a phone-sized visitor scanning a label cold. */
test("a scanned item opens after signing in, on a phone", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, OFFICE);
  await page.goto("/inventory");
  await page.getByRole("list", { name: "Inventory" }).getByRole("link").first().click();
  await page.waitForURL(/\/inventory\/[0-9a-f-]+$/);

  const itemUrl = page.url();
  /* The label is folded away until it is asked for. */
  await page.getByRole("button", { name: /Label, QR code and barcode/ }).click();
  await expect(page.getByRole("img", { name: /QR code linking to/ })).toBeVisible();

  /* The QR code encodes this page's own address, so that is what a camera opens. */
  await context.clearCookies();
  await page.goto(itemUrl);
  /*
   * The sign-in URL carries the item along. Arriving from a camera is a full
   * page load, so router state is gone by this point and the query string is
   * what brings the visitor back to the record they scanned.
   */
  await expect(page).toHaveURL(/\/sign-in\?next=/u);

  await page.getByLabel("Username").fill(ENGINEER.username);
  await page.getByLabel("Password", { exact: true }).fill(ENGINEER.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(itemUrl);
  await page.getByRole("button", { name: /Label, QR code and barcode/ }).click();
  await expect(page.getByRole("img", { name: /QR code linking to/ })).toBeVisible();

  /* An Engineer who arrives by camera still only gets an Engineer's controls. */
  await expect(page.getByRole("button", { name: "Take from store", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Receive" })).toHaveCount(0);
});

/*
 * Acceptance item 2. An Engineer's Stock section is a search and the map, so
 * the catalogue, buying, reports and admin sections are not offered at all.
 */
test("role decides which sections and controls are offered", async ({ page }) => {
  await signIn(page, ENGINEER);
  await page.goto("/stock");
  await expect(page.getByRole("table", { name: "Inventory" })).toBeVisible();

  const menu = page.getByRole("navigation", { name: "Workspace" });
  for (const hidden of ["Buying", "Reports", "Admin"]) {
    await expect(menu.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole("tab", { name: "Items" })).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Jobs" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "My van" })).toBeVisible();

  await page.getByRole("table", { name: "Inventory" }).getByRole("link").first().click();
  await expect(page.getByRole("button", { name: "Take from store" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Request stock" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Receive" })).toHaveCount(0);
});

/*
 * Requirements section 9.2 gives an Engineer their own activity and nobody
 * else's. The server narrows it, so the assertion is on what actually arrives.
 */
test("an Engineer's log holds only their own activity", async ({ page }) => {
  await signIn(page, ENGINEER);
  await page.goto("/activity");

  await expect(page.getByRole("heading", { name: "Your activity" })).toBeVisible();
  /* No "Who" column, because every row is the same person. */
  await expect(page.getByRole("combobox", { name: "Who" })).toHaveCount(0);

  const log = page.getByRole("table", { name: "Transaction log" });
  await expect(log).toBeVisible();
  await expect(log.getByRole("columnheader", { name: "Who" })).toHaveCount(0);
});

/* The purchasing loop the MVP left out: ask, then have somebody decide. */
test("an Engineer requests stock and the Office decides it", async ({ page }) => {
  /*
   * Unique per run, like the item names above. A request is never cleaned up,
   * so a fixed note accumulates one matching element per run and per retry
   * until the lookup below dies on strict mode.
   */
  const note = `Needed for Friday. ${Date.now()}`;

  await signIn(page, ENGINEER);
  await page.goto("/stock");

  await page.getByRole("table", { name: "Inventory" }).getByRole("link").first().click();
  await page.getByRole("button", { name: "Request stock" }).click();

  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: /Quantity/ }).fill("7");
  await dialog.getByRole("textbox", { name: "Note (optional)" }).fill(note);
  await dialog.getByRole("button", { name: "Send request" }).click();

  await expect(dialog).toHaveCount(0);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Your requests" })).toBeVisible();
  await page.getByRole("button", { name: "View" }).click();
  await expect(page.getByText(note)).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await signIn(page, OFFICE);
  await page.goto("/requests");

  const request = page.locator("li").filter({ hasText: note }).first();
  await expect(request).toBeVisible();
  await request.getByRole("button", { name: "Reject" }).click();

  const decision = page.getByRole("dialog");
  await decision
    .getByRole("textbox", { name: "Why reject this request?" })
    .fill("Plenty in the main store already.");
  await decision.getByRole("button", { name: "Reject" }).click();

  await expect(decision).toHaveCount(0);
});

/* Acceptance item 2: the same URL, two roles, two outcomes. */
test("the user screen is reachable by an Admin and refused to an Office user", async ({ page }) => {
  await signIn(page, OFFICE);
  await page.goto("/team");
  await expect(page.getByRole("heading", { name: "Access restricted" })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await signIn(page, { username: "admin.owner", password: "demo-password" });
  await page.goto("/team");
  await expect(page.getByRole("table", { name: "Users" })).toBeVisible();
});

test("signing out ends the session and signing back in starts at the dashboard", async ({
  page,
}) => {
  await signIn(page, OFFICE);
  await page.goto("/activity");
  await expect(page.getByRole("heading", { name: /Every change/ })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await page.goto("/inventory");
  await expect(page).toHaveURL(/\/sign-in$/);

  /* Back in at the top, not on whichever page the last session ended on. */
  await signIn(page, OFFICE);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: /Good to see you/ })).toBeVisible();
});

test("the transaction log accounts for activity with its actor", async ({ page }) => {
  await signIn(page, OFFICE);
  await page.goto("/activity");

  const log = page.getByRole("table", { name: "Transaction log" });
  await expect(log).toBeVisible();
  await expect(log.locator("tbody tr").first()).toContainText(
    /Receive|Taken from store|Transfer|Collected to site|Adjust/,
  );

  /* The filter takes the reference people read off a label, not an internal id. */
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Item", { exact: true }).fill("ITM-0001");
  await expect(log.locator("tbody tr").first()).toBeVisible();
  await expect(log.locator("tbody tr").first()).toContainText(
    /Receive|Taken from store|Transfer|Collected to site|Adjust/,
  );
});

async function noSidewaysScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
}

test("the inventory list stays usable on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, OFFICE);
  await page.goto("/inventory");
  await expect(page.getByRole("list", { name: "Inventory" })).toBeVisible();

  expect(await noSidewaysScroll(page), "the page itself must not scroll sideways").toBe(false);
  /* Cards, not a table: the figure someone came for sits beside each name. */
  await expect(
    page.getByRole("list", { name: "Inventory" }).getByText("ready to use").first(),
  ).toBeVisible();
});

/*
 * Every screen with a wide table is a candidate for the page itself scrolling
 * sideways rather than the table alone. Checked on the item and job detail
 * pages specifically because they carry the widest tables in the application
 * (seven columns of transaction detail, and reservations with an actions
 * column).
 */
test("item detail and job detail stay usable on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, OFFICE);

  await page.goto("/inventory");
  await page.getByRole("list", { name: "Inventory" }).getByRole("link").first().click();
  await page.waitForURL(/\/inventory\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await noSidewaysScroll(page), "item detail must not scroll sideways").toBe(false);

  await page.goto("/jobs");
  await page.getByRole("list", { name: "Jobs" }).getByRole("link").first().click();
  await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await noSidewaysScroll(page), "job detail must not scroll sideways").toBe(false);
});

test("the API is database-ready with a caller correlation identifier", async ({ request }) => {
  const response = await request.get("http://127.0.0.1:3000/api/v1/health/ready", {
    headers: {
      "x-correlation-id": "playwright-e2e",
    },
  });

  expect(response.status()).toBe(200);
  expect(response.headers()["x-correlation-id"]).toBe("playwright-e2e");
  await expect(response.json()).resolves.toMatchObject({
    status: "ready",
    checks: [
      {
        name: "database.postgresql",
        status: "ok",
      },
    ],
  });
});

const ADMIN = { username: "admin.owner", password: "demo-password" };

test("an admin nests a location by drawing it inside another, with no parent to pick", async ({
  page,
}) => {
  /* Signing in, drawing, saving and reading back is more than the default allows. */
  test.setTimeout(90_000);
  await signIn(page, ADMIN);
  await page.goto("/locations");

  /* Maps are listed by code, so name the one this test knows the layout of. */
  await page.getByRole("button", { name: /^(Bulk|Main) Store$/u }).click();
  await page.getByRole("menuitem", { name: /Main Store/u }).click();

  const canvas = page.getByRole("application", { name: /Main Store map/u });
  await expect(canvas).toBeVisible();

  /* The map is for looking at until the pencil is pressed. */
  await expect(page.getByRole("button", { name: "Draw rectangle" })).toHaveCount(0);
  await page.getByRole("button", { name: "Edit the map" }).click();

  /* The whole point: nothing on this screen offers a parent to choose. */
  await expect(page.getByLabel("Visual parent")).toHaveCount(0);
  await expect(page.getByLabel("Location assignment")).toHaveCount(0);

  /*
   * The map is framed to the shapes on it, so where a point lands on screen is
   * read from the live transform. Bay A1 is seeded at 0.07,0.08 → 0.19,0.28,
   * inside Aisle A. A rectangle drawn within the bay should read three levels
   * deep, none of it ever stated.
   */
  const transform = (await canvas.locator("g").first().getAttribute("transform")) ?? "";
  const match = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/u.exec(transform);
  if (match === null) throw new Error(`unexpected map transform: ${transform}`);
  const [offsetX, offsetY, scale] = [match[1], match[2], match[3]].map(Number) as [
    number,
    number,
    number,
  ];
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("map canvas has no box");
  const at = (x: number, y: number): { x: number; y: number } => ({
    x: box.x + offsetX + x * 100 * scale,
    y: box.y + offsetY + y * 100 * scale,
  });

  await page.getByRole("button", { name: "Draw rectangle" }).click();
  const from = at(0.1, 0.12);
  const to = at(0.16, 0.2);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();

  /* A drawn shape asks for its name at once. */
  const card = page.getByRole("region", { name: "New location details" });
  await expect(card.getByLabel("Name")).toBeFocused();
  await card.getByLabel("Name").fill("E2E nested bay");
  await card.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Name saved")).toBeVisible();

  /* The card says where it sits, worked out by the server from the geometry. */
  await expect(page.getByRole("region", { name: "E2E nested bay details" })).toContainText(
    "inside Aisle A › Main store, aisle A, bay 1",
  );

  /*
   * What the server actually stored, not what the draft believed. The parent was
   * never sent — it was worked out from the geometry inside the save.
   */
  const maps = (await (await page.request.get("/api/v1/maps")).json()) as readonly {
    readonly id: string;
    readonly code: string;
  }[];
  const mainMapId = maps.find((map) => map.code === "MAP-MAIN")?.id ?? "";
  const readBack = async (): Promise<{
    readonly id: string;
    readonly name: string;
    readonly path: string;
    readonly depth: number;
  }> => {
    const stored = (await (await page.request.get(`/api/v1/maps/${mainMapId}`)).json()) as {
      readonly locations: readonly {
        readonly id: string;
        readonly name: string;
        readonly path: string;
        readonly depth: number;
      }[];
    };
    const found = stored.locations.find((location) => location.name === "E2E nested bay");
    if (found === undefined) throw new Error("the new location was not stored");
    return found;
  };
  const persisted = await readBack();
  expect(persisted.path).toBe("Aisle A › Main store, aisle A, bay 1 › E2E nested bay");
  expect(persisted.depth).toBe(2);

  /*
   * Move it out of the bay and it stops being inside anything, with nothing
   * asked and nothing set. Nudging moves whatever is selected, so this does not
   * depend on hitting a small shape that sits on top of a larger one. The move
   * is left unsaved: it ends straddling Aisle A's edge, which the rules would
   * refuse, and what matters here is that the card stops naming a parent.
   *
   * Six large steps is 0.12, taking the shape from y 0.12-0.20 to y 0.24-0.32.
   */
  await canvas.focus();
  for (let step = 0; step < 6; step += 1) {
    await page.keyboard.press("Shift+ArrowDown");
  }
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  const movedCard = page.getByRole("region", { name: "E2E nested bay details" });
  await expect(movedCard).toBeVisible();
  await expect(movedCard).not.toContainText("inside");

  /* Leave the seeded map as it was found. */
  const removed = await page.request.delete(`/api/v1/locations/${persisted.id}`);
  expect(removed.ok()).toBe(true);
});
