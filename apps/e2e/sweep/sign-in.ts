import type { Page } from "@playwright/test";

import { settings, type Role } from "./settings.js";

/** Signs in through the real form. Throws a message that says what to check. */
export async function signIn(page: Page, role: Role): Promise<void> {
  const username = settings.usernames[role];
  try {
    await page.goto("/sign-in");
    await page.getByLabel("Username").fill(username);
  } catch {
    throw new Error(
      `Could not open the sign-in page at ${settings.baseUrl}/sign-in. Check SWEEP_URL (or WALKTHROUGH_URL): it must be the web address you open in a browser.`,
    );
  }
  await page.getByLabel("Password", { exact: true }).fill(settings.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  const outcome = await Promise.race([
    page
      .waitForURL((url) => !url.pathname.includes("sign-in"), { timeout: 20_000 })
      .then(() => "in" as const),
    page
      .getByRole("alert")
      .first()
      .waitFor({ timeout: 20_000 })
      .then(() => "refused" as const),
  ]).catch(() => "silent" as const);

  if (outcome !== "in") {
    const shown =
      outcome === "refused"
        ? (
            await page
              .getByRole("alert")
              .first()
              .innerText()
              .catch(() => "")
          ).trim() || "(no text)"
        : "nothing at all";
    throw new Error(
      `Signing in as "${username}" at ${settings.baseUrl} did not work: the page showed ${shown}. ` +
        `Check that this user exists there and that SWEEP_PASSWORD is right (set SWEEP_ADMIN, ` +
        `SWEEP_OFFICE or SWEEP_ENGINEER to a real username, or "skip" to leave that role out).`,
    );
  }
}
