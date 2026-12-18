import { test } from "@playwright/test";

import { saveResults, Sweeper } from "./check.js";
import { visits } from "./pages.js";
import { settings, skipped, type Role } from "./settings.js";
import { signIn } from "./sign-in.js";

/*
 * Every screen, as every role, at desktop and phone size. It only looks: the
 * screens that change stock are in the recorded walkthrough, so this is safe to
 * run against a copy with real-looking data as often as you like.
 */

const roles: readonly Role[] = ["admin", "office", "engineer"];

for (const role of roles) {
  test(`${role}: every screen loads cleanly`, async ({ browser }, testInfo) => {
    test.skip(skipped(role), `${role} is set to "skip"`);
    test.setTimeout(10 * 60_000);

    const viewport = testInfo.project.name;
    const phone = viewport === "mobile";
    const context = await browser.newContext({
      baseURL: settings.baseUrl,
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);

    const sweeper = new Sweeper(page, role, viewport);
    try {
      await signIn(page, role);
      for (const visit of visits[role]) {
        await sweeper.visit(visit);
      }
    } finally {
      saveResults(`${viewport}-${role}`, sweeper.results);
      await context.close();
    }

    const failed = sweeper.results.filter((result) => result.outcome === "fail");
    if (failed.length > 0) {
      throw new Error(
        `${String(failed.length)} screen(s) have problems for ${role}:\n${failed
          .map((result) => `  ${result.label} (${result.path}): ${result.problems.join("; ")}`)
          .join("\n")}`,
      );
    }
  });
}
