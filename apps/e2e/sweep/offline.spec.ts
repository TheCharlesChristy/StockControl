import { expect, test, type Page } from "@playwright/test";

import { saveResults, Sweeper } from "./check.js";
import { settings, skipped } from "./settings.js";
import { signIn } from "./sign-in.js";

/*
 * Offline mode, the way an engineer meets it in a basement: lose signal, switch
 * it on, keep working, regain signal. Phone only, because that is where it
 * exists. `setOffline` cuts the browser's network exactly as airplane mode does
 * for a page, but it is not a real phone: Safari on iOS is not covered here.
 *
 * It changes stock by two units and changes it back: one part is collected to
 * site from the job page and one is booked out from the scan sheet, both with no
 * signal, sent when signal returns, and then put back.
 */

const NO_SIGNAL = /No signal\./;

/** How much of a part the job page says is on site, so a booking can be seen to land. */
async function onSite(page: Page, title: string): Promise<number> {
  await page.getByRole("tab", { name: /^On site/ }).click();
  /* Counting does not wait, and counting too early reads as none on site. */
  const list = page.getByRole("list", { name: "On site" });
  await expect(list.or(page.getByText("Nothing is on site for this job."))).toBeVisible();
  const row = list.getByRole("listitem").filter({
    hasText: title,
  });
  if ((await row.count()) === 0) return 0;
  const figure = /^([\d,.]+)(?: \S+)?$/mu.exec(await row.first().innerText());

  return Number((figure?.[1] ?? "0").replaceAll(",", ""));
}

async function goOffline(page: Page, offline: boolean): Promise<void> {
  await page.context().setOffline(offline);
}

