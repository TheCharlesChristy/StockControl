import { expect, test, type Page } from "@playwright/test";

/**
 * The legal pages must never make the page scroll sideways, at any width a
 * real device or a resized window produces.
 *
 * Why this is a browser test: the failure is a matter of layout, which jsdom
 * does not do. It happened once already — in a signed-in 1024px window the
 * app's sidebar and the pages' own menu left the text about 400px wide, and an
 * email address in a two-column row pushed past the edge of its card.
 */

const PAGES = ["/legal", "/privacy", "/cookies", "/subprocessors", "/terms", "/accessibility"];
const WIDTHS = [320, 390, 768, 900, 1024, 1280, 1920];

/*
 * Reports the page, and every element inside the main content, whose content is
 * wider than its box. The row of page chips on a phone scrolls on purpose, so
 * anything that declares it scrolls is allowed.
 */
async function overflowing(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const document_ = document.documentElement;
    const found: string[] = [];

    if (document_.scrollWidth > document_.clientWidth) {
      found.push(`page ${document_.scrollWidth}px in ${document_.clientWidth}px`);
    }

    for (const element of Array.from(document.querySelectorAll("main *"))) {
      const scrolls = ["auto", "scroll"].includes(getComputedStyle(element).overflowX);

      if (!scrolls && element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1) {
        found.push(`${element.tagName.toLowerCase()} “${element.textContent.slice(0, 40)}”`);
      }
    }

    return found;
  });
}

test.describe("signed out", () => {
  for (const width of WIDTHS) {
    test(`no legal page scrolls sideways at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });

      for (const path of PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        expect(await overflowing(page), path).toEqual([]);
      }
    });
  }
});

test.describe("signed in", () => {
  for (const width of WIDTHS) {
    test(`no legal page scrolls sideways at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/sign-in");
      await page.getByLabel("Username").fill("office.desk");
      await page.getByLabel("Password", { exact: true }).fill("demo-password");
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.waitForURL((url) => !url.pathname.includes("sign-in"));

      for (const path of PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        expect(await overflowing(page), path).toEqual([]);
      }
    });
  }
});