test("engineer: offline mode end to end", async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "Offline mode is a phone feature");
  test.skip(skipped("engineer"), 'engineer is set to "skip"');
  test.setTimeout(8 * 60_000);

  const context = await browser.newContext({
    baseURL: settings.baseUrl,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const sweep = new Sweeper(page, "engineer", "mobile", "engineer-offline");

  try {
    await signIn(page, "engineer");

    await sweep.step("Signal lost before offline mode is on: asks first", "/jobs", async () => {
      await page.goto("/jobs");
      await expect(page.getByRole("heading", { name: "Jobs" })).toBeVisible();
      await goOffline(page, true);
      await expect(page.getByRole("dialog", { name: "You have lost signal" })).toBeVisible();
    });

    await sweep.step("Declined: the bar says how to switch it on", "/jobs", async () => {
      await page.getByRole("button", { name: "Not now" }).click();
      await expect(page.getByRole("status").filter({ hasText: NO_SIGNAL })).toContainText(
        "Switch on offline mode in your profile",
      );
    });

    await goOffline(page, false);

    await sweep.step(
      "Switch it on in the profile and let it save",
      "/profile#offline",
      async () => {
        await page.goto("/profile#offline");
        await page.getByText("Work offline on this phone").click();
        await expect(page.getByText(/Jobs and stock last saved/)).toBeVisible({ timeout: 60_000 });
      },
    );

    /* One open job that this engineer can collect stock for. */
    await page.goto("/jobs");
    const jobLinks = page.locator('main a[href^="/jobs/"]');
    await expect(jobLinks.first()).toBeVisible();
    const jobPaths = (
      await jobLinks.evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""))
    ).filter((href) => /^\/jobs\/[0-9a-f-]{36}$/.test(href));
    const stockList = page.getByRole("list", { name: "Still to take" });
    const collectable = stockList.getByRole("listitem").filter({ has: page.getByRole("checkbox") });

    let jobPath: string | undefined;
    for (const candidate of [...new Set(jobPaths)]) {
      await page.goto(candidate);
      await stockList.waitFor({ timeout: 8_000 }).catch(() => undefined);
      const finished = await page.getByText(/Finished, waiting to be checked/).count();
      if (finished === 0 && (await collectable.count()) > 0) {
        jobPath = candidate;
        break;
      }
    }
    if (jobPath === undefined) {
      sweep.skip(
        "Collect a part with no signal",
        "/jobs",
        "This engineer has no open job with stock still to collect, so the booking part was not tried",
      );
      return;
    }

    /* Give the saving a moment to catch up with the page just opened. */
    await page.waitForTimeout(2_000);
    const title = (await collectable.first().locator("label").innerText()).trim();
    const jobName = (await page.getByRole("heading", { level: 1 }).first().innerText()).trim();

    const before = await onSite(page, title);

    /* The job page names the part; its code, which the scan sheet needs, is on the part's own page. */
    await page.goto(jobPath);
    await collectable
      .first()
      .getByRole("button", { name: /^More for / })
      .click();
    await page.getByRole("menuitem", { name: "See this part" }).click();
    const code =
      /ITM-\d+/.exec(
        await page
          .getByText(/ITM-\d+/)
          .first()
          .innerText(),
      )?.[0] ?? title;
    await page.goto(jobPath);
    await expect(stockList).toBeVisible();

    await sweep.step("No signal: the job opens from what the phone saved", jobPath, async () => {
      await goOffline(page, true);
      await page.reload();
      await expect(page.getByRole("status").filter({ hasText: NO_SIGNAL })).toContainText(
        "Bookings are saved on this phone",
      );
      await expect(page.getByRole("list", { name: "Still to take" })).toBeVisible();
    });

    for (const [label, target, heading] of [
      ["No signal: Home", "/dashboard", /^Hello/],
      ["No signal: Jobs", "/jobs", "Jobs"],
      ["No signal: Vans", "/vans", /Van/],
      ["No signal: Stock list", "/stock", /./],
    ] as const) {
      await sweep.step(label, target, async () => {
        await page.goto(target);
        await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
        await expect(page.getByRole("status").filter({ hasText: NO_SIGNAL })).toBeVisible();
      });
    }

    await sweep.step("No signal: collect 1 to site is saved, not sent", jobPath, async () => {
      await page.goto(jobPath);
      await collectable.first().getByRole("checkbox").check();
      await collectable.first().getByRole("textbox").fill("1");
      await page.getByRole("button", { name: "Take 1 part to site" }).click();
      await expect(page.getByText("Saved on this phone").first()).toBeVisible();
      /* Or it looks untaken, and gets booked a second time. */
      await expect(stockList.getByText(/1.* taken, waiting to send/).first()).toBeVisible();
    });

    /*
     * The scan sheet's "Book out" is saved for later in the same way. A typed
     * code stands in for the camera, which a headless browser does not have.
     */
    await sweep.step("No signal: book out 1 is saved, not sent", jobPath, async () => {
      await page.goto(jobPath);
      await page.getByRole("button", { name: "Scan an item" }).click();
      await page.getByLabel("Item code or barcode").fill(code);
      await page.getByRole("button", { name: "Find item" }).click();
      await page.getByRole("button", { name: jobName, exact: true }).click();
      await page.getByRole("button", { name: /^Take 1 /u }).click();
      await expect(page.getByText("Saved on this phone").first()).toBeVisible();
    });

    await sweep.step("The bar counts the action waiting", jobPath, async () => {
      await page.getByRole("button", { name: "Close" }).click();
      await expect(page.getByRole("status").filter({ hasText: NO_SIGNAL })).toContainText(
        "2 actions are waiting",
      );
    });

    await sweep.step("The waiting list shows what will be sent", jobPath, async () => {
      await page.getByRole("button", { name: "View list" }).click();
      await expect(page.getByRole("dialog")).toContainText(/Collect|Took|1/);
    });
    await page.keyboard.press("Escape");

    await sweep.step("Signal back: the saved action is sent", jobPath, async () => {
      await goOffline(page, false);
      await expect(page.getByRole("status").filter({ hasText: /waiting|Sending/ })).toBeHidden({
        timeout: 90_000,
      });
    });

    await sweep.step("Both reached the server: two more are on site", jobPath, async () => {
      await page.goto(jobPath);
      await expect(page.getByRole("list", { name: "Still to take" })).toBeVisible();
      expect(await onSite(page, title)).toBe(before + 2);
    });

    await sweep.step("Bring the part back so stock is as it was", jobPath, async () => {
      await page.goto(jobPath);
      await page.getByRole("tab", { name: /^On site/ }).click();
      await page
        .getByRole("button", { name: `Bring back ${title}` })
        .first()
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("How many").fill("2");
      await dialog.getByRole("button", { name: "Bring back" }).click();
      await expect(dialog).toBeHidden();
    });
  } finally {
    saveResults("mobile-engineer-offline", sweep.results);
    await context.close();
  }

  const failed = sweep.results.filter((result) => result.outcome === "fail");
  if (failed.length > 0) {
    throw new Error(
      `${String(failed.length)} offline step(s) failed:\n${failed
        .map((result) => `  ${result.label}: ${result.problems.join("; ")}`)
        .join("\n")}`,
    );
  }
});
